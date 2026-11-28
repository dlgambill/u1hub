// modules/controls.js - hands-on printer controls from the card (2.49).
//
// What is here:
//   POST /api/light { printer, on }   switch the chamber light
//   GET  /api/motion?printer=N        where the toolhead is, what is homed, and
//                                     whether the Hub will move it right now
//   POST /api/motion/home { printer, axes, confirm }   home all / x / y / z / xy
//   POST /api/motion/jog  { printer, axis, dist }      one relative move (2.50)
//
// HOW THE LIGHT WORKS ON A U1 (read from U1 itself on 2026-11-28, not assumed)
// The printer's object list carries `led cavity_led`, and its config gives it
// one channel, white (white_pin, software PWM). Its status is
//   { color_data: [[r, g, b, w]] }   w = 1.0 with the light on
// and stock Klipper's SET_LED drives it:  SET_LED LED=cavity_led WHITE=1
//
// THE RULES THIS MODULE KEEPS
//   * Nothing is assumed about a printer. One with no `led cavity_led` gets a
//     plain 404 ("no chamber light the Hub can switch"), never a guess at
//     another name.
//   * A 200 from the printer is not proof. After the write the light is read
//     back, and the answer the page gets is what the printer reports. If the
//     two disagree the route says so (502) instead of saying "on".
//   * The printer's own refusal is passed on in its own words (409), the way
//     /api/printctl does it. A light is safe to switch mid-print, so no print
//     state blocks it.
//   * MOTION IS IDLE-ONLY. Every home and jog first asks the printer what it
//     is doing; printing or paused is a 409 and nothing is sent, and if the
//     printer cannot be asked the move is refused (fail safe, the same rule
//     the power module uses for Off). A jog needs its axis homed, and its
//     target is checked against the printer's own axis limits before it is
//     sent (Z never below 0 from the Hub). The firmware remains the final
//     authority: its "Move out of range" comes back in its own words.
//   * HOMING Z TOUCHES THE BED. Any home that includes Z needs confirm:true,
//     because only a person can say the bed is clear. Without it the route
//     answers 409 { needsConfirm } and sends nothing.
//   * The module keeps no state. The fleet snapshot owns "is the light on"
//     (core/fleet.js `light`); this module asks it to re-read after a change.

"use strict";

const { printerUrl, klippyText } = require("../core/util.js");

const LIGHT_OBJ = "led cavity_led";
const LIGHT_NAME = "cavity_led";
const TIMEOUT_MS = Math.max(500, Number(process.env.U1HUB_PRINTER_TIMEOUT_MS) || 10000);

// Motion. Feed rates are deliberately modest: this is a hand on the machine,
// not a print move. Steps are capped so a typo cannot ask for a meter.
const HOME_AXES = { all: "G28", x: "G28 X", y: "G28 Y", z: "G28 Z", xy: "G28 X Y" };
const JOG_FEED = { x: 6000, y: 6000, z: 600 };       // mm/min
const JOG_MAX_STEP = 100;                            // mm per press
const HOME_TIMEOUT_MS = Math.max(1000, Number(process.env.U1HUB_HOME_TIMEOUT_MS) || 180000);
const JOG_TIMEOUT_MS = Math.max(1000, Number(process.env.U1HUB_JOG_TIMEOUT_MS) || 30000);
const AXIS_IDX = { x: 0, y: 1, z: 2 };

const homeScript = axes => HOME_AXES[axes] || null;
// One relative move, with the gcode state saved and restored around it so the
// printer is left in whatever positioning mode it was in (what Fluidd and
// Mainsail send for their own jog buttons).
function jogScript(axis, dist) {
  const d = Math.round(Number(dist) * 1000) / 1000;
  return ["SAVE_GCODE_STATE NAME=hub_jog", "G91", "G1 " + axis.toUpperCase() + d + " F" + JOG_FEED[axis], "RESTORE_GCODE_STATE NAME=hub_jog"].join("\n");
}

// What the Hub may do with a toolhead, from the printer's own status. Pure,
// so the harness can walk every case without a printer.
function motionFrom(status) {
  const ps = (status && status.print_stats) || {};
  const wh = (status && status.webhooks) || {};
  const th = (status && status.toolhead) || {};
  const num3 = a => (Array.isArray(a) && a.length >= 3 && a.slice(0, 3).every(n => typeof n === "number")) ? a.slice(0, 3) : null;
  const out = {
    state: ps.state || "unknown",
    homed: typeof th.homed_axes === "string" ? th.homed_axes : "",
    pos: num3(th.position), min: num3(th.axis_minimum), max: num3(th.axis_maximum),
    canMove: true, why: ""
  };
  if (wh.state && wh.state !== "ready") { out.canMove = false; out.why = "the firmware is not ready (" + wh.state + ")"; }
  else if (out.state === "printing" || out.state === "paused") { out.canMove = false; out.why = "it is " + out.state; }
  else if (!ps.state) { out.canMove = false; out.why = "its state could not be read"; }
  return out;
}

