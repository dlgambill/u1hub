// test/trayprime-checks.js - prime into the waste tray after idle (2.53).
// Pure checks on core/trayprime.js, then the whole path through the harness
// Hub to the mock U1, reading back what the printer RECEIVED. Run first
// against the tree without the feature and seen red (rule 6).
"use strict";

const fs = require("fs");
const path = require("path");

module.exports = async function (ok, t) {
  const { REPO, jget, jpost, sleep, mockU1, portU1, gcodeDir } = t;
  const B_ = x => x.body || {};
  let P = null;
  try { P = require(path.join(REPO, "core", "trayprime.js")); } catch (e) { ok(false, "tray: core/trayprime.js loads", String(e && e.message)); }

  // A small job shaped like a real Snapmaker Orca file: the clock (M73), the
  // start gcode's own head, tool changes as the profile writes them.
  const change = (n, temp) => ["; Change Tool", "G91", "G1 Z1.5 F600", "G90", "M109 S" + temp + " T" + n, "M400", "T" + n, "G90", "M106 S255", "G1 X10 Y10", "G1 E5 F1800"];
  const BODY = ["; HEADER", "M73 P0 R100", "PRINT_START", "M140 S65", "T0", "M190 S65", ";LAYER_CHANGE", "G1 X1 Y1 E1",
    ...change(2, 215), "G1 X2 Y2 E1", "M73 P1 R99", "M104 S220 T2 ; cooldown",          // T3 first use at minute 0
    ...change(0, 220), "G1 X3 Y3 E1", "M73 P4 R96",                                     // back to T1 after 1 min: no prime
    ...change(2, 215), "G1 X4 Y4 E1", "M73 P5 R95",                                     // T3 idle 3 min (parked at 1, now 4): prime
    ...change(0, 220), "G1 X5 Y5 E1",                                                   // T1 idle 1 min: no prime
    ";LAYER_CHANGE", ...change(1, 220), "G1 X6 Y6 E1", "M73 P50 R50",                   // T2 first use: prime
    ...change(3, 230), "G1 X7 Y7 E1",                                                   // T4 first use but TPU: left alone
    "M140 S0", ""].join("\n");
  const TAIL = ["; CONFIG_BLOCK_START", "; filament_retract_length_toolchange = 5,nil,5,5", "; filament_type = PLA;PLA;PLA;TPU", "; retract_length_toolchange = 10,8,10,10",
    "; hot_plate_temp_initial_layer = 65,65,65,65", "; CONFIG_BLOCK_END", ""].join("\n");
  const GCODE = BODY + TAIL;
  const primeLines = s => String(s || "").split(/\r?\n/).filter(l => /^INNER_PREEXTRUDE_FILAMENT/.test(l));

  if (P) {
    try {
      ok(JSON.stringify(P.trayRule({})) === '{"on":false,"idleMin":2}' && P.trayRule({ trayPrime: "1" }).on === true && P.trayRule({ trayPrime: "1" }).idleMin === 2 && P.trayRule({ trayPrime: "1", trayPrimeIdle: 0 }).idleMin === 0 && P.trayRule({ trayPrime: "1", trayPrimeIdle: 7 }).idleMin === 7 && P.trayRule({ trayPrime: "0" }).on === false && P.trayRule({ trayPrime: "1", trayPrimeIdle: 9999 }).idleMin === 2,
        "tray: the rule is off unless switched on; the idle time is 2 minutes unless a sane one is set (0 means every head change)");
      const f = P.primeFacts(TAIL);
      ok(f.retract.join() === "5,8,5,5" && f.soft.join() === "false,false,false,true", "tray: the un-retract after a tool change comes from the file (the filament's own value, else the printer's), and a TPU head is marked soft", f);
      ok(P.primeFacts("; filament_type = PLA;PLA\n").retract.every(v => v === null), "tray: a file that does not state the tool-change retraction gives none - the Hub does not guess");
      const run = (text, opts, step) => { const pr = new P.PrimeRewriter(opts); const ch = new P.Chain([pr]); const src = Buffer.from(text, "latin1"); const out = []; for (let i = 0; i < src.length; i += step) out.push(...ch.push(src.subarray(i, i + step))); out.push(...ch.end()); return { text: Buffer.concat(out).toString("latin1"), pr }; };
      const opts = { idleMin: 2, retract: f.retract, soft: f.soft };
      let o = run(GCODE, opts, 1 << 20);
      const pl = primeLines(o.text);
      ok(pl.length === 3 && pl[0] === "INNER_PREEXTRUDE_FILAMENT TEMP=215 RETRACT_LENGTH=5 ; Hub: tray prime - T3 first use" && pl[1] === "INNER_PREEXTRUDE_FILAMENT TEMP=215 RETRACT_LENGTH=5 ; Hub: tray prime - T3 idle 3 min" && pl[2] === "INNER_PREEXTRUDE_FILAMENT TEMP=220 RETRACT_LENGTH=8 ; Hub: tray prime - T2 first use",
        "tray: a head's first use and a head idle past the limit each get the printer's own prime routine - at that head's temperature, ending retracted by exactly what the slicer will un-retract", pl);
      ok(o.pr.changes === 6 && o.pr.primes === 3 && o.pr.first === 2 && o.pr.skipped === 1, "tray: quick returns (idle under the limit) are not primed, and a TPU head is left alone and counted", [o.pr.changes, o.pr.primes, o.pr.first, o.pr.skipped]);
      ok(/\nT2\nINNER_PREEXTRUDE_FILAMENT [^\n]*\nG90\nM106 S255\n/.test(o.text), "tray: the prime goes right after the head is picked, before the slicer sets the fan and travels to the part");
      ok(o.text.split("\n").filter(l => !/^INNER_PREEXTRUDE_FILAMENT/.test(l)).join("\n") === GCODE, "tray: every byte of the original file is still there, in order - lines are only added");
      ok(run(GCODE, opts, 1).text === o.text && run(GCODE, opts, 13).text === o.text, "tray: the result does not depend on where the stream splits the file");
      ok(primeLines(run(GCODE, { ...opts, idleMin: 0 }, 999).text).length === 5, "tray: an idle time of 0 primes at every head change (except the TPU head)", primeLines(run(GCODE, { ...opts, idleMin: 0 }, 999).text).length);
      ok(primeLines(run(GCODE, { ...opts, idleMin: 60 }, 999).text).length === 2, "tray: with a long idle time only first uses are primed");
      ok(primeLines(run("M73 P0 R9\nT1\nT0\n;LAYER_CHANGE\nG1 X1\n", opts, 999).text).length === 0, "tray: head picks the start gcode makes before the first layer are never primed (it primes its own head)");
      o = run(GCODE.replace(/\n/g, "\r\n"), opts, 4096);
      ok(primeLines(o.text).length === 3 && !/[^\r]\n/.test(o.text), "tray: added lines use the file's own line endings");
      const B = require(path.join(REPO, "core", "bedplan.js"));
      const both = new P.Chain([new B.BedRewriter({ initial: 35, other: 35 }), new P.PrimeRewriter(opts)]);
      const bt = Buffer.concat([...both.push(Buffer.from(GCODE, "latin1")), ...both.end()]).toString("latin1");
      ok(primeLines(bt).length === 3 && /^M190 S35$/m.test(bt) && /^M140 S0$/m.test(bt), "tray: it chains with the bed temperature rewrite - one copy carries both changes");
    } catch (e) { ok(false, "tray: the pure rules ran without throwing", String(e && e.stack || e)); }
  }

  // ---- through the Hub to the printer ----
  const fleet = (await jget("/api/fleet")).body; const UID = ((fleet.printers || fleet).find(p => String(p.url || "").endsWith(":" + portU1)) || {}).id;
  mockU1.state.printState = "standby"; mockU1.state.filename = ""; mockU1.state.klippy = "ready";
  const NAME = "tray-prime-test.gcode", fp = path.join(gcodeDir, NAME);
  fs.writeFileSync(fp, GCODE);
  const received = () => { const b = mockU1.state.lastUpload; if (!b) return null; const s = b.toString("latin1"); const a = s.indexOf("\r\n\r\n"), z = s.lastIndexOf("\r\n--"); return a < 0 || z < 0 ? null : s.slice(a + 4, z); };
  const send = async body => {
    mockU1.state.lastUpload = null;
    const n0 = mockU1.state.uploads.length;
    const r = await jpost("/api/print", { file: NAME, printer: UID, type: "u1", start: false, ...body });
    let job = null;
    if (r.status === 200 && B_(r).jobId) for (let i = 0; i < 80 && !(job && job.done); i++) { await sleep(150); job = (await jget("/api/print-status?job=" + r.body.jobId)).body; }
    return { r, job, uploaded: mockU1.state.uploads.length - n0, got: received() };
  };
  const house = body => jpost("/api/models/house", body);

  let r = await house({ houseTrayPrime: "", houseTrayPrimeIdle: "" });
  let s = await send({});
  ok(r.status === 200 && s.job && !s.job.error && s.got === GCODE && s.job.result && s.job.result.trayPrime === null, "tray: with the rule off a send is byte for byte the file", [r.status, s.job && s.job.result]);
  r = await house({ houseTrayPrime: "1", houseTrayPrimeIdle: "" });
  ok(r.status === 200 && B_(r).house && B_(r).house.trayPrime === "1" && B_(r).house.trayPrimeIdle === null, "tray: the rule saves through the House rules card and reads back (idle time blank = the 2 minute default)", B_(r).house && [B_(r).house.trayPrime, B_(r).house.trayPrimeIdle]);
  s = await send({});
  ok(s.job && s.job.done && !s.job.error && primeLines(s.got).length === 3 && /\nT2\nINNER_PREEXTRUDE_FILAMENT TEMP=215 RETRACT_LENGTH=5 /.test(s.got || ""), "tray: with the rule on, the PRINTER receives the prime lines (read from what the mock printer got)", s.job);
  ok(s.uploaded === 1 && s.got !== null && s.got.length > GCODE.length && s.got.split("\n").filter(l => !/^INNER_PREEXTRUDE_FILAMENT/.test(l)).join("\n") === GCODE, "tray: the longer copy arrives whole (its stated length was right) and the rest of the file is untouched", [s.uploaded, s.got && s.got.length]);
  ok(s.job && s.job.result && s.job.result.trayPrime && s.job.result.trayPrime.primes === 3 && s.job.result.trayPrime.changes === 6 && s.job.result.trayPrime.first === 2 && s.job.result.trayPrime.skipped === 1 && s.job.result.trayPrime.idleMin === 2, "tray: the job's result says how many primes were added out of how many head changes", s.job && s.job.result && s.job.result.trayPrime);
  ok(fs.readFileSync(fp, "latin1") === GCODE, "tray: the file in the library is not changed");
  r = await house({ houseTrayPrimeIdle: "0" });
  s = await send({});
  ok(r.status === 200 && B_(r).house.trayPrimeIdle === 0 && primeLines(s.got).length === 5, "tray: an idle time of 0 saved in the card primes at every head change", primeLines(s.got).length);
  r = await house({ houseTrayPrimeIdle: "2" });
  s = await send({ bed: { initial: 35, other: 35 } });
  ok(s.job && !s.job.error && primeLines(s.got).length === 3 && /^M190 S35$/m.test(s.got || "") && s.job.result.bed && s.job.result.bed.changed === 2 && s.job.result.trayPrime.primes === 3, "tray: a plate change and tray priming go out together in one copy", s.job && s.job.result);
  for (const bad of [{ houseTrayPrime: "maybe" }, { houseTrayPrimeIdle: "-1" }, { houseTrayPrimeIdle: "2.5" }, { houseTrayPrimeIdle: "500" }]) {
    r = await house(bad);
    ok(r.status === 400, "tray: " + JSON.stringify(bad) + " is refused by the card (400)", r.body);
  }
  r = await jget("/api/models/house");
  ok(B_(r).house && B_(r).house.trayPrime === "1" && B_(r).house.trayPrimeIdle === 2, "tray: a refused save changes nothing", B_(r).house && [B_(r).house.trayPrime, B_(r).house.trayPrimeIdle]);
  await house({ houseTrayPrime: "", houseTrayPrimeIdle: "" });
  s = await send({});
  ok(s.got === GCODE, "tray: switched off again, sends are the file as it is");
  try { fs.unlinkSync(fp); } catch {}

  // ---- the page (rule 9) and the guard ----
  const ui = fs.readFileSync(path.join(REPO, "public", "modules", "models-ui.js"), "utf8"), app = fs.readFileSync(path.join(REPO, "public", "app.js"), "utf8"), pj = fs.readFileSync(path.join(REPO, "core", "print.js"), "utf8");
  ok(/\["hrTray", "Prime tower", "Prime into the waste tray",/.test(ui) && /\["hrTrayIdle", "Prime tower", "Tray prime after idle", "", "min",/.test(ui) && /sp\[0\] === "hrTray" \? hrSelect\("hrTray", \["1"\], \{ "1": "On" \}\)/.test(ui), "tray: the House rules card draws the switch and the idle time with the prime tower rules");
  ok(/Applies to every print the Hub sends, tuned or not, without changing your file/.test(ui), "tray: the card says this rule applies to every send, not only tuned files");
  ok(/tray prime"\+\(d\.result\.trayPrime\.primes===1\?"":"s"\)/.test(app) && /Preparing the copy for this printer/.test(app), "tray: the printer card says how many tray primes went out with the print");
  ok(/const trayOn = tray\.on && !!\(capsSeen && capsSeen\.multiColor\);/.test(pj), "tray: only a printer that reports the U1's multi-head setup gets the routine (it is that firmware's macro)");
};
