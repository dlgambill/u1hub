// Reshoots the README screenshots against the throwaway Hub on 4546 (boot it
// with scripts\boot-4546.cmd first, stop it after). Because 4546 is seeded
// from production state, the pictures show the real farm without a single
// click landing on the real install.
//
// Uses puppeteer-core driving the locally installed Chrome. Plain headless
// --screenshot flags were tried first and could not photograph Fluidd: they
// shoot on a timer, Fluidd needs its WebSocket up before there is anything to
// see, and there is no flag for "wait until the page says it is ready".
// Puppeteer waits on real conditions instead of guesses.
//
// One-time setup (kept OUTSIDE the repo, in %LOCALAPPDATA%\u1shot-tool):
//   mkdir %LOCALAPPDATA%\u1shot-tool && cd /d %LOCALAPPDATA%\u1shot-tool
//   npm init -y && npm install puppeteer-core@23
//
//   node scripts\shoot-docs.js            all shots
//   node scripts\shoot-docs.js dispatch   just one
"use strict";
const path = require("path");
const fs = require("fs");

const TOOL = path.join(process.env.LOCALAPPDATA, "u1shot-tool", "node_modules", "puppeteer-core");
let puppeteer;
try { puppeteer = require(TOOL); }
catch (e) {
  console.error("puppeteer-core not found — run the one-time setup in this file's header.");
  process.exit(1);
}

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE = "http://127.0.0.1:4546";
const OUT = path.join(__dirname, "..", "docs");

