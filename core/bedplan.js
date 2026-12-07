// core/bedplan.js - a different build plate at print time (2.51).
//
// THE FACT THIS RESTS ON (read from a U1 and from a real file, 2026-11-28)
// The U1's firmware has no build plate setting. The plate lives in the sliced
// gcode: the start gcode heats the bed with plain  M140 S65 / M190 S65, and
// the slicer's config block at the end of the file carries, for every plate
// type, the bed temperature each filament wants on it:
//   ; curr_bed_type = Textured PEI Plate
//   ; textured_plate_temp = 65,65,65,65          (first layer: ..._initial_layer)
//   ; cool_plate_temp = 60,60,60,60   ; supertack_plate_temp = 35,35,35,35  ...
// So "print this on another plate" is: take that plate's temperatures FROM
// THE FILE ITSELF and put them where the file heats the bed. Nothing is
// re-sliced and the file in the library is never changed - the temperatures
// are rewritten in the copy as it streams to the printer.
//
// Three pure pieces, no hub state:
//   bedPlan(head, tail)      what the file was sliced for, and what each plate
//                            in its config block would use instead
//   BedRewriter / rewriteStream(bed)   the byte-exact line rewrite
//   planRewrite(file, bed)   a first pass that counts what the rewrite will
//                            produce (the upload needs the length up front)
//
// THE REWRITE RULE
//   * M140 / M190 with S above 0 before the second layer -> bed.initial
//   * M140 / M190 with S above 0 from the second layer on -> bed.other
//   * S0 (bed off at the end) is never touched
//   * if the two differ and the file would not change temperature at layer 2,
//     one  M140 S<other>  is added right after the second ;LAYER_CHANGE
//   * the slicer's note  ; first_layer_bed_temperature = N  gets bed.initial
//     too (2.52.2). The printer's file info, and so its touchscreen, read the
//     bed temperature from that note, not from the M190 - seen on U6, which
//     showed 65 for a copy that heats to 35.
// Every other byte of the file passes through untouched, line endings included.
//
// WHAT THIS DOES NOT DO, AND SAYS SO (2.52.2)
// A slicer profile can make its START gcode depend on the plate. Snapmaker's
// does: for "High Temp Plate" / "Smooth PEI Plate" it homes and meshes with
// Z_OFFSET -0.07, for the others it does not, and that choice is baked in when
// the file is sliced. A bed temperature override cannot move a file from one
// of those branches to the other. bedPlan reads the profile's own template out
// of the file (machine_start_gcode) and marks each plate whose start gcode
// would differ from the sliced one (startDiffers), so the page can say so at
// the moment it is picked. Nothing about any particular profile is assumed: a
// file whose template never looks at the plate marks nothing.
"use strict";

const fs = require("fs");
const { Transform } = require("stream");

// Slicer config key -> the name the slicer shows. Order is coolest to hottest.
const PLATES = [
  ["supertack_plate_temp", "Cool Plate (SuperTack)"],
  ["textured_cool_plate_temp", "Textured Cool Plate"],
  ["cool_plate_temp", "Cool Plate"],
  ["eng_plate_temp", "Engineering Plate"],
  ["hot_plate_temp", "Smooth PEI / High Temp Plate"],
  ["textured_plate_temp", "Textured PEI Plate"]
];

// The names a start-gcode template may use for each plate (curr_bed_type
// values; the smooth plate goes by two).
const PLATE_NAMES = {
  supertack_plate_temp: ["Cool Plate (SuperTack)", "SuperTack Plate"],
  textured_cool_plate_temp: ["Textured Cool Plate"],
  cool_plate_temp: ["Cool Plate"],
  eng_plate_temp: ["Engineering Plate"],
  hot_plate_temp: ["High Temp Plate", "Smooth PEI Plate"],
  textured_plate_temp: ["Textured PEI Plate"]
};

// The plate names a file's start-gcode template branches on. Empty when the
// template never looks at the plate.
function startBranchNames(tail) {
  const tpl = cfgValue(tail, "machine_start_gcode") || "";
  const names = new Set();
  for (const m of tpl.matchAll(/curr_bed_type\s*[=!]=\s*\\?"([^"\\]+)\\?"/g)) names.add(m[1].trim());
  return names;
}

