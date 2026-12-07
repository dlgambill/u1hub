// core/trayprime.js - prime a head into the waste tray when it has sat idle (2.53).
//
// THE PROBLEM
// With the prime tower off, a head that has been parked hot starts its next
// color unprimed: the nozzle has oozed and lost pressure, so the first lines
// come out thin or with a blob. Danny, 2026-12-05: bring the tower back, or -
// preferred - have the heads prime into the waste tray before they print.
//
// WHAT WAS READ, NOT ASSUMED (U6's config and a real file, 2026-12-05)
//   * The firmware already has the routine, as a macro:
//       INNER_PREEXTRUDE_FILAMENT TEMP= LENGTH= SPEED= RETRACT_LENGTH=
//     It saves the gcode state, goes to the discard position over the tray,
//     waits for TEMP, extrudes LENGTH (20 mm), retracts RETRACT_LENGTH, runs
//     the fan 5 s, cuts and wipes the nozzle, flicks the purge into the tray,
//     returns to the idle position, fan off, and restores the gcode state.
//   * Snapmaker's tool-change gcode is:  M109 S<temp> T<n> / M400 / T<n> / ...
//     and the slicer then un-retracts by the tool-change retraction
//     (filament_retract_length_toolchange, else retract_length_toolchange;
//     5 mm in Danny's files). So the prime must end retracted by exactly that
//     much, or the un-retract that follows puts the difference on the part.
//   * The file carries its own clock:  M73 P<percent> R<minutes left>.
//
// THE RULE
// After a tool change to head n, add one line - the firmware's own routine -
// when n has not printed yet in this job (first use), or when it was parked
// idleMin minutes ago or longer. Nothing is added for the head that starts
// the print (the start gcode primes it), for a change the file makes before
// the first layer, or for a head whose tool-change retraction the file does
// not state (the Hub will not guess how far to retract).
//
// Like the bed rewrite (core/bedplan.js) this happens in the copy that streams
// to the printer; the file in the library is never changed. Pure: no hub state.
"use strict";

const { BedRewriter } = require("./bedplan.js");

const IDLE_DEFAULT = 2, IDLE_MAX = 120;

// The shop rule as stored (config.models.house.trayPrime / trayPrimeIdle) ->
// { on, idleMin }. Off unless trayPrime is "1"/true; a missing or bad idle
// time is the default.
function trayRule(house) {
  const h = house && typeof house === "object" ? house : {};
  const on = h.trayPrime === "1" || h.trayPrime === 1 || h.trayPrime === true;
  const n = Number(h.trayPrimeIdle);
  const idleMin = h.trayPrimeIdle === null || h.trayPrimeIdle === undefined || String(h.trayPrimeIdle).trim() === "" || !Number.isFinite(n) || n < 0 || n > IDLE_MAX ? IDLE_DEFAULT : Math.round(n);
  return { on, idleMin };
}

function cfgList(tail, key) {
  const m = new RegExp("^; " + key + " = ([^\\r\\n]*)", "m").exec(tail);
  return m ? m[1].trim().split(/[,;]/).map(x => x.trim()) : null;
}

// What the file itself says the prime needs: per head, how far the slicer
// un-retracts after a tool change (null when the file does not say), and
// whether the head holds a soft filament (TPU), which this routine is not
// tuned for and so is left alone.
function primeFacts(tail) {
  const fil = cfgList(tail, "filament_retract_length_toolchange"), base = cfgList(tail, "retract_length_toolchange");
  const types = cfgList(tail, "filament_type") || [];
  const retract = [], soft = [];
  for (let i = 0; i < 4; i++) {
    const a = fil && fil[i] !== undefined && fil[i] !== "" && fil[i] !== "nil" ? Number(fil[i]) : NaN;
    const b = base && base[i] !== undefined ? Number(base[i]) : NaN;
    const v = Number.isFinite(a) ? a : b;
    retract.push(Number.isFinite(v) && v > 0 && v <= 30 ? Math.round(v * 1000) / 1000 : null);
    soft.push(/TPU|TPE|FLEX/i.test(types[i] || ""));
  }
  return { retract, soft };
}

