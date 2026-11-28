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
// Talks to the printer directly, so it needs no Hub, no login and touches no
// Hub state. Run it by hand and record the result in HANDOFF.md.
"use strict";

const { lightScript, lightFrom, LIGHT_OBJ } = require("../modules/controls.js");

const [, , what, baseArg] = process.argv;
const base = String(baseArg || "").replace(/\/+$/, "");
let pass = 0, fail = 0;
const ok = (c, name, detail) => { if (c) { pass++; console.log("  PASS " + name); } else { fail++; console.log("  FAIL " + name + (detail !== undefined ? "  -> " + JSON.stringify(detail) : "")); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const query = async objs => (((await (await fetch(base + "/printer/objects/query?" + objs.map(encodeURIComponent).join("&"), { signal: AbortSignal.timeout(8000) })).json()).result || {}).status || {});
const script = async s => { const r = await fetch(base + "/printer/gcode/script?script=" + encodeURIComponent(s), { method: "POST", signal: AbortSignal.timeout(15000) }); return { ok: r.ok, text: await r.text() }; };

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

(async () => {
  if (!/^https?:\/\//.test(base) || what !== "light") {
    console.log("usage: node scripts/gate-controls.js light http://<printer-ip>"); process.exit(2);
  }
  console.log("\n== gate: " + what + " on " + base + " ==");
  await gateLight();
  console.log("\n" + pass + " passed, " + fail + " failed\n");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("GATE ERROR: " + e.message); process.exit(1); });
