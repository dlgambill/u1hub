// modules/models.js — the 3MF model library (v2.26, "Models" tab).
//
// The gcode library is what the Hub prints. This is the shelf BEHIND it: the
// project files you have not sliced yet — a designer's colored 3MF from
// MyMiniFactory, a Printables download, your own saved project — organized on
// disk as <folder>\<Creator>\<Model>\*.3mf (any depth up to four works; the
// first two folder levels become the creator and model columns).
//
// What the tab gives you that Explorer does not: the plate thumbnail the
// designer saved inside the file, the filament colors the project was painted
// with (so you can see a four-color model IS a four-color model before you
// open it), the objects on the plate, and one button that opens the file in
// Snapmaker Orca on the Hub computer and then watches the gcode folder so the
// new file appears with a "select it / send to Dispatch" card the moment you
// save. That last part is the same trick the Slice tab has; it lives here too
// because this tab is on by default and the Slice tab is not.
//
// Deliberately not here: slicing. Orca does the slicing, in front of you.
// The Hub only finds, shows and hands over. And this tab is a desktop tab -
// the client hides it on a phone, because a button that opens Orca on a
// computer you are not sitting at is not a feature.
//
// Index: one recursive walk, cached; refreshed in the background when it is
// older than ten minutes or when the folder's own mtime changes, and on
// demand from the Rescan button. A 30,000-file library is a possibility here
// (that is the size of a full MyMiniFactory archive), so the list is filtered
// and paged on the server; the browser never gets the whole thing.

"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { launchOnDesktop } = require("./desktop.js");   // v2.39.1: Orca on the desktop when the Hub is a service
const { zipEntryContent } = require("./slicing.js");
const U1C = require("./u1convert.js");                  // v2.38: Convert to U1 (pure; the route below does the IO)
const TUNE = require("./tuning.js");                    // v2.42: Open in Orca with the suggested settings (pure)
const { qtyFromName } = require("./margin.js");         // v2.40: the "x24" plate count, read one way everywhere
const { printerUrl, nameMatcher } = require("../core/util.js");   // H19 (2.45): shared helpers

const INDEX_TTL_MS = 10 * 60 * 1000;
const MAX_DEPTH = 4;
const MAX_FILES = 60000;
const PAGE_DEFAULT = 60;
const SKIP_DIR = /^[._]|^(node_modules|manifests|tool|_consumed|_stage|_reports)$/i;
// 2.42 (H1): the U1 templates live at the top of the models folder and other
// tools read them. Server-side deny list: the walk never lists them (no card,
// no Delete button) and rename/delete refuse them by name, whatever a page
// sends. Matched on the file name, in any folder, any case.
const PROTECTED = /^(u1_template.*|filament_types)\.3mf$/i;
const PROTECTED_MSG = "this is a U1 template file (u1_template*.3mf / filament_types.3mf) - the Hub never renames, moves or deletes it";
const THUMB_MAX = 400;             // disk cache entries kept (LRU by touch)

// ---- zip by ranges (v2.27.1) ------------------------------------------------
// The first cut read each 3MF whole to pull a 7 KB PNG out of it. Sixty
// cards on the tab meant 1.2 GB over the share, and on the night the share
// was crawling (60 KB/s) each thumbnail took two minutes and everything else
// queued behind the reads. A zip's directory sits at its END, so three small
// reads are enough: the last 64 KB (end-of-central-directory + the
// directory for any project 3MF), then the one entry's local header, then
// its compressed bytes. 20 MB becomes ~100 KB. Nothing here blocks the loop.
async function zipOpen(fp) {
  const fh = await fs.promises.open(fp, "r");
  try { return await zipIndex(fh); }
  catch (e) { await fh.close().catch(() => {}); throw e; }
}
async function zipIndex(fh) {
  const st = await fh.stat();
  const size = st.size;
  const tailLen = Math.min(size, 65536 + 22);
  const tail = Buffer.alloc(tailLen);
  await fh.read(tail, 0, tailLen, size - tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip (EOCD missing)");
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cdOff = tail.readUInt32LE(eocd + 16);
  // The central directory is usually inside the tail we already have.
  let cd;
  const tailStart = size - tailLen;
  if (cdOff >= tailStart) cd = tail.subarray(cdOff - tailStart, cdOff - tailStart + cdSize);
  else { cd = Buffer.alloc(cdSize); await fh.read(cd, 0, cdSize, cdOff); }
  const entries = [];
  let off = 0;
  for (let n = 0; n < count && off + 46 <= cd.length; n++) {
    if (cd.readUInt32LE(off) !== 0x02014b50) break;
    const method = cd.readUInt16LE(off + 10), csize = cd.readUInt32LE(off + 20), usize = cd.readUInt32LE(off + 24);
    const nlen = cd.readUInt16LE(off + 28), elen = cd.readUInt16LE(off + 30), clen = cd.readUInt16LE(off + 32);
    const lho = cd.readUInt32LE(off + 42);
    entries.push({ name: cd.toString("utf8", off + 46, off + 46 + nlen), method, csize, usize, lho });
    off += 46 + nlen + elen + clen;
  }
  return {
    entries, size,
    async content(e) {
      const lh = Buffer.alloc(30);
      await fh.read(lh, 0, 30, e.lho);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error("local header corrupt for " + e.name);
      const dataOff = e.lho + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
      const raw = Buffer.alloc(e.csize);
      await fh.read(raw, 0, e.csize, dataOff);
      return zipEntryContent({ ...e, raw });
    },
    close: () => fh.close()
  };
}
// At most two 3MFs open at once. A grid of sixty cards must not open sixty
// files on a network share in the same second.
let ZIP_BUSY = 0; const ZIP_WAIT = [];
async function withZip(fp, fn) {
  if (ZIP_BUSY >= 2) await new Promise(r => ZIP_WAIT.push(r));
  ZIP_BUSY++;
  let z = null;
  try { z = await zipOpen(fp); return await fn(z); }
  finally { if (z) await z.close().catch(() => {}); ZIP_BUSY--; const next = ZIP_WAIT.shift(); if (next) next(); }
}

// Server twin of app.js nameMatcher (v2.24): plain substring, * and ?, -word.
// H19 (2.45): lives in core/util.js; re-exported below for the harness.

// rel "Creator/Model/file.3mf" -> { creator, model, name }
// v2.30: a file at the root named the way the convention names it,
// "Designer - Title.3mf", reads its designer from the name.
// v2.36: FORMAT FOLDERS. A real shelf has top-level folders that group by
// format, not by maker - "U1" (projects already set up for the U1) and
// "prusa-format" (Prusa-lineage projects), each holding designer folders of
// its own. Read as designers they were the two biggest "designers" on the
// rail (145 and 420 files), and they swamped the random order. A format
// folder is recognized by name (a printer or "<x>-format") or because two or
// more of its subfolders are also top-level designers; config.models.wrappers
// can name more. Inside one, the designer is the next folder down, and the
// format folder rides along as the item's `group`.
const WRAP_RE = /^(?:(?:u\d{1,2}|x1c?|x1e|p1[sp]|p2s|a1|a1 ?mini|h2d|mk3s?|mk4s?|core ?one|sv0\d\w*|k1\w*|prusa|bambu|orca|snapmaker|creality)(?:[-_ ]?(?:format|files|projects|ready|3mf))?|[\w ]+[-_ ](?:format|3mfs?))$/i;
let WRAP = new Set();   // lowercased top-level folder names that are format folders
function detectWrappers(rels, extra) {
  const top = new Map();
  for (const r of rels) {
    const p = String(r).split("/");
    if (p.length < 3) continue;
    if (!top.has(p[0])) top.set(p[0], new Set());
    top.get(p[0]).add(p[1].toLowerCase());
  }
  const names = new Set([...top.keys()].map(t => t.toLowerCase()));
  const out = new Set((Array.isArray(extra) ? extra : []).map(x => String(x).toLowerCase()).filter(Boolean));
  for (const [t, subs] of top) {
    if (WRAP_RE.test(t)) { out.add(t.toLowerCase()); continue; }
    let hits = 0;
    for (const sub of subs) if (sub !== t.toLowerCase() && names.has(sub)) hits++;
    if (hits >= 2) out.add(t.toLowerCase());
  }
  return out;
}
let WRAP_VER = 0;   // H12 (2.45): split() depends on WRAP; the decorated-list memo keys on this
function setWrappers(set) { WRAP = set instanceof Set ? set : new Set(); WRAP_VER++; }
function split(rel, wrap) {
  const W = wrap || WRAP;
  let parts = rel.split("/");
  let group = "";
  if (parts.length >= 3 && W.has(parts[0].toLowerCase())) { group = parts[0]; parts = parts.slice(1); }
  const name = parts[parts.length - 1].replace(/\.3mf$/i, "");
  if (parts.length >= 3) return { creator: parts[0], model: parts[1], name, group };
  if (parts.length === 2) return { creator: parts[0], model: name, name, group };
  const m = /^(.+?) - (.+)$/.exec(name);
  if (m) return { creator: m[1].trim(), model: m[2].trim(), name, group };
  return { creator: "", model: name, name, group };
}

// ---- the naming convention (v2.30) ------------------------------------------
// A tidy library is kept as <Designer>\<Title>\<Designer> - <Title>.3mf: the
// folder layout this tab is built on, and the file name he wants on the file
// itself so it still says whose it is when it travels alone. "Rename" moves a
// file to exactly that; the designer and title come from the folders, or from
// the attributes a person typed (attributes win, because folders are guesses
// and a person is not).
const BAD_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
function cleanPart(s) {
  return String(s || "").replace(BAD_CHARS, "").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 120);
}
// { designer, title } for a rel, from attrs then folders. The title of a file
// in a <Designer>\<Model>\ folder is the model folder; a loose file's is its
// own name.
function identity(rel, attrs) {
  const s = split(rel);
  const parts = rel.split("/");
  const a = attrs || {};
  const designer = cleanPart(a.designer || s.creator);
  // s.model is the model folder for a filed 3MF, the title parsed from
  // "Designer - Title" for a loose one, else the file's own name.
  const title = cleanPart(a.name || (parts.length >= 3 || s.creator ? s.model : s.name));
  return { designer, title, group: s.group || "" };
}
// A file inside a format folder is filed inside that folder: Rename tidies
// "prusa-format/ZOU3D/Baby Ness/x.3mf" to "prusa-format/ZOU3D/Baby Ness/ZOU3D
// - Baby Ness.3mf", it never drags a Prusa project out beside the Bambu one.
function conventionRel(designer, title, group) {
  return (group ? group + "/" : "") + designer + "/" + title + "/" + designer + " - " + title + ".3mf";
}

// Everything the card shows, read from inside the zip. Pure; exported for the harness.
// infoFromEntries takes zipRead() entries (bytes in memory); infoFromParts takes
// the two config members as Buffers, which is what the range reader hands over.
function infoFromEntries(entries) {
  const byName = new Map(entries.map(e => [e.name, e]));
  const ps = byName.get("Metadata/project_settings.config"), ms = byName.get("Metadata/model_settings.config");
  return infoFromParts(ps ? zipEntryContent(ps) : null, ms ? zipEntryContent(ms) : null);
}
function infoFromParts(ps, ms) {
  const out = { colors: [], printer: null, objects: [], plates: 0, sliced_for: null, layer_height: null };
  if (ps) {
    try {
      const j = JSON.parse(ps.toString("utf8"));
      const cols = Array.isArray(j.filament_colour) ? j.filament_colour : (typeof j.filament_colour === "string" ? j.filament_colour.split(";") : []);
      // v2.41: Snapmaker Orca saves colors with alpha ("#E2E2E2FF"). Those
      // were dropped, so a 24-color painted U1 project read as having no
      // colors at all - the card showed none and the settings suggester was
      // told nothing about them and called Espeon "single-color" (2026-10-12).
      out.colors = cols.map(c => String(c || "").trim().toUpperCase()).map(c => /^#[0-9A-F]{8}$/.test(c) ? c.slice(0, 7) : c).filter(c => /^#[0-9A-F]{6}$/.test(c));
      out.printer = j.printer_model || j.printer_settings_id || null;
      out.layer_height = j.layer_height != null ? String(j.layer_height) : null;
    } catch {}
  }
  if (ms) {
    try {
      const t = ms.toString("utf8");
      // Objects are <object id="..."> blocks whose first name metadata is the object's name.
      for (const m of t.matchAll(/<object\s[^>]*>([\s\S]*?)<\/object>/g)) {
        const nm = /<metadata key="name" value="([^"]*)"/.exec(m[1]);
        const ex = /<metadata key="extruder" value="(\d+)"/.exec(m[1]);
        out.objects.push({ name: nm ? nm[1] : "object", extruder: ex ? Number(ex[1]) : null });
      }
      out.plates = (t.match(/<plate>/g) || []).length;
    } catch {}
  }
  // Which chips to show. A designer's project normally defines exactly the
  // filaments it paints with (checked against real MyMiniFactory files:
  // 2, 3, 4, 5 entries, all used), and painted faces inside one object use
  // colors the object's own extruder number never mentions - so the full
  // list is the honest one. Only when a project carries a whole 16-slot
  // palette does the card fall back to the extruders objects reference.
  const used = new Set(out.objects.map(o => o.extruder).filter(n => Number.isInteger(n) && n >= 1));
  out.colors_used = out.colors.length <= 8 || !used.size
    ? out.colors
    : [...used].sort((a, b) => a - b).map(n => out.colors[n - 1]).filter(Boolean);
  return out;
}

function pickThumb(entries) {
  const order = [/^Metadata\/plate_1_small\.png$/i, /^Metadata\/plate_\d+_small\.png$/i, /^Metadata\/plate_1\.png$/i, /^Metadata\/plate_\d+\.png$/i,
                 /^Metadata\/thumbnail.*\.png$/i, /^Thumbnails\/.*\.png$/i, /^Metadata\/.*\.png$/i];
  for (const re of order) { const e = entries.find(x => re.test(x.name)); if (e) return e; }
  return null;
}

// ---- v2.33: sort orders and print counts ------------------------------------
// The tab can be ordered six ways. "designer" is the index's own order
// (designer, model, name); the others are computed on the filtered list at
// request time, so a 30,000-file shelf still pays for one sort, not a walk.
const SORTS = ["designer", "name", "newest", "oldest", "printed", "random"];