// ready: a condition the page itself proves, so the shot is of a FINISHED
// page, never a lucky timer. Text conditions are checked against innerText.
const SHOTS = [
  { name: "dash",      file: "dashboard.png",        w: 1440, h: 1000, url: "/#dash",      ready: ".pcard .pill" },
  // Dispatch needs the fleet AND a rendered plan; land on the dashboard so the
  // fleet is up, switch, then wait for actual plan rows (.dsp-grow), not just
  // the empty form.
  // v2.23: the JOBS drawer opens by default in a fresh profile and, on a
  // 35-job farm, fills the whole frame - collapse it so the timeline, which is
  // what the README caption promises, is the picture.
  { name: "dispatch",  file: "dispatch.png",         w: 1440, h: 1300, url: "/#dash", ready: ".pcard .pill", thenView: "dispatch", thenReady: ".dsp-grow", thenClick: "#dsp-jobs-toggle", extraMs: 2500 },
  { name: "resources", file: "resources.png",        w: 1440, h: 1300, url: "/#resources", ready: "#modview-resources .rtab td" },
  { name: "spools",    file: "spools-inventory.png", w: 1440, h: 1300, url: "/#spools",    ready: ".spoolrow" },
  // Match renders from the fleet snapshot, and the deep link lands before the
  // fleet has answered — so this one enters through the dashboard, waits for
  // the cards, and then switches tabs the way a person does.
  { name: "match",     file: "spool-match.png",      w: 1440, h: 1000, url: "/#dash",      ready: ".pcard .pill", thenView: "match", thenReady: ".matchcard",
    // 2.53.1: open the first printer so the picture shows the files, not only the counts.
    thenEval2: "document.querySelector('[data-mtoggle]').click();", thenReady2: ".mrow" },
  { name: "settings",  file: "features-panel.png",   w: 1440, h: 1300, url: "/#settings",  ready: "#setFeatures [data-feat]" },
  { name: "klipper",   file: "klipper-proxy.png",    w: 1440, h: 1000, url: "/p/0/",       readyText: /Home|Console|Extruder/i, extraMs: 3000 },
  { name: "phone",     file: "remote-phone.png",     w: 390,  h: 844,  url: "/#dash",      ready: ".pcard .pill" },
  // v2.28. The Models tab needs its index (seed-4546 copies models-index.json)
  // and the settings panel needs a cached answer (seed copies advisor.json), so
  // neither shot walks the share or spends a cent. thenEval runs in the page
  // after `ready`, before `thenReady` - the clicks a person would make.
  { name: "models",    file: "models.png",           w: 1440, h: 1000, url: "/#models",    ready: ".mdl-card .mdl-chip", extraMs: 2500 },
  { name: "suggest",   file: "models-settings.png",  w: 1440, h: 1000, url: "/#models",    ready: ".mdl-card",
    // One glob token: the filter splits on spaces and ANDs the words, so
    // "*mini frog*" is "ends with mini" AND "starts with frog" (nothing). The
    // grid is emptied first so thenReady waits for the FILTERED render, not
    // the cards already on screen.
    thenEval: "document.getElementById('mdl-grid').innerHTML=''; const q=document.getElementById('mdl-q'); q.value='*mini*frog*'; q.dispatchEvent(new Event('input'));",
    thenReady: ".mdl-card [data-suggest]",
    thenEval2: "document.querySelector('.mdl-card [data-suggest]').click();",
    thenReady2: "#mdl-advbody tr", thenTimeout: 90000, extraMs: 2500 },
  { name: "jobcard",   file: "worth-printing.png",   w: 1440, h: 900,  url: "/#dash",      ready: ".pcard .pill",
    thenEval: "document.querySelector('.job').click();", thenReady: "#mgline.show",
    thenEval2: "document.getElementById('advgo').click();", thenReady2: "#advbody .advverdict", thenTimeout: 90000, extraMs: 1500 },
  // v2.40. Print requests need some on 4546: seed-4546 copies models-requests.json,
  // and for a clean picture a few can be filed against 4546 the way 3MF Explorer
  // files them (POST /api/models/print-request) - its state is a temp copy.
  // Requested view, then the first card's Link gcode panel open.
  { name: "requests",  file: "print-requests.png",   w: 1440, h: 1000, url: "/#models",    ready: ".mdl-card",
    thenEval: "document.getElementById('mdl-grid').innerHTML=''; document.getElementById('mdl-req').click();",
    thenReady: ".mdl-card .mdl-req",
    thenEval2: "document.querySelector('.mdl-card [data-link]').click();",
    thenReady2: ".mdl-edit.show [data-pick]", extraMs: 2500 },
  // Settings > Timelapses, scrolled into view (needs features.timelapse on).
  { name: "timelapse", file: "timelapses.png",       w: 1440, h: 900,  url: "/#settings",  ready: "#setTimelapse #tlState",
    thenEval: "document.getElementById('setTimelapse').scrollIntoView({ block: 'center' });", clip: "#setTimelapse", extraMs: 2500 },
  // v2.37 Logbook: entries, what's due, the maintenance schedule.
  { name: "logbook",   file: "logbook.png",          w: 1440, h: 1100, url: "/#dash",      ready: ".pcard .pill", thenView: "logbook", thenReady: "#lgb-count", extraMs: 2500 },
  // 2.49-2.52: Light, MOVE and Tune on a printer card. Opens the MOVE panel on
  // the first printer that offers one (idle, online). Opening it only READS
  // the printer (GET /api/motion, GET /api/calibrate); nothing here presses
  // Home, a jog button or Run.
  { name: "controls",  file: "card-controls.png",    w: 1440, h: 1400, url: "/#dash",      ready: ".pcard .pill",
    thenEval: "const b=document.querySelector('[data-movebtn]'); if(b) b.click();",
    thenReady: ".movepanel .calrow", clip: ".pcard:has(.movepanel)", extraMs: 2000 },
  // 2.51: the Plate menu and the two per-print boxes on the Selected job card.
  // Picks the first other plate the file's own settings cover, so the note
  // that says what the print will go out with is in the picture. Nothing is sent.
  { name: "plate",     file: "plate-pick.png",       w: 1440, h: 1000, url: "/#dash",      ready: ".pcard .pill",
    thenEval: "document.querySelector('.job').click();", thenReady: "#boplate",
    thenEval2: "const s=document.getElementById('boplate'); const o=[...s.options].find(o=>o.value&&o.value!=='custom'); if(o){ s.value=o.value; s.dispatchEvent(new Event('change')); }",
    thenReady2: "#bedopts .bonote.chg", clip: "#jobcard", extraMs: 1500 },
  // 2.47.10+: the House rules card in Settings, on a computer and on a phone.
  { name: "house",     file: "house-rules.png",      w: 1440, h: 1000, url: "/#settings",  ready: "#setHouse .hr-row",
    thenEval: "document.getElementById('setHouse').scrollIntoView({ block: 'start' });", clip: "#setHouse", extraMs: 2000 },
  { name: "housephone", file: "house-rules-phone.png", w: 390, h: 1000, dpr: 2, url: "/#settings",  ready: "#setHouse .hr-row",
    thenEval: "document.getElementById('setHouse').scrollIntoView({ block: 'start' }); window.scrollBy(0, -130);", extraMs: 2000 },
  // 3MF Explorer (its own app, on 7333): the library table with one model selected.
  { name: "explorer",  file: "3mf-explorer.png",     w: 1600, h: 1000, base: "http://127.0.0.1:7333", url: "/", ready: "#tbody tr",
    thenEval: "const q=document.getElementById('q'); q.value='crystal dragon'; q.dispatchEvent(new Event('input', { bubbles: true }));",
    thenReady: "#tbody tr", thenEval2: "setTimeout(() => { const rows = [...document.querySelectorAll('#tbody tr')]; (rows.find(r => /CrystalDragon3MF/.test(r.textContent)) || rows[0]).click(); }, 1200);", thenReady2: "#detail img", extraMs: 3000 }
];

