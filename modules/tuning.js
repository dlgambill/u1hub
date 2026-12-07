// modules/tuning.js - "Open in Orca with these settings" (v2.42).
//
// The 3MF settings suggester (advisor.js) answers with a table of Orca keys
// and values. This turns that table into a 3MF Orca opens with those values
// already set, WITHOUT touching the original: the route (models.js) writes
// the result to a scratch copy and opens that.
//
// The guardrail is the point of this file. An AI answer never writes a key
// that is not listed below, and every value is checked against the type and
// range a person would accept for a U1 before it goes in. Anything that fails
// is reported as "not applied" with the reason - never guessed, never
// clamped into something the model did not say.
//
// Process keys are one value for the whole project. Filament keys are one
// value per slot; a single suggested temperature is only written when every
// slot holds the same material, because one number for a PLA + PETG project
// would be wrong for one of them.
//
// Orca shows a project's own values as "modified" through
// different_settings_to_system: [process, filament 1..4, printer], each a
// ";"-joined key list. Every applied key is added there, so the changes show
// up in Orca as edits you can see and revert one by one.
//
// Pure: bytes in, bytes and a report out.
"use strict";

const { zipRead, zipWrite, zipEntryContent, makeEntry } = require("./slicing.js");

const PS = "Metadata/project_settings.config";
const SLOTS = 4;

const num = (lo, hi, { int = false, unit = "" } = {}) => ({ kind: "num", lo, hi, int, unit });
const pct = (lo, hi) => ({ kind: "pct", lo, hi });
const bool = () => ({ kind: "bool" });
const oneOf = (...vals) => ({ kind: "enum", vals });

// key -> rule. "filament: true" = a per-slot array.
const TUNE = {
  layer_height:               num(0.04, 0.32),
  initial_layer_print_height: num(0.08, 0.4),
  wall_loops:                 num(1, 10, { int: true }),
  top_shell_layers:           num(0, 20, { int: true }),
  bottom_shell_layers:        num(0, 20, { int: true }),
  sparse_infill_density:      pct(0, 100),
  sparse_infill_pattern:      oneOf("grid", "gyroid", "cubic", "triangles", "tri-hexagon", "honeycomb", "adaptivecubic", "lightning", "line", "zig-zag", "crosshatch", "supportcubic", "alignedrectilinear", "3dhoneycomb", "hilbertcurve", "archimedeanchords", "octagramspiral", "concentric"),
  enable_support:             bool(),
  support_type:               oneOf("normal(auto)", "tree(auto)", "normal(manual)", "tree(manual)"),
  support_threshold_angle:    num(0, 90, { int: true }),
  support_on_build_plate_only: bool(),
  brim_type:                  oneOf("auto_brim", "brim_ears", "outer_only", "inner_only", "outer_and_inner", "no_brim"),
  brim_width:                 num(0, 20),
  brim_object_gap:            num(0, 2),                   // 2.47.8: shop rule (brim gap)
  skirt_loops:                num(0, 10, { int: true }),
  enable_prime_tower:         bool(),
  prime_volume:               num(0, 150),                 // 2.47.5: shop rule (mm3 per tool change)
  wipe_tower_extra_rib_length: num(0, 50),                 // 2.47.5: shop rule (rib walls)
  prime_tower_brim_width:     num(0, 20),                  // 2.47.5: shop rule
  seam_position:              oneOf("nearest", "aligned", "back", "random"),
  ironing_type:               oneOf("no ironing", "top", "topmost", "solid"),
  only_one_wall_top:          bool(),
  detect_thin_wall:           bool(),
  elefant_foot_compensation:  num(0, 1),
  outer_wall_speed:           num(10, 500),
  inner_wall_speed:           num(10, 600),
  sparse_infill_speed:        num(10, 600),
  initial_layer_speed:        num(5, 200),
  nozzle_temperature:               Object.assign(num(170, 320, { int: true }), { filament: true }),
  nozzle_temperature_initial_layer: Object.assign(num(170, 320, { int: true }), { filament: true }),
  hot_plate_temp:             Object.assign(num(0, 120, { int: true }), { filament: true }),
  textured_plate_temp:        Object.assign(num(0, 120, { int: true }), { filament: true }),
  cool_plate_temp:            Object.assign(num(0, 120, { int: true }), { filament: true }),
  fan_min_speed:              Object.assign(num(0, 100, { int: true }), { filament: true }),
  fan_max_speed:              Object.assign(num(0, 100, { int: true }), { filament: true }),
  slow_down_layer_time:       Object.assign(num(0, 60, { int: true }), { filament: true }),
  // 2.47.12: shop rule - the temperature a parked head holds while another
  // prints (Orca: 0 = cool by standby_temperature_delta instead)
  idle_temperature:           Object.assign(num(0, 300, { int: true }), { filament: true }),
  // 2.47.13: shop rule - how finely curves are cut into moves. Orca's 0.012 mm
  // default turns smooth flexi models into thousands of tiny moves, and on
  // 2026-11-20 two U1s shut down (Timer too close) on the same such file with
  // the host CPU pegged and its chip slowing itself down at ~80 C.
  resolution:                 num(0.005, 0.1),
  // 2.47.13: arcs are split back into short segments by Klipper on the printer
  enable_arc_fitting:         bool(),
  // 2.48.1: shop rules for supports that come off clean (Danny, 2026-11-27:
  // supports on the Grumpy Possum were hard to remove and scarred the part).
  support_interface_spacing:  num(0, 5),
  tree_support_branch_distance_organic: num(0.5, 10),
  // 2.52.7: gap between the top of a support and the part above it (Danny,
  // 2026-12-06: house rule 0.25 mm so supports come off cleaner).
  support_top_z_distance:     num(0, 1),
  support_material_interface_fan_speed: Object.assign(num(-1, 100, { int: true }), { filament: true })
};