// mulberry32: a small seeded generator, so "random" gives the SAME order to
// every page of one shuffle (the client sends the seed back with each page)
// and a fresh order when the seed changes.
function rngOf(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffleWith(rnd, list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const x = out[i]; out[i] = out[j]; out[j] = x; }
  return out;
}
function seededShuffle(list, seed) { return shuffleWith(rngOf(seed), list); }
// v2.36: RANDOM, BROWSED. A plain shuffle of 2,555 files is a shuffle of
// whatever is most numerous: one page of 60 had Poke Prints 4 times and
// ZOU3D 5 times, variants of one model side by side, and the two format
// folders everywhere. Now it deals the way a person would browse:
//   * every MODEL once before any model twice - the k-th variant of each
//     model goes in the k-th pass, so a model with eight colorways does not
//     eat eight cards of the first page;
//   * within a pass, never the same designer twice in a row when anyone else
//     is left, each next designer drawn in proportion to what they have left,
//     so big designers still show up as often as their share, just not in runs.
// Same seed, same order, so Show more pages through one deal.
function spreadShuffle(list, seed) {
  const rnd = rngOf(seed);
  const models = new Map();
  for (const it of list) {
    const k = (it.group || "") + "/" + (it.creator || "") + "/" + (it.model || it.name);
    if (!models.has(k)) models.set(k, []);
    models.get(k).push(it);
  }
  const waves = [];
  for (const m of shuffleWith(rnd, [...models.values()]))
    shuffleWith(rnd, m).forEach((it, i) => (waves[i] = waves[i] || []).push(it));
  const out = [];
  for (const w of waves) {
    const buckets = new Map();
    for (const it of w) { const c = it.creator || ""; if (!buckets.has(c)) buckets.set(c, []); buckets.get(c).push(it); }
    let last = out.length ? (out[out.length - 1].creator || "") : null;
    // Could the rest still be laid out with no designer twice in a row if
    // `pick` went next? Only the biggest remaining designer can make it
    // impossible: it needs someone else between each of its cards.
    const feasibleAfter = (pick, left) => {
      let mx = null, mn = 0;
      for (const [c, a] of buckets) { const n = a.length - (c === pick ? 1 : 0); if (n > mn) { mn = n; mx = c; } }
      const rest = left - 1 - mn;
      return mx === pick ? mn <= rest : mn <= rest + 1;
    };
    for (let left = w.length; left > 0; left--) {
      let pool = [...buckets].filter(([c, a]) => a.length && c !== last && feasibleAfter(c, left));
      // Repeats unavoidable (one designer owns most of what is left): draw
      // the biggest other than the last, so the rest are spent as spacers
      // instead of used up early.
      if (!pool.length) { const alt = [...buckets].filter(([c, a]) => a.length && c !== last).sort((x, y) => y[1].length - x[1].length)[0]; if (alt) pool = [alt]; }
      if (!pool.length) pool = [...buckets].filter(([, a]) => a.length);
      let r = rnd() * pool.reduce((n, [, a]) => n + a.length, 0), pick = pool[pool.length - 1];
      for (const e of pool) { r -= e[1].length; if (r < 0) { pick = e; break; } }
      out.push(pick[1].pop());
      last = pick[0];
    }
  }
  return out;
}

