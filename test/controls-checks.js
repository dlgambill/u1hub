// test/controls-checks.js - hands-on printer controls (2.49+).
// Runs inside the main harness against the live harness Hub and its two mock
// printers (a U1 and a generic Klipper box). Every check here was first run
// against the tree WITHOUT the feature and seen to fail (rule 6); the red log
// is named in docs/CHANGELOG.md.
"use strict";

const fs = require("fs");
const path = require("path");

module.exports = async function (ok, t) {
  const { REPO, jget, jpost, sleep, mockU1, mockSv, portU1, portSv } = t;
  const fleet = async () => { const f = (await jget("/api/fleet")).body; return f.printers || f || []; };
  const idOf = async port => ((await fleet()).find(p => String(p.url || "").endsWith(":" + port)) || {}).id;
  const UID = await idOf(portU1), SID = await idOf(portSv);
  const me = async id => (await fleet()).find(p => p.id === id);
  const until = async (fn, tries = 40) => { let v; for (let i = 0; i < tries; i++) { v = await fn(); if (v) return v; await sleep(250); } return v; };
  const scripts = m => m.state.gcodeScripts.filter(s => /^SET_LED\b/.test(s));

  // ---- the fleet knows the light ----
  mockU1.state.printState = "standby"; mockU1.state.filename = ""; mockU1.state.klippy = "ready";
  mockU1.state.ledWhite = 0; mockU1.state.dropLedWrites = false;
  let u = await until(async () => { const p = await me(UID); return p && p.online && p.light && p.light.on === false ? p : null; });
  ok(u && u.light && u.light.on === false && u.light.level === 0, "light: the fleet record for a U1 carries its chamber light, read from `led cavity_led` (off)", u && u.light);
  const s = await me(SID);
  ok(s && s.online && s.light === null, "light: a printer with no cavity_led reports light null - no button is drawn for it", s && { online: s.online, light: s.light });

  // ---- switching it ----
  let n0 = scripts(mockU1).length;
  let r = await jpost("/api/light", { printer: UID, on: true });
  ok(r.status === 200 && r.body && r.body.ok && r.body.light && r.body.light.on === true && r.body.light.level === 100, "light: POST /api/light on answers with the printer's own read-back", r.body);
  const sent = scripts(mockU1).slice(n0);
  ok(sent.length === 1 && sent[0] === "SET_LED LED=cavity_led WHITE=1", "light: exactly one script goes to the printer, and it is SET_LED LED=cavity_led WHITE=1", sent);
  ok(mockU1.state.ledWhite === 1, "light: the printer's light is on", mockU1.state.ledWhite);
  u = await until(async () => { const p = await me(UID); return p && p.light && p.light.on ? p : null; }, 8);
  ok(u && u.light.on === true, "light: the fleet shows it on at once (re-read on change, not on the next reconcile)", u && u.light);
  r = await jpost("/api/light", { printer: UID, on: false });
  ok(r.status === 200 && r.body && r.body.light && r.body.light.on === false && mockU1.state.ledWhite === 0 && scripts(mockU1).slice(-1)[0] === "SET_LED LED=cavity_led WHITE=0", "light: off sends WHITE=0 and reads back off", r.body);

  // ---- mid-print is allowed: a light is safe to switch ----
  mockU1.state.printState = "printing"; mockU1.state.filename = "light-test.gcode";
  r = await jpost("/api/light", { printer: UID, on: true });
  ok(r.status === 200 && r.body && r.body.light && r.body.light.on === true, "light: switching works while the printer is printing", r.body);
  mockU1.state.printState = "standby"; mockU1.state.filename = "";

  // ---- honesty: a 200 that changed nothing is not reported as done ----
  mockU1.state.dropLedWrites = true;
  r = await jpost("/api/light", { printer: UID, on: false });
  ok(r.status === 502 && /still reads on/.test((r.body || {}).error || "") && r.body.light && r.body.light.on === true, "light: a printer that accepts the command and does nothing gets a 502 naming what the light still reads", r.body);
  mockU1.state.dropLedWrites = false;

  // ---- the firmware's own refusal, in its words ----
  mockU1.state.klippy = "shutdown"; mockU1.state.klippyMessage = "Lost communication with MCU 'e1'";
  r = await jpost("/api/light", { printer: UID, on: false });
  ok(r.status === 409 && /refused the light change/.test((r.body || {}).error || "") && /Lost communication with MCU 'e1'/.test((r.body || {}).error || ""), "light: a refusal comes back as the firmware's reason (409)", r.body);
  mockU1.state.klippy = "ready"; mockU1.state.klippyMessage = "Printer is ready";
  await jpost("/api/light", { printer: UID, on: false });

  // ---- what must be refused before anything is sent ----
  n0 = mockSv.state.gcodeScripts.length;
  r = await jpost("/api/light", { printer: SID, on: true });
  ok(r.status === 404 && /no chamber light/.test((r.body || {}).error || "") && mockSv.state.gcodeScripts.length === n0, "light: a printer without the light gets a 404 and no script at all", r.body);
  n0 = scripts(mockU1).length;
  r = await jpost("/api/light", { printer: UID, on: "yes" });
  ok(r.status === 400 && scripts(mockU1).length === n0, "light: on must be true or false (400), nothing sent", r.body);
  r = await jpost("/api/light", { printer: 99, on: true });
  ok(r.status === 400 && /Unknown printer/.test((r.body || {}).error || ""), "light: an unknown printer is a 400", r.body);
  r = await jpost("/api/light", { on: true });
  ok(r.status === 400, "light: a missing printer is a 400, not printer 0", r.body);

  // ================= home and move (2.50) =================
  const C = require(path.join(REPO, "modules", "controls.js"));
  const moves = m => m.state.gcodeScripts.filter(x => /G28|G1 /.test(x));
  const B = x => x.body || {};
  // the pure rules, every branch
  const idle = { print_stats: { state: "standby" }, webhooks: { state: "ready" }, toolhead: { homed_axes: "xyz", position: [10, 20, 5, 0], axis_minimum: [0, 0, -6, 0], axis_maximum: [271, 335, 275, 0] } };
  let m;
  try {
    m = C.motionFrom(idle);
    ok(m.canMove === true && m.homed === "xyz" && m.pos.join() === "10,20,5" && m.max.join() === "271,335,275", "move: an idle, ready printer may be moved; position and limits come from its toolhead", m);
    ok(C.motionFrom({ ...idle, print_stats: { state: "printing" } }).canMove === false && C.motionFrom({ ...idle, print_stats: { state: "paused" } }).canMove === false, "move: printing and paused may not be moved");
    ok(C.motionFrom({ ...idle, webhooks: { state: "shutdown" } }).canMove === false && C.motionFrom({ webhooks: { state: "ready" }, toolhead: idle.toolhead }).canMove === false, "move: a stopped firmware, or a state that could not be read, may not be moved (fail safe)");
    ok(C.jogCheck(m, "x", 10).ok && C.jogCheck(m, "x", 10).target === 20, "move: a jog inside the limits is allowed and names its target", C.jogCheck(m, "x", 10));
    ok(!C.jogCheck(m, "x", -50).ok && /range is 0 to 271/.test(C.jogCheck(m, "x", -50).error), "move: a jog past a limit is refused with the printer's range", C.jogCheck(m, "x", -50));
    ok(!C.jogCheck(m, "z", -5.5).ok && /range is 0 to 275/.test(C.jogCheck(m, "z", -5.5).error), "move: Z never goes below 0 from the Hub, even though the printer's own minimum is -6", C.jogCheck(m, "z", -5.5));
    ok(!C.jogCheck(m, "x", 0).ok && !C.jogCheck(m, "x", 101).ok && !C.jogCheck(m, "x", "abc").ok && !C.jogCheck(m, "e", 1).ok, "move: 0, more than 100 mm, not-a-number and an unknown axis are all refused");
    ok(C.jogCheck({ ...m, homed: "xy" }, "z", 1).needsHome === true, "move: an axis that is not homed asks for a home first");
    ok(C.jogScript("x", 10) === "SAVE_GCODE_STATE NAME=hub_jog\nG91\nG1 X10 F6000\nRESTORE_GCODE_STATE NAME=hub_jog" && /G1 Z-0\.1 F600/.test(C.jogScript("z", -0.1)), "move: a jog is one relative G1 with the gcode state saved and restored around it; Z goes slower", C.jogScript("z", -0.1));
    ok(C.homeScript("all") === "G28" && C.homeScript("x") === "G28 X" && C.homeScript("xy") === "G28 X Y" && C.homeScript("e") === null, "move: home scripts are G28 with the named axes, and nothing else is accepted");
  } catch (e) { ok(false, "move: the pure motion rules ran without throwing", String(e && e.message)); }

  // against the Hub and the mock printer
  mockU1.state.printState = "standby"; mockU1.state.filename = ""; mockU1.state.homed = ""; mockU1.state.pos = [10, 10, 10]; mockU1.state.moveRefusal = "";
  r = await jget("/api/motion?printer=" + UID);
  ok(r.status === 200 && B(r).canMove === true && B(r).homed === "" && B(r).max && B(r).max.join() === "271,335,275", "move: GET /api/motion reports an idle U1 as movable, nothing homed, with its limits", r.body);
  let k0 = moves(mockU1).length;
  r = await jpost("/api/motion/jog", { printer: UID, axis: "x", dist: 10 });
  ok(r.status === 409 && B(r).needsHome === true && moves(mockU1).length === k0, "move: a jog on an unhomed axis is a 409 'home first' and nothing is sent", r.body);
  r = await jpost("/api/motion/home", { printer: UID, axes: "all" });
  ok(r.status === 409 && B(r).needsConfirm === true && moves(mockU1).length === k0, "move: Home all without confirm is a 409 asking whether the bed is clear, and nothing is sent", r.body);
  r = await jpost("/api/motion/home", { printer: UID, axes: "z" });
  ok(r.status === 409 && B(r).needsConfirm === true && moves(mockU1).length === k0, "move: Home Z needs the same confirm", r.body);
  r = await jpost("/api/motion/home", { printer: UID, axes: "x" });
  ok(r.status === 200 && B(r).homed === "x" && moves(mockU1).slice(-1)[0] === "G28 X", "move: Home X needs no confirm (it does not touch the bed), sends G28 X, and answers with the new homed state", r.body);
  r = await jpost("/api/motion/home", { printer: UID, axes: "all", confirm: true });
  ok(r.status === 200 && B(r).homed === "xyz" && B(r).pos && B(r).pos.join() === "0,0,0" && moves(mockU1).slice(-1)[0] === "G28", "move: Home all with confirm sends G28 and reads back homed xyz", r.body);
  r = await jpost("/api/motion/jog", { printer: UID, axis: "x", dist: 10 });
  ok(r.status === 200 && B(r).pos && B(r).pos[0] === 10 && moves(mockU1).slice(-1)[0] === "SAVE_GCODE_STATE NAME=hub_jog\nG91\nG1 X10 F6000\nRESTORE_GCODE_STATE NAME=hub_jog", "move: a jog sends exactly the jog script and answers with the printer's new position", r.body);
  k0 = moves(mockU1).length;
  r = await jpost("/api/motion/jog", { printer: UID, axis: "x", dist: -50 });
  ok(r.status === 400 && /range is 0 to 271/.test(B(r).error || "") && moves(mockU1).length === k0, "move: a jog past the limit is a 400 with the range, and nothing is sent", r.body);
  r = await jpost("/api/motion/jog", { printer: UID, axis: "z", dist: -1 });
  ok(r.status === 400 && moves(mockU1).length === k0, "move: Z below 0 is refused before anything is sent", r.body);
  r = await jpost("/api/motion/jog", { printer: UID, axis: "x", dist: 500 });
  const r2 = await jpost("/api/motion/home", { printer: UID, axes: "e" });
  ok(r.status === 400 && r2.status === 400 && moves(mockU1).length === k0, "move: an oversized step and an unknown home axis are 400s", [r.body, r2.body]);
  mockU1.state.moveRefusal = "Move out of range: 300.000 10.000 0.000";
  r = await jpost("/api/motion/jog", { printer: UID, axis: "y", dist: 10 });
  ok(r.status === 409 && /refused: Move out of range/.test(B(r).error || ""), "move: the firmware has the last word - its refusal comes back in its own words (409)", r.body);
  mockU1.state.moveRefusal = "";
  for (const st of ["printing", "paused"]) {
    mockU1.state.printState = st; mockU1.state.filename = "move-test.gcode";
    k0 = moves(mockU1).length;
    r = await jpost("/api/motion/jog", { printer: UID, axis: "x", dist: 1 });
    const h = await jpost("/api/motion/home", { printer: UID, axes: "all", confirm: true });
    const g = await jget("/api/motion?printer=" + UID);
    ok(r.status === 409 && /REFUSED/.test(B(r).error || "") && h.status === 409 && /REFUSED/.test(B(h).error || "") && B(g).canMove === false && moves(mockU1).length === k0,
      "move: a " + st + " printer is never moved - jog and home are 409 REFUSED, nothing is sent, and the panel is told why", [r.body, h.body, B(g).why]);
  }
  mockU1.state.printState = "standby"; mockU1.state.filename = "";
  mockU1.state.klippy = "shutdown"; mockU1.state.klippyMessage = "Lost communication with MCU 'e1'";
  k0 = moves(mockU1).length;
  r = await jpost("/api/motion/home", { printer: UID, axes: "x" });
  ok(r.status === 409 && /firmware is not ready/.test(B(r).error || "") && moves(mockU1).length === k0, "move: a printer whose firmware has stopped is refused before anything is sent", r.body);
  mockU1.state.klippy = "ready"; mockU1.state.klippyMessage = "Printer is ready";
  mockSv.state.printState = "standby"; mockSv.state.homed = "";
  r = await jpost("/api/motion/home", { printer: SID, axes: "xy" });
  ok(r.status === 200 && B(r).homed === "xy" && moves(mockSv).slice(-1)[0] === "G28 X Y", "move: motion is plain Klipper, so a generic printer homes too", r.body);
  r = await jpost("/api/motion/jog", { printer: 99, axis: "x", dist: 1 });
  ok(r.status === 400 && /Unknown printer/.test(B(r).error || ""), "move: an unknown printer is a 400", r.body);

  // ================= calibrate (2.52) =================
  const cals = () => mockU1.state.calRuns;
  try {
    ok(C.calScript("mesh").script === "G28\nAUTO_BED_MESH_CALIBRATE TEMP=60" && C.calScript("mesh", 70).script === "G28\nAUTO_BED_MESH_CALIBRATE TEMP=70", "cal: bed mesh homes, then runs the printer's own AUTO_BED_MESH_CALIBRATE at the bed temperature asked for (60 by default)", C.calScript("mesh"));
    ok(C.calScript("shaper").script === "G28\nSHAPER_CALIBRATE", "cal: input shaper homes first and calls the printer's own macro");
    ok(!!C.calScript("offsets").error && !Object.keys(C.ROUTINES).includes("offsets") && !/XYZ_OFFSET_CALIBRATE/.test(JSON.stringify(Object.keys(C.ROUTINES).map(k => C.calScript(k).script))), "cal: toolhead offsets is not offered - the printer's own routine heats, cleans and cools each nozzle first, and the one-line macro that skips that still saves its result");
    ok(!!C.calScript("pid_bed").error && !Object.keys(C.ROUTINES).includes("pid_bed") && !!C.calScript("mesh", 105).error && !C.calScript("mesh", 100).error, "cal: PID tune for the bed is not offered (a real U1 refuses it: 'PID calibration is not allowed for heater heater_bed'), and a mesh stops at the bed's 100 degree limit");
    ok(C.calScript("pid_t1").script === "PID_CALIBRATE HEATER=extruder TARGET=220\nSAVE_CONFIG RESTART=0" && /HEATER=extruder3 /.test(C.calScript("pid_t4").script), "cal: PID tuning names the right heater (T1 is `extruder`, T4 is `extruder3`) and saves without restarting the firmware");
    ok(C.calScript("mesh", 500).error && C.calScript("mesh", 60.5).error && C.calScript("pid_t1", 100).error && C.calScript("nope").error && C.calScript("constructor").error, "cal: a temperature outside the routine's range, a fraction, and an unknown routine are refused");
    ok(C.meshRange({ bed_mesh: { probed_matrix: [[0.02, -0.05], [0.11, 0]] } }) === 0.16 && C.meshRange({}) === null, "cal: the mesh result is the bed's highest minus lowest point");
  } catch (e) { ok(false, "cal: the pure calibration rules ran without throwing", String(e && e.message)); }

  mockU1.state.printState = "standby"; mockU1.state.filename = ""; mockU1.state.klippy = "ready"; mockU1.state.calRefusal = ""; mockU1.state.calDelayMs = 1500;
  const maint = async down => jpost("/api/dispatch/maintenance", { printer: UID, down, note: "harness: calibration" });
  await maint(false);
  r = await jget("/api/calibrate?printer=" + UID);
  ok(r.status === 200 && (B(r).routines || []).length === 6 && B(r).routines[0].id === "mesh" && B(r).routines[0].temp && B(r).routines[0].temp.def === 60 && B(r).running === null, "cal: GET /api/calibrate lists the routines the Hub can run, with their temperature ranges", r.body && r.body.routines && r.body.routines.map(x => x.id));
  let c0 = cals().length;
  r = await jpost("/api/calibrate", { printer: UID, routine: "mesh", confirm: true });
  ok(r.status === 409 && B(r).needsOutOfService === true && cals().length === c0, "cal: with the scheduler on, a printer still in service is refused (409) - Dispatch could send it a print mid-routine", r.body);
  await maint(true);
  r = await jpost("/api/calibrate", { printer: UID, routine: "mesh" });
  ok(r.status === 409 && B(r).needsConfirm === true && /bed is clear/.test(B(r).error || "") && cals().length === c0, "cal: without confirm nothing runs - the person has to say the bed is clear", r.body);
  r = await jpost("/api/calibrate", { printer: UID, routine: "mesh", temp: 500, confirm: true });
  ok(r.status === 400 && cals().length === c0, "cal: a temperature out of range is a 400 before anything is sent", r.body);
  mockU1.state.printState = "printing";
  r = await jpost("/api/calibrate", { printer: UID, routine: "shaper", confirm: true });
  ok(r.status === 409 && /REFUSED/.test(B(r).error || "") && cals().length === c0, "cal: a printing printer is never calibrated", r.body);
  mockU1.state.printState = "standby";
  r = await jpost("/api/calibrate", { printer: UID, routine: "mesh", temp: 65, confirm: true });
  ok(r.status === 200 && B(r).started === true && B(r).running && B(r).running.routine === "mesh" && B(r).running.temp === 65, "cal: a confirmed routine on an idle, out-of-service printer starts and the answer says what is running", r.body);
  await until(async () => cals().length > c0, 20);
  ok(cals().slice(-1)[0] === "G28\nAUTO_BED_MESH_CALIBRATE TEMP=65", "cal: the printer receives exactly the routine's script", cals().slice(-1));
  r = await jpost("/api/calibrate", { printer: UID, routine: "shaper", confirm: true });
  ok(r.status === 409 && /already running Bed mesh/.test(B(r).error || ""), "cal: one routine at a time per printer", r.body);
  k0 = moves(mockU1).length;
  r = await jpost("/api/motion/jog", { printer: UID, axis: "x", dist: 1 });
  const gm = await jget("/api/motion?printer=" + UID);
  ok(r.status === 409 && /a calibration is running/.test(B(r).error || "") && moves(mockU1).length === k0 && B(gm).canMove === false && B(gm).cal && B(gm).cal.running && B(gm).cal.running.label === "Bed mesh",
    "cal: while it runs the Hub will not jog that printer, and the panel's poll says what is running", [r.body, B(gm).cal]);
  const fin = await until(async () => { const x = B(await jget("/api/calibrate?printer=" + UID)); return x.last ? x : null; }, 40);
  ok(fin && fin.running === null && fin.last.ok === true && fin.last.routine === "mesh" && fin.last.note === "bed is flat to within 0.16 mm", "cal: when the printer finishes, the result is kept - and a mesh says how flat the bed measured", fin && fin.last);
  mockU1.state.calRefusal = "Probe triggered prior to movement"; mockU1.state.calDelayMs = 100;
  r = await jpost("/api/calibrate", { printer: UID, routine: "pid_t3", confirm: true });
  const bad = await until(async () => { const x = B(await jget("/api/calibrate?printer=" + UID)); return x.last && x.last.routine === "pid_t3" ? x : null; }, 40);
  ok(r.status === 200 && bad && bad.last.ok === false && bad.last.error === "Probe triggered prior to movement", "cal: a routine the firmware stops comes back as failed with the firmware's reason", bad && bad.last);
  mockU1.state.calRefusal = "";
  r = await jpost("/api/calibrate", { printer: UID, routine: "pid_t2", temp: 230, confirm: true });
  await until(async () => { const x = B(await jget("/api/calibrate?printer=" + UID)); return x.last && x.last.routine === "pid_t2" ? x : null; }, 40);
  ok(r.status === 200 && cals().slice(-1)[0] === "PID_CALIBRATE HEATER=extruder1 TARGET=230\nSAVE_CONFIG RESTART=0", "cal: PID tune for T2 reaches the printer with its heater and target", cals().slice(-1));
  // 2.52.1 - found on U6: the printer's web server cuts a long request off
  // with an HTML page while the routine runs on and completes.
  try {
    ok(C.scriptVerdict({ ok: false, status: 504, text: "<html><head><title>504 Gateway Time-out</title></head></html>" }) === null && C.scriptVerdict({ ok: true, status: 200, text: '{"result":"ok"}' }).ok === true && C.scriptVerdict({ ok: false, status: 400, text: '{"error":{"code":400,"message":"!! Probe triggered prior to movement"}}' }).error === "Probe triggered prior to movement",
      "cal: only Klipper's own answer is a verdict - an HTML page from the printer's web server says nothing about the routine");
    ok(C.storeErrors([{ time: 5, message: "!! old" }, { time: 11, message: "// probe at 1,1" }, { time: 12, message: "!! Probe samples exceed tolerance" }], 10).join("|") === "Probe samples exceed tolerance", "cal: the firmware's error lines are read from its console history, only from after the routine began");
  } catch (e) { ok(false, "cal: the verdict rules ran without throwing", String(e && e.message)); }
  mockU1.state.calGatewayMs = 300; mockU1.state.calDelayMs = 1800; mockU1.state.calLateError = "";
  r = await jpost("/api/calibrate", { printer: UID, routine: "mesh", confirm: true });
  await sleep(900);
  let mid = B(await jget("/api/calibrate?printer=" + UID));
  ok(r.status === 200 && mid.running && mid.running.routine === "mesh" && mid.last === null, "cal: after the printer's web server cuts the request off (504 HTML) the routine still shows as running - it is not called failed", mid);
  let endv = await until(async () => { const x = B(await jget("/api/calibrate?printer=" + UID)); return x.last && x.last.routine === "mesh" ? x : null; }, 60);
  ok(endv && endv.last.ok === true && endv.last.error === null && endv.last.note === "bed is flat to within 0.16 mm", "cal: the Hub watches the printer until it stops working, then reports it finished - with the mesh result (an old error in the console history is not blamed on it)", endv && endv.last);
  mockU1.state.calLateError = "Probe samples exceed samples_tolerance";
  r = await jpost("/api/calibrate", { printer: UID, routine: "shaper", confirm: true });
  endv = await until(async () => { const x = B(await jget("/api/calibrate?printer=" + UID)); return x.last && x.last.routine === "shaper" ? x : null; }, 60);
  ok(r.status === 200 && endv && endv.last.ok === false && endv.last.error === "Probe samples exceed samples_tolerance", "cal: a routine that fails after the request was cut off is still reported as failed, with the firmware's reason from its console", endv && endv.last);
  mockU1.state.calGatewayMs = 0; mockU1.state.calLateError = "";
  r = await jpost("/api/calibrate", { printer: 99, routine: "mesh", confirm: true });
  ok(r.status === 400, "cal: an unknown printer is a 400", r.body);
  await maint(false);
  mockU1.state.calDelayMs = 400;

  // ---- the markup draws it (rule 9: an API test is not a reachability test) ----
  const app = fs.readFileSync(path.join(REPO, "public", "app.js"), "utf8");
  ok(/\$\{p\.online && p\.light && controlsOn\(\) \? lightRowHtml\(p\) : ""\}/.test(app), "light: the Dash card draws the light row only for an online printer that has a light");
  ok(/data-light="\$\{p\.id\}" data-on="\$\{on\?"0":"1"\}"/.test(app) && /querySelectorAll\("button\[data-light\]"\)/.test(app) && /fetch\("\/api\/light"/.test(app), "light: the button asks for the opposite state, is wired, and posts to /api/light");
  ok(/controls:"Light & machine controls"/.test(app), "light: the module has its switch in Settings like every other module");
  const html = fs.readFileSync(path.join(REPO, "public", "index.html"), "utf8");
  ok(/\.lightrow \.pdot\.on\{/.test(html), "light: the row has its style in the page");
  ok(/if\(!p\.online \|\| busy \|\| p\.klippy \|\| !controlsOn\(\)\) return "";/.test(app) && /\$\{moveBtnHtml\(p, busy\)\}/.test(app), "move: the MOVE button is on the card only for an online, idle printer with a running firmware");
  ok(/\$\{moveBtnHtml\(p, busy\)&&MOVEOPEN\.has\(p\.id\)\?movePanelHtml\(p\.id\):""\}/.test(app), "move: the panel is drawn under the same rule as the button, so it closes when a print starts");
  ok(/data-home="\$\{id\}" data-axes=/.test(app) && /data-jog="\$\{id\}" data-axis=/.test(app) && /e\.target\.closest\("button\[data-movebtn\],button\[data-home\],button\[data-jog\],button\[data-step\](,button\[data-calrun\])?"\)/.test(app), "move: home, jog and step buttons are drawn and one document listener handles them");
  ok(/Homing Z brings the nozzle to the bed\. Only continue if the bed is clear/.test(app) && /confirm:z/.test(app), "move: Home all / Home Z ask the person about the bed before sending confirm");
  ok(/\.movepanel \.mvb\{[^}]*min-width:44px/.test(html), "move: the panel has its style, with thumb-sized buttons");
  ok(/calRowHtml\(id, d, act\)\+`<\/div>`;/.test(app) && /data-calsel="\$\{id\}"/.test(app) && /data-calrun="\$\{id\}"/.test(app) && /button\[data-calrun\]/.test(app), "cal: the panel draws the routine menu and a Run button, and the click is handled");
  ok(/fetch\("\/api\/calibrate\?printer="\+id\)/.test(app) && /info\.routines\.map\(x=>`<option value="\$\{x\.id\}"/.test(app), "cal: the menu is built from the server's list, so the page cannot offer a routine the Hub does not have");
  ok(/it can't be stopped from the Hub/.test(app) && /The bed must be clear\. /.test(app), "cal: before running, the person is told the bed must be clear and that the Hub cannot stop it");
  ok(/\.movepanel \.calstate\.bad\{color:var\(--bad\);\}/.test(html), "cal: running, finished and failed each have their own color in the panel");
};