// Words people (and models) use for on/off.
const ON = /^(1|true|yes|on|enabled?|everywhere)$/i, OFF = /^(0|false|no|off|disabled?|none)$/i;
// Labels for enum values, so "Tree (auto)" or "Outer brim only" still land.
const ENUM_ALIAS = {
  support_type: { "tree": "tree(auto)", "tree auto": "tree(auto)", "normal": "normal(auto)", "normal auto": "normal(auto)", "tree manual": "tree(manual)", "normal manual": "normal(manual)" },
  brim_type: { "auto": "auto_brim", "mouse ears": "brim_ears", "ears": "brim_ears", "brim ears": "brim_ears", "outer brim only": "outer_only", "outer": "outer_only", "outer only": "outer_only", "inner only": "inner_only", "inner brim only": "inner_only", "outer and inner": "outer_and_inner", "no brim": "no_brim", "none": "no_brim", "off": "no_brim" },
  ironing_type: { "none": "no ironing", "off": "no ironing", "no": "no ironing", "top surfaces": "top", "topmost surface": "topmost", "all solid": "solid" },
  sparse_infill_pattern: { "adaptive cubic": "adaptivecubic", "rectilinear": "line", "aligned rectilinear": "alignedrectilinear", "3d honeycomb": "3dhoneycomb", "hilbert curve": "hilbertcurve", "zig zag": "zig-zag", "support cubic": "supportcubic", "tri hexagon": "tri-hexagon" }
};

// One suggested value -> the string Orca stores, or { error }.
// raw: the model's machine value (`set`) when it gave one, else the display
// value ("0.12 mm", "Tree (auto)", "220 °C").
function normalize(key, raw) {
  const rule = TUNE[key];
  if (!rule) return { error: "not a setting this button may change" };
  let s = String(raw == null ? "" : raw).trim();
  if (!s) return { error: "no value" };
  if (/;|\n/.test(s)) return { error: "more than one value" };
  if (rule.kind === "bool") {
    if (ON.test(s)) return { value: "1" };
    if (OFF.test(s)) return { value: "0" };
    return { error: "not on or off" };
  }
  if (rule.kind === "enum") {
    const low = s.toLowerCase().replace(/[_\s]+/g, " ").replace(/\s*\(\s*/g, " ").replace(/\s*\)\s*/g, " ").trim();
    const exact = rule.vals.find(v => v.toLowerCase() === s.toLowerCase());
    if (exact) return { value: exact };
    const alias = (ENUM_ALIAS[key] || {})[low];
    if (alias) return { value: alias };
    const squash = x => x.toLowerCase().replace(/[^a-z0-9]/g, "");
    const loose = rule.vals.find(v => squash(v) === squash(s));
    if (loose) return { value: loose };
    return { error: "not one of Orca's choices (" + rule.vals.slice(0, 6).join(", ") + (rule.vals.length > 6 ? ", …" : "") + ")" };
  }
  // numbers: one number, optionally followed by a unit; ranges are refused
  const m = /^(-?\d+(?:\.\d+)?)\s*(%|mm\/s|mm|°c|°|c|s|sec|seconds|layers?|loops?|walls?)?$/i.exec(s);
  if (!m) return { error: "not a single number" };
  const n = Number(m[1]);
  if (rule.kind === "pct") {
    if (m[2] && m[2] !== "%") return { error: "not a percentage" };
    if (n < rule.lo || n > rule.hi) return { error: "outside " + rule.lo + "-" + rule.hi + "%" };
    return { value: String(n) + "%" };
  }
  if (m[2] === "%") return { error: "a percentage where Orca wants a number" };
  if (rule.int && !Number.isInteger(n)) return { error: "must be a whole number" };
  if (n < rule.lo || n > rule.hi) return { error: "outside " + rule.lo + "-" + rule.hi };
  return { value: String(n) };
}

const asArr = v => Array.isArray(v) ? v.slice() : (v == null ? [] : String(v).split(";"));