const B_M73 = Buffer.from("M73"), B_M109 = Buffer.from("M109"), B_M104 = Buffer.from("M104"), B_LAYER = Buffer.from(";LAYER_CHANGE");
const at = (buf, s, e, pat) => s + pat.length <= e && buf.compare(pat, 0, pat.length, s, s + pat.length) === 0;

class PrimeRewriter {
  // opts: { idleMin, retract: [per head], soft: [per head] }
  constructor(opts) {
    this.idleMin = opts.idleMin; this.retract = opts.retract || []; this.soft = opts.soft || [];
    this.layers = 0; this.cur = null; this.used = {}; this.parkedAt = {}; this.temp = {};
    this.t0 = null; this.now = 0;                       // minutes into the print, from M73
    this.changes = 0; this.primes = 0; this.skipped = 0; this.first = 0;
  }
  line(buf, s, e) {
    const c = buf[s];
    if (c === 0x4D) {                                   // 'M'
      if (at(buf, s, e, B_M73)) {
        const m = /\bR(\d+)/.exec(buf.toString("latin1", s, e));
        if (m) { const r = Number(m[1]); if (this.t0 === null) this.t0 = r; this.now = Math.max(this.now, this.t0 - r); }
      } else if (at(buf, s, e, B_M109) || at(buf, s, e, B_M104)) {
        const text = buf.toString("latin1", s, e).split(";")[0];
        const sm = /\bS(\d+)/.exec(text), tm = /\bT(\d)/.exec(text);
        const tool = tm ? Number(tm[1]) : this.cur;
        if (sm && tool !== null && Number(sm[1]) >= 150) this.temp[tool] = Number(sm[1]);
      }
      return null;
    }
    if (c === 0x3B) { if (at(buf, s, e, B_LAYER)) this.layers++; return null; }   // ';'
    if (c !== 0x54) return null;                        // 'T'
    const m = /^T([0-3])[ \t]*(\r?\n)?$/.exec(buf.toString("latin1", s, Math.min(e, s + 8)));
    if (!m) return null;
    const n = Number(m[1]);
    if (this.layers === 0) { this.cur = n; this.used[n] = true; return null; }   // the start gcode's own head
    if (n === this.cur) return null;
    this.changes++;
    if (this.cur !== null) this.parkedAt[this.cur] = this.now;
    const firstUse = !this.used[n];
    const idle = firstUse ? null : this.now - (this.parkedAt[n] === undefined ? this.now : this.parkedAt[n]);
    this.used[n] = true; this.cur = n;
    if (!firstUse && !(idle >= this.idleMin)) return null;
    if (!(this.retract[n] > 0) || this.soft[n]) { this.skipped++; return null; }
    this.primes++; if (firstUse) this.first++;
    const eol = m[2] || "\n";
    const add = "INNER_PREEXTRUDE_FILAMENT" + (this.temp[n] ? " TEMP=" + this.temp[n] : "") + " RETRACT_LENGTH=" + this.retract[n] +
      " ; Hub: tray prime - T" + (n + 1) + (firstUse ? " first use" : " idle " + idle + " min") + eol;
    return Buffer.concat([buf.subarray(s, e), m[2] ? Buffer.alloc(0) : Buffer.from("\n"), Buffer.from(add, "latin1")]);
  }
}

// Several line rewriters as one, each seeing what the one before produced.
// Shares the chunking of BedRewriter (lines split anywhere by the stream).
class Chain {
  constructor(parts) { this.parts = parts.filter(Boolean); this.carry = null; }
  line(buf, s, e) {
    let cur = null, cs = s, ce = e, cb = buf;
    for (const p of this.parts) {
      const r = p.line(cb, cs, ce);
      if (r) { cur = r; cb = r; cs = 0; ce = r.length; }
    }
    return cur;
  }
}
Chain.prototype.push = BedRewriter.prototype.push;
Chain.prototype.end = BedRewriter.prototype.end;

module.exports = { IDLE_DEFAULT, IDLE_MAX, trayRule, primeFacts, PrimeRewriter, Chain };
