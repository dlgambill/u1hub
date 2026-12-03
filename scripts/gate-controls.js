// scripts/gate-controls.js - LIVE hardware gate for modules/controls.js.
// The harness proves the Hub's side against a mock. This proves the part a
// mock cannot: that a real U1 does what the Hub's exact script asks.
//
//   node scripts/gate-controls.js light http://<printer-ip>
//
// light: reads the chamber light, sends the Hub's own script for the opposite
//        state, reads it back, then puts the light back the way it was. Safe
//        on a printing machine (it only blinks the light once).
//
// move:  (2.50) needs an IDLE printer and --yes. Homes X and Y (never Z - only
//        a person can say the bed is clear), jogs X +10 mm and back with the
//        Hub's own jog script, and checks the printer's reported position
//        each time. Refuses to start if the printer is printing or paused.
//          node scripts/gate-controls.js move http://<printer-ip> --yes
//
// prefs: (2.51) IDLE printer, --yes. Sends the Hub's per-print preference
//        line with bed level and flow calibration ON, reads the printer's
//        print_task_config back, then sends it again with both OFF and reads
//        that back. Starts nothing and moves nothing.
//          node scripts/gate-controls.js prefs http://<printer-ip> --yes
//
// cal:   (2.52) IDLE printer, --yes. Runs ONE of the Hub's calibration
//        routines with the Hub's exact script and judges it the way the Hub
//        does: Klipper's own answer if one comes, otherwise watch
//        idle_timeout until the printer stops and read its console for
//        errors. PID routines print the saved values before and after.
//        mesh / shaper / offsets home Z: the BED MUST BE CLEAR.
//          node scripts/gate-controls.js cal http://<printer-ip> pid_bed 60 --yes
//
// Talks to the printer directly, so it needs no Hub, no login and touches no
// Hub state. Run it by hand and record the result in HANDOFF.md.
"use strict";

const { lightScript, lightFrom, LIGHT_OBJ, homeScript, jogScript, motionFrom, jogCheck, ROUTINES, calScript, meshRange, scriptVerdict, storeErrors } = require("../modules/controls.js");