// ps: parsed project_settings.config. settings: the suggester's rows
// [{ key, value, set? }]. Returns { ps (new object), applied, skipped }.
function applyTuning(ps, settings) {
  const out = JSON.parse(JSON.stringify(ps || {}));
  const applied = [], skipped = [];
  const types = asArr(out.filament_type).map(t => String(t || "").trim().toUpperCase()).filter(Boolean);
  const oneMaterial = types.length > 0 && types.every(t => t === types[0]);
  // How many filaments the project defines: Orca's own count is the length
  // of filament_settings_id; painted U1 projects carry far more than four
  // (Espeon: 24). different_settings_to_system is [process, one per
  // filament, printer], so its length follows that count - a fixed 4-slot
  // list would file the printer's entry under filament 5.
  const nFil = Math.max(asArr(out.filament_settings_id).length, types.length, 1);
  let diff = asArr(out.different_settings_to_system);
  if (!diff.length) diff = Array(nFil + 2).fill("");
  const filIdx = []; for (let i = 1; i < diff.length - 1; i++) filIdx.push(i);
  const addDiff = (i, k) => { const set = new Set(String(diff[i] || "").split(";").filter(Boolean)); set.add(k); diff[i] = [...set].sort().join(";"); };
  const seen = new Set();
  for (const row of Array.isArray(settings) ? settings : []) {
    const key = String((row && row.key) || "").trim();
    if (!key) continue;
    const shown = row.value != null ? String(row.value) : "";
    if (seen.has(key)) { skipped.push({ key, value: shown, reason: "suggested twice; the first one was used" }); continue; }
    seen.add(key);
    const raw = row.set != null && String(row.set).trim() !== "" ? row.set : row.value;
    const n = normalize(key, raw);
    if (n.error) { skipped.push({ key, value: shown, reason: n.error }); continue; }
    const rule = TUNE[key];
    // 2.47: a value the file already has is not a change - it used to be
    // written anyway and counted ("support angle 30 -> 30"), so the card
    // overstated what was tuned and Orca marked untouched settings as edited.
    const curVals = asArr(out[key]).map(v => String(v));
    if (curVals.length && curVals.every(v => v === n.value) && !(row.allSlots && curVals.length < nFil)) { skipped.push({ key, value: shown, reason: "already " + n.value + " in the file" }); continue; }
    if (rule.filament) {
      // 2.47.12: a house row marked allSlots (the idle temperature) is one
      // number for every head whatever it holds, so mixed materials do not
      // stop it, and it covers every filament the project defines.
      const all = !!(row && row.allSlots);
      if (!oneMaterial && !all) { skipped.push({ key, value: shown, reason: "the slots hold different materials; set it per filament in Orca" }); continue; }
      const cur = asArr(out[key]);
      // Same length the project already has: Orca reads these per filament,
      // and a list longer than its siblings is not something it writes itself.
      const slots = all ? Math.max(cur.length, nFil) : (cur.length || nFil);
      const before = cur.length ? cur.join(";") : null;
      out[key] = Array(slots).fill(n.value);
      filIdx.forEach(i => addDiff(i, key));
      applied.push({ key, from: before, to: n.value });
    } else {
      const before = out[key] == null ? null : String(out[key]);
      out[key] = n.value;
      addDiff(0, key);
      applied.push({ key, from: before, to: n.value });
    }
  }
  if (applied.length) out.different_settings_to_system = diff;
  return { ps: out, applied, skipped };
}

// ---- 2.47: house rules ------------------------------------------------------
// Danny's shop defaults, enforced HERE so the AI decides only inside them.
// The prompt states them too (advisor.js MODEL_SYSTEM), but a prompt is a
// suggestion: on 2026-10-25 the 3DGOB Meerkat and the IXPatch Charizard both
// came back with supports turned on, though their designers print them
// without any (and painted none). The rules:
//   - infill is 12% gyroid, unless the AI calls the part structural and says
//     why; then its density stands (never under 12%), still as gyroid;
//   - on a flexi / articulated model, support settings stay
//     exactly as the designer set them - tree supports grow into the joint
//     gaps and fuse them;
//   - supports the designer painted are never switched off (and when the
//     paint could not be counted, supports are not switched off either);
//   - layers never below 0.16 mm (Danny prints 95% of his jobs at 0.16).
// 2.47.1: the numbers are settings now (models.house in config.json, from the
// Folder panel), because the Hub ships to other farms: HOUSE below is only the
// default. A blank infill turns the infill rule off (the AI's infill stands);
// a blank minimum layer turns the floor off. The flexi designer list starts
// EMPTY for everyone - each farm builds its own (models.flexiDesigners);
// a model named Flexi or Articulated is still a flexi.
// 2.47.5: the prime tower rules (prime volume mm3, rib length mm, tower brim
// mm) are OFF by default - a farm turns them on with its own numbers.
// 2.47.8: brimGap - when a part has a brim it is outer only, this far from the
// part (Danny, 2026-11-09: "when a brim is used, it is outside only and always
// a 0.2mm gap"). OFF by default like the prime tower rules.
// 2.47.10: every rule starts OFF, infill, pattern and minimum layer included.
// A new farm's files are tuned on the AI's word and the file's own values
// until the farm sets its rules in Settings > House rules. The infill pattern
// is its own rule now (it used to ride along with the infill rule).
// 2.47.12: primeTower ("0" forces the tower off, "1" on) and idleTemp (the
// temperature parked heads hold, written for every filament) - both OFF by
// default. Danny, 2026-11-19: tower off and idle 220, same as printing, so a
// parked head never cools down and reheats.
const HOUSE = { infill: null, infillPct: null, pattern: null, minLayer: null, primeVolume: null, ribLength: null, towerBrim: null, brimGap: null, primeTower: null, idleTemp: null, supports: null, force: {} };
const FLEXI_DESIGNERS = [];
const PATTERNS = TUNE.sparse_infill_pattern.vals;