// The target of a jog, checked against the printer's limits. Returns
// { ok, target } or { ok:false, error }.
function jogCheck(m, axis, dist) {
  const i = AXIS_IDX[axis];
  if (i === undefined) return { ok: false, error: "axis must be x, y or z" };
  const d = Number(dist);
  if (!Number.isFinite(d) || d === 0 || Math.abs(d) > JOG_MAX_STEP) return { ok: false, error: "dist must be a number of mm between -" + JOG_MAX_STEP + " and " + JOG_MAX_STEP + ", not 0" };
  if (!m.homed.includes(axis)) return { ok: false, needsHome: true, error: axis.toUpperCase() + " is not homed - home it first" };
  if (!m.pos || !m.min || !m.max) return { ok: false, error: "the printer did not report its position and limits" };
  const lo = axis === "z" ? Math.max(0, m.min[i]) : m.min[i], hi = m.max[i];
  const target = Math.round((m.pos[i] + d) * 1000) / 1000;
  if (target < lo || target > hi)
    return { ok: false, error: axis.toUpperCase() + " would go to " + target + " mm - the printer's range is " + lo + " to " + hi };
  return { ok: true, target };
}

// The script for a light state. Exported so the harness and the hardware gate
// check the exact text the Hub sends.
const lightScript = on => "SET_LED LED=" + LIGHT_NAME + " WHITE=" + (on ? "1" : "0");

// [r, g, b, w] -> { on, level } or null when the shape is not a light.
function lightFrom(status) {
  const led = status && status[LIGHT_OBJ];
  const cd = led && Array.isArray(led.color_data) ? led.color_data[0] : null;
  if (!Array.isArray(cd) || typeof cd[3] !== "number") return null;
  return { on: cd[3] > 0, level: Math.round(Math.max(0, Math.min(1, cd[3])) * 100) };
}

async function timed(url, opts, ms) {
  const limit = ms || TIMEOUT_MS;
  try {
    return await fetch(url, { ...(opts || {}), signal: AbortSignal.timeout(limit) });
  } catch (e) {
    if (e && (e.name === "TimeoutError" || e.name === "AbortError"))
      throw new Error("timed out after " + Math.round(limit / 1000) + " s - the printer did not answer");
    throw e;
  }
}

// The firmware's reason out of a refused gcode script, in plain words.
async function refusal(r) {
  const text = await r.text();
  let msg = text;
  try { const j = JSON.parse(text); msg = (j && j.error && (j.error.message || j.error)) || text; } catch {}
  return klippyText(String(msg).replace(/^!!\s*/, "")).slice(0, 200);
}

