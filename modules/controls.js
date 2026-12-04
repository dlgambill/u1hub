// modules/controls.js - hands-on printer controls from the card (2.49).
//
// What is here:
//   POST /api/light { printer, on }   switch the chamber light
//   GET  /api/motion?printer=N        where the toolhead is, what is homed, and
//                                     whether the Hub will move it right now
//   POST /api/motion/home { printer, axes, confirm }   home all / x / y / z / xy
//   POST /api/motion/jog  { printer, axis, dist }      one relative move (2.50)
//   GET  /api/calibrate?printer=N     the routines, what is running, the last result
//   POST /api/calibrate { printer, routine, temp, confirm }   run one (2.52)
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
//   * CALIBRATION runs the printer's OWN routines (macro names read from a
//     U1's gcode help on 2026-11-28), one at a time per printer, idle only.
//     Each takes minutes and probes or shakes the machine, so it needs
//     confirm:true, and - when the Dispatch scheduler is on - the printer must
//     be marked out of service first. print_stats stays "standby" while a
//     routine runs, so nothing else would stop the scheduler from sending
//     that printer a job in the middle of one. While a routine runs the Hub
//     will not home or jog that printer either.
//   * The module keeps no state on disk. A routine in flight is remembered
//     only in memory: restart the Hub mid-routine and the printer finishes on
//     its own, the Hub just no longer knows it started one. The fleet snapshot owns "is the light on"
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

// ---- calibration (2.52) ----
// id -> what the panel shows and what is sent. `temp` routines take a whole
// number of degrees inside [min, max]. Every routine that needs the axes
// homed starts with G28: the firmware refuses a probe on an unhomed machine,
// and a Hub restart or a power cycle forgets the homing.
const nozzle = n => ({
  label: "PID tune nozzle T" + (n + 1), about: "about 2 minutes · heats the nozzle and saves the result", bed: false,
  temp: { def: 220, min: 150, max: 300 },
  script: t => ["PID_CALIBRATE HEATER=extruder" + (n ? n : "") + " TARGET=" + t, "SAVE_CONFIG RESTART=0"]
});
const ROUTINES = {
  mesh: { label: "Bed mesh", about: "about 5 minutes · heats the bed, waits for it to settle, probes it", bed: true,
    temp: { def: 60, min: 30, max: 100 }, script: t => ["G28", "AUTO_BED_MESH_CALIBRATE TEMP=" + t] },
  shaper: { label: "Input shaper", about: "a few minutes · shakes the machine and saves the result", bed: true,
    script: () => ["G28", "SHAPER_CALIBRATE"] },
  // No "Toolhead offsets": the Hub cannot run it the way the printer does.
  // Read from U7's own config, 2026-12-03: the firmware's offset calibration
  // is a staged routine - preheat (nozzles 140, bed 55), then per head heat to
  // 200 at the discard position, clean the nozzle (automatic, which extrudes
  // and so needs filament, or by hand), cool to 130 with the fans, and only
  // then XYZ_OFFSET_CALIBRATE. The one-line XYZ_OFFSET_CALIBRATE_ALL macro the
  // Hub used to offer skips all of that - cold, uncleaned nozzles on a cold
  // bed - and still SAVES the result for all four heads. A shortcut that
  // saves a different answer than the maker's routine does not belong on the
  // menu; the touchscreen is the place for this one.
  // No "PID tune bed": the U1's firmware refuses it. Run on U7, 2026-12-02:
  //   PID_CALIBRATE HEATER=heater_bed TARGET=60
  //   !! PID calibration is not allowed for heater 'heater_bed'
  // A routine the printer will never run does not belong on the menu. The
  // nozzles are allowed (T2 on U7: 1.1 minutes on a parked head, new values
  // written to printer.cfg by SAVE_CONFIG RESTART=0 with no firmware restart).
  // The bed's own limit there is 100 degrees (heater_bed max_temp), hence the
  // mesh range above.
  pid_t1: nozzle(0), pid_t2: nozzle(1), pid_t3: nozzle(2), pid_t4: nozzle(3)
};
const CAL_TIMEOUT_MS = Math.max(1000, Number(process.env.U1HUB_CAL_TIMEOUT_MS) || 60 * 60000);
// 2.52.1: how often the Hub looks at a printer whose routine outlived the
// request that started it (see watchRoutine).
const CAL_POLL_MS = Math.max(50, Number(process.env.U1HUB_CAL_POLL_MS) || 5000);

// The printer's verdict on a finished gcode request, or null when the answer
// did not come from Klipper at all. Found on U6, 2026-11-28: the U1's own web
// server gives up on a long request and answers with an HTML error page while
// the bed mesh carries on and completes. An answer like that says nothing
// about the routine, so it must not be reported as a failure.
function scriptVerdict(r) {
  let j = null;
  try { j = JSON.parse(r.text); } catch {}
  if (!j || typeof j !== "object") return null;
  if (r.ok && j.result !== undefined) return { ok: true };
  if (j.error) return { ok: false, error: klippyText(String(j.error.message || j.error).replace(/^!!\s*/, "")).slice(0, 200) };
  return null;
}