// 2.47.10: house rules that force one TUNE value on every tuned file
// (models.house.force in config.json: { orcaKey: value }, blank = off).
// Only keys TUNE already writes and validates, and only ones that are safe
// across every file. Left out on purpose: the per-filament keys (temperatures,
// fans, slow-down time - they depend on the material, and applyTuning will not
// write one value over mixed materials anyway), enable_prime_tower (forcing it
// off ruins a multicolor print, forcing it on wastes filament on one color),
// and the keys that already have their own rule (infill density and pattern,
// prime volume, rib length, tower brim, brim gap). 2.47.12: enable_prime_tower
// and idle_temperature got their own rules (primeTower, idleTemp) once Danny
// had printed tower-off and idle-220 files by hand; they are special rules,
// not forced ones, because the idle temperature must cover every filament.
// The special cases still hold: on a flexi the support rules are not applied,
// and supports the designer painted are never switched off.
const HOUSE_FORCE = [
  { key: "layer_height", group: "Quality", label: "Layer height", unit: "mm", explain: "Every tuned file prints at this layer height." },
  { key: "initial_layer_print_height", group: "Quality", label: "First layer height", unit: "mm", explain: "Sets how thick the first layer on the bed is." },
  { key: "seam_position", group: "Quality", label: "Seam position", explain: "Where each layer starts and ends on the outside wall.", names: { nearest: "Nearest", aligned: "Aligned", back: "Back", random: "Random" } },
  { key: "ironing_type", group: "Quality", label: "Ironing", explain: "Smooths top surfaces with an extra pass of the hot nozzle.", names: { "no ironing": "No ironing", top: "Top surfaces", topmost: "Topmost surface only", solid: "All solid layers" } },
  { key: "resolution", group: "Quality", label: "Resolution", unit: "mm", explain: "How finely curves are cut into moves. A little coarser (0.02-0.03) keeps very detailed models from overloading the printer's computer." },
  { key: "enable_arc_fitting", group: "Quality", label: "Arc fitting", explain: "Writes curves as arcs. The printer splits them back into short moves, so off is usually lighter on the printer." },
  { key: "only_one_wall_top", group: "Quality", label: "One wall on top surfaces", explain: "Top surfaces get a single wall, which looks cleaner on flat tops." },
  { key: "wall_loops", group: "Walls & infill", label: "Walls", unit: "loops", explain: "How many wall loops every part gets." },
  { key: "top_shell_layers", group: "Walls & infill", label: "Top layers", unit: "layers", explain: "How many solid layers close off the top of a part." },
  { key: "bottom_shell_layers", group: "Walls & infill", label: "Bottom layers", unit: "layers", explain: "How many solid layers make the bottom of a part." },
  { key: "detect_thin_wall", group: "Walls & infill", label: "Detect thin walls", explain: "Walls too thin for two lines print as one line instead of being skipped." },
  { key: "enable_support", group: "Supports", label: "Supports", explain: "Turns supports on or off. Flexi models and painted supports are left as the designer set them." },
  { key: "support_type", group: "Supports", label: "Support type", explain: "Tree or normal supports, placed automatically or only where painted.", names: { "normal(auto)": "Normal (auto)", "tree(auto)": "Tree (auto)", "normal(manual)": "Normal (painted only)", "tree(manual)": "Tree (painted only)" } },
  { key: "support_threshold_angle", group: "Supports", label: "Support angle", unit: "°", explain: "Overhangs steeper than this angle get support." },
  { key: "support_on_build_plate_only", group: "Supports", label: "Supports from the bed only", explain: "Supports only grow up from the bed, never from the part itself." },
  { key: "support_material_interface_fan_speed", group: "Supports", label: "Support interface fan", unit: "%", allSlots: true, explain: "Fan speed while the layers touching the part are printed. 100 cools them fast so supports come off clean. -1 uses the normal fan." },
  { key: "tree_support_branch_distance_organic", group: "Supports", label: "Tree branch spacing", unit: "mm", explain: "How far apart organic tree tips touch the part. Wider leaves fewer, smaller marks." },
  { key: "support_top_z_distance", group: "Supports", label: "Support top gap", unit: "mm", explain: "Air gap between the top of a support and the part resting on it. Bigger comes off easier but leaves a rougher underside." },
  { key: "support_interface_spacing", group: "Supports", label: "Interface spacing", unit: "mm", explain: "Gap between the lines of the layer that touches the part. Wider is easier to remove, too wide lets overhangs sag." },
  { key: "brim_type", group: "Brim & adhesion", label: "Brim type", explain: "The brim every file gets. With a brim gap set, only Outer only or No brim fit.", names: { auto_brim: "Auto", brim_ears: "Mouse ears", outer_only: "Outer only", inner_only: "Inner only", outer_and_inner: "Outer and inner", no_brim: "No brim" } },
  { key: "brim_width", group: "Brim & adhesion", label: "Brim width", unit: "mm", explain: "How far a brim reaches out from the part." },
  { key: "skirt_loops", group: "Brim & adhesion", label: "Skirt loops", unit: "loops", explain: "How many outline loops are drawn around the parts before they print." },
  { key: "elefant_foot_compensation", group: "Brim & adhesion", label: "Elephant foot compensation", unit: "mm", explain: "Pulls the first layer in a little so the bottom edge does not bulge." },
  { key: "outer_wall_speed", group: "Speed", label: "Outer wall speed", unit: "mm/s", explain: "How fast the outside wall, the one people see, is printed." },
  { key: "inner_wall_speed", group: "Speed", label: "Inner wall speed", unit: "mm/s", explain: "How fast the hidden inner walls are printed." },
  { key: "sparse_infill_speed", group: "Speed", label: "Infill speed", unit: "mm/s", explain: "How fast the infill inside the part is printed." },
  { key: "initial_layer_speed", group: "Speed", label: "First layer speed", unit: "mm/s", explain: "How fast the whole first layer is printed." }
];
const FORCE_BY_KEY = Object.fromEntries(HOUSE_FORCE.map(r => [r.key, r]));
// What the Settings card needs to draw and check each forced rule: the TUNE
// rule (kind, range, choices) next to its words.
const houseForceMeta = () => HOUSE_FORCE.map(r => { const t = TUNE[r.key]; return { ...r, kind: t.kind, lo: t.lo, hi: t.hi, int: !!t.int, vals: t.vals || null }; });
// The rules no tuned file can follow at once. h is houseConf's answer;
// returns the reason, or null when the rules fit together.
function houseConflict(R) {
  const F = (R && R.force) || {};
  if (F.layer_height != null && R.minLayer != null && Number(F.layer_height) < R.minLayer)
    return "The layer height rule (" + F.layer_height + " mm) is under the minimum layer height (" + R.minLayer + " mm)";
  if (F.brim_type != null && R.brimGap != null && !["outer_only", "no_brim"].includes(F.brim_type))
    return "With a brim gap set, a brim is always outer only, so the brim type rule can only be Outer only or No brim";
  if (F.enable_support != null && R.supports === "ai")
    return "The Supports rule (Follow the AI) and the Supports on/off rule both decide supports - set the on/off rule to not set";
  return null;
}

