// modules/controls.js - hands-on printer controls from the card (2.49).
//
// What is here:
//   POST /api/light { printer, on }   switch the chamber light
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
//   * The module keeps no state. The fleet snapshot owns "is the light on"
//     (core/fleet.js `light`); this module asks it to re-read after a change.

"use strict";

const { printerUrl, klippyText } = require("../core/util.js");

const LIGHT_OBJ = "led cavity_led";
const LIGHT_NAME = "cavity_led";
const TIMEOUT_MS = Math.max(500, Number(process.env.U1HUB_PRINTER_TIMEOUT_MS) || 10000);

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

  hublog("info", "controls: chamber light at /api/light");
}

module.exports = { register, lightScript, lightFrom, LIGHT_OBJ };