// curr_bed_type as the slicer writes it -> config key.
function plateKeyOf(name) {
  const n = String(name || "").toLowerCase();
  if (/supertack/.test(n)) return "supertack_plate_temp";
  if (/textured cool/.test(n)) return "textured_cool_plate_temp";
  if (/textured/.test(n)) return "textured_plate_temp";
  if (/cool/.test(n)) return "cool_plate_temp";
  if (/eng/.test(n)) return "eng_plate_temp";
  if (/high temp|smooth|hot/.test(n)) return "hot_plate_temp";
  return null;
}

const BED_MAX = 120;
const validTemp = n => Number.isInteger(n) && n >= 1 && n <= BED_MAX;

// { initial, other } from a request body, or null when it is not two whole
// numbers of degrees from 1 to 120.
function cleanBed(b) {
  if (!b || typeof b !== "object") return null;
  const initial = Number(b.initial), other = b.other === undefined || b.other === null || b.other === "" ? initial : Number(b.other);
  return validTemp(initial) && validTemp(other) ? { initial, other } : null;
}

function cfgValue(text, key) {
  const m = new RegExp("^; " + key + " = ([^\\r\\n]*)", "m").exec(text);
  return m ? m[1].trim() : null;
}
const nums = v => (v === null ? [] : String(v).split(",").map(x => Number(x.trim())).filter(Number.isFinite));

// What the file heats the bed to, and what its own config says each plate
// would use. `head` is the start of the file (through the start gcode), `tail`
// the end (the config block). Returns null when the file does not heat a bed.
function bedPlan(head, tail) {
  const m = /^M190\s+S(\d+(?:\.\d+)?)/m.exec(head) || /^M140\s+S([1-9]\d*(?:\.\d+)?)/m.exec(head);
  const initial = m ? Math.round(Number(m[1])) : 0;
  if (!(initial > 0)) return null;
  const cur = cfgValue(tail, "curr_bed_type");
  const curKey = plateKeyOf(cur);
  // Which filaments decide the bed? The ones whose first-layer temperature on
  // the sliced plate is the temperature the file actually uses. A plate's
  // temperature is then the hottest of those same filaments on that plate.
  const curInit = curKey ? nums(cfgValue(tail, curKey + "_initial_layer")) : [];
  let idx = curInit.map((v, i) => (v === initial ? i : -1)).filter(i => i >= 0);
  const pick = list => {
    const vals = (idx.length ? idx.map(i => list[i]) : list).filter(v => typeof v === "number" && v > 0);
    return vals.length ? Math.max(...vals) : 0;
  };
  // Which branch of the start gcode a plate lands in: the first name the
  // template tests for that the plate goes by, or "" for the template's else.
  const branches = startBranchNames(tail);
  const branchOf = names => names.find(n => branches.has(n)) || "";
  const curBranch = branchOf(cur ? [cur] : []);
  const plates = [];
  for (const [key, label] of PLATES) {
    const ini = pick(nums(cfgValue(tail, key + "_initial_layer"))), oth = pick(nums(cfgValue(tail, key)));
    if (!validTemp(ini)) continue;                 // 0 = the filament is not meant for this plate
    const current = key === curKey;
    plates.push({ key, label, initial: ini, other: validTemp(oth) ? oth : ini, current,
      startDiffers: !current && branches.size > 0 && branchOf(PLATE_NAMES[key] || []) !== curBranch });
  }
  const mine = plates.find(p => p.current);
  return { sliced: { plate: cur || null, initial, other: mine && mine.initial === initial ? mine.other : initial }, plates };
}

// ---- the rewrite ----
const B_M140 = Buffer.from("M140"), B_M190 = Buffer.from("M190"), B_LAYER = Buffer.from(";LAYER_CHANGE");
const B_NOTE = Buffer.from("; first_layer_bed_temperature = ");
const startsAt = (buf, at, end, pat) => at + pat.length <= end && buf.compare(pat, 0, pat.length, at, at + pat.length) === 0;