// config.json models -> { infillPct (null = off), infill, pattern, minLayer (null = off) }.
// Absent keys fall back to HOUSE; an explicit null or "" turns that rule off.
function houseConf(models) {
  const h = (models && typeof models === "object" && models.house && typeof models.house === "object") ? models.house : {};
  const numOrOff = (v, dflt, lo, hi) => {
    if (v === undefined) return dflt;
    if (v === null || String(v).trim() === "") return null;
    const n = Number(String(v).replace(/%$/, ""));
    return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt;
  };
  const infillPct = numOrOff(h.infill, HOUSE.infillPct, 0, 100);
  const pat = String(h.pattern == null ? "" : h.pattern).trim().toLowerCase();
  const pattern = PATTERNS.includes(pat) ? pat : HOUSE.pattern;   // 2.47.10: blank or unknown = off
  const minLayer = numOrOff(h.minLayer, HOUSE.minLayer, 0.04, 0.32);
  // 2.47.10: the forced rules, each checked against TUNE (a bad value is off)
  const force = {};
  const fh = h.force && typeof h.force === "object" ? h.force : {};
  for (const r of HOUSE_FORCE) {
    const v = fh[r.key];
    if (v == null || String(v).trim() === "") continue;
    const n = normalize(r.key, v);
    if (!n.error) force[r.key] = n.value;
  }
  // 2.47.5: out of range means off here (the default is off), not a fallback
  const offOr = (v, lo, hi) => { const n = numOrOff(v, null, lo, hi); return n; };
  const primeVolume = offOr(h.primeVolume, 1, 150), ribLength = offOr(h.ribLength, 0, 50), towerBrim = offOr(h.towerBrim, 0, 20);
  const brimGap = offOr(h.brimGap, 0, 2);   // 2.47.8
  // 2.47.12: blank, null or anything else = off
  const tw = h.primeTower == null || String(h.primeTower).trim() === "" ? null : normalize("enable_prime_tower", h.primeTower);
  const primeTower = tw && !tw.error ? tw.value : null;
  const it = h.idleTemp == null || String(h.idleTemp).trim() === "" ? null : normalize("idle_temperature", h.idleTemp);
  const idleTemp = it && !it.error ? Number(it.value) : null;
  // 2.48.3: "ai" = Supports: Follow the AI (see supportRules); blank = off
  const supports = h.supports === "ai" ? "ai" : null;
  return { infillPct, infill: infillPct == null ? null : infillPct + "%", pattern, minLayer, primeVolume, ribLength, towerBrim, brimGap, primeTower, idleTemp, supports, force };
}
// The flexi designer list from config.json models (one name per entry).
function flexiList(models) {
  const v = models && typeof models === "object" ? models.flexiDesigners : null;
  return Array.isArray(v) ? v.map(x => String(x || "").trim()).filter(Boolean) : FLEXI_DESIGNERS.slice();
}
// 2.47.1: "print-in-place" alone no longer makes a flexi (Danny, 2026-10-28):
// a print-in-place hinge or box is not a flexi, and it may need supports.
const FLEXI_RE = /\b(flexi|flexy|articulated|articulating)\b/i;
const SUPPORT_KEYS = new Set(["enable_support", "support_type", "support_threshold_angle", "support_on_build_plate_only", "support_interface_spacing", "tree_support_branch_distance_organic", "support_top_z_distance"]);