// A name as the print matcher sees it: lower case, extension gone, the plate
// count ("x24", "x 24") and "plate 3" gone, Orca's default tail gone (it names
// a gcode "<project>_<filament>_<time>", so "donut_PLA_2h13m" is "donut"),
// punctuation to spaces, and plurals of four letters or more singular
// ("Crystal Dragons" is the "Crystal Dragon" file).
const FILAMENTS = /\b(pla|petg|abs|tpu|asa|pc|pa|pva|hips|pctg|nylon)\b/g;
function normName(s) {
  return String(s || "").toLowerCase()
    .replace(/\.(gcode|3mf)$/i, "")
    .replace(/[_+\-.,()\[\]#]+/g, " ")
    .replace(/\b(x\s?\d+|plate\s?\d+|\d+h(\d+m)?|\d+m)\b/g, " ")
    .replace(FILAMENTS, " ")
    .replace(/\b([a-z]{3,}[a-rt-z])s\b/g, "$1")
    .replace(/\s+/g, " ").trim();
}
// Words that name a designer or a collection folder, not a model: taken out of
// a gcode's name before matching ("Spider - Zou3D x24" is "spider"), and never
// offered as a title.
function stripNoise(g, noise) {
  let G = " " + g + " ";
  for (const w of noise || []) if (w) G = G.split(" " + w + " ").join(" ");
  return G.replace(/\s+/g, " ").trim();
}
// Which shelf files one printed gcode counts toward. An exact name wins;
// otherwise the gcode's name carries the model's name as whole words (the
// longest such name wins), otherwise the model's name carries the gcode's
// (the shortest wins). Ties share the credit. A single word only ever
// matches exactly: "Turtle" is not "Sea Turtle", and "Assembly" (Orca's
// name for an unnamed plate) is not every model whose folder says
// "snap-fit assembly" - live, 2026-09-24, those two ran the count up by
// sixty. Names under four characters never match; "cat" would claim half
// a shelf. Wrong counts are worse than unmatched ones: the foot line says
// how many jobs found no file, a wrong number says nothing.
function creditFor(gname, titles, noise) {
  const g = stripNoise(normName(gname), noise);
  const got = creditNorm(g, titles);
  if (got.length || !/\(/.test(String(gname))) return got;
  // No match with the qualifier in parentheses; "Crystal Dragons (Small)" is
  // still the Crystal Dragon. The precise name was tried first, so a shelf
  // that has both "Turtle (Chibi)" and "Turtle" is not confused.
  const g2 = stripNoise(normName(String(gname).replace(/\([^)]*\)/g, " ")), noise);
  return g2 !== g ? creditNorm(g2, titles) : [];
}
function creditNorm(g, titles) {
  if (g.length < 4) return [];
  const G = " " + g + " ";
  const gWords = g.split(" ").length;
  let best = 0, out = [];
  for (const t of titles) {
    if (!t.norm || t.norm.length < 4) continue;
    let score = 0;
    if (t.norm === g) score = 3e6;
    else if (t.norm.includes(" ") && G.includes(" " + t.norm + " ")) score = 2e6 + t.norm.length;
    else if (gWords >= 2 && (" " + t.norm + " ").includes(G)) score = 1e6 - t.norm.length;
    if (!score) continue;
    if (score > best) { best = score; out = [t]; }
    else if (score === best) out.push(t);
  }
  // A tie on a shared model folder's name ("Crystal Dragon & Egg" holding
  // the dragon and its egg): the file whose own name carries the most of the
  // gcode's words is the one that was printed. Title entries carry the
  // file's squashed name.
  if (out.length > 1) {
    const words = g.split(" ").filter(w => w.length >= 4);
    const hits = t => t.name ? words.filter(w => t.name.includes(w)).length : 0;
    const top = Math.max(...out.map(hits));
    if (top > 0) out = out.filter(t => hits(t) === top);
  }
  return [...new Set(out.map(t => t.key))];
}
// Completed prints per shelf file. jobs: [{ filename, status }] from the
// printers' history (any path prefix); links: { gcodeBasename: rel } written
// when the Hub itself watched Orca save the gcode (those win over the name
// match, and a link to a file that has left the shelf is ignored).
// A model folder holding more than a dozen files is a collection (a designer's
// archive, a "prusa-format" dump), so its name is noise, like every designer's.
const COLLECTION_MIN = 13;
function printCounts(items, jobs, links) {
  const have = new Set(items.map(it => it.rel));
  const perModel = new Map();
  for (const it of items) { const k = it.creator + "/" + it.model; perModel.set(k, (perModel.get(k) || 0) + 1); }
  const noise = new Set();
  for (const it of items) {
    if (it.creator) noise.add(normName(it.creator));
    if (it.group) noise.add(normName(it.group));          // v2.36: a format folder's name is never a model's
    if (perModel.get(it.creator + "/" + it.model) >= COLLECTION_MIN) noise.add(normName(it.model));
  }
  noise.delete("");
  const noiseList = [...noise];
  const titles = [];
  for (const it of items) {
    const a = stripNoise(normName(it.name), noiseList), b = stripNoise(normName(it.model), noiseList);
    const squashed = a.replace(/ /g, "");
    if (a) titles.push({ key: it.rel, norm: a, name: squashed });
    if (b && b !== a) titles.push({ key: it.rel, norm: b, name: squashed });
  }
  const perGcode = new Map();
  for (const j of jobs || []) {
    if (String(j.status || "") !== "completed") continue;
    const base = String(j.filename || "").split(/[\\/]/).pop();
    if (!base) continue;
    perGcode.set(base, (perGcode.get(base) || 0) + 1);
  }
  const counts = new Map();
  let matched = 0;
  for (const [base, k] of perGcode) {
    const linked = links && links[base];
    const rels = linked && have.has(linked) ? [linked] : creditFor(base, titles, noiseList);
    if (rels.length) matched += k;
    for (const r of rels) counts.set(r, (counts.get(r) || 0) + k);
  }
  return { counts, jobs: [...perGcode.values()].reduce((a, b) => a + b, 0), matched };
}
function sortItems(list, sort, opt) {
  const o = opt || {};
  const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base", numeric: true }) || a.rel.localeCompare(b.rel);
  switch (sort) {
    case "name": return list.slice().sort(byName);
    case "newest": return list.slice().sort((a, b) => (b.mtime || 0) - (a.mtime || 0) || byName(a, b));
    case "oldest": return list.slice().sort((a, b) => (a.mtime || 0) - (b.mtime || 0) || byName(a, b));
    case "printed": { const c = o.counts || new Map(); return list.slice().sort((a, b) => (c.get(b.rel) || 0) - (c.get(a.rel) || 0) || byName(a, b)); }
    case "random": return spreadShuffle(list, o.seed);
    default: return list;
  }
}

function register(ctx) {
  const { app, hublog } = ctx;
  const conf = () => {
    const c = (ctx.cfg && typeof ctx.cfg.models === "object" && ctx.cfg.models) || {};
    const sl = (ctx.cfg && typeof ctx.cfg.slicer === "object" && ctx.cfg.slicer) || {};
    return {
      // H16 (2.45): a relative folder resolves against the Hub's state dir,
      // like every other path in config.json - not against wherever the
      // process happened to be started from.
      folder: path.resolve(ctx.baseDir, String(c.folder || sl.srcFolder || "models")),
      orcaExe: String(sl.orcaExe || "C:\\Program Files\\Snapmaker_Orca\\snapmaker-orca.exe"),
      wrappers: Array.isArray(c.wrappers) ? c.wrappers : [],
      u1Template: c.u1Template ? String(c.u1Template) : null,
      slicerTemplate: String(sl.template || "./slicer-template.3mf")
    };
  };
  const THUMB_DIR = path.join(ctx.baseDir, "thumbs", "models");
  try { fs.mkdirSync(THUMB_DIR, { recursive: true }); } catch {}

  // ---- index ----------------------------------------------------------------
  let INDEX = null;          // { at, folder, dirMtime, items, creators }
  let WALKING = null;        // Promise while a walk is in flight
  let LAST_ERR = null;
  // v2.27.1: the index is kept on local disk too. A walk of a thousand files
  // on a share having a slow night takes minutes; a restart (or a Save of the
  // folder) used to make the tab wait on that walk before showing anything.
  // Now the last good index is served at once and the walk refreshes it.
  const INDEX_FILE = path.join(ctx.baseDir, "models-index.json");
  try {
    const j = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"));
    if (j && Array.isArray(j.items) && j.folder) {
      INDEX = { ...j, at: 0 };   // at:0 = stale, refresh soon
      setWrappers(detectWrappers(INDEX.items.map(it => it.rel), conf().wrappers));
    }
  } catch {}
  // H12 (2.45): everything decorate() reads (the index, attributes, aliases,
  // requests, the wrapper set) bumps this when it changes; the decorated list
  // and the designer counts are rebuilt only when it has moved.
  let DATA_VER = 0;
  const bump = () => { DATA_VER++; };
  const saveIndex = () => { bump(); try { fs.writeFileSync(INDEX_FILE, JSON.stringify({ folder: INDEX.folder, dirMtime: INDEX.dirMtime, items: INDEX.items, creators: INDEX.creators, truncated: !!INDEX.truncated, saved: Date.now() })); } catch {} };
  // v2.30: attributes a person typed (designer, name), keyed by rel, kept
  // beside the index. They ride over the folder-derived values on every
  // list, and Rename uses them to build the file's proper place.
  // H22 (2.44): designer names come from the top folder verbatim, so the facet
  // showed "220°c", "a.m", "3D Girl" and "(no folder)" as designers. An alias
  // map (folder name -> display name, edited from the Folder panel) merges
  // and renames them without touching a file on disk, and folder names that
  // cannot be a designer (no letters, one or two characters, a temperature)
  // fall into "(unsorted)".
  const ALIAS_FILE = path.join(ctx.baseDir, "models-aliases.json");
  let ALIASES = {};
  try { ALIASES = JSON.parse(fs.readFileSync(ALIAS_FILE, "utf8")).aliases || {}; } catch {}
  const saveAliases = () => { bump(); try { fs.writeFileSync(ALIAS_FILE, JSON.stringify({ aliases: ALIASES }, null, 2)); } catch {} };
  const UNSORTED = "(unsorted)";
  const junkCreator = n => { const t = String(n || "").trim(); return !t || !/[a-z]/i.test(t) || t.replace(/[^a-z0-9]/gi, "").length <= 2 || /^\d+\s*°?\s*[cf]$/i.test(t); };
  const aliasOf = n => { const k = String(n || ""); if (Object.prototype.hasOwnProperty.call(ALIASES, k) && ALIASES[k]) return ALIASES[k]; if (/^\(no folder\)$/.test(k)) return k; return junkCreator(k) ? UNSORTED : k; };
  const ATTRS_FILE = path.join(ctx.baseDir, "models-attrs.json");
  let ATTRS = {};
  try { ATTRS = JSON.parse(fs.readFileSync(ATTRS_FILE, "utf8")).attrs || {}; } catch {}
  const saveAttrs = () => { bump(); try { fs.writeFileSync(ATTRS_FILE, JSON.stringify({ attrs: ATTRS }, null, 2)); } catch {} };
  // v2.33: which gcode came from which shelf file, recorded when the Hub
  // watched Orca save it. Keyed by gcode basename; the value is the 3MF rel.
  // "Most printed" trusts these before it guesses from names.
  const LINKS_FILE = path.join(ctx.baseDir, "models-links.json");
  let LINKS = {};
  // v2.40: { [gcodeBasename]: { verified, at, type, manual? } } - riding
  // beside LINKS rather than folded into it, so every existing reader of
  // LINKS[name] as a bare rel string (printCounts, the rename remap below)
  // keeps working untouched.
  let LINKS_META = {};
  try {
    const j = JSON.parse(fs.readFileSync(LINKS_FILE, "utf8"));
    LINKS = j.links || {};
    LINKS_META = j.meta || {};
  } catch {}
  const saveLinks = () => { bump(); try { fs.writeFileSync(LINKS_FILE, JSON.stringify({ links: LINKS, meta: LINKS_META }, null, 2)); } catch {} };
  // v2.40: the bug behind corrupted links found 2026-09-24
  // ("Leopard Gecko - ArtFlex x26.gcode" linked to a Cat 3MF, etc.) was the
  // open-session watcher trusting whichever gcode changed FIRST in the shared
  // folder, with no check that it was actually the file just opened. The fix
  // below (see /api/models/open) name-matches every candidate; this runs the
  // same check once at boot against whatever the old code already wrote, and
  // drops anything that fails it rather than carrying a plausible-looking lie
  // forward. Nothing here touches the file on disk - only which shelf item a
  // gcode is credited to.
  //
  // 2.52.6: only links WITHOUT a meta entry are judged here - those are the
  // ones written before 2.40, which is what this check exists for. A link
  // with meta was written by the current code: manual links are the person's
  // own call, and unverified watcher links are kept on purpose and flagged in
  // the UI (see /api/models/open). Judging those too wiped every recent link
  // that didn't name-match on each restart (15 lost on 2026-12-06, one of
  // them manual).
  {
    let dropped = 0;
    for (const [gname, rel] of Object.entries(LINKS)) {
      if (LINKS_META[gname]) continue;
      const id = identity(rel, ATTRS[rel]);
      const hits = id.title
        ? creditFor(gname, [{ key: rel, norm: normName(id.title), name: normName(id.title).replace(/ /g, "") }],
                    id.designer ? [normName(id.designer)] : [])
        : [];
      if (hits.length) LINKS_META[gname] = { verified: true, at: (LINKS_META[gname] && LINKS_META[gname].at) || Date.now(), type: (LINKS_META[gname] && LINKS_META[gname].type) || "u1" };
      else { delete LINKS[gname]; delete LINKS_META[gname]; dropped++; }
    }
    if (dropped) {
      hublog("info", "models: dropped " + dropped + " gcode link(s) that don't name-match their 3MF - " +
        "an older version could link the wrong file when two prints finished slicing at once. " +
        "Relink the real ones by hand from the Models tab.");
      saveLinks();
    }
  }

  // ---- v2.40: print requests (from 3MF Explorer) -----------------------------
  // Someone marks a 3MF "for print" in 3MF Explorer; Explorer's own server
  // (not their browser - see the token check below) forwards it here keyed by
  // the file's absolute path. The models folder is the one shelf both tools
  // read, so path.relative gives this module's own `rel` directly - no fuzzy
  // cross-referencing between the two apps' different ideas of a file's name.
  // The sha256 Explorer already knows rides along for the record (a rename on
  // either side doesn't strand it), but is not required to make the match.
  const REQUESTS_FILE = path.join(ctx.baseDir, "models-requests.json");
  let REQUESTS = {};
  try { REQUESTS = JSON.parse(fs.readFileSync(REQUESTS_FILE, "utf8")).requests || {}; } catch {}
  const saveRequests = () => { bump(); try { fs.writeFileSync(REQUESTS_FILE, JSON.stringify({ requests: REQUESTS }, null, 2)); } catch {} };

  // A shared secret so 3mf-explorer's server can call the endpoint below
  // without a Hub login session (the two apps run on the same machine but
  // share no cookie jar). Generated once, kept in config.json under models -
  // NOT echoed by /api/config (settings.js's publicCfg() is a fixed field
  // list and never includes the models block) - and the owner copies the same
  // value into 3mf-explorer/config.json's `hub.token`.
  function explorerToken() {
    try {
      const c = (ctx.cfg.models && typeof ctx.cfg.models === "object") ? ctx.cfg.models : {};
      if (c.explorerToken) return c.explorerToken;
      const t = crypto.randomBytes(24).toString("hex");
      ctx.cfg.models = { ...c, explorerToken: t };
      ctx.saveConfig();
      return t;
    } catch (e) { hublog("warn", "models: could not persist an explorerToken - " + e.message); return null; }
  }
  const EXPLORER_TOKEN = explorerToken();

  // If `rel` has a pending request AND a gcode link (just-made or already on
  // file), push the Dispatch job and mark the request dispatched. Called from
  // both directions - after a new request (the link may already exist) and
  // after a new/changed link (a request may already be waiting on it) - so
  // the order the request and the slicing happen in doesn't matter.
  //
  // What gets queued is ONE print of that gcode. The "x24" in
  // "Penguin - Designer x24.gcode" is how many pieces are on that one plate
  // (the same number Worth printing divides by); it is recorded on the
  // request as `pieces`, not turned into 24 prints. The first cut of this
  // (unreleased) queued N prints - a request for one plate of 24 penguins
  // would have printed 576.
  //
  // Never throws: it runs from a timer and from routes, and Dispatch's file
  // lookup can fail on a busy share (EBUSY seen live 2026-09-29, which came
  // up as an unhandled rejection).
  function maybeAutoDispatch(rel, gname) {
    try { return autoDispatch(rel, gname); }
    catch (e) { hublog("warn", "models: print request for " + rel + " could not be queued yet - " + (e && e.message || e)); return null; }
  }
  // 2.48: every gcode linked to rel that is still in its type's folder, with
  // what a person needs to tell the plates apart (pieces from the "x24" in
  // the name, and the slicer's time estimate when the Hub has read it).
  function linkedGcodes(rel) {
    const out = [];
    for (const k of Object.keys(LINKS)) {
      if (LINKS[k] !== rel) continue;
      const type = (LINKS_META[k] && LINKS_META[k].type) || "u1";
      let info = null;
      try { info = ctx.fileInfo(k, type); } catch {}
      if (info && info.exists === false) continue;          // linked once, deleted since
      out.push({ gcode: k, type, pieces: qtyFromName(k), est_minutes: (info && info.estMinutes) || null });
    }
    return out;
  }
  // Queue ONE print of each named gcode for rel's request and mark it
  // dispatched. Returns { job, jobs } (job = the first, what callers have
  // always been handed) or null when Dispatch took none of them.
  function queueFor(rel, gcodes) {
    const req = REQUESTS[rel];
    const create = ctx.use("dispatch.createJob");
    if (!req || !create) return null;
    const jobs = [], done = [];
    let pieces = 0, counted = true;
    for (const g of gcodes) {
      const type = (LINKS_META[g] && LINKS_META[g].type) || "u1";
      let r = create({ file: g, type, qty: 1, needs_finish: false, source: "print-request" });
      if (r.duplicate) r = { job: r.duplicate, joined: true };   // already waiting in the queue: the request rides on that job
      if (r.error) {
        hublog("warn", "models: print request for " + rel + " matched " + g + " but Dispatch refused it - " + r.error);
        continue;
      }
      const p = qtyFromName(g);                              // null when the name has no count
      if (p) pieces += p; else counted = false;
      jobs.push(r.job); done.push(g);
    }
    if (!jobs.length) return null;
    req.status = "dispatched"; req.gcode = done[0]; req.job_id = jobs[0].id; req.qty = 1;
    req.pieces = counted ? pieces : null; req.dispatchedAt = Date.now();
    if (done.length > 1) { req.gcodes = done; req.job_ids = jobs.map(j => j.id); } else { delete req.gcodes; delete req.job_ids; }
    delete req.choices;
    saveRequests();
    hublog("info", "models: print request " + rel + " -> queued 1 print of " + done.join(", ") + (req.pieces ? " (" + req.pieces + " pieces)" : "") + " (job " + jobs.map(j => j.id).join(", ") + ")");
    return { job: jobs[0], jobs };
  }
  // 2.48: ASK WHEN THERE IS MORE THAN ONE PLATE. Until now a request took
  // the first gcode linked to the 3MF - the oldest link on file - so a model
  // sliced as both an x4 and an x12 plate printed whichever was linked first,
  // and a multi-part model (Body / Head / Jetpack, one link each) printed
  // only its first part. Danny, 2026-11-26: "Ask". So:
  //   - a gcode that was just sliced or linked FOR this 3MF (gname), when it
  //     is the only one linked, is the answer to the request, as before;
  //   - exactly one linked gcode is queued, as before;
  //   - two or more: nothing is queued. The request waits as "choose" with
  //     the plates listed, and POST /api/models/print-request/choose (the
  //     "pick a plate" badge on the Models tab) queues the ones picked.
  function autoDispatch(rel, gname) {
    const req = REQUESTS[rel];
    if (!req || !/^(requested|choose)$/.test(req.status)) return null;
    if (!ctx.use("dispatch.createJob")) return null;        // Dispatch module off
    // (Only while nothing has been asked yet. Once the request is waiting on
    // a choice, a new link or a fresh slice joins the list instead of printing.)
    if (req.status === "requested" && gname && LINKS[gname] === rel && Object.keys(LINKS).filter(k => LINKS[k] === rel).length === 1) { const r = queueFor(rel, [gname]); return r && r.job; }
    const linked = linkedGcodes(rel);
    if (linked.length > 1) {
      const was = req.status + "|" + (req.choices || []).map(c => c.gcode).join("|");
      req.status = "choose"; req.choices = linked;
      if (was !== req.status + "|" + linked.map(c => c.gcode).join("|")) {
        saveRequests();
        hublog("info", "models: print request " + rel + " has " + linked.length + " gcode files linked - waiting for a choice (" + linked.map(c => c.gcode).join(", ") + ")");
      }
      return null;
    }
    if (req.status === "choose") return null;               // was asked, a plate went away since: still the person's call
    // A link whose file has gone is still tried, so Dispatch's refusal lands in the log as it always has.
    const g = linked.length ? linked[0].gcode : Object.keys(LINKS).find(k => LINKS[k] === rel);
    if (!g) return null;
    const r = queueFor(rel, [g]);
    return r && r.job;
  }
  // Keep a waiting request's list of plates true after a link changes under it.
  function refreshChoices(rel) {
    const req = REQUESTS[rel];
    if (!req || req.status !== "choose") return;
    req.choices = linkedGcodes(rel);
    saveRequests();
  }

  // v2.33: the printers' job history, one answer kept per printer. Moonraker
  // holds the history on the printer; the Hub asks each one (3.5 s, in
  // parallel) and keeps the last good list, so a printer that is off for the
  // night still counts what it printed. Refreshed after ten minutes or on
  // Rescan.
  const HIST = new Map();            // url -> { at, jobs }
  const HIST_TTL_MS = 10 * 60 * 1000;
  let HIST_AT = 0, HIST_BUSY = null;
  async function historyJobs(force) {
    const printers = ctx.printers || [];
    if (!force && HIST_AT && Date.now() - HIST_AT < HIST_TTL_MS) return summarize(printers);
    if (!HIST_BUSY) HIST_BUSY = Promise.all(printers.map(async p => {
      const base = printerUrl(p);
      if (!base) return;
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 3500);
        const r = await fetch(base + "/server/history/list?limit=1000&order=desc", { signal: ctrl.signal });
        clearTimeout(to);
        if (!r.ok) return;
        const jobs = ((((await r.json()).result) || {}).jobs) || [];
        HIST.set(base, { at: Date.now(), jobs: jobs.map(j => ({ filename: j.filename || "", status: j.status || "" })) });
      } catch {}
    })).then(() => { HIST_AT = Date.now(); }).finally(() => { HIST_BUSY = null; });
    await HIST_BUSY;
    return summarize(printers);
  }
  function summarize(printers) {
    const jobs = [];
    let answered = 0;
    for (const p of printers) {
      const h = HIST.get(printerUrl(p));
      if (!h) continue;
      answered++;
      jobs.push(...h.jobs);
    }
    return { jobs, printers: answered, of: printers.length, at: HIST_AT };
  }
  // An item as the tab sees it: folders, then attributes, then the
  // convention target and whether the file already sits there.
  function decorate(it) {
    const a = ATTRS[it.rel];
    const sp = split(it.rel);                      // v2.36: live split (format folders), not the one saved with the index
    const id = identity(it.rel, a);
    const target = id.designer && id.title ? conventionRel(id.designer, id.title, id.group) : null;
    return { ...it, ...sp, creator: a && a.designer ? cleanPart(a.designer) : aliasOf(sp.creator), folder_creator: sp.creator, name: a && a.name ? cleanPart(a.name) : sp.name,
             attrs: a ? { designer: a.designer || "", name: a.name || "" } : null, target, conventional: !!target && target === it.rel,
             requested: REQUESTS[it.rel] || null };   // v2.40: print requests from 3MF Explorer
  }
  function creatorsOf(items) {
    const cmap = new Map();
    for (const it of items) cmap.set(it.creator, (cmap.get(it.creator) || 0) + 1);
    return [...cmap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  }
  // H12 (2.45): the decorated shelf and its designer counts, kept until the
  // index or any input of decorate() changes. /api/models used to run
  // decorate() over every item and count designers again on every request -
  // a phone paging through 4,000 cards did that forty times.
  const DECO = { index: null, at: 0, ver: -1, wrap: -1, all: null, creators: null, builds: 0 };
  function decoratedAll(ix) {
    if (DECO.all && DECO.index === ix && DECO.at === ix.at && DECO.ver === DATA_VER && DECO.wrap === WRAP_VER) return DECO.all;
    DECO.index = ix; DECO.at = ix.at; DECO.ver = DATA_VER; DECO.wrap = WRAP_VER;
    DECO.all = ix.items.map(decorate);
    DECO.creators = creatorsOf(DECO.all);
    DECO.builds++;
    return DECO.all;
  }
  // "Most printed" matches every printed gcode against every title; keep the
  // counts until the shelf or the history moves.
  const PRINTED = { all: null, histAt: 0, counts: null };
  function printCountsFor(all, h) {
    if (PRINTED.counts && PRINTED.all === all && PRINTED.histAt === h.at) return PRINTED.counts;
    PRINTED.all = all; PRINTED.histAt = h.at;
    PRINTED.counts = printCounts(all, h.jobs, LINKS);
    return PRINTED.counts;
  }

  // H22 (2.44): how far a walk has got, for the tab's progress line. A first
  // scan of 4,000 files on a share used to show "rescanning…" with nothing
  // moving, which reads as hung.
  let WALK_PROGRESS = { walked: 0, dirs: 0, since: 0 };
  async function walk() {
    const c = conf();
    const items = [];
    let truncated = false;
    WALK_PROGRESS = { walked: 0, dirs: 0, since: Date.now() };
    async function rec(dir, rel, depth) {
      let ents;
      try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
      WALK_PROGRESS.dirs++;
      for (const it of ents) {
        if (items.length >= MAX_FILES) { truncated = true; return; }
        if (it.isDirectory()) {
          if (SKIP_DIR.test(it.name)) continue;
          if (depth < MAX_DEPTH) await rec(path.join(dir, it.name), rel + it.name + "/", depth + 1);
          continue;
        }
        if (!/\.3mf$/i.test(it.name)) continue;
        if (PROTECTED.test(it.name)) continue;          // H1: never a card
        let st = null;
        try { st = await fs.promises.stat(path.join(dir, it.name)); } catch { continue; }
        const r = rel + it.name;
        items.push({ rel: r, ...split(r), size: st.size, mtime: st.mtimeMs });
        WALK_PROGRESS.walked = items.length;
      }
    }
    let dirMtime = 0;
    try { dirMtime = (await fs.promises.stat(c.folder)).mtimeMs; }
    catch (e) {
      LAST_ERR = "folder not reachable: " + c.folder;
      // A share that is off for a minute must not erase a good index. Keep
      // the last one (marked) and only say "missing" when there never was one.
      if (INDEX && INDEX.folder === c.folder && INDEX.items.length) { INDEX.unreachable = Date.now(); return INDEX; }
      INDEX = { at: Date.now(), folder: c.folder, dirMtime: 0, items: [], creators: [], missing: true };
      return INDEX;
    }
    await rec(c.folder, "", 0);
    // v2.36: which top-level folders are format folders is a fact about the
    // whole shelf, so it is known only after the walk; re-split with it.
    setWrappers(detectWrappers(items.map(it => it.rel), c.wrappers));
    for (let i = 0; i < items.length; i++) items[i] = { ...items[i], ...split(items[i].rel) };
    items.sort((a, b) => a.creator.localeCompare(b.creator) || a.model.localeCompare(b.model) || a.name.localeCompare(b.name));
    const cmap = new Map();
    for (const it of items) cmap.set(it.creator, (cmap.get(it.creator) || 0) + 1);
    const creators = [...cmap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
    LAST_ERR = null;
    INDEX = { at: Date.now(), folder: c.folder, dirMtime, items, creators, truncated };
    saveIndex();
    hublog("info", "models: indexed " + items.length + " 3MF file" + (items.length === 1 ? "" : "s") + " in " + c.folder + (truncated ? " (capped)" : ""));
    return INDEX;
  }
  function refresh() {
    if (WALKING) return WALKING;
    WALKING = walk().catch(e => { LAST_ERR = e.message; return INDEX; }).finally(() => { WALKING = null; });
    return WALKING;
  }
  // Answers from what is known NOW and kicks the walk off in the background.
  // The only time a request waits is when nothing at all has ever been
  // indexed for this folder - and even then it gives up after a few seconds
  // and answers "scanning", so the tab can draw and poll.
  async function index(force) {
    const c = conf();
    const usable = INDEX && INDEX.folder === c.folder;
    if (force || !usable) {
      const p = refresh();
      if (usable) return INDEX;
      const timeout = new Promise(r => setTimeout(() => r(null), 4000));
      const got = await Promise.race([p, timeout]);
      return got || { at: 0, folder: c.folder, dirMtime: 0, items: [], creators: [], scanning: true };
    }
    let dirMtime = INDEX.dirMtime;
    try { dirMtime = (await fs.promises.stat(c.folder)).mtimeMs; } catch {}
    if (dirMtime !== INDEX.dirMtime || Date.now() - INDEX.at > INDEX_TTL_MS) refresh();   // stale-while-revalidate, always
    return INDEX;
  }
  // Safe absolute path for a rel from the index (or any rel under the folder).
  function safePath(rel) {
    const c = conf();
    const p = path.resolve(c.folder, String(rel || "").replace(/\//g, path.sep));
    if (!p.startsWith(c.folder + path.sep)) return null;
    if (!/\.3mf$/i.test(p)) return null;
    return p;
  }

  // ---- routes -----------------------------------------------------------------
  app.get("/api/models", async (req, res) => {
    const q = req.query || {};
    const ix = await index(String(q.refresh || "") === "1");
    const match = nameMatcher(q.q);
    const creator = q.creator ? String(q.creator) : null;
    // v2.30: attributes ride over the folders before anything filters or counts.
    const all = decoratedAll(ix);
    // v2.40: a request for a file the walk never lists (anything under a "_"
    // folder, e.g. _repair - SKIP_DIR hides those so half-sorted
    // files stay off the tab) still gets a card under Requested. Built
    // straight from the request and kept out of normal browsing and the
    // designer list; thumb/open/link all go through safePath, which allows it.
    const onShelf = new Set(ix.items.map(it => it.rel));
    // Stats are async and only taken when the Requested view asks (no sync
    // fs on the share in a handler - the Hub rule since 2.26.2).
    const offReqs = Object.values(REQUESTS).filter(r => !onShelf.has(r.rel));
    const wantOff = String(q.requested || "") === "1" && !creator;
    const offStats = wantOff ? await Promise.all(offReqs.map(r => { const p = safePath(r.rel); return p ? fs.promises.stat(p).catch(() => null) : null; })) : [];
    const offShelf = !wantOff ? [] : offReqs.map((r, i) => {
      const st = offStats[i];
      const sp = split(r.rel);
      // a designer of "_repair" is just the holding folder's name - show none
      // Explorer's values come from 3MF metadata: undo HTML escaping, and a
      // "Folder\Sub\Name" title keeps only its last part.
      const unesc = s => String(s || "").replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"');
      const d = r.designer && !String(r.designer).startsWith("_") ? unesc(r.designer) : "";
      const t = unesc(r.title).split(/[\\/]/).pop().trim();
      return { rel: r.rel, ...sp, creator: d ? cleanPart(d) : "",
               model: t ? cleanPart(t) : sp.model, size: st ? st.size : 0, mtime: st ? st.mtimeMs : 0,
               attrs: null, target: null, conventional: false, requested: r, off_shelf: true, missing: !st };
    });
    let list = all;
    // v2.36: "__none__" is the loose files. It used to be "", which is also
    // "no filter", so the (no folder) row lit up with All designers and
    // clicking it showed everything.
    if (creator) list = list.filter(it => it.creator === (creator === "__none__" ? "" : creator));
    // v2.40: the "Requested" filter/badge - what was marked in 3MF
    // Explorer. "1" shows anything with a request (pending or already
    // dispatched); requested_total below covers the badge even while some
    // other filter is narrowing `list`.
    if (String(q.requested || "") === "1") list = list.filter(it => !!it.requested).concat(offShelf);
    if (q.q) list = list.filter(it => match((it.group ? it.group + "/" : "") + it.creator + "/" + it.model + "/" + it.name));
    // v2.33: order. "random" answers with the seed it used so the next page
    // of the same shuffle can ask for it back; "printed" carries the count on
    // each item and says how many printers' history it comes from.
    const sort = SORTS.includes(String(q.sort)) ? String(q.sort) : "designer";
    const seed = sort === "random" ? ((parseInt(q.seed, 10) >>> 0) || (crypto.randomBytes(4).readUInt32LE(0) || 1)) : null;
    let printed = null;
    if (sort === "printed") {
      const h = await historyJobs(String(q.refresh || "") === "1");
      const pc = printCountsFor(all, h);
      printed = { printers: h.printers, of: h.of, jobs: pc.jobs, matched: pc.matched, at: h.at };
      list = sortItems(list, sort, { counts: pc.counts }).map(it => ({ ...it, prints: pc.counts.get(it.rel) || 0 }));
    } else list = sortItems(list, sort, { seed });
    const offset = Math.max(0, parseInt(q.offset, 10) || 0);
    const limit = Math.min(200, Math.max(1, parseInt(q.limit, 10) || PAGE_DEFAULT));
    const c = conf();
    res.json({
      folder: ix.folder, missing: !!ix.missing, unreachable: ix.unreachable || null, scanning: !!ix.scanning, error: LAST_ERR,
      indexed_at: ix.at, refreshing: !!WALKING, truncated: !!ix.truncated,
      scan_progress: WALKING ? { walked: WALK_PROGRESS.walked, dirs: WALK_PROGRESS.dirs, since: WALK_PROGRESS.since, last_total: ix.items.length } : undefined,
      aliases: ALIASES,   // H22: folder name -> display name
      total_all: all.length, total: list.length, offset, limit,
      sort, seed, printed,
      requested_total: all.filter(it => it.requested).length + offReqs.length,   // v2.40 (+ requests off the shelf)
      creators: DECO.creators,
      // H12: ?debug=1 shows how many times the shelf was decorated since boot,
      // so the harness can prove a second request did not do it again.
      debug: String(q.debug || "") === "1" ? { decorations: DECO.builds } : undefined,
      items: list.slice(offset, offset + limit),
      orcaExe: c.orcaExe, orca_found: fs.existsSync(c.orcaExe),
      u1_template: (await u1Template()).path, u1_template_set: c.u1Template,
      pretune: ptConf(),                                      // 2.46: for the Folder panel
      house: houseView()                                      // 2.47.1: the shop rules, for the same panel
    });
  });

  // H22 (2.44): the designer alias map. POST { aliases: { "folder": "Display" } }
  // replaces the whole map (blank value = drop that alias).
  app.get("/api/models/aliases", (req, res) => res.json({ aliases: ALIASES, unsorted: UNSORTED }));
  app.post("/api/models/aliases", (req, res) => {
    const b = (req.body || {}).aliases;
    if (!b || typeof b !== "object" || Array.isArray(b)) return res.status(400).json({ error: "Body needs { aliases: { folder: display } }" });
    const next = {};
    for (const [k, v] of Object.entries(b)) {
      const from = String(k).trim().slice(0, 120), to = String(v == null ? "" : v).trim().slice(0, 120);
      if (from && to) next[from] = to;
    }
    ALIASES = next; saveAliases();
    hublog("info", "models: designer aliases saved (" + Object.keys(ALIASES).length + ")");
    res.json({ ok: true, aliases: ALIASES });
  });

  // ---- v2.30: attributes, rename to the convention, delete ---------------------
  const itemFor = rel => (INDEX && INDEX.items.find(it => it.rel === rel)) || null;
  // POST /api/models/attrs { file, designer?, name? } - blank clears that one.
  app.post("/api/models/attrs", (req, res) => {
    const b = req.body || {};
    const rel = String(b.file || "");
    if (!safePath(rel)) return res.status(404).json({ error: "not in the models folder" });
    const cur = { ...(ATTRS[rel] || {}) };
    if ("designer" in b) { const v = cleanPart(b.designer); if (v) cur.designer = v; else delete cur.designer; }
    if ("name" in b) { const v = cleanPart(b.name); if (v) cur.name = v; else delete cur.name; }
    if (Object.keys(cur).length) { cur.at = Date.now(); ATTRS[rel] = cur; } else delete ATTRS[rel];
    saveAttrs();
    const it = itemFor(rel);
    res.json({ ok: true, item: it ? decorate(it) : null, attrs: ATTRS[rel] || null });
  });
  // GET /api/models/target?file= - where Rename would put it, and why not.
  app.get("/api/models/target", (req, res) => {
    const rel = String(req.query.file || "");
    if (!safePath(rel)) return res.status(404).json({ error: "not in the models folder" });
    const id = identity(rel, ATTRS[rel]);
    const target = id.designer && id.title ? conventionRel(id.designer, id.title, id.group) : null;
    res.json({ file: rel, designer: id.designer, title: id.title, target, already: target === rel, missing: [!id.designer ? "designer" : null, !id.title ? "name" : null].filter(Boolean) });
  });
  // POST /api/models/rename { file } - move to <Designer>/<Title>/<Designer> - <Title>.3mf
  app.post("/api/models/rename", async (req, res) => {
    const rel = String((req.body || {}).file || "");
    const from = safePath(rel);
    if (!from) return res.status(404).json({ error: "not in the models folder" });
    if (PROTECTED.test(path.basename(from))) return res.status(409).json({ error: PROTECTED_MSG });
    const id = identity(rel, ATTRS[rel]);
    if (!id.designer || !id.title) return res.status(400).json({ error: "Set the " + (!id.designer ? "designer" : "name") + " first (Attributes), then rename" });
    const newRel = conventionRel(id.designer, id.title, id.group);
    if (newRel === rel) return res.json({ ok: true, rel, unchanged: true });
    const to = safePath(newRel);
    if (!to) return res.status(400).json({ error: "that designer or name cannot be a folder name" });
    if (PROTECTED.test(path.basename(to))) return res.status(409).json({ error: PROTECTED_MSG });
    try { await fs.promises.access(from); } catch { return res.status(404).json({ error: "file not found: " + rel }); }
    // Never rename over something: the share refuses silently, and a second
    // copy with the same name is a real possibility in a downloaded library.
    let exists = false; try { await fs.promises.access(to); exists = true; } catch {}
    if (exists) return res.status(409).json({ error: "A file is already at " + newRel + " - change the name, or delete one of them" });
    try {
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.rename(from, to);
    } catch (e) { return res.status(500).json({ error: "could not move the file: " + e.message }); }
    // Carry the attributes and the index entry to the new name; the walk will
    // agree with this on its next pass, and the tab does not have to wait.
    if (ATTRS[rel]) { ATTRS[newRel] = ATTRS[rel]; delete ATTRS[rel]; saveAttrs(); }
    let item = null;
    if (INDEX) {
      const i = INDEX.items.findIndex(it => it.rel === rel);
      let st = null; try { st = await fs.promises.stat(to); } catch {}
      const next = { rel: newRel, ...split(newRel), size: st ? st.size : (i >= 0 ? INDEX.items[i].size : 0), mtime: st ? st.mtimeMs : Date.now() };
      if (i >= 0) INDEX.items[i] = next; else INDEX.items.push(next);
      let moved = false;
      for (const k of Object.keys(LINKS)) if (LINKS[k] === rel) { LINKS[k] = newRel; moved = true; }
      if (moved) saveLinks();
      INDEX.items.sort((a, b) => a.creator.localeCompare(b.creator) || a.model.localeCompare(b.model) || a.name.localeCompare(b.name));
      INDEX.creators = creatorsOf(INDEX.items);
      saveIndex();
      item = decorate(next);
    }
    hublog("info", "models: renamed " + rel + " -> " + newRel);
    res.json({ ok: true, rel: newRel, from: rel, item });
  });
  // POST /api/models/delete { file } - permanent (owner's call, 2026-09-23),
  // behind the client's own confirm. Only ever a .3mf under the folder.
  app.post("/api/models/delete", async (req, res) => {
    const rel = String((req.body || {}).file || "");
    const p = safePath(rel);
    if (!p) return res.status(404).json({ error: "not in the models folder" });
    if (PROTECTED.test(path.basename(p))) {
      hublog("warn", "models: refused to delete " + rel + " - U1 template file");
      return res.status(409).json({ error: PROTECTED_MSG });
    }
    try { await fs.promises.unlink(p); }
    catch (e) { return res.status(e.code === "ENOENT" ? 404 : 500).json({ error: e.code === "ENOENT" ? "file not found: " + rel : "could not delete: " + e.message }); }
    if (ATTRS[rel]) { delete ATTRS[rel]; saveAttrs(); }
    if (INDEX) {
      const n = INDEX.items.length;
      INDEX.items = INDEX.items.filter(it => it.rel !== rel);
      let dropped = false;
      for (const k of Object.keys(LINKS)) if (LINKS[k] === rel) { delete LINKS[k]; dropped = true; }
      if (dropped) saveLinks();
      if (INDEX.items.length !== n) { INDEX.creators = creatorsOf(INDEX.items); saveIndex(); }
    }
    hublog("info", "models: deleted " + rel);
    res.json({ ok: true, rel });
  });

  // ---- v2.38: Convert to U1 (issue #5) --------------------------------------
  // Writes "<name> (U1).3mf" beside the original: the designer's process
  // (prime tower, walls, infill, supports...) on the U1's printer and
  // filament presets. The rules are in u1convert.js. The original is never
  // touched and an existing (U1) copy is never overwritten.
  // Template: models.u1Template when set (and only that), else
  // u1_template.3mf at the top of the models folder, else the Slice tab's
  // template. Looked up at most once a minute for the list; fresh on convert.
  let TPL = { at: 0, path: null, tried: [] };
  async function u1Template(force) {
    if (!force && Date.now() - TPL.at < 60000) return TPL;
    const c = conf();
    const tried = c.u1Template ? [path.resolve(ctx.baseDir, c.u1Template)]
      : [path.join(c.folder, "u1_template.3mf"), path.resolve(ctx.baseDir, c.slicerTemplate)];
    let found = null;
    for (const p of tried) if (await fs.promises.stat(p).then(st => st.isFile(), () => false)) { found = p; break; }
    TPL = { at: Date.now(), path: found, tried };
    return TPL;
  }
  app.post("/api/models/convert", async (req, res) => {
    const rel = String((req.body || {}).file || "");
    const from = safePath(rel);
    if (!from) return res.status(404).json({ error: "not in the models folder" });
    const c = conf();
    const t = await u1Template(true);
    if (!t.path) return res.status(409).json({ error: c.u1Template
      ? "No U1 template at " + t.tried[0] + ". Fix the path under ⚙ Folder, or clear it to use u1_template.3mf in the models folder."
      : "No U1 template yet. In Snapmaker Orca, pick the Snapmaker U1 and the filaments you usually load, save any small project as u1_template.3mf in " + c.folder + " (or set its path under ⚙ Folder), then convert again.", template: null, tried: t.tried });
    const newRel = U1C.outName(rel);
    const to = safePath(newRel);
    if (!to) return res.status(400).json({ error: "that name cannot be written" });
    if (await fs.promises.stat(to).then(() => true, () => false))
      return res.status(409).json({ error: "Already converted - " + newRel.split("/").pop() + " is next to it. Open that one, or delete it to convert again.", exists: true, rel: newRel });
    let src, tpl;
    try { [src, tpl] = await Promise.all([fs.promises.readFile(from), fs.promises.readFile(t.path)]); }
    catch (e) { return res.status(e.code === "ENOENT" ? 404 : 500).json({ error: "could not read " + (e.path === t.path ? "the template" : "the file") + ": " + e.message }); }
    const prof = await U1C.profiles(c.orcaExe);
    let r;
    try { r = U1C.convert(src, tpl, { keys: prof.keys, names: prof.names }); }
    catch (e) { return res.status(422).json({ error: e.message }); }
    if (r.already) return res.json({ ok: true, already: true, rel, printer: r.printer });
    try { await fs.promises.writeFile(to, r.buffer, { flag: "wx" }); }
    catch (e) { return res.status(e.code === "EEXIST" ? 409 : 500).json({ error: e.code === "EEXIST" ? "Already converted - " + newRel.split("/").pop() + " is next to it." : "could not write the U1 copy: " + e.message, rel: newRel }); }
    // The designer set on the original is the copy's designer too.
    if (ATTRS[rel] && ATTRS[rel].designer) { ATTRS[newRel] = { designer: ATTRS[rel].designer, at: Date.now() }; saveAttrs(); }
    let item = null;
    if (INDEX) {
      const next = { rel: newRel, ...split(newRel), size: r.buffer.length, mtime: Date.now() };
      INDEX.items = INDEX.items.filter(it => it.rel !== newRel).concat([next]);
      INDEX.items.sort((a, b) => a.creator.localeCompare(b.creator) || a.model.localeCompare(b.model) || a.name.localeCompare(b.name));
      INDEX.creators = creatorsOf(INDEX.items);
      saveIndex();
      item = decorate(next);
    }
    hublog("info", "models: converted to U1: " + rel + " -> " + newRel + " (" + r.carried.length + " process settings kept, preset " + r.process.id + " " + r.process.how + ", profiles " + prof.source + ")");
    res.json({
      ok: true, rel: newRel, from: rel, item, printer: r.printer, process: r.process,
      kept: r.kept, carried: r.carried, skipped: r.skipped,
      mismatched: r.mismatched, over4: r.over4, remapped: r.remapped, notes: r.notes, changed: r.changed,
      template: t.path, profiles: prof.source
    });
  });

  // The tuning switch, the daily limit and the house rules from a request
  // body (only the fields it carries change). Works on a copy: returns
  // { error } and changes nothing, or { next, changed }.
  function applyHouse(b, cur) {
    const next = { ...cur };
    let changed = false;
    // 2.46: tune on Mark for print, and the daily limit on new answers.
    if ("pretune" in b) { next.pretune = b.pretune !== false && b.pretune !== "false"; changed = true; }
    if ("pretuneDailyMax" in b) {
      const n = Number(b.pretuneDailyMax);
      if (b.pretuneDailyMax === "" || b.pretuneDailyMax == null || !Number.isFinite(n) || n < 0) return { error: "The daily limit should be a whole number, 0 or more" };
      next.pretuneDailyMax = Math.floor(n); changed = true;
    }
    // 2.47.1: the shop rules the AI works inside. A blank infill or minimum
    // layer turns that rule off (stored as null); the pattern must be one of
    // Orca's. The flexi designer list is one name per line (or an array).
    if ("houseInfill" in b || "houseMinLayer" in b || "housePattern" in b || "housePrimeVolume" in b || "houseRibLength" in b || "houseTowerBrim" in b || "houseBrimGap" in b || "housePrimeTower" in b || "houseIdleTemp" in b || "houseSupports" in b || "houseTrayPrime" in b || "houseTrayPrimeIdle" in b) {
      const h = { ...((next.house && typeof next.house === "object") ? next.house : {}) };
      const cur0 = TUNE.houseConf(next);
      if ("houseInfill" in b) {
        const s = String(b.houseInfill == null ? "" : b.houseInfill).trim().replace(/%$/, "");
        const n = Number(s);
        if (s && !(Number.isFinite(n) && n >= 0 && n <= 100)) return { error: "Infill should be a percentage from 0 to 100, or blank to let the AI choose" };
        h.infill = s ? n : null;
      } else if (h.infill === undefined) h.infill = cur0.infillPct;
      if ("houseMinLayer" in b) {
        const s = String(b.houseMinLayer == null ? "" : b.houseMinLayer).trim().replace(/\s*mm$/i, "");
        const n = Number(s);
        if (s && !(Number.isFinite(n) && n >= 0.04 && n <= 0.32)) return { error: "The minimum layer height should be from 0.04 to 0.32 mm, or blank for no minimum" };
        h.minLayer = s ? n : null;
      } else if (h.minLayer === undefined) h.minLayer = cur0.minLayer;
      if ("housePattern" in b) {
        // 2.47.10: blank turns the pattern rule off (it is its own rule now)
        const p = String(b.housePattern || "").trim().toLowerCase();
        if (p && !TUNE.TUNE.sparse_infill_pattern.vals.includes(p)) return { error: "The infill pattern should be one of Orca's (gyroid, grid, cubic, …), or blank to let the AI choose" };
        h.pattern = p || null;
      }
      // 2.47.5: the prime tower's size (blank = off, the file's own stands)
      const tw = [["housePrimeVolume", "primeVolume", 1, 150, "The prime volume should be from 1 to 150 mm3, or blank to keep each file's"],
                  ["houseRibLength", "ribLength", 0, 50, "The prime tower rib length should be from 0 to 50 mm, or blank to keep each file's"],
                  ["houseTowerBrim", "towerBrim", 0, 20, "The prime tower brim should be from 0 to 20 mm, or blank to keep each file's"],
                  // 2.47.8: a part brim is outer only with this gap (blank = each file's brim)
                  ["houseBrimGap", "brimGap", 0, 2, "The brim gap should be from 0 to 2 mm, or blank to keep each file's brim"]];
      for (const [field, key, lo, hi, msg] of tw) {
        if (!(field in b)) continue;
        const s = String(b[field] == null ? "" : b[field]).trim().replace(/\s*(mm3|mm³|mm)$/i, "");
        const n = Number(s);
        if (s && !(Number.isFinite(n) && n >= lo && n <= hi)) return { error: msg };
        h[key] = s ? n : null;
      }
      // 2.47.12: the prime tower itself (blank = each file's, 0 off, 1 on)
      // and the idle temperature parked heads hold (blank = each file's).
      if ("housePrimeTower" in b) {
        const s = String(b.housePrimeTower == null ? "" : b.housePrimeTower).trim();
        const n = s ? TUNE.normalize("enable_prime_tower", s) : null;
        if (n && n.error) return { error: "The prime tower rule should be Off or On, or blank to keep each file's" };
        h.primeTower = n ? n.value : null;
      }
      if ("houseIdleTemp" in b) {
        const s = String(b.houseIdleTemp == null ? "" : b.houseIdleTemp).trim().replace(/\s*(°\s*c|°|c)$/i, "");
        const n = s ? TUNE.normalize("idle_temperature", s) : null;
        if (n && n.error) return { error: "The idle temperature should be a whole number from 0 to 300 °C, or blank to keep each file's" };
        h.idleTemp = n ? Number(n.value) : null;
      }
      // 2.53: prime into the waste tray (blank or 0 = off, 1 = on) and how
      // long a head must sit idle before it is primed (blank = 2 minutes).
      // Applied at send by core/print.js, to every file, tuned or not.
      if ("houseTrayPrime" in b) {
        const s = String(b.houseTrayPrime == null ? "" : b.houseTrayPrime).trim();
        if (s && s !== "0" && s !== "1") return { error: "Prime into the waste tray should be On, or not set" };
        h.trayPrime = s === "1" ? "1" : null;
      }
      if ("houseTrayPrimeIdle" in b) {
        const s = String(b.houseTrayPrimeIdle == null ? "" : b.houseTrayPrimeIdle).trim().replace(/\s*min(utes)?$/i, "");
        const n = Number(s);
        if (s && (!Number.isInteger(n) || n < 0 || n > 120)) return { error: "The idle time before a tray prime should be a whole number of minutes from 0 to 120, or blank for 2" };
        h.trayPrimeIdle = s ? n : null;
      }
      // 2.48.3: Supports - "ai" (Follow the AI) or blank (off)
      if ("houseSupports" in b) {
        const s = String(b.houseSupports == null ? "" : b.houseSupports).trim().toLowerCase();
        if (s && s !== "ai") return { error: "The Supports rule should be Follow the AI, or not set" };
        h.supports = s || null;
      }
      next.house = h; changed = true;
    }
    if ("flexiDesigners" in b) {
      const raw = Array.isArray(b.flexiDesigners) ? b.flexiDesigners : String(b.flexiDesigners || "").split(/\r?\n/);
      const seen = new Set();
      next.flexiDesigners = raw.map(x => String(x || "").trim()).filter(x => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
      changed = true;
    }
    // 2.47.10: the forced rules (Settings > House rules): { orcaKey: value },
    // each checked against TUNE; blank or null turns that one off.
    if ("houseForce" in b) {
      const f = b.houseForce;
      if (!f || typeof f !== "object" || Array.isArray(f)) return { error: "The house rules should be a list of settings" };
      const h = { ...((next.house && typeof next.house === "object") ? next.house : {}) };
      const force = { ...((h.force && typeof h.force === "object") ? h.force : {}) };
      const meta = Object.fromEntries(TUNE.HOUSE_FORCE.map(r => [r.key, r]));
      for (const [k, v] of Object.entries(f)) {
        if (!meta[k]) return { error: k + " is not a setting the house rules can set" };
        const s = v == null ? "" : String(v).trim();
        if (!s) { delete force[k]; continue; }
        const n = TUNE.normalize(k, s);
        if (n.error) return { error: meta[k].label + ": " + n.error + " (or leave it blank for no rule)" };
        force[k] = n.value;
      }
      h.force = force;
      next.house = h; changed = true;
    }
    // Rules that no file could follow at once are refused together.
    if (changed) { const why = TUNE.houseConflict(TUNE.houseConf(next)); if (why) return { error: why }; }
    return { next, changed };
  }

  // v2.27.1: a blank folder field no longer clears the setting. The form
  // drew blank inputs while the list was still loading, and a Save pressed
  // then wiped the folder back to the default (2026-09-22, access.log:
  // two saves, list gone). Blank = keep; { clear: true } is the way to reset.
  app.post("/api/models/settings", async (req, res) => {
    const b = req.body || {};
    const cur = (ctx.cfg.models && typeof ctx.cfg.models === "object") ? ctx.cfg.models : {};
    const next = { ...cur };
    const f = "folder" in b ? String(b.folder || "").trim() : null;
    if (f) next.folder = f; else if (b.clear === true) delete next.folder;
    ctx.cfg.models = next;
    if ("orcaExe" in b) {
      const sl = (ctx.cfg.slicer && typeof ctx.cfg.slicer === "object") ? { ...ctx.cfg.slicer } : {};
      const x = String(b.orcaExe || "").trim();
      if (x) sl.orcaExe = x; else if (b.clear === true) delete sl.orcaExe;
      ctx.cfg.slicer = sl;
    }
    // v2.38: the U1 template for Convert to U1. Blank keeps; clear resets.
    if ("u1Template" in b) {
      const x = String(b.u1Template || "").trim();
      if (x) next.u1Template = x; else if (b.clear === true) delete next.u1Template;
      ctx.cfg.models = next;
    }
    // 2.46 / 2.47.1 / 2.47.10: the tuning switch, the daily limit and the
    // house rules. The Settings card saves them through /api/models/house;
    // this route still takes the same fields so older pages and scripts work.
    const ha = applyHouse(b, next);
    if (ha.error) return res.status(400).json({ error: ha.error });
    if (ha.changed) ctx.cfg.models = ha.next;
    if (!ctx.saveConfig()) return res.status(500).json({ error: ctx.saveConfigError() });
    refresh();
    TPL.at = 0;
    const c = conf();
    const t = await u1Template(true);
    res.json({ ok: true, folder: c.folder, folder_found: fs.existsSync(c.folder), orcaExe: c.orcaExe, orca_found: fs.existsSync(c.orcaExe), u1_template: t.path, u1_template_set: c.u1Template, pretune: ptConf(), house: houseView() });
  });

  // 2.47.10: the House rules card in Settings. GET draws it; POST saves the
  // same fields as above (pretune, pretuneDailyMax, house*, flexiDesigners)
  // plus houseForce. All or nothing: one bad value and nothing is saved.
  // A change applies to the next tune; copies already tuned are not touched.
  app.get("/api/models/house", (req, res) => {
    res.json({ pretune: ptConf(), house: houseView() });
  });
  app.post("/api/models/house", (req, res) => {
    const b = req.body || {};
    const cur = (ctx.cfg.models && typeof ctx.cfg.models === "object") ? ctx.cfg.models : {};
    const ha = applyHouse(b, cur);
    if (ha.error) return res.status(400).json({ error: ha.error });
    if (ha.changed) {
      ctx.cfg.models = ha.next;
      if (!ctx.saveConfig()) { ctx.cfg.models = cur; return res.status(500).json({ error: ctx.saveConfigError() }); }
    }
    res.json({ ok: true, pretune: ptConf(), house: houseView() });
  });

  // Thumbnail: the plate PNG the designer saved inside the file, cached on
  // local disk keyed by path + mtime, so a 20 MB project on the share is
  // opened once, not on every scroll.
  const THUMB_MEM = new Map();
  app.get("/api/models/thumb", async (req, res) => {
    const p = safePath(req.query.file);
    if (!p) return res.status(404).end();
    let st; try { st = await fs.promises.stat(p); } catch { return res.status(404).end(); }
    const key = crypto.createHash("sha1").update(p).digest("hex").slice(0, 16) + "." + Math.round(st.mtimeMs);
    const cf = path.join(THUMB_DIR, key + ".png");
    res.setHeader("Cache-Control", "private, max-age=86400");
    if (THUMB_MEM.has(key)) return res.type("png").send(THUMB_MEM.get(key));
    try {
      const buf = await fs.promises.readFile(cf);
      THUMB_MEM.set(key, buf); if (THUMB_MEM.size > 200) THUMB_MEM.delete(THUMB_MEM.keys().next().value);
      return res.type("png").send(buf);
    } catch {}
    try {
      const png = await withZip(p, async z => { const e = pickThumb(z.entries); return e ? z.content(e) : null; });
      if (!png) { return res.status(404).end(); }
      THUMB_MEM.set(key, png); if (THUMB_MEM.size > 200) THUMB_MEM.delete(THUMB_MEM.keys().next().value);
      fs.promises.writeFile(cf, png).then(() => pruneThumbs()).catch(() => {});
      res.type("png").send(png);
    } catch { res.status(422).end(); }
  });
  let PRUNING = false;
  async function pruneThumbs() {
    if (PRUNING) return; PRUNING = true;
    try {
      const names = await fs.promises.readdir(THUMB_DIR);
      if (names.length <= THUMB_MAX) return;
      const stats = await Promise.all(names.map(async n => { try { return { n, at: (await fs.promises.stat(path.join(THUMB_DIR, n))).atimeMs }; } catch { return null; } }));
      stats.filter(Boolean).sort((a, b) => a.at - b.at).slice(0, names.length - THUMB_MAX).forEach(s => fs.promises.unlink(path.join(THUMB_DIR, s.n)).catch(() => {}));
    } catch {} finally { PRUNING = false; }
  }

  const INFO = new Map();
  // One file's project info (colors, objects, printer), cached by path+mtime.
  // Throws { status, error } the routes turn into HTTP.
  async function infoFor(rel) {
    const p = safePath(rel);
    if (!p) throw { status: 404, error: "not in the models folder" };
    let st; try { st = await fs.promises.stat(p); } catch { throw { status: 404, error: "file not found" }; }
    const key = p + ":" + st.mtimeMs;
    if (INFO.has(key)) return INFO.get(key);
    try {
      const parts = await withZip(p, async z => {
        const ps = z.entries.find(e => e.name === "Metadata/project_settings.config");
        const ms = z.entries.find(e => e.name === "Metadata/model_settings.config");
        return [ps ? await z.content(ps) : null, ms ? await z.content(ms) : null];
      });
      const info = { file: rel, size: st.size, mtime: st.mtimeMs, ...infoFromParts(parts[0], parts[1]) };
      INFO.set(key, info); if (INFO.size > 500) INFO.delete(INFO.keys().next().value);
      return info;
    } catch (e) { throw { status: 422, error: "could not read the 3MF: " + e.message }; }
  }
  app.get("/api/models/info", async (req, res) => {
    try { res.json(await infoFor(req.query.file)); }
    catch (e) { res.status(e.status || 500).json({ error: e.error || String(e && e.message || e) }); }
  });
  // H22 (2.44): the cards that just scrolled into view ask in one request
  // instead of one each (60 per page over the tunnel). files = rel,rel,...
  // (URL-encoded, up to 60); six are read at a time.
  app.get("/api/models/info-batch", async (req, res) => {
    const files = String(req.query.files || "").split(",").map(x => decodeURIComponent(x)).filter(Boolean).slice(0, 60);
    const out = {};
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(6, files.length) }, async () => {
      while (i < files.length) {
        const rel = files[i++];
        try { out[rel] = await infoFor(rel); } catch (e) { out[rel] = { error: e.error || "unreadable" }; }
      }
    }));
    res.json({ items: out });
  });

  // Open in Orca on the Hub computer, then watch the gcode folder for what
  // comes out. Same behavior as the Slice tab's button (hardware-verified
  // 2026-08-29: Snapmaker Orca opens a 3MF passed as its one argument).
  let SEQ = 0;
  const SESSIONS = new Map();
  // v2.42: the launch-and-watch half as a function. rel is the LIBRARY file
  // the session belongs to (the gcode it produces is linked to rel); what Orca
  // actually opens is launchPath - the file itself, or a tuned scratch copy of
  // it. Resolves { status, body }.
  async function openSession(rel, launchPath, slug, extra) {
    const b = { file: rel };
    const p = launchPath;
    const c = conf();
    if (!fs.existsSync(c.orcaExe)) return { status: 503, body: { error: "Snapmaker Orca not found at " + c.orcaExe + " - set the path in Settings → Models" } };
    let gdir; try { gdir = ctx.gcodeFolderFor(slug); } catch { gdir = null; }
    // v2.35.1: the snapshot is async and rare. It used to be readdirSync plus
    // one statSync per gcode every 3 s for the half hour a session watches.
    // Over SMB a stat is tens of ms, so a 356-file library cost ~14 s of
    // blocked event loop per tick, every tick: the whole Hub answered
    // /api/version in 7 s and looked dead (profiled live 2026-09-26, 97% of
    // samples in stat). Now one async stat of the folder per tick, a listing
    // only when the folder's mtime moved (a new file moves it; a rewrite in
    // place does not), and a parallel async sweep at most every 20 s to
    // catch the rewrite. Nothing here blocks the loop.
    const snap = async () => {
      if (!gdir) return new Map();
      let names; try { names = (await fs.promises.readdir(gdir)).filter(f => /\.gcode$/i.test(f)); } catch { return new Map(); }
      const mt = await Promise.all(names.map(f => fs.promises.stat(path.join(gdir, f)).then(st => st.mtimeMs, () => 0)));
      return new Map(names.map((f, i) => [f, mt[i]]));
    };
    const dirStamp = () => gdir ? fs.promises.stat(gdir).then(st => st.mtimeMs, () => 0) : Promise.resolve(0);
    const before = await snap();
    let dirMtime = await dirStamp();
    try { await launchOnDesktop(c.orcaExe, p); }
    catch (e) { return { status: 500, body: { error: "could not launch Orca: " + e.message } }; }
    const sid = ++SEQ;
    const s = { id: sid, file: String(b.file), type: slug, state: "watching", launchedAt: Date.now(), newGcode: null, ...(extra || {}) };
    SESSIONS.set(sid, s);
    // v2.40: what this 3MF is called, so a saved gcode can be checked against
    // it rather than trusted on arrival order - see the fix note just below.
    const id0 = identity(String(b.file), ATTRS[String(b.file)]);
    let lastSweep = Date.now(), busy = false;
    const iv = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if (Date.now() - s.launchedAt > 1800000) { s.state = "timeout"; clearInterval(iv); return; }
        if (!gdir) return;
        const dm = await dirStamp();
        const sweep = Date.now() - lastSweep > 20000;
        if (dm === dirMtime && !sweep) return;
        dirMtime = dm;
        if (sweep) lastSweep = Date.now();
        // v2.40 FIX: this used to link whichever gcode changed FIRST in the
        // shared folder - fine alone in the folder, wrong the moment a
        // second print finishes slicing (or a printer drops a completed
        // file there) during the same half-hour window. That's exactly how
        // models-links.json ended up with "Leopard Gecko" pointing at a Cat
        // 3MF (found 2026-09-28). Now every name that changed this tick is
        // scored against the opened 3MF's own title (the same
        // normName/creditFor match "most printed" already trusts, with the
        // designer stripped as noise so "Title - Designer x24.gcode" still
        // hits); the best match wins. Only when nothing matches does it fall
        // back to the old first-changed guess - flagged unverified so the
        // UI can say so and the manual link tool (below) can fix it.
        const changed = [];
        for (const [name, mtime] of await snap()) if (!before.has(name) || before.get(name) !== mtime) changed.push(name);
        if (!changed.length) return;
        let best = null;
        for (const name of changed) {
          const hits = id0.title
            ? creditFor(name, [{ key: name, norm: normName(id0.title), name: normName(id0.title).replace(/ /g, "") }],
                        id0.designer ? [normName(id0.designer)] : [])
            : [];
          if (hits.length) { best = name; break; }
        }
        const name = best || changed[0];
        s.state = "done"; s.newGcode = name; s.doneAt = Date.now(); s.verified = !!best; clearInterval(iv);
        LINKS[name] = s.file;                              // v2.33: "most printed" counts this gcode toward this file
        LINKS_META[name] = { verified: !!best, at: Date.now(), type: slug };
        saveLinks();
        // The library snapshot re-walks on its own: a new file changes the
        // folder's mtime, which listLibrary checks on the next request.
        hublog("info", "models: Orca saved " + name + " (from " + s.file + ")" +
          (best ? "" : " [unverified - " + changed.length + " file(s) changed in " + gdir + ", none matched the title]"));
        maybeAutoDispatch(s.file, name);                    // v2.40: print-request pipeline
      } finally { busy = false; }
    }, 3000);
    if (iv.unref) iv.unref();
    hublog("info", "models: opened in Orca: " + s.file + (p !== safePath(rel) ? " (tuned copy " + p + ")" : ""));
    return { status: 200, body: { ok: true, session: s } };
  }
  app.post("/api/models/open", async (req, res) => {
    const b = req.body || {};
    const p = safePath(b.file);
    if (!p || !(await fs.promises.stat(p).then(() => true, () => false))) return res.status(404).json({ error: "not in the models folder: " + String(b.file || "") });
    // 2.46: a file tuned on Mark for print opens as its tuned copy;
    // { original: true } (the card's "original" button) opens it as it is.
    const t = b.original ? null : await pretunedFor(String(b.file));
    const r = await openSession(String(b.file), t ? t.copy : p, String(b.type || "u1"),
      t ? { tuned: { pretuned: true, copy: t.copy, applied: t.applied, skipped: t.skipped, summary: t.summary, converted: t.converted || null } } : undefined);
    res.status(r.status).json(r.body);
  });

  // ---- v2.42: Open in Orca with the suggested settings ----------------------
  // The ✦ Settings panel's suggestion, loaded into a SCRATCH copy of the 3MF
  // and opened in Orca. The library file is never written: the copy lives in
  // <hub>/orca-tuned/<one folder per open>/<same file name>, so Orca's gcode
  // comes out under the model's own name (Send to Dispatch and print requests
  // still match it), and a folder is removed three days after it was made.
  // Keep the tuned project by Save As in Orca; otherwise it simply goes away.
  // A project for another printer is converted to U1 first, in memory, the
  // same way Convert to U1 does it - opened as-is, Orca would ask for a
  // printer and throw the suggested process values away with the designer's.
  // Uses the cached suggestion when there is one, so no second charge.
  const TUNED_DIR = path.join(ctx.baseDir, "orca-tuned");
  const TUNED_KEEP_MS = 3 * 24 * 3600 * 1000;
  async function pruneTuned() {
    let names; try { names = await fs.promises.readdir(TUNED_DIR); } catch { return; }
    await Promise.all(names.map(async n => {
      const d = path.join(TUNED_DIR, n);
      try { const st = await fs.promises.stat(d); if (Date.now() - st.mtimeMs > TUNED_KEEP_MS) await fs.promises.rm(d, { recursive: true, force: true }); } catch {}
    }));
  }
  // 2.46: the convert-and-tune step on its own, shared by the button below and
  // the Mark for print tuner. Reads the library file, makes it a U1 project
  // in memory when it was set up for another printer, and writes the
  // suggested settings in. Never writes anything; resolves
  // { status: 200, buffer, applied, skipped, converted } or { status, error }.
  // 2.47: what the house rules need to know about this file. facts is the
  // suggester's measurement (null when an answer was loaded by key without
  // it - then painted supports count as unknown, the safe side).
  function houseFor(rel, facts, sug) {
    const fx = ctx.use("advisor.flexiFor");
    const m = (ctx.cfg && typeof ctx.cfg.models === "object" && ctx.cfg.models) || {};
    // 2.48.2: ticked "Flexi - no supports" in the Deck - supports go off
    // (tuning.js flexiOffRules), whatever the file or the AI says.
    const flexi = REQUESTS[rel] && REQUESTS[rel].flexi === true ? { flexi: true, why: "marked flexi in the Deck", noSupports: true }
      : fx ? fx(rel, facts) : TUNE.isFlexi({ texts: [rel], designer: TUNE.designerFromRel(rel), designers: TUNE.flexiList(m) });
    const supportPaint = facts && facts.ok ? ((facts.support_paint || {}).painted_tris || 0) : null;
    // 2.47.1: the farm's own rules (Folder panel), not the built-in numbers.
    return { flexi, supportPaint, structural: (sug && sug.structural) || { is: false, why: null }, rules: TUNE.houseConf(m) };
  }
  async function buildTuned(from, settings, house) {
    const c = conf();
    let src;
    try { src = await fs.promises.readFile(from); } catch (e) { return { status: 500, error: "could not read the file: " + e.message }; }
    let converted = null;
    if (!U1C.isU1(src)) {
      const t = await u1Template(true);
      if (!t.path) return { status: 409, error: "This project is set up for another printer, so it has to become a U1 project first, and that needs the U1 template (the same one Convert to U1 uses). Save one from Snapmaker Orca as u1_template.3mf in " + c.folder + ", or set its path under ⚙ Folder." };
      let tpl; try { tpl = await fs.promises.readFile(t.path); } catch (e) { return { status: 500, error: "could not read the U1 template: " + e.message }; }
      const prof = await U1C.profiles(c.orcaExe);
      let r;
      try { r = U1C.convert(src, tpl, { keys: prof.keys, names: prof.names }); }
      catch (e) { return { status: 422, error: e.message }; }
      if (!r.already) { src = r.buffer; converted = { from: r.printer.from, kept: r.kept }; }
    }
    let tuned;
    try { tuned = TUNE.tuneBuffer(src, settings, house); }
    catch (e) { return { status: 422, error: "could not load the settings into the project: " + e.message }; }
    return { status: 200, buffer: tuned.buffer, applied: tuned.applied, skipped: tuned.skipped, converted };
  }
  app.post("/api/models/open-tuned", async (req, res) => {
    const b = req.body || {};
    const rel = String(b.file || "");
    const from = safePath(rel);
    if (!from || !(await fs.promises.stat(from).then(() => true, () => false))) return res.status(404).json({ error: "not in the models folder: " + rel });
    const c = conf();
    if (!fs.existsSync(c.orcaExe)) return res.status(503).json({ error: "Snapmaker Orca not found at " + c.orcaExe + " - set the path in Settings → Models" });
    const suggest = ctx.use("advisor.suggestModel");
    if (!suggest) return res.status(503).json({ error: "AI pre-flight is turned off - turn it on in Settings to get suggested settings" });
    const idx = b.printer == null || b.printer === "" ? null : Number(b.printer);
    // v2.41 (field, 2026-10-12): load EXACTLY the suggestion on screen. The
    // panel's printer list had been switched from U3 to U7 after the answer
    // came back, so the button asked again for U7, got a different answer,
    // and loaded settings the owner never saw. The page now sends the key of
    // the answer it is showing; only without one (an older page) is the
    // suggester asked.
    let sr;
    if (b.key) {
      const byKey = ctx.use("advisor.suggestionByKey");
      const rec = byKey ? byKey(String(b.key)) : null;
      if (!rec || rec.file !== rel) return res.status(409).json({ error: "That suggestion is no longer saved - press Ask, then open it again." });
      sr = { status: 200, body: { ...rec, cached: true } };
    } else sr = await suggest(rel, Number.isInteger(idx) ? idx : null, false);
    if (sr.status !== 200) return res.status(sr.status).json(sr.body);
    const settings = ((sr.body && sr.body.suggestion) || {}).settings || [];
    const tuned = await buildTuned(from, settings, houseFor(rel, sr.body.facts || null, sr.body.suggestion));
    if (tuned.status !== 200) return res.status(tuned.status).json({ error: tuned.error });
    const converted = tuned.converted;
    const dir = path.join(TUNED_DIR, Date.now().toString(36) + "-" + crypto.randomBytes(3).toString("hex"));
    const out = path.join(dir, path.basename(from));
    try { await fs.promises.mkdir(dir, { recursive: true }); await fs.promises.writeFile(out, tuned.buffer); }
    catch (e) { return res.status(500).json({ error: "could not write the scratch copy: " + e.message }); }
    pruneTuned().catch(() => {});
    const info = { applied: tuned.applied, skipped: tuned.skipped, converted, cached: !!sr.body.cached, cost: sr.body.cached ? 0 : (sr.body.cost == null ? null : sr.body.cost), copy: out };
    hublog("info", "models: tuned copy of " + rel + ": " + tuned.applied.length + " setting(s) applied, " + tuned.skipped.length + " not applied" + (converted ? ", converted from " + converted.from : ""));
    const r = await openSession(rel, out, String(b.type || "u1"), { tuned: info });
    if (r.status === 200) Object.assign(r.body, info);
    res.status(r.status).json(r.body);
  });
  app.get("/api/models/sessions", (req, res) => {
    const cutoff = Date.now() - 3600000;
    for (const [id, s] of SESSIONS) if (s.state !== "watching" && (s.doneAt || s.launchedAt) < cutoff) SESSIONS.delete(id);
    // 2.43.0: a finished session's job is done once its gcode is in Dispatch,
    // whether it was sent from the strip or queued any other way (the file
    // list, a second session for the same gcode). Those leave the strip.
    for (const [id, s] of SESSIONS) if (s.state === "done" && inDispatch(s)) SESSIONS.delete(id);
    res.json({ sessions: [...SESSIONS.values()].sort((a, b) => b.launchedAt - a.launchedAt) });
  });
  function inDispatch(s) {
    if (s.queued) return true;
    const jobsOf = ctx.use("dispatch.jobs");
    if (!jobsOf || !s.newGcode) return false;
    const type = String(s.type || "u1");
    return (jobsOf() || []).some(j => j.state !== "done" && j.file === s.newGcode && String(j.type || "u1") === type);
  }
  app.post("/api/models/sessions/dismiss", (req, res) => { SESSIONS.delete(Number((req.body || {}).id)); res.json({ ok: true }); });
  // v2.40: "Send to Dispatch" on a finished Orca session, done HERE so it can
  // only ever happen once per session. The button used to post straight to
  // Dispatch and remember "Queued ✓" only in the page; every redraw of the
  // strip (each poll, each new Open in Orca) put the button back, and the
  // strip stays up for an hour - the likeliest source of the duplicate jobs
  // found 2026-09-29. Now the session records the job, the strip shows it,
  // and a second press answers with the same job.
  app.post("/api/models/sessions/send", (req, res) => {
    const s = SESSIONS.get(Number((req.body || {}).id));
    if (!s || s.state !== "done" || !s.newGcode) return res.status(404).json({ error: "no finished Orca session with that id" });
    if (s.queued) return res.json({ ok: true, already: true, job_id: s.queued.job_id });
    const create = ctx.use("dispatch.createJob");
    if (!create) return res.status(503).json({ error: "Dispatch is turned off" });
    let r;
    try { r = create({ file: s.newGcode, type: s.type || "u1", qty: 1, source: "models-orca" }); }
    catch (e) { return res.status(500).json({ error: "could not queue it: " + (e && e.message || e) }); }
    if (r.duplicate) { s.queued = { job_id: r.duplicate.id, at: Date.now(), existing: true }; return res.json({ ok: true, already: true, existing: true, job_id: r.duplicate.id }); }
    if (r.error) return res.status(r.status || 400).json({ error: r.error });
    s.queued = { job_id: r.job.id, at: Date.now() };
    res.json({ ok: true, job_id: r.job.id });
  });

  // ---- v2.40: print-request intake (3mf-explorer -> here) --------------------
  // POST /api/models/print-request { path, sha256?, designer?, title? } - a
  // server-to-server call from 3mf-explorer's own Node process, not a person's
  // browser (Explorer holds the Hub token in ITS config.json and sends it as
  // X-U1-Token; a Hub login session works too, for testing by hand).
  // v2.40.2: Explorer and the Hub can name the same library differently.
  // Explorer reads it through a mapped drive (X:\_MMF), while the Hub, running
  // as a Windows service with no mapped drives, reads the share itself
  // (\\server\share\_MMF) - and Explorer may be on another PC entirely. So a
  // request is matched by its place INSIDE the library: the path as given
  // first, then its tails, longest first, and the first that is a real file
  // under this Hub's folder wins. Comparing absolute paths across machines
  // or mount names is what broke: every Mark for print failed "not on the
  // shelf" once the Hub moved to the UNC path (2026-10-05).
  async function relOnShelf(abs, folder) {
    const isFile = p => fs.promises.stat(p).then(s => s.isFile(), () => false);
    const direct = path.relative(folder, abs).split(path.sep).join("/");
    const dp = safePath(direct);
    if (dp && await isFile(dp)) return direct;
    const parts = String(abs).split(/[\\/]+/).filter(Boolean);
    for (let k = 1; k < parts.length; k++) {
      const rel = parts.slice(k).join("/");
      const p = safePath(rel);
      if (p && await isFile(p)) return rel;
    }
    return null;
  }
  // H7: compare the shared secret in constant time (crypto.timingSafeEqual on
  // equal-length digests), and an unset token never matches a missing header.
  function tokenMatches(tok) {
    if (!EXPLORER_TOKEN || typeof tok !== "string" || !tok) return false;
    const a = crypto.createHash("sha256").update(tok).digest();
    const b = crypto.createHash("sha256").update(String(EXPLORER_TOKEN)).digest();
    return crypto.timingSafeEqual(a, b);
  }
  app.post("/api/models/print-request", async (req, res) => {
    const tok = req.headers["x-u1-token"];
    if (!tokenMatches(tok) && !ctx.isAuthed(req)) return res.status(401).json({ error: "bad or missing token" });
    const b = req.body || {};
    const abs = String(b.path || "").trim();
    if (!abs) return res.status(400).json({ error: "needs { path }" });
    const c = conf();
    const rel = await relOnShelf(abs, c.folder);
    if (!rel) return res.status(404).json({ error: "not on the shelf this Hub reads (" + c.folder + "): " + abs });
    const id = identity(rel, ATTRS[rel]);
    // The same file marked again after it moved (library reorg,
    // rename) - drop the still-pending request filed under its old place.
    const sha = String(b.sha256 || "");
    if (sha) for (const k of Object.keys(REQUESTS)) {
      if (k !== rel && REQUESTS[k].sha256 === sha && REQUESTS[k].status === "requested") delete REQUESTS[k];
    }
    const prevTune = (REQUESTS[rel] && REQUESTS[rel].tune) || null;   // 2.46: a re-mark keeps its tune
    // 2.48.2: the Deck's "Flexi - no supports" box rides along on every mark
    // (true or false), and a change re-tunes the file even if it was tuned.
    const prevFlexi = !!(REQUESTS[rel] && REQUESTS[rel].flexi);
    const flexiMark = b.flexi === true;
    REQUESTS[rel] = {
      rel, sha256: String(b.sha256 || "") || (REQUESTS[rel] && REQUESTS[rel].sha256) || "",
      designer: String(b.designer || id.designer || ""), title: String(b.title || id.title || ""),
      requestedAt: Date.now(), status: "requested", ...(flexiMark ? { flexi: true } : {}), ...(prevTune ? { tune: prevTune } : {})
    };
    saveRequests();
    hublog("info", "models: print request for " + rel + " (from 3MF Explorer)");
    // 2.46: tune it in the background - unless it is tuned or being tuned
    // already (a tuned file that changed since is re-queued when opened).
    if (!prevTune || !/^(tuned|queued|running)$/.test(prevTune.status) || prevFlexi !== flexiMark) queueTune(rel);
    const job = maybeAutoDispatch(rel);                     // a link may already exist
    // 2.48: choose = more than one gcode is linked, so nothing was queued and the Hub is asking which.
    res.json({ ok: true, rel, request: REQUESTS[rel], dispatched: !!job, job: job || null, choose: REQUESTS[rel].status === "choose" });
  });
  // 2.48: POST /api/models/print-request/choose { file, gcodes: [name, ...] }
  // answers a request that is waiting on a choice of plates: one print of
  // each gcode named is queued. Only gcodes linked to that file right now
  // are accepted; if the list moved (one was unlinked or deleted since the
  // badge was drawn) nothing is queued and the fresh list comes back. Behind
  // the Hub login like every route but the intake above.
  app.post("/api/models/print-request/choose", (req, res) => {
    const b = req.body || {};
    const rel = String(b.file || "");
    const q = REQUESTS[rel];
    if (!q) return res.status(404).json({ error: "no request for " + rel });
    if (q.status !== "choose") return res.status(409).json({ error: "this request is not waiting on a choice", request: q });
    const want = [...new Set((Array.isArray(b.gcodes) ? b.gcodes : []).map(g => String(g || "").trim()).filter(Boolean))];
    if (!want.length) return res.status(400).json({ error: "pick at least one gcode", request: q });
    if (!ctx.use("dispatch.createJob")) return res.status(503).json({ error: "Dispatch is turned off, so nothing can be queued", request: q });
    const linked = linkedGcodes(rel);
    const names = new Set(linked.map(c => c.gcode));
    const gone = want.filter(g => !names.has(g));
    if (gone.length) {
      q.choices = linked; saveRequests();
      return res.status(409).json({ error: "no longer linked to this model: " + gone.join(", "), request: q });
    }
    let r = null;
    try { r = queueFor(rel, want); }
    catch (e) { hublog("warn", "models: print request for " + rel + " could not be queued - " + (e && e.message || e)); }
    if (!r) return res.status(502).json({ error: "Dispatch did not take it - the Hub log says why", request: q });
    res.json({ ok: true, rel, request: REQUESTS[rel], jobs: r.jobs });
  });
  // The pairing token, for the ⚙ Folder panel: paste it into 3MF Explorer's
  // config.json hub.token. Behind the Hub login like every other route.
  app.get("/api/models/pairing", (req, res) => {
    res.json({ token: EXPLORER_TOKEN || null, url: req.protocol + "://" + req.get("host") });
  });
  app.get("/api/models/print-requests", (req, res) => {
    res.json({ requests: Object.values(REQUESTS).sort((a, b) => b.requestedAt - a.requestedAt), explorer_token_set: !!EXPLORER_TOKEN });
  });
  // Clear a request (printed, or marked by mistake) without touching the link.
  app.post("/api/models/print-request/clear", (req, res) => {
    const rel = String((req.body || {}).file || "");
    if (!REQUESTS[rel]) return res.status(404).json({ error: "no request for " + rel });
    delete REQUESTS[rel];
    saveRequests();
    dropTuned(rel);
    res.json({ ok: true, rel });
  });

  // ---- 2.46: Mark for print tunes the 3MF in the background ------------------
  // Danny (2026-10-25): "when I hit the mark for print button, the file could
  // be analyzed and saved with the best settings before it ever gets to the
  // slicer." Every Mark for print - from 3MF Explorer or Designer Deck - lands
  // in the route above, so this is the one place that sees them all. The
  // request answers at once; the suggester (the ✦ Settings button's, with no
  // printer picked, since none is chosen at mark time) runs here one file at a
  // time, and its answer is written into a COPY of the file under
  // <hub>/pretuned/<one folder per file>/<same name>. The library file is
  // never written. Open in Orca then opens the copy (the session still
  // belongs to the library file, so its gcode links and auto-dispatches the
  // same way), and Open original opens the file as it is. A file changed
  // since its tune opens as it is and is tuned again - never a stale copy.
  // Files with no Orca settings (PrusaSlicer projects) are skipped before
  // anything is sent, and a daily limit counts only answers that cost money,
  // so a burst of marks cannot run up a bill. models.pretune (default OFF since 2.47.1) and
  // models.pretuneDailyMax (default 25) in config.json, both set from the
  // Folder panel.
  const PRETUNE_DIR = path.join(ctx.baseDir, "pretuned");
  const PRETUNE_FILE = path.join(ctx.baseDir, "models-pretune.json");
  let PT_DAY = { day: "", n: 0 };
  fs.promises.readFile(PRETUNE_FILE, "utf8").then(t => { const j = JSON.parse(t); if (j && j.day) PT_DAY = j.day; }, () => {});
  const savePtDay = () => fs.promises.writeFile(PRETUNE_FILE, JSON.stringify({ day: PT_DAY }, null, 2)).catch(() => {});
  function ptConf() {
    const m = (ctx.cfg && typeof ctx.cfg.models === "object" && ctx.cfg.models) || {};
    const n = Number(m.pretuneDailyMax);
    // 2.47.1: OFF unless turned on. Each tune is a paid call with the file's
    // data in it, so it is something a person chooses, not an upgrade side effect.
    return { on: m.pretune === true, max: m.pretuneDailyMax != null && m.pretuneDailyMax !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 25 };
  }
  // 2.47.1: the shop rules as the Folder panel shows them.
  function houseView() {
    const m = (ctx.cfg && typeof ctx.cfg.models === "object" && ctx.cfg.models) || {};
    const r = TUNE.houseConf(m);
    // 2.47.10: force (the forced rules that are on) and forceRules (every one
    // the card can set, with TUNE's range or choices) for the Settings card
    return { infill: r.infillPct, pattern: r.pattern, minLayer: r.minLayer, primeVolume: r.primeVolume, ribLength: r.ribLength, towerBrim: r.towerBrim, brimGap: r.brimGap, primeTower: r.primeTower, idleTemp: r.idleTemp, supports: r.supports,
      // 2.53: the tray-prime rule, as stored (null = off / default time)
      trayPrime: (m.house && m.house.trayPrime === "1") ? "1" : null, trayPrimeIdle: (m.house && Number.isInteger(m.house.trayPrimeIdle)) ? m.house.trayPrimeIdle : null,
      flexiDesigners: TUNE.flexiList(m), patterns: TUNE.TUNE.sparse_infill_pattern.vals,
      force: r.force, forceRules: TUNE.houseForceMeta() };
  }
  const today = () => new Date().toLocaleDateString("en-CA");
  const ptDirFor = rel => path.join(PRETUNE_DIR, crypto.createHash("sha1").update(String(rel)).digest("hex").slice(0, 16));
  function setTune(rel, t) {
    const q = REQUESTS[rel];
    if (!q) return;
    q.tune = { ...(q.tune || {}), ...t, at: Date.now() };
    saveRequests();
  }
  function dropTuned(rel) { fs.promises.rm(ptDirFor(rel), { recursive: true, force: true }).catch(() => {}); }
  const PTQ = [];
  let PT_RUNNING = false;
  function queueTune(rel) {
    if (!ptConf().on || !/\.3mf$/i.test(rel) || !REQUESTS[rel]) return false;
    if (!PTQ.includes(rel)) PTQ.push(rel);
    setTune(rel, { status: "queued", note: null });
    setImmediate(() => { runTunes().catch(e => hublog("warn", "models: tuning stopped - " + (e && e.message || e))); });
    return true;
  }
  async function runTunes() {
    if (PT_RUNNING) return;
    PT_RUNNING = true;
    try { while (PTQ.length) await tuneOne(PTQ.shift()); }
    finally { PT_RUNNING = false; }
  }
  async function tuneOne(rel, tries = 0) {
    if (!REQUESTS[rel]) return;
    const c = ptConf();
    if (!c.on) { setTune(rel, { status: "off", note: "tuning on Mark for print is turned off" }); return; }
    const suggest = ctx.use("advisor.suggestModel");
    const adv = ctx.use("advisor.state");
    const st0 = adv ? adv() : null;
    if (!suggest || (st0 && st0.key_set === false)) { setTune(rel, { status: "skipped", note: "not tuned - AI pre-flight is off or has no API key (Settings → AI pre-flight)" }); return; }
    const from = safePath(rel);
    const st = from ? await fs.promises.stat(from).catch(() => null) : null;
    if (!st) { setTune(rel, { status: "failed", note: "the file is no longer in the models folder" }); return; }
    // An Orca or Bambu project carries Metadata/project_settings.config; a
    // PrusaSlicer project does not, and there is nothing to write into it.
    let orca = false;
    try { orca = await withZip(from, z => z.entries.some(e => e.name === "Metadata/project_settings.config")); } catch {}
    if (!orca) { setTune(rel, { status: "skipped", note: "not tuned - this file has no Orca settings to change (a PrusaSlicer project?)" }); return; }
    if (PT_DAY.day !== today()) PT_DAY = { day: today(), n: 0 };
    if (PT_DAY.n >= c.max) { setTune(rel, { status: "skipped", note: "not tuned - today's limit of " + c.max + " new suggestion" + (c.max === 1 ? "" : "s") + " is used up. Ask from the card's ✦ Settings, or raise the limit under ⚙ Folder." }); return; }
    setTune(rel, { status: "running", note: null });
    const sr = await suggest(rel, null, false);
    if (sr.status === 409 && /already running/.test((sr.body && sr.body.error) || "") && tries < 8) {
      setTune(rel, { status: "queued", note: "waiting for another suggestion to finish" });
      await new Promise(r => { const t = setTimeout(r, 15000); if (t.unref) t.unref(); });
      return tuneOne(rel, tries + 1);
    }
    if (sr.status !== 200) { setTune(rel, { status: "failed", note: "not tuned - " + ((sr.body && sr.body.error) || "the suggester answered " + sr.status) }); return; }
    if (!sr.body.cached) { PT_DAY.n++; savePtDay(); }
    const sug = sr.body.suggestion || {};
    const house = houseFor(rel, sr.body.facts || null, sug);
    const b = await buildTuned(from, sug.settings || [], house);
    if (b.status !== 200) { setTune(rel, { status: "failed", note: "not tuned - " + b.error }); return; }
    const dir = ptDirFor(rel), out = path.join(dir, path.basename(from));
    try {
      await fs.promises.rm(dir, { recursive: true, force: true });
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(out, b.buffer);
    } catch (e) { setTune(rel, { status: "failed", note: "not tuned - could not write the tuned copy: " + e.message }); return; }
    if (!REQUESTS[rel]) { dropTuned(rel); return; }              // cleared while it was being tuned
    setTune(rel, {
      status: "tuned", note: null, copy: out, srcMtime: st.mtimeMs, srcSize: st.size, key: sr.body.key || null,
      summary: sug.summary || null, applied: b.applied, skipped: b.skipped, converted: b.converted,
      house: { flexi: !!house.flexi.flexi, why: house.flexi.why || null, structural: house.structural || null, supportPaint: house.supportPaint },
      watch: Array.isArray(sug.watch) ? sug.watch : [],
      cached: !!sr.body.cached, cost: sr.body.cached ? 0 : (sr.body.cost == null ? null : sr.body.cost)
    });
    hublog("info", "models: tuned " + rel + " on Mark for print: " + b.applied.length + " setting(s) applied, " + b.skipped.length + " not applied" +
      (sr.body.cached ? " (cached answer)" : sr.body.cost != null ? " ($" + Number(sr.body.cost).toFixed(4) + ")" : ""));
  }
  // The tuned copy to open for rel, or null (no tune, or the library file
  // changed since - then it is queued to be tuned again).
  async function pretunedFor(rel) {
    const q = REQUESTS[rel], t = q && q.tune;
    if (!t || t.status !== "tuned" || !t.copy) return null;
    const from = safePath(rel);
    const [s, cp] = await Promise.all([from ? fs.promises.stat(from).catch(() => null) : null, fs.promises.stat(t.copy).catch(() => null)]);
    if (!s || !cp) return null;
    if (s.mtimeMs !== t.srcMtime || s.size !== t.srcSize) { queueTune(rel); return null; }
    return t;
  }
  // After a restart: finish what was interrupted, and remove copies whose
  // request is gone.
  {
    const t = setTimeout(async () => {
      for (const [rel, q] of Object.entries(REQUESTS)) if (q.tune && /^(queued|running)$/.test(q.tune.status)) queueTune(rel);
      let names; try { names = await fs.promises.readdir(PRETUNE_DIR); } catch { return; }
      const keep = new Set(Object.keys(REQUESTS).map(r => path.basename(ptDirFor(r))));
      for (const n of names) if (!keep.has(n)) await fs.promises.rm(path.join(PRETUNE_DIR, n), { recursive: true, force: true }).catch(() => {});
    }, 20000);
    if (t.unref) t.unref();
  }
  // ---- end 2.46

  // ---- v2.40: the manual gcode <-> 3MF link tool ------------------------------
  // GET /api/models/gcodes?type= - every gcode in that type's folder, and
  // whether it already links somewhere, so the tab can offer "link this one."
  app.get("/api/models/gcodes", async (req, res) => {
    const slug = String(req.query.type || "u1");
    let gdir; try { gdir = ctx.gcodeFolderFor(slug); } catch { gdir = null; }
    if (!gdir) return res.json({ type: slug, folder: null, files: [] });
    let names = [];
    try { names = (await fs.promises.readdir(gdir)).filter(f => /\.gcode$/i.test(f)); } catch {}
    const files = names.map(name => ({
      name, linked: LINKS[name] || null,
      verified: LINKS[name] ? !!(LINKS_META[name] && LINKS_META[name].verified) : null
    })).sort((a, b) => a.name.localeCompare(b.name));
    res.json({ type: slug, folder: gdir, files });
  });
  // POST /api/models/link { gcode, file, type? } - one gcode at a time, since
  // one 3MF can need several (a multi-part model prints as separate gcode
  // files - "Buzz Lightyear Body/Head/Jetpack" - so call this once per part).
  // { gcode } alone (no `file`) removes that gcode's link.
  app.post("/api/models/link", (req, res) => {
    const b = req.body || {};
    const gname = String(b.gcode || "").trim();
    if (!gname) return res.status(400).json({ error: "needs { gcode }" });
    const rel = String(b.file || "").trim();
    const was = LINKS[gname] || null;                       // 2.48: a request waiting on a choice there lists it
    if (!rel) { delete LINKS[gname]; delete LINKS_META[gname]; saveLinks(); if (was) refreshChoices(was); return res.json({ ok: true, gcode: gname, unlinked: true, request: (was && REQUESTS[was]) || null }); }
    if (!safePath(rel)) return res.status(404).json({ error: "not in the models folder: " + rel });
    const slug = String(b.type || (LINKS_META[gname] && LINKS_META[gname].type) || "u1");
    LINKS[gname] = rel;
    LINKS_META[gname] = { verified: true, at: Date.now(), type: slug, manual: true };
    saveLinks();
    if (was && was !== rel) refreshChoices(was);
    hublog("info", "models: manually linked " + gname + " -> " + rel);
    const job = maybeAutoDispatch(rel, gname);
    res.json({ ok: true, gcode: gname, rel, dispatched: !!job, job: job || null, request: REQUESTS[rel] || null });
  });

  // Warm the index shortly after boot; the first click should not pay for the walk.
  const t = setTimeout(() => { refresh(); }, 4000);
  if (t.unref) t.unref();

  ctx.provide("models.index", () => INDEX);
  // v2.28: the advisor's 3MF suggester reads through the same range reader
  // and the same two-at-a-time gate, so it never opens a path outside the
  // folder and never floods the share. fn(z, { path, mtime, size }).
  ctx.provide("models.open", async (rel, fn) => {
    const p = safePath(rel);
    if (!p) throw Object.assign(new Error("not in the models folder: " + String(rel || "")), { code: "ENOENT" });
    const st = await fs.promises.stat(p);   // ENOENT propagates
    return withZip(p, z => fn(z, { path: p, mtime: st.mtimeMs, size: st.size }));
  });
  ctx.provide("models.info", (ps, ms) => infoFromParts(ps, ms));
}

module.exports = { register, infoFromEntries, infoFromParts, pickThumb, nameMatcher, split, zipOpen, withZip, identity, conventionRel, cleanPart, SORTS, normName, stripNoise, creditFor, printCounts, sortItems, seededShuffle, spreadShuffle, detectWrappers, setWrappers };
