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
// Talks to the printer directly, so it needs no Hub, no login and touches no
// Hub state. Run it by hand and record the result in HANDOFF.md.
"use strict";

const { lightScript, lightFrom, LIGHT_OBJ, homeScript, jogScript, motionFrom, jogCheck } = require("../modules/controls.js");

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

(async () => {
  const usage = "usage: node scripts/gate-controls.js light http://<printer-ip>\n       node scripts/gate-controls.js move  http://<printer-ip> --yes";
  if (!/^https?:\/\//.test(base) || !["light", "move"].includes(what)) { console.log(usage); process.exit(2); }
  if (what === "move" && !process.argv.includes("--yes")) { console.log("move gate MOVES THE TOOLHEAD on an idle printer. Add --yes to run it.\n" + usage); process.exit(2); }
  console.log("\n== gate: " + what + " on " + base + " ==");
  if (what === "light") await gateLight(); else await gateMove();
  console.log("\n" + pass + " passed, " + fail + " failed\n");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("GATE ERROR: " + e.message); process.exit(1); });