// The firmware's own error lines since a mark, newest last. Klipper prefixes
// an error with "!!" in the console history Moonraker keeps.
function storeErrors(store, afterTime) {
  return (Array.isArray(store) ? store : [])
    .filter(e => e && typeof e.message === "string" && Number(e.time) > afterTime && /^!!/.test(e.message.trim()))
    .map(e => klippyText(e.message.trim().replace(/^!!\s*/, "")).slice(0, 200));
}

// The script for a routine, or { error }. Pure, so the harness checks the
// exact text for every routine.
function calScript(id, temp) {
  const r = Object.prototype.hasOwnProperty.call(ROUTINES, id) ? ROUTINES[id] : null;
  if (!r) return { error: "routine must be one of: " + Object.keys(ROUTINES).join(", ") };
  let t = null;
  if (r.temp) {
    t = temp === undefined || temp === null || temp === "" ? r.temp.def : Number(temp);
    if (!Number.isInteger(t) || t < r.temp.min || t > r.temp.max) return { error: r.label + " takes a temperature from " + r.temp.min + " to " + r.temp.max + " degrees" };
  }
  return { script: r.script(t).join("\n"), temp: t, label: r.label, bed: r.bed };
}

// How flat a probed bed is: highest minus lowest point, in mm.
function meshRange(status) {
  const pm = status && status.bed_mesh && status.bed_mesh.probed_matrix;
  const all = Array.isArray(pm) ? pm.flat().filter(n => typeof n === "number") : [];
  return all.length ? Math.round((Math.max(...all) - Math.min(...all)) * 1000) / 1000 : null;
}