// texts: title, file name, part names; designer: the designer folder;
// designers: the shop's list of designers whose models are flexis.
function isFlexi({ texts = [], designer = "", designers = FLEXI_DESIGNERS } = {}) {
  for (const t of texts) { const m = FLEXI_RE.exec(String(t || "")); if (m) return { flexi: true, why: "\"" + m[1] + "\" in \"" + String(t).slice(0, 60) + "\"" }; }
  const d = String(designer || "").trim().toLowerCase();
  if (d && (designers || []).some(x => String(x).trim().toLowerCase() === d)) return { flexi: true, why: designer + " is on the flexi designer list" };
  return { flexi: false, why: null };
}

// The designer folder from a library rel ("U1/IXPatch/Charizard/x.3mf" -> "IXPatch").
function designerFromRel(rel) {
  const parts = String(rel || "").split(/[\\/]+/).filter(Boolean);
  if (parts.length > 1 && /^(u1|prusa-format|bambu)$/i.test(parts[0])) parts.shift();
  return parts.length > 1 ? parts[0] : "";
}

const numOf = row => { const m = /-?\d+(?:\.\d+)?/.exec(String(row.set != null && String(row.set).trim() !== "" ? row.set : row.value)); return m ? Number(m[0]) : NaN; };
const valOf = row => String(row.set != null && String(row.set).trim() !== "" ? row.set : row.value);