function register(ctx) {
  const { app, hublog } = ctx;

  const printerOf = id => {
    const list = ctx.printers || [];
    const i = Number(id);
    return (id !== "" && id !== null && id !== undefined && Number.isInteger(i) && i >= 0 && i < list.length) ? { p: list[i], i } : null;
  };

  async function query(base, objects) {
    const r = await timed(base + "/printer/objects/query?" + objects.map(encodeURIComponent).join("&"), { method: "GET" });
    if (!r.ok) throw new Error("Moonraker " + r.status);
    return ((await r.json()).result || {}).status || {};
  }

  // ---- POST /api/light { printer, on } ----
  app.post("/api/light", async (req, res) => {
    const b = req.body || {};
    const hit = printerOf(b.printer);
    if (!hit) return res.status(400).json({ error: "Unknown printer" });
    if (typeof b.on !== "boolean") return res.status(400).json({ error: "Body needs { printer, on: true|false }" });
    const { p, i } = hit;
    const base = printerUrl(p);
    try {
      // Does this printer have the light at all? Asked of the printer, now.
      if (!lightFrom(await query(base, [LIGHT_OBJ])))
        return res.status(404).json({ error: p.name + " has no chamber light the Hub can switch" });
      const r = await timed(base + "/printer/gcode/script?script=" + encodeURIComponent(lightScript(b.on)), { method: "POST" });
      if (!r.ok) {
        const why = await refusal(r);
        return res.status(409).json({ error: p.name + " refused the light change: " + why, firmware: why });
      }
      // Read it back. The page is told what the printer says, not what was asked.
      const now = lightFrom(await query(base, [LIGHT_OBJ]));
      if (!now || now.on !== b.on) {
        hublog("warn", "controls: " + p.name + " accepted the light command but still reports " + (now ? (now.on ? "on" : "off") : "nothing"));
        return res.status(502).json({ error: p.name + " accepted the command but the light still reads " + (now && now.on ? "on" : "off"), light: now });
      }
      try { await ctx.requery(i, [LIGHT_OBJ]); } catch {}
      res.json({ ok: true, printer: i, light: now });
    } catch (e) {
      res.status(502).json({ error: "Could not reach " + p.name + ": " + e.message });
    }
  });

  // ---- motion ----
  const MOTION_OBJS = ["print_stats", "webhooks", "toolhead"];
  // Ask the printer, then decide. A printer that cannot be asked is refused.
  async function motionGate(req, res, id) {
    const hit = printerOf(id);
    if (!hit) { res.status(400).json({ error: "Unknown printer" }); return null; }
    let m;
    try { m = motionFrom(await query(printerUrl(hit.p), MOTION_OBJS)); }
    catch (e) { res.status(502).json({ error: "Can't confirm " + hit.p.name + " is idle (" + e.message + ") - refusing to move it." }); return null; }
    return { ...hit, m, base: printerUrl(hit.p) };
  }

  app.get("/api/motion", async (req, res) => {
    const g = await motionGate(req, res, req.query.printer);
    if (!g) return;
    res.json({ printer: g.i, name: g.p.name, ...g.m, maxStep: JOG_MAX_STEP });
  });

  async function run(g, res, script, ms, what) {
    let r;
    try { r = await timed(g.base + "/printer/gcode/script?script=" + encodeURIComponent(script), { method: "POST" }, ms); }
    catch (e) {
      // A long home can outlast the wait. The printer is still doing it; say
      // so rather than calling it a failure.
      if (/timed out/.test(e.message)) return res.status(202).json({ ok: true, pending: true, note: g.p.name + " is still " + what + " - the panel will catch up" });
      return res.status(502).json({ error: "Could not reach " + g.p.name + ": " + e.message });
    }
    if (!r.ok) {
      const why = await refusal(r);
      return res.status(409).json({ error: g.p.name + " refused: " + why, firmware: why });
    }
    let after = null;
    try { after = motionFrom(await query(g.base, MOTION_OBJS)); } catch {}
    res.json({ ok: true, printer: g.i, ...(after || {}) });
  }

  app.post("/api/motion/home", async (req, res) => {
    const b = req.body || {};
    const axes = String(b.axes || "").toLowerCase();
    const script = homeScript(axes);
    if (!script) return res.status(400).json({ error: "axes must be one of: " + Object.keys(HOME_AXES).join(", ") });
    const g = await motionGate(req, res, b.printer);
    if (!g) return;
    if (!g.m.canMove) return res.status(409).json({ error: "REFUSED: " + g.p.name + " won't be moved while " + g.m.why + "." });
    if (/z|all/.test(axes) && b.confirm !== true)
      return res.status(409).json({ needsConfirm: true, error: "Homing Z brings the nozzle to the bed. Confirm the bed on " + g.p.name + " is clear." });
    hublog("info", "controls: " + g.p.name + " home " + axes);
    await run(g, res, script, HOME_TIMEOUT_MS, "homing");
  });

  app.post("/api/motion/jog", async (req, res) => {
    const b = req.body || {};
    const axis = String(b.axis || "").toLowerCase();
    const g = await motionGate(req, res, b.printer);
    if (!g) return;
    if (!g.m.canMove) return res.status(409).json({ error: "REFUSED: " + g.p.name + " won't be moved while " + g.m.why + "." });
    const c = jogCheck(g.m, axis, b.dist);
    if (!c.ok) return res.status(c.needsHome ? 409 : 400).json({ error: c.error, needsHome: !!c.needsHome });
    await run(g, res, jogScript(axis, b.dist), JOG_TIMEOUT_MS, "moving");
  });

  hublog("info", "controls: chamber light at /api/light, motion at /api/motion");
}

module.exports = { register, lightScript, lightFrom, LIGHT_OBJ, homeScript, jogScript, motionFrom, jogCheck, JOG_MAX_STEP };