// One gcode script that may run for many minutes. Node's fetch gives up
// waiting for headers after 5 minutes, which is shorter than a calibration,
// so this uses a plain request with its own long limit.
function longScript(base, script, ms) {
  return new Promise((resolve, reject) => {
    const u = new URL(base + "/printer/gcode/script?script=" + encodeURIComponent(script));
    const mod = u.protocol === "https:" ? require("https") : require("http");
    const req = mod.request({ protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80), path: u.pathname + u.search, method: "POST", agent: false }, res => {
      let b = ""; res.setEncoding("utf8"); res.on("data", d => { if (b.length < 4000) b += d; });
      res.on("end", () => resolve({ ok: res.statusCode < 300, status: res.statusCode, text: b }));
      res.on("error", reject);
    });
    req.setTimeout(ms, () => req.destroy(new Error("no answer after " + Math.round(ms / 60000) + " min")));
    req.on("error", reject);
    req.end();
  });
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

  // ---- calibration bookkeeping (memory only) ----
  const CAL = new Map();   // printer index -> { routine, label, temp, startedAt, done, ok, error, note, finishedAt }
  const calView = i => {
    const c = CAL.get(i);
    if (!c) return { running: null, last: null };
    const v = { routine: c.routine, label: c.label, temp: c.temp, startedAt: c.startedAt };
    return c.done ? { running: null, last: { ...v, ok: c.ok, error: c.error || null, note: c.note || "", finishedAt: c.finishedAt } } : { running: v, last: null };
  };
  const calRunning = i => { const c = CAL.get(i); return !!(c && !c.done); };

  // ---- motion ----
  const MOTION_OBJS = ["print_stats", "webhooks", "toolhead"];
  // Ask the printer, then decide. A printer that cannot be asked is refused.
  async function motionGate(req, res, id) {
    const hit = printerOf(id);
    if (!hit) { res.status(400).json({ error: "Unknown printer" }); return null; }
    let m;
    try { m = motionFrom(await query(printerUrl(hit.p), MOTION_OBJS)); }
    catch (e) { res.status(502).json({ error: "Can't confirm " + hit.p.name + " is idle (" + e.message + ") - refusing to move it." }); return null; }
    // 2.52: a calibration the Hub started owns the machine until it ends.
    if (calRunning(hit.i)) { m.canMove = false; m.why = "a calibration is running (" + CAL.get(hit.i).label + ")"; }
    return { ...hit, m, base: printerUrl(hit.p) };
  }

  app.get("/api/motion", async (req, res) => {
    const g = await motionGate(req, res, req.query.printer);
    if (!g) return;
    res.json({ printer: g.i, name: g.p.name, ...g.m, maxStep: JOG_MAX_STEP, cal: calView(g.i) });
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

  // ---- calibration ----
  async function gcodeStore(base) {
    const r = await timed(base + "/server/gcode_store?count=200", { method: "GET" });
    if (!r.ok) throw new Error("Moonraker " + r.status);
    return ((await r.json()).result || {}).gcode_store || [];
  }
  // Klipper's idle_timeout reads "Printing" for as long as a gcode command is
  // running, a calibration macro included. Two looks in a row that are not
  // "Printing" mean the routine has ended; the console history then says
  // whether it ended with an error.
  async function watchRoutine(base, mark, startedAt) {
    let quiet = 0, misses = 0;
    while (Date.now() - startedAt < CAL_TIMEOUT_MS) {
      await new Promise(r => setTimeout(r, CAL_POLL_MS));
      let st;
      try { st = await query(base, ["idle_timeout", "webhooks"]); misses = 0; }
      catch { if (++misses >= 12) return { ok: false, error: "the Hub lost contact with the printer during the routine - check its screen for how it ended" }; continue; }
      const wh = st.webhooks || {};
      if (wh.state && wh.state !== "ready") return { ok: false, error: "the firmware stopped during the routine: " + klippyText(String(wh.state_message || wh.state)).slice(0, 160) };
      quiet = (st.idle_timeout || {}).state === "Printing" ? 0 : quiet + 1;
      if (quiet >= 2) {
        try { const errs = storeErrors(await gcodeStore(base), mark); return errs.length ? { ok: false, error: errs[errs.length - 1] } : { ok: true }; }
        catch { return { ok: false, error: "the routine ended, but the Hub could not read how - check the printer's screen" }; }
      }
    }
    return { ok: false, error: "still running after " + Math.round(CAL_TIMEOUT_MS / 60000) + " min - the Hub stopped watching; check the printer's screen" };
  }

  const routineList = () => Object.entries(ROUTINES).map(([id, r]) => ({ id, label: r.label, about: r.about, bed: r.bed, temp: r.temp || null }));
  // Is the scheduler allowed to send this printer work right now? Only the
  // dispatch module knows; with it off there is no scheduler to worry about.
  const schedulerCouldSend = i => {
    if (ctx.features.dispatch === false) return false;
    try { const f = ctx.use("dispatch.maintenance"); const m = f ? (f() || {}) : null; return m ? !m[String(i)] : false; } catch { return false; }
  };

  app.get("/api/calibrate", (req, res) => {
    const hit = printerOf(req.query.printer);
    if (!hit) return res.status(400).json({ error: "Unknown printer" });
    res.json({ printer: hit.i, name: hit.p.name, routines: routineList(), needsOutOfService: schedulerCouldSend(hit.i), ...calView(hit.i) });
  });

  app.post("/api/calibrate", async (req, res) => {
    const b = req.body || {};
    const c = calScript(String(b.routine || ""), b.temp);
    if (c.error) return res.status(400).json({ error: c.error });
    const g = await motionGate(req, res, b.printer);
    if (!g) return;
    if (calRunning(g.i)) return res.status(409).json({ error: g.p.name + " is already running " + CAL.get(g.i).label + " - one routine at a time." });
    if (!g.m.canMove) return res.status(409).json({ error: "REFUSED: " + g.p.name + " can't be calibrated while " + g.m.why + "." });
    if (schedulerCouldSend(g.i))
      return res.status(409).json({ needsOutOfService: true, error: "Mark " + g.p.name + " out of service on Dispatch first. A calibration takes minutes, and the scheduler could send it a print in the middle." });
    if (b.confirm !== true)
      return res.status(409).json({ needsConfirm: true, error: c.label + " on " + g.p.name + (c.bed ? " probes or moves over the bed. Confirm the bed is clear." : " heats the machine and takes several minutes. Confirm it is safe to run.") });
    // Where the printer's console history stands now, by the printer's own
    // clock, so only what this routine says is read back later.
    let mark = 0;
    try { const s0 = await gcodeStore(g.base); mark = s0.length ? Number(s0[s0.length - 1].time) || 0 : 0; } catch {}
    const rec = { routine: String(b.routine), label: c.label, temp: c.temp, startedAt: Date.now(), done: false, ok: false, error: null, note: "", finishedAt: null };
    CAL.set(g.i, rec);
    hublog("info", "controls: " + g.p.name + " calibration started - " + c.label + (c.temp ? " at " + c.temp + " C" : ""));
    res.json({ ok: true, started: true, printer: g.i, ...calView(g.i) });
    // The routine runs on the printer; this only waits for its verdict.
    (async () => {
      let v = null;
      try { v = scriptVerdict(await longScript(g.base, c.script, CAL_TIMEOUT_MS)); } catch {}
      // No verdict from Klipper (the request was cut off, or the printer's web
      // server answered for it): the routine is still the printer's business.
      // Watch the printer itself until it stops working, then read what it said.
      if (!v) v = await watchRoutine(g.base, mark, rec.startedAt);
      if (v.ok) {
        rec.ok = true;
        if (rec.routine === "mesh") {
          try { const range = meshRange(await query(g.base, ["bed_mesh"])); if (range !== null) rec.note = "bed is flat to within " + range + " mm"; } catch {}
        }
      } else rec.error = v.error;
      rec.done = true; rec.finishedAt = Date.now();
      hublog(rec.ok ? "info" : "warn", "controls: " + g.p.name + " " + rec.label + (rec.ok ? " finished" + (rec.note ? " - " + rec.note : "") : " failed - " + rec.error));
      try { ctx.sseEmit("calibrate", { printer: g.i, ...calView(g.i) }); } catch {}
    })();
  });

  hublog("info", "controls: chamber light at /api/light, motion at /api/motion, calibration at /api/calibrate");
}

module.exports = { scriptVerdict, storeErrors, register, lightScript, lightFrom, LIGHT_OBJ, homeScript, jogScript, motionFrom, jogCheck, JOG_MAX_STEP, ROUTINES, calScript, meshRange };