class BedRewriter {
  constructor(bed) { this.bed = bed; this.layers = 0; this.seen = 0; this.changed = 0; this.inserted = false; this.carry = null; }
  // One complete line (its line ending included) -> the same Buffer when it is
  // left alone, or a new one.
  line(buf, s, e) {
    const c = buf[s];
    if (c === 0x4D) {                                   // 'M'
      if (!startsAt(buf, s, e, B_M140) && !startsAt(buf, s, e, B_M190)) return null;
      const text = buf.toString("latin1", s, e);
      const m = /^(M1[49]0\b[^;\r\n]*?\bS)(\d+(?:\.\d+)?)([\s\S]*)$/.exec(text);
      if (!m || !(Number(m[2]) > 0)) return null;
      this.seen++;
      const want = String(this.layers >= 2 ? this.bed.other : this.bed.initial);
      if (m[2] === want) return null;
      this.changed++;
      return Buffer.from(m[1] + want + m[3], "latin1");
    }
    if (c === 0x3B && startsAt(buf, s, e, B_NOTE)) {    // the slicer's note the printer's file info reads
      const m = /^(; first_layer_bed_temperature = )(\d+(?:\.\d+)?)([\s\S]*)$/.exec(buf.toString("latin1", s, e));
      if (!m || m[2] === String(this.bed.initial)) return null;
      this.changed++;
      return Buffer.from(m[1] + this.bed.initial + m[3], "latin1");
    }
    if (c === 0x3B && startsAt(buf, s, e, B_LAYER)) {   // ';LAYER_CHANGE'
      this.layers++;
      if (this.layers === 2 && this.bed.other !== this.bed.initial && !this.inserted) {
        this.inserted = true; this.changed++;
        const eol = e - s >= 2 && buf[e - 2] === 0x0D ? "\r\n" : "\n";
        return Buffer.concat([buf.subarray(s, e), Buffer.from("M140 S" + this.bed.other + " ; Hub: bed temperature for the remaining layers" + eol, "latin1")]);
      }
    }
    return null;
  }
  // A chunk in, the pieces to send out. Unchanged stretches are passed as
  // views of the input, so a file with three changed lines costs three copies.
  push(chunk) {
    const buf = this.carry ? Buffer.concat([this.carry, chunk]) : chunk;
    const out = [];
    let seg = 0, pos = 0;
    for (;;) {
      const nl = buf.indexOf(0x0A, pos);
      if (nl === -1) break;
      const rep = this.line(buf, pos, nl + 1);
      if (rep) { if (pos > seg) out.push(buf.subarray(seg, pos)); out.push(rep); seg = nl + 1; }
      pos = nl + 1;
    }
    if (pos > seg) out.push(buf.subarray(seg, pos));
    this.carry = pos < buf.length ? Buffer.from(buf.subarray(pos)) : null;
    return out;
  }
  // The last line, when the file does not end with a newline.
  end() {
    if (!this.carry) return [];
    const buf = this.carry; this.carry = null;
    const rep = this.line(buf, 0, buf.length);
    return [rep || buf];
  }
}

// 2.53: both take either a bed ({ initial, other }) or a ready line rewriter
// (anything with push/end - core/trayprime.js chains several into one).
const asRewriter = x => (x && typeof x.push === "function" ? x : new BedRewriter(x));

function rewriteStream(bed) {
  const rw = asRewriter(bed);
  const t = new Transform({
    transform(chunk, _e, cb) { for (const b of rw.push(chunk)) this.push(b); cb(); },
    flush(cb) { for (const b of rw.end()) this.push(b); cb(); }
  });
  t.rewriter = rw;
  return t;
}

// First pass: exactly what the rewrite will produce, counted. { bytes, seen,
// changed } - `seen` is the bed-heating commands found; 0 means the file gives
// the Hub nothing to change and the caller must not claim an override.
function planRewrite(file, bed) {
  return new Promise((resolve, reject) => {
    const rw = asRewriter(bed);
    let bytes = 0;
    const rs = fs.createReadStream(file, { highWaterMark: 1 << 20 });
    rs.on("data", c => { for (const b of rw.push(c)) bytes += b.length; });
    rs.on("end", () => { for (const b of rw.end()) bytes += b.length; resolve({ bytes, seen: rw.seen, changed: rw.changed }); });
    rs.on("error", reject);
  });
}

// The two ends of a file, read without blocking: enough of the start to reach
// the start gcode past the thumbnails, and the config block at the end.
async function readEnds(file) {
  const fh = await fs.promises.open(file, "r");
  try {
    const size = (await fh.stat()).size;
    const HEAD = Math.min(size, 2 << 20), TAIL = Math.min(size, 1 << 20);
    const h = Buffer.alloc(HEAD), t = Buffer.alloc(TAIL);
    await fh.read(h, 0, HEAD, 0);
    await fh.read(t, 0, TAIL, size - TAIL);
    return { head: h.toString("latin1"), tail: t.toString("latin1") };
  } finally { await fh.close(); }
}

module.exports = { PLATE_NAMES, startBranchNames, PLATES, BED_MAX, plateKeyOf, cleanBed, bedPlan, BedRewriter, rewriteStream, planRewrite, readEnds };
