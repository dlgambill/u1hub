// core/modules.js — feature-module loader and the ctx modules receive
// Split out of server.js (v2.23). Loads in the original order through the
// shared `hub`; see server.js for the sequence. Behavior-preserving move.
const express = require("express");
const fs = require("fs");
const path = require("path");
const { readSpools } = require("./spools.js");

module.exports = function (hub) {
const { ASSET_DIR, AUTH, BASE_DIR, INPLACE_MODULES, PRINTER_PROXY_PREFIX, VERSION, app, detectCaps, fleetSnapshot, hublog, loadoutSnapshot, paletteForFile, safeFile, saveConfigFile, typeBySlug, typeFolder } = hub;


// ---- Feature module loader (v2.11) ------------------------------------------
// Modules are plain files in modules/, each exporting register(ctx). The
// require table is STATIC on purpose: @yao-pkg/pkg follows static requires
// into the binary; a dynamic directory scan would ship broken executables.
// The ctx is the ONLY door a module gets — CFG/PRINTERS/TYPES are reassigned
// on every config save, so ctx exposes live getters, never captured
// references. Cross-module needs go through provide()/use(): the owning
// module publishes a capability, consumers cope with undefined when it's off.
const MODULE_TABLE = {
  power: require("../modules/power.js"),
  camera: require("../modules/camera.js"),
  spools: require("../modules/spools.js"),
  mixer: require("../modules/mixer.js"),
  dispatch: require("../modules/dispatch.js"),
  slicing: require("../modules/slicing.js"),
  // AFTER dispatch on purpose: resources consumes the "dispatch.jobs"
  // capability, and provide()/use() is resolved at call time, not registration
  // time — but keeping the order honest makes the dependency readable.
  resources: require("../modules/resources.js"),
  // v2.24: one-way Spoolman import. AFTER spools and resources because it
  // writes through their provide()d capabilities and nothing reads its own.
  spoolman: require("../modules/spoolman.js"),
  // v2.24: ntfy push notifications. Listens on hub.events; provides notify.send.
  notify: require("../modules/notify.js"),
  // v2.25: AI pre-flight with the person's own Anthropic key. Inert without one.
  advisor: require("../modules/advisor.js"),
  // v2.26: the 3MF model library (Models tab). Reads a folder, opens Orca.
  // v2.28: also provides models.open/models.info, which advisor's 3MF
  // suggester uses at call time (provide/use resolves late, so advisor
  // registering first is fine).
  models: require("../modules/models.js"),
  // v2.28: "worth printing?" - three numbers on the job card from the file's
  // own grams and time. Pure arithmetic and two settings; provides margin.quote.
  margin: require("../modules/margin.js"),
  // v2.37: the printer logbook and maintenance schedule. Listens on hub.events
  // (pauses/errors with a reason, maintenance mode), uses notify.send at call
  // time, provides logbook.cards for the fleet snapshot's `upkeep` field.
  logbook: require("../modules/logbook.js"),
  // v2.34/v2.40: timelapses from the chamber camera. Listens on hub.events
  // (print.started / done / cancelled / error), saves finished videos to the
  // folder set in Settings; an optional storefront upload stays off unless
  // configured by hand. Off by default (MODULE_DEFAULTS).
  timelapse: require("../modules/timelapse.js"),
  // Last on purpose: it owns no data anyone else reads, and its only side
  // effect is one outbound HTTPS GET that must never delay a registration
  // above it.
  updates: require("../modules/updates.js"),
  // v2.21: reverse-proxies each printer's own Klipper/Fluidd UI under /p/<id>/
  // so it rides the Hub's tunnel and its password gate. Registered last-ish for
  // the same reason as updates — it provides nothing, and its route is a
  // catch-all under one prefix that must not shadow anything above it.
  klipper: require("../modules/klipper.js"),
  // 2.49: hands-on printer controls from the card - the chamber light today.
  // Owns no state; every answer is read back from the printer.
  controls: require("../modules/controls.js")
};

const CAPS_PROVIDED = new Map();

const UPGRADE_HANDLERS = [];   // v2.21: see ctx.onUpgrade below

// Parse "estimated printing time (normal mode) = 1d 2h 3m" from gcode text.
// v2.28: the reading moved to parser.js (estMinutes) so modules/margin.js
// reads the same string the same way; this stays as the name callers know.
const parseEstMinutes = text => (/estimated printing time/i.test(text || "") ? require("../parser.js").estMinutes(text) : null);

// One-call file facts for modules (dispatch): colors + class + time estimate.
// Reads the same cached palette as /api/print; the estimate comes from a
// bounded read (Orca writes it in the config tail, our fixtures likewise).
// H9 (2.44): answers are cached by path + size + mtime, so the two 256 KB
// reads of a gcode on the share happen once per file version, not on every
// /api/dispatch/jobs, bundle-jobs (up to 24 files) and clear-bed. The first
// look at a new file is still synchronous (one stat, one open, two reads);
// the rule from 2.26.2 - no sync fs on the share in a handler - is met for
// every call after that.
const FILE_INFO_CACHE = new Map();
const FILE_INFO_CACHE_MAX = 500;
function fileInfoForModules(name, typeSlug) {
  const t = typeBySlug(String(typeSlug || "u1")) || typeBySlug("u1");
  const fp = safeFile(name, t);
  if (!fp || !fs.existsSync(fp)) return { exists: false };
  let st0 = null; try { st0 = fs.statSync(fp); } catch {}
  const key = st0 ? fp + "|" + st0.size + "|" + Math.round(st0.mtimeMs) : null;
  if (key && FILE_INFO_CACHE.has(key)) return FILE_INFO_CACHE.get(key);
  const pal = paletteForFile(name, t) || {};
  let est = null;
  try {
    const st = st0 || fs.statSync(fp);
    const CH = 262144;
    const fd = fs.openSync(fp, "r");
    try {
      const head = Buffer.alloc(Math.min(CH, st.size));
      fs.readSync(fd, head, 0, head.length, 0);
      est = parseEstMinutes(head.toString("utf8"));
      if (est === null && st.size > CH) {
        const tail = Buffer.alloc(CH);
        fs.readSync(fd, tail, 0, CH, st.size - CH);
        est = parseEstMinutes(tail.toString("utf8"));
      }
    } finally { fs.closeSync(fd); }
  } catch {}
  const out = { exists: true, colors: pal.colors || [], estMinutes: est,
                multi: !!(pal.isFS || (pal.usedCount || 0) > 1) };
  if (key) {
    if (FILE_INFO_CACHE.size >= FILE_INFO_CACHE_MAX) FILE_INFO_CACHE.delete(FILE_INFO_CACHE.keys().next().value);
    FILE_INFO_CACHE.set(key, out);
  }
  return out;
}


const MODULE_CTX = Object.freeze({
  app, express, hublog,
  baseDir: BASE_DIR, assetDir: ASSET_DIR,
  // v2.18: modules/updates.js compares this against the release manifest. A
  // plain value, not a getter — VERSION is a build-time constant.
  version: VERSION,
  detectCaps: (idx) => detectCaps(idx),
  fileInfo: (name, typeSlug) => fileInfoForModules(name, typeSlug),
  // S4 (2.44): push a named event to every open /api/events stream.
  sseEmit: (name, obj) => { if (typeof hub.sseEmit === "function") hub.sseEmit(name, obj); },
  // v2.12: slicing writes produced gcode into a type's folder; fileInfo only
  // reads. Live lookup, same reassignment-safety rules as the getters below.
  gcodeFolderFor: (slug) => typeFolder(typeBySlug(String(slug || "u1")) || typeBySlug("u1")),
  // v2.23 PERF: { size, mtime } for a library file from the library's own
  // snapshot - no stat against the share. `null` when the snapshot exists and
  // does not contain the file (deleted, or arrived since the last refresh);
  // `undefined` when there is no snapshot yet (boot), so a caller can tell
  // "missing" from "don't know yet". Callers needing certainty stat.
  fileStat: (name, slug) => {
    const t = typeBySlug(String(slug || "u1")) || typeBySlug("u1");
    const snap = t && hub.librarySnapshot ? hub.librarySnapshot(t) : null;
    if (!snap) return undefined;
    const f = snap.files.find(x => x.name === path.basename(String(name || "")));
    return f ? { size: f.size, mtime: f.mtime } : null;
  },
  // v2.12: modules may own a slice of config.json (slicing does — its slicer
  // block is UI-editable). They mutate ctx.cfg.<their key> and persist here.
  // H15 (2.45): returns false when the write failed; saveConfigError() is
  // the sentence to answer with. A settings route must not say "ok" after a
  // false.
  saveConfig: () => saveConfigFile(),
  saveConfigError: () => hub.saveConfigError(),
  loadout: (idx) => loadoutSnapshot(idx),
  spoolShelf: () => readSpools(BASE_DIR).spools,
  fleet: () => fleetSnapshot(),
  // 2.49: re-read named status objects from one printer now, so the fleet
  // shows what a module just changed without waiting for the reconcile.
  requery: (idx, objects) => (typeof hub.fleetRequery === "function" ? hub.fleetRequery(idx, objects) : Promise.resolve(false)),
  // v2.24: fleet edges. ctx.events.on("print.done", ev => …) — see core/events.js
  // for the event names and payloads. Listeners run inside the poller; keep
  // them quick and never let them throw.
  get events() { return hub.events; },
  get cfg() { return hub.CFG; },
  get printers() { return hub.PRINTERS; },
  get types() { return hub.TYPES; },
  get features() { return hub.FEATURES; },
  provide: (key, fn) => CAPS_PROVIDED.set(key, fn),
  use: key => CAPS_PROVIDED.get(key),
  // v2.21, for modules that proxy a WebSocket (klipper). A handler returns
  // true if it took the socket; the first taker wins and anything nobody
  // claims is closed rather than left hanging. Registered into a list because
  // modules load BEFORE app.listen() — there is no server object yet.
  onUpgrade: fn => UPGRADE_HANDLERS.push(fn),
  // The same predicate the Express gate uses. An upgrade never reaches
  // middleware, so a proxying module has to ask.
  isAuthed: req => AUTH.isAuthed(req),
  proxyPrefix: PRINTER_PROXY_PREFIX
});

for (const [name, mod] of Object.entries(MODULE_TABLE)) {
  if (hub.FEATURES[name] === false) { hublog("info", "module '" + name + "' disabled by profile/config"); continue; }
  try { mod.register(MODULE_CTX); hublog("info", "module '" + name + "' registered"); }
  catch (e) { hublog("error", "module '" + name + "' failed to register: " + e.message); }
}

for (const { name, fn } of INPLACE_MODULES) {
  if (hub.FEATURES[name] === false) { hublog("info", "module '" + name + "' (in-place) disabled by profile/config"); continue; }
  try { fn(); hublog("info", "module '" + name + "' (in-place) registered"); }
  catch (e) { hublog("error", "module '" + name + "' failed to register: " + e.message); }
}

Object.assign(hub, { CAPS_PROVIDED, UPGRADE_HANDLERS });
};