const [, , what, baseArg] = process.argv;
const base = String(baseArg || "").replace(/\/+$/, "");
let pass = 0, fail = 0;
const ok = (c, name, detail) => { if (c) { pass++; console.log("  PASS " + name); } else { fail++; console.log("  FAIL " + name + (detail !== undefined ? "  -> " + JSON.stringify(detail) : "")); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const query = async objs => (((await (await fetch(base + "/printer/objects/query?" + objs.map(encodeURIComponent).join("&"), { signal: AbortSignal.timeout(8000) })).json()).result || {}).status || {});
const script = async s => { const r = await fetch(base + "/printer/gcode/script?script=" + encodeURIComponent(s), { method: "POST", signal: AbortSignal.timeout(120000) }); return { ok: r.ok, text: await r.text() }; };

async function gateLight() {
  const before = lightFrom(await query([LIGHT_OBJ]));
  ok(!!before, "the printer reports `" + LIGHT_OBJ + "` with a white channel", before);
  if (!before) return;
  console.log("  light is " + (before.on ? "ON" : "OFF") + " (" + before.level + "%) - switching it " + (before.on ? "off" : "on"));
  let r = await script(lightScript(!before.on));
  ok(r.ok, "the printer accepts: " + lightScript(!before.on), r.text.slice(0, 200));
  await sleep(1500);
  const mid = lightFrom(await query([LIGHT_OBJ]));
  ok(mid && mid.on === !before.on, "the read-back shows the new state", mid);
  console.log("  >>> LOOK AT THE PRINTER NOW: the light should be " + (before.on ? "OFF" : "ON") + ". Restoring in 5 s.");
  await sleep(5000);
  r = await script(lightScript(before.on));
  ok(r.ok, "the printer accepts the restore", r.text.slice(0, 200));
  await sleep(1500);
  const after = lightFrom(await query([LIGHT_OBJ]));
  ok(after && after.on === before.on, "the light is back the way it was", after);
}

async function gateMove() {
  const read = async () => motionFrom(await query(["print_stats", "webhooks", "toolhead"]));
  let m = await read();
  ok(m.canMove, "the printer is idle and its firmware is ready (state " + m.state + ")", m.why);
  if (!m.canMove) return;
  ok(!!(m.min && m.max), "the printer reports its axis limits", { min: m.min, max: m.max });
  let r = await script(homeScript("xy"));
  ok(r.ok, "the printer accepts: " + homeScript("xy"), r.text.slice(0, 200));
  m = await read();
  ok(m.homed.includes("x") && m.homed.includes("y"), "X and Y read back as homed", m.homed);
  if (!m.homed.includes("x") || !m.pos) return;
  const dist = jogCheck(m, "x", 10).ok ? 10 : -10;
  const x0 = m.pos[0];
  r = await script(jogScript("x", dist));
  ok(r.ok, "the printer accepts the Hub's jog script (X " + dist + ")", r.text.slice(0, 200));
  await sleep(1500);
  m = await read();
  ok(m.pos && Math.abs(m.pos[0] - (x0 + dist)) < 0.05, "X moved " + dist + " mm (" + x0 + " -> " + (m.pos && m.pos[0]) + ")", m.pos);
  r = await script(jogScript("x", -dist));
  await sleep(1500);
  m = await read();
  ok(r.ok && m.pos && Math.abs(m.pos[0] - x0) < 0.05, "and came back to " + x0, m.pos);
  console.log("  >>> Z was not homed or moved. Test Home All by hand from the card, with the bed clear.");
}

const stamp = () => new Date().toTimeString().slice(0, 8);
const idleNow = async () => motionFrom(await query(["print_stats", "webhooks", "toolhead"]));

async function gatePrefs() {
  const m = await idleNow();
  ok(m.canMove, "the printer is idle and its firmware is ready (state " + m.state + ")", m.why);
  if (!m.canMove) return;
  const read = async () => { const c = (await query(["print_task_config"])).print_task_config || {}; return { bedLevel: c.auto_bed_leveling, flowCal: c.flow_calibrate }; };
  const line = (b, f) => "SET_PRINT_PREFERENCES BED_LEVEL=" + b + " FLOW_CALIBRATE=" + f + " TIME_LAPSE_CAMERA=0 END_UNLOAD_FILAMENT=[0,0,0,0]";
  const before = await read();
  console.log("  before: " + JSON.stringify(before));
  let r = await script(line(1, 1));
  ok(r.ok, "the printer accepts: " + line(1, 1), r.text.slice(0, 200));
  await sleep(1000);
  let now = await read();
  ok(now.bedLevel === true && now.flowCal === true, "print_task_config reads bed level ON and flow calibration ON", now);
  r = await script(line(1, 0));
  await sleep(1000); now = await read();
  ok(r.ok && now.bedLevel === true && now.flowCal === false, "the two options are independent (bed level ON, flow calibration OFF)", now);
  r = await script(line(0, 0));
  ok(r.ok, "the printer accepts the line with both OFF (what every normal send uses)", r.text.slice(0, 200));
  await sleep(1000); now = await read();
  ok(now.bedLevel === false && now.flowCal === false, "and both read back OFF", now);
  console.log("  >>> This proves the printer takes the options. Whether a PRINT then levels / calibrates is seen only by starting one.");
}

async function gateCal(routine, tempArg) {
  const c = calScript(String(routine || ""), tempArg);
  if (c.error) { ok(false, "a routine the Hub knows", c.error); return; }
  const m = await idleNow();
  ok(m.canMove, "the printer is idle and its firmware is ready (state " + m.state + ")", m.why);
  if (!m.canMove) return;
  const heater = (/HEATER=(\S+)/.exec(c.script) || [])[1] || null;
  const pid = async () => { if (!heater) return null; const s = (((await query(["configfile"])).configfile || {}).settings || {})[heater] || {}; return { kp: s.pid_kp, ki: s.pid_ki, kd: s.pid_kd }; };
  const pidBefore = await pid();
  if (pidBefore) console.log("  saved PID for " + heater + " before: " + JSON.stringify(pidBefore));
  const store = async () => ((await (await fetch(base + "/server/gcode_store?count=200", { signal: AbortSignal.timeout(8000) })).json()).result || {}).gcode_store || [];
  const s0 = await store(); const mark = s0.length ? Number(s0[s0.length - 1].time) || 0 : 0;
  console.log("  " + stamp() + " sending: " + c.script.replace(/\n/g, " | "));
  const t0 = Date.now();
  let v = null, how = "Klipper's own answer";
  try {
    const r = await fetch(base + "/printer/gcode/script?script=" + encodeURIComponent(c.script), { method: "POST", signal: AbortSignal.timeout(280000) });
    v = scriptVerdict({ ok: r.ok, status: r.status, text: await r.text() });
    if (!v) console.log("  " + stamp() + " the request ended with HTTP " + r.status + " and no Klipper answer - watching the printer instead");
  } catch (e) { console.log("  " + stamp() + " the request was cut off (" + e.message + ") - watching the printer instead"); }
  if (!v) {
    how = "watching idle_timeout, then the console";
    let quiet = 0, lastState = "";
    while (Date.now() - t0 < 60 * 60000) {
      await sleep(5000);
      let st; try { st = await query(["idle_timeout", "webhooks"]); } catch { continue; }
      const wh = st.webhooks || {}, idle = (st.idle_timeout || {}).state;
      if (idle !== lastState) { console.log("  " + stamp() + " idle_timeout: " + idle); lastState = idle; }
      if (wh.state && wh.state !== "ready") { v = { ok: false, error: "firmware stopped: " + (wh.state_message || wh.state) }; break; }
      quiet = idle === "Printing" ? 0 : quiet + 1;
      if (quiet >= 2) { const errs = storeErrors(await store(), mark); v = errs.length ? { ok: false, error: errs[errs.length - 1] } : { ok: true }; break; }
    }
    if (!v) v = { ok: false, error: "still running after 60 min" };
  }
  const mins = Math.round((Date.now() - t0) / 6000) / 10;
  ok(v.ok, c.label + " finished without a firmware error (" + mins + " min, judged by " + how + ")", v.error);
  const tailLines = (await store()).filter(e => Number(e.time) > mark && !/^(B:|T\d:|ok)/.test(String(e.message).trim())).slice(-8).map(e => "      " + String(e.message).replace(/\n/g, " | ").slice(0, 150));
  console.log("  the printer's last lines:\n" + tailLines.join("\n"));
  if (pidBefore) {
    // configfile.settings is what the firmware booted with and does not move
    // until a restart (seen on U7), so the saved result is read from what
    // SAVE_CONFIG says it wrote.
    const items = (((await query(["configfile"])).configfile || {}).save_config_pending_items || {})[heater] || null;
    console.log("  written by SAVE_CONFIG for " + heater + ": " + JSON.stringify(items));
    ok(v.ok && items && items.pid_Kp !== undefined && Number(items.pid_Kp) !== Number(pidBefore.kp), "SAVE_CONFIG RESTART=0 recorded new PID values for " + heater + " (they differ from the ones it booted with)", items);
    const wh = (await query(["webhooks"])).webhooks || {};
    ok(wh.state === "ready", "the firmware is still ready afterwards (the save did not restart or stop it)", wh);
  }
  if (routine === "mesh") { const range = meshRange(await query(["bed_mesh"])); ok(range !== null, "the mesh reads back: bed flat to within " + range + " mm", range); }
}

(async () => {
  const usage = "usage: node scripts/gate-controls.js light http://<printer-ip>\n       node scripts/gate-controls.js move  http://<printer-ip> --yes\n       node scripts/gate-controls.js prefs http://<printer-ip> --yes\n       node scripts/gate-controls.js cal   http://<printer-ip> <" + Object.keys(ROUTINES).join("|") + "> [temp] --yes";
  if (!/^https?:\/\//.test(base) || !["light", "move", "prefs", "cal"].includes(what)) { console.log(usage); process.exit(2); }
  if (what !== "light" && !process.argv.includes("--yes")) { console.log("the " + what + " gate CHANGES THINGS on an idle printer (moves it, heats it, or saves settings). Add --yes to run it.\n" + usage); process.exit(2); }
  console.log("\n== gate: " + what + " on " + base + " ==");
  const rest = process.argv.slice(4).filter(a => a !== "--yes");
  if (what === "light") await gateLight(); else if (what === "move") await gateMove(); else if (what === "prefs") await gatePrefs(); else await gateCal(rest[0], rest[1]);
  console.log("\n" + pass + " passed, " + fail + " failed\n");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("GATE ERROR: " + e.message); process.exit(1); });