// ps: the project's settings; settings: the AI's rows; h: { flexi: { flexi, why },
// supportPaint: faces (null = unknown), structural: { is, why } }.
// Returns { settings (what may be written), notes [{ key, value, reason }] }.
// 2.47.5: the prime tower's size, when the farm set it (Danny, 2026-10-31:
// every file carried 45 mm3 per change, ribs 8 mm out and a 5 mm brim -
// about 50 mm across, on a printer whose parked nozzles only need their ooze
// cleared). Only for a file that has a tower; rib length only for rib walls.
const PRIME_KEYS = { prime_volume: ["primeVolume", "Prime volume (house)", "prime tower: "], wipe_tower_extra_rib_length: ["ribLength", "Prime tower rib length (house)", "prime tower: "], prime_tower_brim_width: ["towerBrim", "Prime tower brim (house)", "prime tower: "] };
function primeRules(ps, R, res) {
  const on = Object.keys(PRIME_KEYS).filter(k => R[PRIME_KEYS[k][0]] != null);
  if (!on.length) return res;
  const settings = [];
  for (const row of res.settings) {
    if (on.includes(row.key)) { res.notes.push({ key: row.key, value: row.value != null ? String(row.value) : "", reason: "house rule: the prime tower is the shop's (" + R[PRIME_KEYS[row.key][0]] + ")" }); continue; }
    settings.push(row);
  }
  const aiTower = settings.find(x => x.key === "enable_prime_tower");
  const tower = aiTower ? ON.test(valOf(aiTower).trim()) : String((ps || {}).enable_prime_tower) === "1";
  if (tower) {
    const rib = (ps || {}).wipe_tower_wall_type == null || String(ps.wipe_tower_wall_type) === "rib";
    for (const k of on) {
      if (k === "wipe_tower_extra_rib_length" && !rib) continue;
      const v = String(R[PRIME_KEYS[k][0]]);
      settings.push({ key: k, label: PRIME_KEYS[k][1], value: v, set: v, why: "house prime tower" });
    }
  }
  return { settings, notes: res.notes };
}
function houseRules(ps, settings, h) {
  const R = (h && h.rules) || HOUSE;
  return flexiOffRules(h, supportRules(ps, R, h || {}, idleRules(R, brimRules(ps, R, primeRules(ps, R, towerRules(R, forceRules(ps, R, h || {}, houseRulesCore(ps, settings, h))))))));
}
// 2.48.3: Supports: Follow the AI (Danny, 2026-11-27: "do not apply supports
// to flexis or files marked flexi. If the AI determines supports are needed
// and the file has supports on it, use them. Otherwise, turn them on."; and
// when the AI says none are needed, follow it).
//   flexi (name, designer list, or the Deck's box) -> supports off, painted too
//   AI says on, file has supports -> the file's own support settings
//   AI says on, file has none     -> on, with the AI's settings
//   AI says off                   -> off, unless the designer painted supports
//   AI says nothing               -> the file's own setting
// House forced support rules (bed only, interface fan, spacing) still apply.
function supportRules(ps, R, h, res) {
  if (R.supports !== "ai") return res;
  if (h.flexi && h.flexi.flexi) {
    const settings = res.settings.filter(r => r.key !== "enable_support");
    settings.push({ key: "enable_support", label: "Supports (flexi)", value: "off", set: "0", why: "flexi - no supports (" + (h.flexi.why || "flexi") + ")" });
    return { settings, notes: res.notes };
  }
  const ai = res.settings.find(r => r.key === "enable_support");
  if (!ai || !ON.test(valOf(ai).trim()) || String((ps || {}).enable_support) !== "1") return res;
  const settings = [];
  for (const r of res.settings) {
    if (SUPPORT_KEYS.has(r.key) && r.key !== "enable_support" && r.why !== "house rule") { res.notes.push({ key: r.key, value: r.value != null ? String(r.value) : "", reason: "house rule: the file already has supports, so its own support settings are used" }); continue; }
    settings.push(r);
  }
  return { settings, notes: res.notes };
}
// 2.48.2: a model marked "Flexi - no supports" in the Deck prints with
// supports off (Danny, 2026-11-27). The other flexi checks (designer list,
// Flexi in the name) still keep the designer's support settings; this one is
// an explicit choice per model, so it also turns off supports the designer
// painted. The support rows were already held back as flexi above.
function flexiOffRules(h, res) {
  if (!(h && h.flexi && h.flexi.noSupports)) return res;
  const settings = res.settings.filter(r => r.key !== "enable_support");
  settings.push({ key: "enable_support", label: "Supports (flexi)", value: "off", set: "0", why: "marked flexi in the Deck" });
  return { settings, notes: res.notes };
}
// 2.47.12: the prime tower itself, when the shop set it. Replaces the AI's
// enable_prime_tower row and runs before primeRules, so with the tower off
// the prime volume, rib length and tower brim rules have no tower to act on.
// Off means the first lines after each swap and a parked nozzle's ooze land
// on the part - the shop's tradeoff for the filament and time saved.
function towerRules(R, res) {
  if (R.primeTower == null) return res;
  const settings = [];
  for (const row of res.settings) {
    if (row.key === "enable_prime_tower") { res.notes.push({ key: row.key, value: row.value != null ? String(row.value) : "", reason: "house rule: the prime tower is always " + (R.primeTower === "1" ? "on" : "off") }); continue; }
    settings.push(row);
  }
  settings.push({ key: "enable_prime_tower", label: "Prime tower (house)", value: R.primeTower === "1" ? "On" : "Off", set: R.primeTower, why: "house rule" });
  return { settings, notes: res.notes };
}
// 2.47.12: the idle temperature parked heads hold, one number for every
// filament the project defines (allSlots: applyTuning writes it over mixed
// materials too and lists it as changed for every filament).
function idleRules(R, res) {
  if (R.idleTemp == null) return res;
  const settings = [];
  for (const row of res.settings) {
    if (row.key === "idle_temperature") { res.notes.push({ key: row.key, value: row.value != null ? String(row.value) : "", reason: "house rule: parked heads hold " + R.idleTemp + " °C" }); continue; }
    settings.push(row);
  }
  settings.push({ key: "idle_temperature", label: "Idle temperature (house)", value: R.idleTemp + " °C", set: String(R.idleTemp), why: "house rule", allSlots: true });
  return { settings, notes: res.notes };
}
// 2.47.10: the forced rules (Settings > House rules). Each one replaces the
// AI's row for that key, with the reason on the card, and is written to every
// tuned file. Runs after houseRulesCore, so a forced brim type still meets the
// brim rule after it, and before primeRules, so the tower rules see the result.
// Never on a flexi's supports, never turning painted supports off, never under
// the minimum layer (the route refuses that pair; this is the second lock).
function forceRules(ps, R, h, res) {
  const F = R.force || {};
  const keys = Object.keys(F).filter(k => FORCE_BY_KEY[k]);
  if (!keys.length) return res;
  const flexi = h.flexi && h.flexi.flexi;
  const designerSupports = String((ps || {}).enable_support) === "1";
  const painted = h.supportPaint == null || h.supportPaint > 0;
  const held = [];
  for (const k of keys) {
    let why = null;
    if (k === "enable_support" && R.supports === "ai") why = "supports follow the AI (Supports rule)";
    else if (flexi && SUPPORT_KEYS.has(k)) why = "flexi - supports stay as the designer set them (" + (h.flexi.why || "flexi") + ")";
    else if (k === "enable_support" && F[k] === "0" && designerSupports && painted) why = h.supportPaint ? "the designer painted supports on " + h.supportPaint + " faces; they stay on" : "supports stay on - the painted supports could not be counted";
    else if (k === "layer_height" && R.minLayer != null && Number(F[k]) < R.minLayer) why = "layers never below " + R.minLayer + " mm";
    if (why) { res.notes.push({ key: k, value: F[k], reason: "house rule: " + why }); continue; }
    held.push(k);
  }
  const settings = [];
  for (const row of res.settings) {
    if (held.includes(row.key)) { res.notes.push({ key: row.key, value: row.value != null ? String(row.value) : "", reason: "house rule: the shop sets this (" + F[row.key] + ")" }); continue; }
    settings.push(row);
  }
  // 2.48.1: a per-filament forced rule (the interface fan) is one value for
  // every head whatever it holds, like the idle temperature.
  for (const k of held) settings.push(Object.assign({ key: k, label: FORCE_BY_KEY[k].label + " (house)", value: F[k], set: F[k], why: "house rule" }, FORCE_BY_KEY[k].allSlots ? { allSlots: true } : {}));
  return { settings, notes: res.notes };
}
// 2.47.8: a part brim, when there is one, is outer only with the shop's gap.
// "Is there one" is the AI's brim_type when it set one, else the file's; no
// brim stays no brim (the AI still decides whether a part needs a brim and
// how wide). Any other type - auto, mouse ears, inner, both - becomes outer
// only, with the reason when the AI asked for something else. The AI's own
// gap is replaced by the shop's.
function brimRules(ps, R, res) {
  if (R.brimGap == null) return res;
  const settings = [];
  let aiType = null;
  for (const row of res.settings) {
    if (row.key === "brim_object_gap") { res.notes.push({ key: row.key, value: row.value != null ? String(row.value) : "", reason: "house rule: the brim gap is the shop's (" + R.brimGap + " mm)" }); continue; }
    if (row.key === "brim_type") { if (!aiType) aiType = row; continue; }
    settings.push(row);
  }
  const aiNorm = aiType ? (normalize("brim_type", valOf(aiType)).value || valOf(aiType).trim()) : null;
  const type = aiType ? aiNorm : String((ps || {}).brim_type == null ? "auto_brim" : ps.brim_type);   // Orca's own default is auto
  if (type === "no_brim") {
    if (aiType) settings.push(aiType);
    return { settings, notes: res.notes };
  }
  if (aiType && aiNorm !== "outer_only") res.notes.push({ key: "brim_type", value: aiType.value != null ? String(aiType.value) : "", reason: "house rule: a brim is outer only" });
  settings.push({ key: "brim_type", label: "Brim type (house)", value: "outer_only", set: "outer_only", why: aiType && aiNorm === "outer_only" && aiType.why ? aiType.why : "house brim: outer only" });
  settings.push({ key: "brim_object_gap", label: "Brim gap (house)", value: R.brimGap + " mm", set: String(R.brimGap), why: "house brim gap" });
  return { settings, notes: res.notes };
}
function houseRulesCore(ps, settings, h) {
  h = h || {};
  const R = h.rules || HOUSE;                       // 2.47.1: the farm's own numbers
  const flexi = h.flexi && h.flexi.flexi;
  const structural = !!(h.structural && h.structural.is);
  const designerSupports = String((ps || {}).enable_support) === "1";
  const out = [], notes = [];
  const note = (row, reason) => notes.push({ key: row.key, value: row.value != null ? String(row.value) : "", reason: "house rule: " + reason });
  let density = null, pattern = null;
  for (const row of Array.isArray(settings) ? settings : []) {
    const key = String((row && row.key) || "").trim();
    if (SUPPORT_KEYS.has(key)) {
      if (flexi) { note(row, "flexi - supports stay as the designer set them (" + (h.flexi.why || "flexi") + ")"); continue; }
      if (key === "enable_support" && designerSupports && !ON.test(valOf(row).trim()) && (h.supportPaint == null || h.supportPaint > 0)) {
        note(row, h.supportPaint ? "the designer painted supports on " + h.supportPaint + " faces; they stay on" : "supports stay on - the painted supports could not be counted");
        continue;
      }
    }
    if (key === "layer_height" && R.minLayer != null && numOf(row) < R.minLayer) { note(row, "layers never below " + R.minLayer + " mm"); continue; }
    // 2.47.10: infill density and pattern are separate rules (either may be
    // off); with both on, the notes read as they always have.
    const infillWhy = () => "infill is " + R.infill + (R.pattern != null ? " " + R.pattern : "") + " unless the part is structural";
    if (key === "sparse_infill_density" && R.infillPct != null) {
      if (!structural) { note(row, infillWhy()); continue; }
      density = row; continue;
    }
    if (key === "sparse_infill_pattern" && R.pattern != null) {
      if (R.infillPct != null && !structural) { note(row, infillWhy()); continue; }
      pattern = row; continue;
    }
    out.push(row);
  }
  // Infill last, so it reads as the house setting it is.
  if (R.infillPct != null) {   // off: the AI's infill stands
    let d = R.infill;
    if (structural && density) {
      const n = numOf(density);
      if (n >= R.infillPct) d = n + "%";
      else note(density, "structural infill is never under the house " + R.infill);
    }
    out.push({ key: "sparse_infill_density", label: structural ? "Infill (structural)" : "Infill (house)", value: d, set: d, why: structural ? (h.structural.why || "structural part") : "house default" });
  }
  if (R.pattern != null) {     // off: the AI's pattern stands
    if (pattern && valOf(pattern).toLowerCase() !== R.pattern) note(pattern, "infill pattern is " + R.pattern);
    out.push({ key: "sparse_infill_pattern", label: "Infill pattern (house)", value: R.pattern, set: R.pattern, why: "house default" });
  }
  return { settings: out, notes };
}

// The whole 3MF: every entry kept byte for byte except the settings file.
// house (2.47): when given, the house rules run first and their notes lead
// the skipped list.
function tuneBuffer(buf, settings, house) {
  const entries = zipRead(buf);
  const e = entries.find(x => x.name === PS);
  if (!e) throw new Error("not a project 3MF (no project_settings.config)");
  let ps;
  try { ps = JSON.parse(zipEntryContent(e).toString("utf8")); }
  catch { throw new Error("project_settings.config is not valid JSON"); }
  const hr = house ? houseRules(ps, settings, house) : { settings, notes: [] };
  const r = applyTuning(ps, hr.settings);
  const out = entries.map(x => x.name === PS ? makeEntry(PS, Buffer.from(JSON.stringify(r.ps, null, 4), "utf8")) : x);
  return { buffer: zipWrite(out), applied: r.applied, skipped: hr.notes.concat(r.skipped), printer: String(ps.printer_model || "") };
}

module.exports = { TUNE, normalize, applyTuning, tuneBuffer, HOUSE, HOUSE_FORCE, houseForceMeta, houseConflict, FLEXI_DESIGNERS, isFlexi, designerFromRel, houseRules, houseConf, flexiList };
