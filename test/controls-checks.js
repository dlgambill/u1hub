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

  // ---- the markup draws it (rule 9: an API test is not a reachability test) ----
  const app = fs.readFileSync(path.join(REPO, "public", "app.js"), "utf8");
  ok(/\$\{p\.online && p\.light && controlsOn\(\) \? lightRowHtml\(p\) : ""\}/.test(app), "light: the Dash card draws the light row only for an online printer that has a light");
  ok(/data-light="\$\{p\.id\}" data-on="\$\{on\?"0":"1"\}"/.test(app) && /querySelectorAll\("button\[data-light\]"\)/.test(app) && /fetch\("\/api\/light"/.test(app), "light: the button asks for the opposite state, is wired, and posts to /api/light");
  ok(/controls:"Light & machine controls"/.test(app), "light: the module has its switch in Settings like every other module");
  const html = fs.readFileSync(path.join(REPO, "public", "index.html"), "utf8");
  ok(/\.lightrow \.pdot\.on\{/.test(html), "light: the row has its style in the page");
};