(async () => {
  const only = process.argv[2];
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
    args: ["--disable-gpu", "--hide-scrollbars"] });
  let bad = 0;
  try {
    for (const s of SHOTS) {
      if (only && s.name !== only) continue;
      const dest = OUT + "\\" + s.file;
      try { fs.unlinkSync(dest); } catch {}
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: s.w, height: s.h, deviceScaleFactor: s.dpr || 1 });
        await page.goto((s.base || BASE) + s.url, { waitUntil: "domcontentloaded", timeout: 30000 });
        if (s.ready)
          await page.waitForSelector(s.ready, { timeout: 30000 });
        else if (s.readyText)
          // The pattern crosses into the page as a STRING — a RegExp does not
          // survive puppeteer's argument serialization (it arrives as {}).
          await page.waitForFunction(src => new RegExp(src, "i").test(document.body.innerText),
            { timeout: 45000 }, s.readyText.source);
        if (s.thenView) {
          await page.evaluate(v => setView(v), s.thenView);
          await page.waitForSelector(s.thenReady, { timeout: 30000 });
        }
        if (s.thenEval) {
          await page.evaluate(s.thenEval);
          if (s.thenReady) await page.waitForSelector(s.thenReady, { timeout: s.thenTimeout || 30000 });
        }
        if (s.thenEval2) {
          await page.evaluate(s.thenEval2);
          if (s.thenReady2) await page.waitForSelector(s.thenReady2, { timeout: s.thenTimeout || 30000 });
        }
        if (s.thenClick) { await page.click(s.thenClick); await new Promise(r => setTimeout(r, 600)); }
        // Let live tiles (progress bars, sparklines, thumbnails) finish a tick.
        await new Promise(r => setTimeout(r, s.extraMs || 1500));
        if (s.clip) { const el = await page.$(s.clip); await el.screenshot({ path: dest }); }
        else await page.screenshot({ path: dest });
        console.log("  ok   " + s.name.padEnd(10) + s.file + "  " + fs.statSync(dest).size + " bytes");
      } catch (e) {
        bad++;
        console.log("  FAIL " + s.name.padEnd(10) + s.file + "  " + e.message.split("\n")[0]);
        try { await page.screenshot({ path: dest.replace(/\.png$/, ".FAILED.png") }); } catch {}
      } finally {
        await page.close().catch(() => {});
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }
  console.log(bad ? "\n" + bad + " shot(s) FAILED" : "\nall shots landed — review them before committing");
  process.exit(bad ? 1 : 0);
})();
