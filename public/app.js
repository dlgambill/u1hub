// public/app.js — U1 Print Hub application script (v2.23: moved out of
// index.html so the browser can cache it, compiled, between releases; the
// page keeps `const VERSION` inline and this file reads it as a global).
// Served as app.js?v=<VERSION> — see core/app.js serveIndex.
// H6 (2.44): one place that notices the session has ended. Every /api call in
// the page and in the modules goes through window.fetch, so a 401 from the
// auth gate bounces to the sign-in page exactly once, with the way back in
// ?next= - instead of every poller failing quietly and the dashboard reading
// "Fleet unreachable" until someone reloads by hand.
(function(){
  if(window.__hubFetchWrapped) return;
  window.__hubFetchWrapped=true;
  const raw=window.fetch.bind(window);
  let bounced=false;
  window.fetch=async function(input, init){
    const r=await raw(input, init);
    try{
      const u=typeof input==="string" ? input : ((input && input.url) || "");
      if(r.status===401 && /^\/api\//.test(u) && !/^\/api\/auth\//.test(u) && !bounced){
        bounced=true;
        const next=location.pathname+location.search+location.hash;
        location.replace("/auth.html?next="+encodeURIComponent(next));
      }
    }catch(e){}
    return r;
  };
})();


const $ = id => document.getElementById(id);
// v2.23 PERF (the owner, from work over the tunnel: "several seconds to load").
// Measured on a phone profile: ~25 thumbnail requests fired at page load and
// hogged all six browser connections while /api/fleet waited in line behind
// them. loading="lazy" alone did not prevent it - the library renders before
// the printer cards arrive, so for a moment it IS the top of the page and the
// browser judges those rows visible; then the cards insert above them. An
// IntersectionObserver is immune to that layout shift: a thumbnail's src is
// set only when its row is actually about to scroll into view. URLs seen once
// render with src directly (the browser cache has them) so re-renders of the
// list never flicker.
const THUMB_SEEN = new Set();
// 2.47.6: printer-card thumbnails that failed to load. The cards rebuild every
// 5 s, so a file with no preview (plain OrcaSlicer gcode, say) used to put its
// 44 px picture back, fail, and hide it again on every pass - the card grew and
// shrank and the whole page bounced. A failed picture is now left out until
// the page reloads.
const PTHUMB_BAD = window.PTHUMB_BAD = new Set();
const THUMB_IO = ("IntersectionObserver" in window) ? new IntersectionObserver(es => {
  for (const e of es) { if (!e.isIntersecting) continue; const img = e.target; THUMB_IO.unobserve(img);
    const u = img.dataset.src; if (u) { THUMB_SEEN.add(u); img.src = u; delete img.dataset.src; } }
}, { rootMargin: "300px 0px" }) : null;
function lazyImg(cls, url){
  return (!THUMB_IO || THUMB_SEEN.has(url))
    ? `<img class="${cls}" loading="lazy" decoding="async" src="${url}" onerror="this.style.display='none'">`
    : `<img class="${cls}" decoding="async" data-src="${url}" onerror="this.style.display='none'">`;
}
function armLazy(root){ if(THUMB_IO && root) root.querySelectorAll("img[data-src]").forEach(i => THUMB_IO.observe(i)); }
let FILES = [], SELECTED = null, MAP = null, FLEET = [], MAPSEL = {};
// v2.28: client modules (advisor-ui, margin-ui) read the selected file, its
// map, the fleet and the chosen mapping as window.SELECTED etc. A top-level
// `let` is NOT a window property, so those reads were undefined and the
// 2.25 job-card pre-flight button silently did nothing (MISTAKES.md
// 2026-09-22). Read-only getters over the live bindings; nothing else changes.
Object.defineProperties(window, {
  SELECTED: { get: () => SELECTED }, MAP: { get: () => MAP }, FLEET: { get: () => FLEET }, MAPSEL: { get: () => MAPSEL }, FILES: { get: () => FILES }
});
let ONBOARD = [], ACT = null; // onboard = /api/printer-files cache; ACT = open per-printer action strip {name,pid}
let SRCSEL = { hub:true, p:{} }; // source-filter checkboxes; p[pid]=false hides that printer (default: everything on)
let QUEUE = [], QOPEN = true;   // shared "up next" list (state lives in JS, not DOM)

// ---- Printer types (v2.9) ---------------------------------------------------
// The switcher selects the ACTIVE type: only that type's printers and files
// render, so sending a U1 file to a Sovol is structurally impossible while in
// the other mode. Last-active type persists per device across restarts.
// U1 keeps today's exact accent; each other type wears its own, and the whole
// theme's --signal follows the active type so the mode is unmissable.
let TYPES = [{ slug:"u1", label:"U1", accent:"#FFB200", builtin:true }];
let ACTIVETYPE = (typeof localStorage!=="undefined" && localStorage.getItem("u1.activeType")) || "u1";
function activeType(){ return TYPES.find(t=>t.slug===ACTIVETYPE) || TYPES[0]; }
function tparam(){ return "type="+encodeURIComponent(activeType().slug); }
async function loadTypes(){
  try{
    const d=await (await fetch("/api/types")).json();
    if(Array.isArray(d.types) && d.types.length) TYPES=d.types;
  }catch(e){}
  if(!TYPES.find(t=>t.slug===ACTIVETYPE)) ACTIVETYPE=TYPES[0].slug; // stored type may have been deleted
  applyAccent(); renderTypeBar();
}
// v2.41 contrast pass (same method as 3MF Explorer 1.4.0): the accent is also
// a TEXT color - section heads, the active zoom, Dispatch's day labels - and
// an owner can pick any color for a type. readableAccent() lightens a dark
// pick toward white just until it reads at 4.5:1 on the lightest surface it
// is written on (--panel-2, #31363F), so every type passes; the U1 gold and
// most presets need no change at all. onAccent() picks the label color for an
// accent fill (primary buttons, the active type tab): near-black or white,
// whichever contrasts more.
function _lum(hex){
  const v=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(c=>c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4));
  return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];
}
function _cr(a,b){ const x=_lum(a), y=_lum(b); return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05); }
function readableAccent(hex){
  if(!/^#[0-9a-fA-F]{6}$/.test(hex||"")) return "#FFB200";
  let out=hex;
  for(let t=0.02; _cr(out,"#31363F")<4.5 && t<=1; t+=0.02)
    out="#"+[1,3,5].map(i=>{ const c=parseInt(hex.slice(i,i+2),16); return Math.round(c+(255-c)*t).toString(16).padStart(2,"0"); }).join("");
  return out;
}
function onAccent(hex){ return _cr("#1A1400",hex)>=_cr("#FFFFFF",hex) ? "#1A1400" : "#FFFFFF"; }
function applyAccent(){
  const a=readableAccent(activeType().accent||"#FFB200");
  document.documentElement.style.setProperty("--signal", a);
  document.documentElement.style.setProperty("--on-accent", onAccent(a));
  const th=document.querySelector('meta[name="theme-color"]'); if(th) th.setAttribute("content","#0F1115");
}
function renderTypeBar(){
  const bar=$("typebar");
  if(TYPES.length<2){ bar.style.display="none"; return; }   // single-type installs look exactly like 2.8
  bar.style.display="";
  bar.innerHTML="";
  TYPES.forEach(t=>{
    const b=document.createElement("button");
    b.className="ttab"+(t.slug===ACTIVETYPE?" on":"");
    // inactive tabs still show their accent as a dot so the palette reads at a glance
    b.innerHTML=(t.slug===ACTIVETYPE?"":`<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${esc(t.accent)};margin-right:6px"></span>`)+esc(t.label)+(t.builtin?"":'<span class="betachip" title="Multi-printer-type support is in beta — Settings → Download diagnostics helps us fix issues">BETA</span>')+(t.warning?'<span class="twarn" title="'+esc(t.warning)+'">⚠</span>':"");
    b.addEventListener("click",()=>setActiveType(t.slug));
    bar.appendChild(b);
  });
}
function setActiveType(slug){
  if(slug===ACTIVETYPE) return;
  ACTIVETYPE=slug;
  try{ localStorage.setItem("u1.activeType", slug); }catch{}
  SELECTED=null; MAP=null; MAPSEL={}; ACT=null; LIBPAL=null; hideFmem();
  $("jobcard").classList.remove("show"); $("noselect").style.display="";
  applyAccent(); renderTypeBar();
  loadFiles(); loadQueue(); renderFleet(); loadPrinterFiles();
  if($("matchview").style.display!=="none") renderMatch();
}

init();
// v2.21: hash deep links — #dispatch, #resources, #match, #spools, #settings.
// A tab you can link to is a tab you can bookmark, send to someone, or (the
// reason this exists) screenshot repeatably with headless Chrome for the
// README (scripts/shoot-docs.cmd). Applied on window load, AFTER the injected
// client modules have registered their views and init() has restored the
// remembered tab — a link someone followed should beat a remembered default.
// setView() already falls back to the dashboard for names that don't exist.
window.addEventListener("load", () => {
  const raw = decodeURIComponent(location.hash.replace(/^#/, ""));
  const h = raw.split("?")[0].toLowerCase();   // H22 (2.44): a view may carry its own state after "?"
  if (!h) return;
  if (h === "settings") { setView("dash"); $("setup").classList.add("show"); return; }
  setView(h);
});
// PWA: register the (deliberately cache-free) service worker so the Hub can
// be installed to the phone home screen. No fetch handler = no stale-version
// risk; the version banner stays the source of truth.
if("serviceWorker" in navigator && location.protocol!=="file:"){ navigator.serviceWorker.register("/sw.js").catch(()=>{}); }
// v2.23 PERF: boot used to be one long chain of awaits — version, types,
// config, the whole file library, the queue, and only THEN the fleet — so the
// printer cards, the thing the Dash exists for, sat behind five round trips.
// Over the tunnel that was most of the wait. Now: the two prerequisites run
// together, then /api/fleet goes out FIRST and the library, queue and
// printer listings load alongside it instead of ahead of it. (The queue
// still renders after the library so its rows can key thumbnails by mtime.)
async function init(){
  await Promise.all([checkVersion(), (async()=>{ await loadTypes(); await loadConfigUI(); })()]);
  const fleetReady = loadFleet();                        // cards first
  const libReady = (async()=>{ await loadFiles(); await loadQueue(); })();
  loadPrinterFiles();
  await Promise.all([fleetReady, libReady]);
  startEvents();
  $("platex").addEventListener("click", closePlate);
  $("platemodal").addEventListener("click", e=>{ if(e.target===$("platemodal")) closePlate(); });
  $("qhead").addEventListener("click", ()=>{ QOPEN=!QOPEN; renderQueue(); });
  $("qadd").addEventListener("click", ()=>{ if(SELECTED) addQueue(SELECTED); });
$("autopick").addEventListener("click", ()=>autoPickStart());
  // v2.11: modules can claim the selected file (Dispatch does). Drag-and-drop
  // never fires on touch, so this button is the phone/tablet path — and core
  // stays ignorant of what the module actually does with it.
  $("dispadd").addEventListener("click", async ()=>{
    if(!SELECTED) return;
    const mod = HubModules.fileAction();
    if(!mod) return;
    const btn = $("dispadd"), old2 = btn.textContent;
    try { await mod.run(SELECTED, activeType().slug); btn.textContent = "✓ sent"; }
    catch(e){ btn.textContent = "failed"; }
    setTimeout(()=>{ btn.textContent = old2; }, 1200);
  });
  // The 15s list refreshes also rebuild rows (file Print buttons, queue
  // actions) — same mid-tap hazard, same guard.
  // H11 (2.44): nothing polls while the tab is hidden. A phone with the Hub
  // in a background tab used to keep three list polls, the fleet fallback,
  // camera frames, power and stats running over the tunnel all day. On return
  // the page refreshes once, so what you see is current within a second.
  setInterval(()=>{ if(document.hidden||INTERACTING) return; loadFiles(); }, 15000);
  setInterval(()=>{ if(document.hidden||INTERACTING) return; loadPrinterFiles(); }, 15000);
  setInterval(()=>{ if(document.hidden||INTERACTING) return; loadQueue(); }, 15000);
  setInterval(()=>{ if(document.hidden||ES_OK) return; if(fleetRenderBlocked()) return; loadFleet(); }, 5000);
  document.addEventListener("visibilitychange", ()=>{
    if(document.hidden) return;
    loadFleet(); loadFiles(); loadQueue(); loadPrinterFiles();
    try{ tickCameras(); }catch(e){}
  });
}

async function checkVersion(){
  const b=$("vbadge");
  try{
    const sv=(await (await fetch("/api/version")).json()).version;
    if(sv===VERSION){ b.className="vbadge"; b.textContent="v"+VERSION; }
    else { b.className="vbadge bad"; b.textContent="page v"+VERSION+" ≠ server v"+sv+" — restart server.js"; }
  }catch(e){
    b.className="vbadge bad"; b.textContent="page v"+VERSION+" · server has no version — update & restart server.js";
  }
}
$("refresh").addEventListener("click", ()=>{ loadFiles(); loadFleet(); loadPrinterFiles(); });
$("filter").addEventListener("input", renderList);
$("sort").addEventListener("change", e=>{ SORT=e.target.value; renderList(); });

async function loadFiles(){
  try{ const d = await (await fetch("/api/files?"+tparam())).json();
    if(d.error){ $("folderline").textContent=d.error; FILES=[]; renderList(); return; }
    $("folderline").textContent=d.folder; FILES=d.files; renderList();
  }catch(e){ $("folderline").textContent="Server unreachable"; }
}
// Onboard (printer-storage) listings for the unified library view. Offline
// printers are simply absent from badges until they answer again.
async function loadPrinterFiles(){
  try{ const d=await (await fetch("/api/printer-files?"+tparam(),{priority:"low"})).json(); ONBOARD=d.printers||[]; renderSrcBar(); renderList(); }catch(e){}   // v2.23 PERF: nine-printer listing yields to the fleet
}
// Source-filter checkboxes: Hub + one per configured printer. A row is shown
// if ANY of the locations it is stored on is checked. Rebuilt when the printer
// list changes; per-printer choices survive the rebuild (keyed by id).
function renderSrcBar(){
  const bar=$("srcbar"); if(!bar) return;
  const mk=(key,label,on)=>{
    const l=document.createElement("label"); l.className=on?"on":"off";
    const c=document.createElement("input"); c.type="checkbox"; c.checked=on;
    c.addEventListener("change",()=>{
      if(key==="hub") SRCSEL.hub=c.checked; else SRCSEL.p[key]=c.checked;
      l.className=c.checked?"on":"off"; renderList();
    });
    l.appendChild(c); l.appendChild(document.createTextNode(label));
    return l;
  };
  bar.innerHTML="";
  bar.appendChild(mk("hub","Hub", SRCSEL.hub));
  (ONBOARD||[]).forEach(pr=>{
    if(SRCSEL.p[pr.id]===undefined) SRCSEL.p[pr.id]=true;
    bar.appendChild(mk(pr.id, pr.name, SRCSEL.p[pr.id]));
  });
}
function srcVisible(f){
  if(f.src==="lib" && SRCSEL.hub) return true;
  // a location counts unless its printer is explicitly unchecked
  return f.locs.some(l => SRCSEL.p[l.pid] !== false);
}
function fmtSize(b){ return b>1048576 ? (b/1048576).toFixed(1)+" MB" : Math.max(1,Math.round(b/1024))+" KB"; }
function fmtTime(ms){ const d=new Date(ms), df=(Date.now()-ms)/1000;
  if(df<60)return"just now"; if(df<3600)return Math.floor(df/60)+"m ago"; if(df<86400)return Math.floor(df/3600)+"h ago";
  return d.toLocaleDateString([],{month:"short",day:"numeric"})+" "+d.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"}); }
function esc(s){ return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

let SORT="mtime_desc";
function sortFiles(arr){
  const us=SORT.lastIndexOf("_"), key=SORT.slice(0,us), dir=SORT.slice(us+1);
  arr.sort((a,b)=>{
    const r = key==="name"
      ? a.name.localeCompare(b.name, undefined, {numeric:true, sensitivity:"base"})
      : (a[key]-b[key]);
    return dir==="asc" ? r : -r;
  });
  return arr;
}
// --- Unified library view -----------------------------------------------------
// One list, two sources: the Hub's server library (full rows — click for the
// job card) and files that exist only on printer storage ("printer only" rows,
// dashed edge). Badges on any row show which printers hold a copy; clicking a
// badge opens a strip to rename/delete THAT printer's copy. Library rows get
// hover ✎/🗑 for the library copy. Nothing here acts without a confirm/prompt,
// and every failure alerts with the server's exact error.
function onboardIndex(){
  const m=new Map();
  (ONBOARD||[]).forEach(pr=>{ (pr.files||[]).forEach(f=>{
    if(!m.has(f.name)) m.set(f.name,[]);
    m.get(f.name).push({pid:pr.id, pname:pr.name, size:f.size, mtime:f.mtime, permissions:f.permissions});
  }); });
  return m;
}
// v2.24: the filter box understands wildcards. Plain text is a substring match
// as before. Several words separated by spaces must ALL appear (any order).
// A term with * or ? is a glob, anchored at both ends the way a shell would
// read it: "baby*" = starts with baby, "*x20*" = contains x20, "*.3mf.gcode"
// = ends with. -term excludes. Case-insensitive throughout.
function nameMatcher(q){
  const terms=String(q||"").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if(!terms.length) return ()=>true;
  const tests=terms.map(t=>{
    let neg=false;
    if(t.length>1 && t[0]==="-"){ neg=true; t=t.slice(1); }
    let fn;
    if(/[*?]/.test(t)){
      const re=new RegExp("^"+t.split(/([*?])/).map(p=>p==="*"?".*":p==="?"?".":p.replace(/[.+^${}()|[\]\\]/g,"\\$&")).join("")+"$");
      fn=n=>re.test(n);
    } else fn=n=>n.includes(t);
    return neg ? n=>!fn(n) : fn;
  });
  return name=>{ const n=String(name||"").toLowerCase(); return tests.every(fn=>fn(n)); };
}
function renderList(){
  const q=$("filter").value.trim().toLowerCase(), list=$("list");
  const ob=onboardIndex();
  const libNames=new Set(FILES.map(f=>f.name));
  const rows=FILES.map(f=>({ ...f, src:"lib", locs: ob.get(f.name)||[] }));
  ob.forEach((locs,name)=>{ if(!libNames.has(name)) rows.push({
    name, src:"onboard", locs, lastPrinted:0,
    size:Math.max(...locs.map(l=>l.size||0)), mtime:Math.max(...locs.map(l=>l.mtime||0))
  }); });
  if(!rows.length){ list.innerHTML='<div class="empty-list">No <code>.gcode</code> files here yet.<br><br>Point <code>gcodeFolder</code> in <code>config.json</code> at your Orca output folder, then Refresh.</div>'; return; }
  const match=nameMatcher(q);
  const shown=rows.filter(srcVisible).filter(f=>match(f.name));
  if(!shown.length){ list.innerHTML='<div class="empty-list">Nothing matches the filter / source selection.</div>'; return; }
  sortFiles(shown);
  list.innerHTML="";
  shown.forEach(f=>{
    const b=document.createElement("button");
    b.className="job"+(f.src==="onboard"?" onboard":"")+(SELECTED===f.name&&f.src==="lib"?" active":"");
    // Thumbnails: library rows read the local file head (cached server-side);
    // printer-only rows ask /api/pthumb (local copy first, then printer metadata).
    const thumb = f.src==="lib"
      ? lazyImg("jthumb", `/api/thumb?file=${encodeURIComponent(f.name)}&${tparam()}&v=${f.mtime||0}`)
      : lazyImg("jthumb", `/api/pthumb?id=${f.locs[0].pid}&file=${encodeURIComponent(f.name)}`);
    const chips = f.locs.length
      ? `<div class="chiprow">${f.src==="onboard"?'<span class="chip srconly">printer only</span>':""}${f.locs.map(l=>`<span class="chip act" role="button" data-pid="${l.pid}" title="stored on ${esc(l.pname)} — click to manage that copy">${esc(l.pname)}</span>`).join("")}</div>`
      : "";
    b.innerHTML=thumb+
      `<span class="jtxt"><div class="jn">${esc(f.name)}</div><div class="jm">${fmtTime(f.mtime)} · ${fmtSize(f.size)}${f.src==="onboard"?" · printer storage":""}</div>`+
      (f.lastPrinted?`<div class="jm jprinted">Printed ${fmtTime(f.lastPrinted)}</div>`:"")+chips+`</span>`+
      (f.src==="lib"?`<span class="jact"><span class="ab" role="button" data-act="ren" title="Rename in Hub library">✎</span><span class="ab" role="button" data-act="del" title="Delete from Hub library">🗑</span></span>`:"");
    if(f.src==="lib"){
      b.addEventListener("click",()=>selectFile(f.name));
      // v2.11: library rows are draggable; modules (Dispatch) accept the drop.
      b.draggable=true;
      b.addEventListener("dragstart",e=>{
        const payload=JSON.stringify({file:f.name, type:activeType().slug});
        e.dataTransfer.setData("application/x-u1hub-file",payload);
        e.dataTransfer.setData("text/plain",f.name);
        e.dataTransfer.effectAllowed="copy";
      });
    }
    else b.addEventListener("click",()=>toggleAct(f.name, f.locs[0].pid));
    b.querySelectorAll(".chip.act").forEach(ch=>ch.addEventListener("click",e=>{ e.stopPropagation(); toggleAct(f.name, +ch.dataset.pid); }));
    b.querySelectorAll(".ab").forEach(ab=>ab.addEventListener("click",e=>{ e.stopPropagation(); ab.dataset.act==="ren"?libRename(f.name):libDelete(f.name); }));
    list.appendChild(b);
    if(ACT && ACT.name===f.name){
      const loc=f.locs.find(l=>l.pid===ACT.pid);
      if(loc){
        const s=document.createElement("div"); s.className="actstrip";
        if(XFER && XFER.name===f.name && XFER.fromPid===loc.pid){
          // live transfer status; ✕ only once it has finished (the copy itself
          // runs server-side and cannot be cancelled from here)
          s.innerHTML=`<span>${XFER.err?esc(XFER.err):esc(loc.pname)+" → "+esc(XFER.toName)+": "+esc(XFER.msg)}</span>`+(XFER.done?` <span class="sb" role="button" data-a="x">✕</span>`:"");
          const x=s.querySelector('[data-a="x"]'); if(x) x.addEventListener("click",()=>{ XFER=null; renderList(); });
        } else if(ACT.send){
          const targets=(ONBOARD||[]).filter(pr=>pr.id!==loc.pid);
          // v2.40.2: a file that lives only on a printer can be copied into the Hub library too.
          const toHub=f.src!=="lib";
          s.innerHTML=`<span>Send "${esc(f.name)}" to:</span> `+(toHub?`<span class="sb" role="button" data-t="hub" title="Copy into the Hub library, so it can be queued and sent to any printer">Hub library</span> `:"")+targets.map(pr=>`<span class="sb" role="button" data-t="${pr.id}">${esc(pr.name)}</span>`).join(" ")+` <span class="sb" role="button" data-a="x">✕</span>`;
          targets.forEach(pr=>{ s.querySelector(`[data-t="${pr.id}"]`).addEventListener("click",()=>startTransfer(loc.pid,loc.pname,pr.id,pr.name,f.name,loc.size)); });
          if(toHub) s.querySelector('[data-t="hub"]').addEventListener("click",()=>startTransfer(loc.pid,loc.pname,"hub","the Hub library",f.name,loc.size));
          s.querySelector('[data-a="x"]').addEventListener("click",()=>{ ACT.send=false; renderList(); });
        } else {
          s.innerHTML=`<span>${esc(loc.pname)} storage:</span> <span class="sb" role="button" data-a="ren">✎ Rename</span> <span class="sb" role="button" data-a="del">🗑 Delete</span> <span class="sb" role="button" data-a="send">→ Send to…</span> <span class="sb" role="button" data-a="x">✕</span>`;
          s.querySelector('[data-a="ren"]').addEventListener("click",()=>pRename(loc.pid,loc.pname,f.name));
          s.querySelector('[data-a="del"]').addEventListener("click",()=>pDelete(loc.pid,loc.pname,f.name));
          s.querySelector('[data-a="send"]').addEventListener("click",()=>{ ACT.send=true; renderList(); });
          s.querySelector('[data-a="x"]').addEventListener("click",()=>{ ACT=null; renderList(); });
        }
        list.appendChild(s);
      }
    }
  });
  armLazy(list);   // thumbnails load only as their rows approach the viewport
}
function toggleAct(name,pid){ ACT=(ACT&&ACT.name===name&&ACT.pid===pid)?null:{name,pid}; renderList(); }
async function post(url,body){
  const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  // Parse defensively: a tunnel/proxy error page (HTML) must surface as a
  // human message, not "Unexpected token '<'".
  const text=await r.text();
  let d; try{ d=JSON.parse(text); }
  catch{ d={error:/<!DOCTYPE|<html/i.test(text)
    ? "Hub answered with a web page (HTTP "+r.status+") — tunnel/proxy replying while the Hub is down or restarting?"
    : "HTTP "+r.status}; }
  if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
  return d;
}
async function libRename(name){
  const nn=prompt("Rename in Hub library:",name); if(!nn||nn===name) return;
  try{ await post("/api/files/rename",{name,newName:nn,type:activeType().slug}); if(SELECTED===name){ SELECTED=null; hideFmem(); } await loadFiles(); }
  catch(e){ alert("Rename failed: "+e.message); }
}
async function libDelete(name){
  if(!confirm('Delete "'+name+'" from the Hub library?\n(Copies on printer storage are not touched.)')) return;
  try{ await post("/api/files/delete",{name,type:activeType().slug}); if(SELECTED===name){ SELECTED=null; hideFmem(); } await loadFiles(); }
  catch(e){ alert("Delete failed: "+e.message); }
}
async function pRename(pid,pname,name){
  const nn=prompt("Rename on "+pname+" printer storage:",name); if(!nn||nn===name) return;
  try{ await post("/api/printer-files/rename",{printer:pid,name,newName:nn}); ACT=null; await loadPrinterFiles(); }
  catch(e){ alert("Rename failed: "+e.message); }
}
async function pDelete(pid,pname,name){
  if(!confirm('Delete "'+name+'" from '+pname+' PRINTER storage?\nThis removes it from the printer — the Hub library is not touched.')) return;
  try{ await post("/api/printer-files/delete",{printer:pid,name}); ACT=null; await loadPrinterFiles(); }
  catch(e){ alert("Delete failed: "+e.message); }
}
// --- cross-printer transfer (UI) ----------------------------------------------
// One at a time. The strip shows live percent from /api/print-status; the list
// re-renders each poll tick, and the strip re-appears wherever the row lands.
let XFER = null; // { name, fromPid, toName, jobId, msg, err, done }
async function startTransfer(fromPid,fromName,toPid,toName,name,size){
  if(XFER && !XFER.done){ alert("A transfer is already running — one at a time."); return; }
  if(!confirm('Copy "'+name+'" ('+fmtSize(size||0)+')\nfrom '+fromName+' to '+toName+'?')) return;
  try{
    const d=toPid==="hub"
      ? await post("/api/printer-files/to-hub",{from:fromPid,name})
      : await post("/api/printer-files/transfer",{from:fromPid,name,to:toPid});
    XFER={ name, fromPid, toName, jobId:d.jobId, msg:"starting…", err:null, done:false };
    ACT={ name, pid:fromPid }; renderList(); pollXfer();
  }catch(e){ alert("Transfer failed to start: "+e.message); }
}
async function pollXfer(){
  if(!XFER || XFER.done) return;
  try{
    const d=await (await fetch("/api/print-status?job="+encodeURIComponent(XFER.jobId))).json();
    if(d.error && !d.done){ XFER.err="Transfer: "+d.error; XFER.done=true; }
    else if(d.done){
      XFER.done=true;
      if(d.error) XFER.err="Transfer FAILED: "+d.error;
      else{
        XFER.msg="done"+(d.result&&d.result.sizeVerified?" ✓ size verified":" — SIZE MISMATCH, check the copy");
        loadPrinterFiles();
        if(XFER.toName==="the Hub library") loadFiles();
      }
    } else {
      XFER.msg = d.phase==="verify" ? "verifying…"
        : (d.total ? "transferring "+Math.min(100,Math.round(d.sent/d.total*100))+"%" : "working…");
    }
  }catch(e){ XFER.err="Status poll failed: "+e.message; XFER.done=true; }
  renderList();
  if(XFER && !XFER.done) setTimeout(pollXfer, 800);
}

// --- "Up next" queue ---------------------------------------------------------
// Reference list only — nothing auto-starts. Server removes an entry when its
// file is actually started; the panel refreshes on the same 15 s cadence as
// the file list, plus immediately after any queue action or print start.
async function loadQueue(){
  try{ const d=await (await fetch("/api/queue?"+tparam())).json(); QUEUE=d.queue||[]; renderQueue(); }catch(e){}
}
function renderQueue(){
  const wrap=$("qwrap");
  if(!QUEUE.length){ wrap.style.display="none"; return; }
  wrap.style.display="";
  $("qcount").textContent=QUEUE.length;
  $("qarrow").textContent=QOPEN?"▾":"▸";
  const list=$("qlist");
  list.style.display=QOPEN?"":"none";
  if(!QOPEN) return;
  list.innerHTML="";
  QUEUE.forEach((e,i)=>{
    const f=FILES.find(x=>x.name===e.file);
    const row=document.createElement("div"); row.className="qitem";
    row.innerHTML=`<span class="qpos">${i+1}</span>`+
      lazyImg("qthumb", `/api/thumb?file=${encodeURIComponent(e.file)}&${tparam()}${f?"&v="+(f.mtime||0):""}`)+
      `<span class="qname${f?"":" qmiss"}" title="${esc(e.file)}">${esc(e.file)}${f?"":" — missing"}</span>`+
      `<button class="qbtn" data-mv="-1" title="Move up" ${i===0?"disabled":""}>↑</button>`+
      `<button class="qbtn" data-mv="1" title="Move down" ${i===QUEUE.length-1?"disabled":""}>↓</button>`+
      `<button class="qbtn qx" data-x="1" title="Remove from queue">✕</button>`;
    if(f) row.querySelector(".qname").addEventListener("click",()=>selectFile(e.file));
    row.querySelectorAll("[data-mv]").forEach(b=>b.addEventListener("click",()=>moveQueue(e.id,parseInt(b.dataset.mv,10))));
    row.querySelector("[data-x]").addEventListener("click",()=>removeQueue(e.id));
    list.appendChild(row);
  });
  armLazy(list);
}
async function addQueue(name){
  const btn=$("qadd"), old=btn.textContent;
  try{
    const r=await fetch("/api/queue",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({file:name,type:activeType().slug})});
    const d=await r.json();
    if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    QUEUE=d.queue; renderQueue();
    btn.textContent="Queued ✓"; setTimeout(()=>{ btn.textContent=old; },1200);
  }catch(e){ btn.textContent=e.message; setTimeout(()=>{ btn.textContent=old; },2000); }
}
async function removeQueue(id){
  try{
    const r=await fetch("/api/queue/remove",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id})});
    const d=await r.json(); if(d.queue){ QUEUE=d.queue; renderQueue(); }
  }catch(e){}
}
async function moveQueue(id,delta){
  const i=QUEUE.findIndex(e=>e.id===id), j=i+delta;
  if(i<0||j<0||j>=QUEUE.length) return;
  const ids=QUEUE.map(e=>e.id); [ids[i],ids[j]]=[ids[j],ids[i]];
  try{
    const r=await fetch("/api/queue/reorder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ids})});
    const d=await r.json(); if(d.queue){ QUEUE=d.queue; renderQueue(); }
  }catch(e){}
}

async function selectFile(name){
  SELECTED=name; MAPSEL={}; renderList(); loadBedPlan(name);
  $("jlname").textContent="Opening "+name+"…";
  $("jobloading").classList.add("show");
  $("jobcard").classList.remove("show");
  $("noselect").style.display="none";
  try{ const m=await (await fetch("/api/map?file="+encodeURIComponent(name)+"&"+tparam())).json();
    $("jobloading").classList.remove("show");
    if(m.error){ MAP=null; $("noselect").style.display=""; return; } MAP=m; renderJob(); renderFleet();
  }catch(e){ $("jobloading").classList.remove("show"); $("noselect").style.display=""; }
  loadFmem(name);   // v2.10 recall — fire-and-forget, never blocks the job card
}

// --- v2.10 print-file filament memory (client) --------------------------------
// "Last time these bytes printed, this loadout was in the machine." Content-
// hashed server-side, so renames don't lose history and re-slices reset it.
let FMEM=null;
function hideFmem(){ FMEM=null; const b=$("fmembar"); if(b){ b.style.display="none"; b.innerHTML=""; } }
function fmAgo(ts){
  const s=Math.max(1,Math.round((Date.now()-ts)/1000));
  if(s<3600) return Math.round(s/60)+" min ago";
  if(s<86400) return Math.round(s/3600)+" h ago";
  const d=Math.round(s/86400); return d===1?"yesterday":d+" days ago";
}
// The card remembers SPOOLS; the slot recorded at print time is only a hint.
// Slots are per-printer physical reality — replaying "T3" onto a different
// machine targeted an empty tray and reported success off the Hub-side map
// write (field-found 2026-08-18, U7). Fix: per-spool tray picker (reuses the
// print card's cmsw component), preselected by auto-detect → historical slot →
// none; apply gates on filament-present, colors go through /api/setcolor's
// existing write-then-verify, the slot-map binding is only recorded AFTER the
// tray is confirmed real, and the final count comes from a fresh readback of
// the printer — no ✓ without confirmed state.
let FMEMSEL={};   // spool index in FMEM.spools -> chosen tray (0-3), or -1 = skip
function fmHexEq(a,b){
  if(!a||!b) return false;
  return String(a).replace(/^#/,"").slice(0,6).toUpperCase()===String(b).replace(/^#/,"").slice(0,6).toUpperCase();
}
function fmHeads(printer){ const p=(FLEET||[]).find(x=>x.id===printer); return (p&&p.heads)||[]; }
function fmPreselect(s, printer){
  const heads=fmHeads(printer);
  // 1. this printer's Hub slot map already holds this exact spool (and the tray has filament)
  const pv=(SLOTVIEW||[]).find(x=>x.printer===printer);
  if(pv&&pv.slots){
    for(const [k,v] of Object.entries(pv.slots))
      if(v && v.spool_id===s.spool_id && heads[+k] && heads[+k].loaded) return +k;
  }
  // 2. a loaded tray already reports this spool's color
  for(let i=0;i<heads.length;i++)
    if(heads[i] && heads[i].loaded && fmHexEq(heads[i].hex, s.hex)) return i;
  // 3. the slot it printed from last time — only if that tray has filament here
  if(heads[s.slot] && heads[s.slot].loaded) return s.slot;
  return -1;
}
function fmRenderRows(printer){
  const box=$("fmrows"); if(!box || !FMEM) return;
  const heads=fmHeads(printer);
  box.innerHTML=FMEM.spools.map((s,si)=>{
    if(s.missing)
      return `<div class="cmaprow"><span class="fsw" style="background:${s.hex?("#"+s.hex):"#3a3f49"};opacity:.4"></span>`+
             `<span class="flab" style="opacity:.5;text-decoration:line-through">${esc(s.color_name||(s.hex?("#"+s.hex):"?"))}</span>`+
             `<span class="fmwas">no longer in the library — skipped</span></div>`;
    const sel=FMEMSEL[si];
    const sws=[0,1,2,3].map(hi=>{
      const h=heads[hi];
      if(!h || !h.loaded)
        return `<div class="cmsw empty" title="T${hi+1} · no filament loaded"><span class="cmswt">T${hi+1}</span></div>`;
      const bg=(h.colors&&h.colors.length>1)?`linear-gradient(135deg, ${h.colors.join(", ")})`:(h.hex||'#3a3f49');
      const tip=`T${hi+1}${h.hex?(" · "+h.hex):""}${h.official?" · official RFID (color locked)":""}`;
      return `<button type="button" class="cmsw${sel===hi?" sel":""}" data-fmsi="${si}" data-hi="${hi}" style="background:${bg}" title="${esc(tip)}"><span class="cmswt">T${hi+1}</span></button>`;
    }).join("");
    return `<div class="cmaprow"><span class="fsw" style="background:${s.hex?("#"+s.hex):"#3a3f49"}"></span>`+
           `<span class="flab" title="${esc(s.color_name||"")}">${esc(s.color_name||(s.hex?("#"+s.hex):"?"))}</span>`+
           `<span class="fmwas">was T${s.slot+1}</span><span class="arrow">→</span>`+
           `<div class="cmswatches">${sws}</div>`+
           (sel===-1?`<span class="fmwas">skipped</span>`:"")+`</div>`;
  }).join("");
}
async function loadFmem(name){
  hideFmem();
  let d=null;
  try{ d=await (await fetch("/api/filament-memory?file="+encodeURIComponent(name)+"&"+tparam())).json(); }catch(e){ return; }
  if(!d || !d.known || name!==SELECTED) return;
  FMEM=d; FMEMSEL={};
  try{ await loadSlotmap(); }catch(e){}
  const bar=$("fmembar");
  const avail=d.spools.filter(s=>!s.missing);
  const online=(FLEET||[]).filter(p=>(p.ptype||"u1")===activeType().slug && p.online);
  const opts=online.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join("");
  if(!(avail.length && opts)){
    bar.innerHTML=`<div class="fmtitle">🧵 Printed <b>${esc(fmAgo(d.ts))}</b> with this loadout.</div>`+
      `<div class="fmnote">${!opts?"No online printer of this type to load onto.":"None of these spools are still in the library."}</div>`;
    bar.style.display=""; return;
  }
  bar.innerHTML =
    `<div class="fmtitle">🧵 Printed <b>${esc(fmAgo(d.ts))}</b> with this loadout${d.file!==name?` (as “${esc(d.file)}”)`:""} — pick a tray for each spool:</div>`+
    `<div id="fmrows"></div>`+
    `<div class="fmrow"><select id="fmprinter">${opts}</select>`+
    `<button id="fmload">Load this set</button>`+
    `<span class="fmnote" id="fmnote">Tap a tray to place a spool · tap again to skip it. Empty trays can't be targets.</span></div>`;
  bar.style.display="";
  const pick=()=>parseInt($("fmprinter").value,10);
  const reselect=()=>{ const pr=pick(); FMEM.spools.forEach((s,si)=>{ if(!s.missing) FMEMSEL[si]=fmPreselect(s,pr); }); fmRenderRows(pr); };
  reselect();
  $("fmprinter").addEventListener("change", reselect);
  bar.addEventListener("click", ev=>{
    const b=ev.target.closest(".cmsw[data-fmsi]"); if(!b) return;
    const si=+b.dataset.fmsi, hi=+b.dataset.hi;
    FMEMSEL[si]=(FMEMSEL[si]===hi)?-1:hi;   // tap selected tray again = skip this spool
    fmRenderRows(pick());
  });
  $("fmload").addEventListener("click", ()=>loadFmemSet(pick()));
}
async function loadFmemSet(printer){
  if(!FMEM || isNaN(printer)) return;
  const btn=$("fmload"), note=$("fmnote");
  const jobs=FMEM.spools.map((s,si)=>({s, slot:FMEMSEL[si]})).filter(j=>!j.s.missing && j.slot>=0);
  if(!jobs.length){ if(note) note.textContent="Nothing selected — every spool is set to skip."; return; }
  if(new Set(jobs.map(j=>j.slot)).size!==jobs.length){
    if(note) note.textContent="Two spools point at the same tray — give each its own."; return;
  }
  if(btn) btn.disabled=true;
  if(note) note.textContent="Applying…";
  const fails=[];
  for(const j of jobs){
    const head=fmHeads(printer)[j.slot];
    const tn="T"+(j.slot+1);
    if(!head || !head.loaded){ fails.push(tn+" has no filament loaded"); j.failed=true; continue; }
    try{
      // Color first (setcolor re-checks filament presence live and readback-
      // verifies the write) — only a confirmed-real tray earns the slot-map binding.
      if(!fmHexEq(head.hex, j.s.hex)) await post("/api/setcolor",{printer, slot:j.slot, hex:"#"+j.s.hex, material:j.s.material||"", material_variant:j.s.material_variant||""});
      await post("/api/slots/assign",{printer, slot:j.slot, spool_id:j.s.spool_id});
    }catch(e){ fails.push(tn+": "+(e.message||"failed")); j.failed=true; }
  }
  // Honest count: re-read the printer and only count trays that NOW report
  // filament present in the remembered color. HTTP 200s don't count.
  try{ FLEET=await (await fetch("/api/fleet")).json(); HubModules.fleetTick(FLEET); if(!fleetRenderBlocked()) renderFleet(); }catch(e){}
  let applied=0;
  for(const j of jobs){
    if(j.failed) continue;
    const h=fmHeads(printer)[j.slot];
    if(h && h.loaded && fmHexEq(h.hex, j.s.hex)) applied++;
    else fails.push("T"+(j.slot+1)+" readback mismatch — printer reports "+(h&&h.loaded?(h.hex||"a different color"):"no filament"));
  }
  if(note) note.textContent = applied+"/"+jobs.length+" applied"
    +(fails.length?(" — "+fails.join(" · ")):"")
    +((applied===jobs.length)?" ✓":"");
  if(btn) btn.disabled=false;
}

function neededColors(){ return MAP ? MAP.palette.filter(s=>s.used) : []; }

function renderJob(){
  $("noselect").style.display="none";
  $("jobcard").classList.add("show");
  $("jt").textContent=SELECTED;
  $("jmeta").textContent=(MAP.meta||[]).join("  ·  ");
  // Slicer thumbnail — show if the file has one, hide silently if not.
  const tw=$("jthumbwrap"), ti=$("jthumb");
  tw.classList.remove("show");
  const f=FILES.find(x=>x.name===SELECTED);
  ti.onload=()=>tw.classList.add("show");
  ti.onerror=()=>tw.classList.remove("show");
  ti.src="/api/thumb?file="+encodeURIComponent(SELECTED)+"&"+tparam()+(f?"&t="+f.mtime:"");
  const need=neededColors();
  $("needcount").textContent=need.length+(need.length===1?" color":" colors");
  const strip=$("needstrip"); strip.innerHTML="";
  need.forEach(s=>{ const d=document.createElement("div"); d.className="need";
    d.innerHTML=`<span class="sw" style="background:${s.hex||'#3a3f49'}"></span><span>${esc(s.type||'PLA')}</span><span class="nx">P${s.i+1} · ${s.hex||'—'}${s.wt? ' · '+s.wt+' g' : ''}</span>`;
    strip.appendChild(d); });
  const over=need.length>(MAP.physicalHeads||4) && !MAP.isFS;
  $("nohint").innerHTML = `Uses <b style="color:var(--ink)">${need.length}</b> of ${MAP.paletteCount} palette colors. `+
    (MAP.isFS
        ? `<b style="color:var(--ink)">Full Spectrum</b> (${esc(MAP.fsFork||'mixed')}) — these blend across the 4 heads, no swap needed.`
        : over?`<b style="color:var(--bad)">More than the U1's 4 toolheads</b> — needs a mid-print swap or a re-slice.`
        :`Load these into any heads; confirm head mapping on the machine's screen at start.`);
  // Full Spectrum mixed-color preview — decode physical + virtual into one grid.
  const fsw=$("fscolors");
  if(MAP.isFS && MAP.mixed && MAP.mixed.length){
    const phys=MAP.palette.map(p=>p.hex);
    const physUsed=MAP.palette.filter(p=>p.hex);
    fsw.innerHTML=`<div class="fshead">Full Spectrum · ${physUsed.length+MAP.mixed.length} colors from ${physUsed.length} filaments</div><div class="fsgrid">`+
      physUsed.map(p=>`<div class="fscell"><span class="fssw" style="background:${p.hex}"></span><span class="fsmeta"><b>T${p.i+1}</b><span class="fsrec">${p.hex}</span></span></div>`).join("")+
      MAP.mixed.map(m=>{
        const dots=m.filaments.map((fi,k)=>`<span class="fsdot" style="background:${phys[fi-1]||'#555'}" title="T${fi} · ${m.weights[k]}%"></span>`).join("");
        return `<div class="fscell"><span class="fssw" style="background:${m.hex}"></span><span class="fsmeta"><b>C${m.id}</b><span class="fsrec">${dots}<span class="fsrat">${m.weights.join("/")}</span></span></span></div>`;
      }).join("")+`</div>`;
    fsw.classList.add("show");
  } else { fsw.classList.remove("show"); fsw.innerHTML=""; }
  const warn=$("warn");
  if(MAP.noColors){ warn.classList.add("show"); warn.textContent="No filament_colour in this file — showing material only."; } else warn.classList.remove("show");
  $("diagpre").textContent="Tool-changes in body: "+(MAP.anyTC?"yes":"no")+"\n\n"+((MAP.keys&&MAP.keys.length)?MAP.keys.join("\n"):(MAP.allKeys||[]).join("\n"));
}

// ---- per-card stats panel ------------------------------------------------------
// Open-state and data live in JS (not the DOM) because renderFleet() rebuilds all
// cards every 5s. Sensors are whatever the printer's temperature_store reports —
// nothing hardcoded, since only heater_bed is hardware-confirmed on the U1.
const STATSOPEN=new Set(), STATSDATA={};
function sparkSVG(vals, color){
  if(!vals || vals.length<2) return '<svg viewBox="0 0 100 30" preserveAspectRatio="none" style="height:30px"></svg>';
  let mn=Math.min(...vals), mx=Math.max(...vals);
  if(mx-mn<2){ const m=(mx+mn)/2; mn=m-1; mx=m+1; }   // pad flat lines so they stay visible
  const pts=vals.map((v,i)=>((i/(vals.length-1))*100).toFixed(2)+","+(28-((v-mn)/(mx-mn))*26+1).toFixed(2)).join(" ");
  return '<svg viewBox="0 0 100 30" preserveAspectRatio="none" style="height:30px">'+
         '<polyline points="'+pts+'" fill="none" stroke="'+color+'" stroke-width="1.4" vector-effect="non-scaling-stroke"/></svg>';
}
function sensorColor(name){ return /bed/i.test(name) ? "var(--busy)" : "var(--signal)"; }
// Display-only renumbering to match the T1–T4 head labels used elsewhere in the
// UI (Klipper names them extruder, extruder1..3 — internal logic stays 0-indexed).
function prettySensor(name){
  const m=name.match(/^extruder(\d*)$/);
  if(m) return "T"+((m[1]===""?0:parseInt(m[1],10))+1);
  // Display-only: Snapmaker names the sensor "cavity" but the UI says
  // "chamber" (the standard 3D-printing term). Hover title keeps the raw name.
  return name.replace(/^temperature_sensor\s+/,"").replace(/^heater_/,"").replace(/_/g," ").replace(/\bcavity\b/gi,"chamber");
}
function statsPanelHtml(id){
  const d=STATSDATA[id];
  if(!d) return `<div class="statspanel" id="statspanel-${id}"><span class="jcap">Loading…</span></div>`;
  if(d.error) return `<div class="statspanel" id="statspanel-${id}"><span class="jcap">Stats unavailable: ${esc(d.error)}</span></div>`;
  let rows="";
  for(const [name,s] of Object.entries(d.sensors||{})){
    const now=s.temps.length?s.temps[s.temps.length-1]:null;
    rows+=`<div class="srow"><span class="sname" title="${esc(name)}">${esc(prettySensor(name))}</span>${sparkSVG(s.temps,sensorColor(name))}<span class="snow">${now===null?"—":Math.round(now)+"°"}</span></div>`;
  }
  const mins=d.windowSec?Math.max(1,Math.round(d.windowSec/60)):20;
  let life="";
  if(d.life) life=`<div class="lifeline">${d.life.jobs} jobs · ${(d.life.printTime/3600).toFixed(1)} h printed · ${d.life.filamentMm>=1e6?(d.life.filamentMm/1e6).toFixed(2)+" km":Math.round(d.life.filamentMm/1000)+" m"} · longest ${(d.life.longestJob/3600).toFixed(1)} h</div>`;
  let bars="";
  if(d.life && d.life.recent && d.life.recent.length){
    const rec=[...d.life.recent].reverse();   // oldest → newest, reads left to right
    const mx=Math.max.apply(null, rec.map(j=>j.duration||0).concat([1]));
    bars='<div class="jbars">'+rec.map(j=>{
      const h=Math.max(6, Math.round((j.duration||0)/mx*100));
      const c=j.status==="completed"?"var(--ok)":(j.status==="in_progress"?"var(--busy)":"var(--bad)");
      return `<i style="height:${h}%;background:${c}" title="${esc(j.filename)} · ${((j.duration||0)/3600).toFixed(1)} h · ${esc(j.status)}"></i>`;
    }).join("")+`</div><div class="jcap">last ${rec.length} jobs · bar height = duration · green done, blue running, red failed/cancelled</div>`;
  }
  return `<div class="statspanel" id="statspanel-${id}">${rows||'<span class="jcap">No temperature data reported.</span>'}<div class="jcap">temps · last ~${mins} min</div>${life}${bars}</div>`;
}
async function fetchCardStats(id){
  try{
    const [tr,st]=await Promise.all([
      fetch("/api/ptrends?id="+id).then(r=>r.json()),
      fetch("/api/pstats?id="+id).then(r=>r.json())
    ]);
    const first=Object.values(tr.sensors||{})[0];
    STATSDATA[id]={ sensors:tr.sensors||{}, windowSec:first?first.samples:0, life:st&&!st.error?st:null, error:tr.error||null };
  }catch(e){ STATSDATA[id]={error:String(e.message||e)}; }
  const el=document.getElementById("statspanel-"+id);
  if(el) el.outerHTML=statsPanelHtml(id);
}
// refresh open panels every 15s (temperature_store is ~110 KB on-printer; the
// hub downsamples, but no need to hammer it on the 5s fleet cadence)
setInterval(()=>{ if(document.hidden) return; STATSOPEN.forEach(id=>fetchCardStats(id)); }, 15000);

async function loadFleet(){
  // v2.23 PERF: "high" so the fleet is never queued behind thumbnails or the
  // printer listings for one of the browser's six connections - on the tunnel
  // that queue was a good part of the wait for the cards. (Ignored by browsers
  // without priority hints; harmless.)
  try{ FLEET=await (await fetch("/api/fleet",{priority:"high"})).json(); HubModules.fleetTick(FLEET); renderFleet(); }
  catch(e){ $("fleet").innerHTML='<p class="subnote">Fleet unreachable.</p>'; }
}

// ---- Realtime fleet stream (SSE) ----------------------------------------
// The server pushes a fleet snapshot the moment a printer's websocket reports
// a change, so cards update live instead of on the 5 s poll. If the stream
// drops (server restart, proxy, old browser) ES_OK goes false and the classic
// 5 s poll takes over automatically — worst case is exactly v2.3.0 behavior.
let ES=null, ES_OK=false, ES_LAST_RENDER=0, ES_RENDER_T=null;
function fleetRenderBlocked(){
  // H5 (2.44): a push no longer blocks the fleet; renderFleet keeps that one card.
  if(PICKOPEN || INTERACTING) return true;
  const a=document.activeElement;
  return !!(a && a.closest && a.closest("#fleet") && (a.tagName==="SELECT"||a.tagName==="INPUT"));
}
// ---- Tap-eating fix (v2.9) ---------------------------------------------------
// renderFleet() rebuilds card DOM, and the SSE stream fires ~1/s during a
// print. If a rebuild lands between touch-start and touch-end, the button
// under the finger is replaced and the click never fires — the "I have to tap
// twice" bug. Two guards:
//   1. INTERACTING: any pointer that's currently down blocks re-renders; the
//      deferred frame renders ~180ms after the pointer lifts.
//   2. Identical-frame skip: SSE frames that wouldn't change anything don't
//      rebuild the DOM at all (idle fleets stop churning entirely).
let INTERACTING=false, INTERACT_T=null, FLEET_DIRTY=false, LAST_FLEET_SIG="";
window.addEventListener("pointerdown",()=>{ INTERACTING=true; clearTimeout(INTERACT_T); },{capture:true,passive:true});
const endInteract=()=>{
  clearTimeout(INTERACT_T);
  INTERACT_T=setTimeout(()=>{
    INTERACTING=false;
    if(FLEET_DIRTY && !fleetRenderBlocked()){ FLEET_DIRTY=false; renderFleet(); }
  },180);
};
window.addEventListener("pointerup",endInteract,{capture:true,passive:true});
window.addEventListener("pointercancel",endInteract,{capture:true,passive:true});
function startEvents(){
  if(!window.EventSource) return;
  try{ ES=new EventSource("/api/events"); }catch{ return; }
  ES.addEventListener("dispatch", e=>{ let d; try{ d=JSON.parse(e.data); }catch{ return; } HubModules.event("dispatch", d); });
  ES.onmessage=e=>{
    ES_OK=true;
    let d; try{ d=JSON.parse(e.data); }catch{ return; }
    FLEET=d; HubModules.fleetTick(FLEET);
    const sig=JSON.stringify(d)+"|"+activeType().slug;   // data-driven renders only — UI-triggered renderFleet() calls bypass this
    if(sig===LAST_FLEET_SIG) return;
    LAST_FLEET_SIG=sig;
    // Throttle push-driven renders to at most one per second. During active
    // prints the server legitimately broadcasts every ~300 ms (file position
    // moves constantly); rebuilding every card on each push pegged the main
    // thread at ~99% CPU and Chrome eventually declared the page unresponsive.
    // FLEET is already updated above, so the coalesced render always paints
    // the newest snapshot — nothing is lost, only intermediate repaints.
    const now=Date.now();
    if(now-ES_LAST_RENDER>=1000){
      ES_LAST_RENDER=now;
      if(!fleetRenderBlocked()) renderFleet();
      else FLEET_DIRTY=true;
    } else if(!ES_RENDER_T){
      ES_RENDER_T=setTimeout(()=>{
        ES_RENDER_T=null; ES_LAST_RENDER=Date.now();
        if(!fleetRenderBlocked()) renderFleet();
        else FLEET_DIRTY=true;
      }, 1000-(now-ES_LAST_RENDER));
    }
  };
  ES.onerror=()=>{ ES_OK=false; };
}

// Advisory match only. "redmean" is a cheap perceptual distance — it treats
// two shades of the same color (e.g. two light blues) as close, where plain
// RGB distance wrongly calls them far apart. Tune MATCH_THRESHOLD to taste:
// lower = stricter (fewer rings), higher = looser (more rings). ~165 treats
// same-family shades as a match while keeping navy/red/yellow distinct.
const MATCH_THRESHOLD = 165;
function colorDist(a,b){
  const pa=hexRGB(a), pb=hexRGB(b); if(!pa||!pb) return 1e9;
  const rm=(pa[0]+pb[0])/2, dr=pa[0]-pb[0], dg=pa[1]-pb[1], db=pa[2]-pb[2];
  return Math.sqrt((2+rm/256)*dr*dr + 4*dg*dg + (2+(255-rm)/256)*db*db);
}
function hexRGB(h){ if(!h) return null; const m=/^#?([0-9a-f]{6})$/i.exec(h.trim()); if(!m) return null;
  const n=parseInt(m[1],16); return [(n>>16)&255,(n>>8)&255,n&255]; }

// greedy: assign each needed color to its nearest still-free loaded head
// Second pass: a color the greedy pass couldn't place reuses the head already
// holding an IDENTICAL color rather than going unmapped. Files with two tools
// recolored to the same value (the Orca workaround for un-mergeable extruders)
// need fewer physical rolls than they have tools, and the server now allows
// same-color tools to share a head.
//
// v2.40.2: material first, then color. With PLA and PETG loaded in the same
// color, a PETG part used to land on whichever head came first (reported by a
// user on 2.26). A head whose material differs from the file's is now only
// picked when no head with the right material is free, and the row says so.
// Material is compared only when BOTH sides name one - an unnamed side keeps
// the old color-only behavior, because that is all there is to go on.
function normMat(x){ return String(x==null?"":x).trim().toUpperCase(); }
function matMismatch(needType, headMat){ const a=normMat(needType), b=normMat(headMat); return !!(a && b && a!==b); }
function matWarnText(needType, headMat){ return matMismatch(needType, headMat) ? `needs ${normMat(needType)} - this head has ${normMat(headMat)}` : ""; }
const MAT_PENALTY = 1e6;     // bigger than any color distance, so material always wins
// v2.41: the BEST assignment, not first-come. Field case (2026-10-12, Print
// on best printer): a file needing white, light purple, black and red, on a
// printer with red, orange, black and white loaded. Taking the colors in the
// file's order, light purple came before red, found the red roll "nearest"
// of what was left, and took it - so red landed on orange and the printer
// was turned down for "missing red" while red sat loaded in T1. Now every
// way of placing the colors on the heads is weighed and the one with the
// smallest total difference wins (material mismatch still costs more than
// any color difference, and leaving a color unplaced costs more than either,
// so as many colors as possible get a head, as before). Four heads make this
// a few hundred cases; past MAP_EXACT_MAX colors it falls back to the old
// one-at-a-time pass so a 16-color palette can't stall a fleet render.
const MAP_UNPLACED = 1e7, MAP_EXACT_MAX = 8;
function mapCost(n, h){
  if(!h || !h.loaded || !n.hex || !h.hex) return Infinity;   // a side with no color is never auto-picked, as before
  return colorDist(n.hex,h.hex) + (matMismatch(n.type, h.material)?MAT_PENALTY:0);
}
function defaultMapping(need, heads){
  const map={};
  const normh=x=>String(x==null?"":x).trim().replace(/^#/,"").slice(0,6).toUpperCase();
  if(need.length<=MAP_EXACT_MAX){
    const cost=need.map(n=>heads.map(h=>mapCost(n,h)));
    let best=Infinity, bestPick=null;
    const pick=new Array(need.length).fill(-1), used=new Set();
    const go=(k, total)=>{
      if(total>=best) return;                       // cannot beat what we have
      if(k===need.length){ best=total; bestPick=pick.slice(); return; }
      for(let hi=0; hi<heads.length; hi++){
        const c=cost[k][hi];
        if(c===Infinity || used.has(hi)) continue;
        used.add(hi); pick[k]=hi; go(k+1, total+c); used.delete(hi); pick[k]=-1;
      }
      go(k+1, total+MAP_UNPLACED);                  // or leave this color without a head
    };
    go(0, 0);
    if(bestPick) need.forEach((n,k)=>{ if(bestPick[k]>=0) map[n.i]=bestPick[k]; });
  } else {
    const taken=new Set();
    need.forEach(n=>{
      let bestD=Infinity, bestIdx=-1;
      heads.forEach((h,hi)=>{ if(taken.has(hi)) return; const d=mapCost(n,h); if(d<bestD){ bestD=d; bestIdx=hi; } });
      if(bestIdx>=0){ map[n.i]=bestIdx; taken.add(bestIdx); }
    });
  }
  need.forEach(n=>{
    if(map[n.i]!=null || !n.hex) return;
    // Two tools can share one head only if they are the same roll: same color
    // AND, when both name one, the same material.
    const twin=need.find(o=>o!==n && map[o.i]!=null && normh(o.hex)===normh(n.hex) && !matMismatch(o.type, n.type));
    if(twin) map[n.i]=map[twin.i];
  });
  return map;
}

// v2.42 "Print on best printer" (forum request, 2026-10-11: a farm owner wants
// to pick a model, press print, and have the Hub choose an idle printer that
// already has the right filaments loaded - not queue automation, just the
// printer choice on a manual print).
//
// Pure: takes the needed colors and the printers on screen, returns the pick.
// A printer qualifies only if it is online, idle (not printing, paused or in
// error), not out of service, has the color API, and the same mapping
// its card would pre-fill puts EVERY needed color on a head that is close in
// color (under MATCH_THRESHOLD) and not a different material. Among those the
// closest total color wins; a tie goes to the printer listed first. When none
// qualifies the reason says what is missing, so nothing is ever sent on a
// guess.
function pickBestPrinter(need, fleet){
  const idle=(fleet||[]).filter(p=>p && p.online && !p.maintenance &&
    !["printing","paused","error"].includes(p.state) && (!p.caps || p.caps.multiColor!==false));
  if(!need || !need.length) return { printer:null, reason:"This file has no colors to match." };
  if(!idle.length) return { printer:null, reason:"No printer is idle and in service right now." };
  let best=null;
  const shortBy=[];                       // per idle printer: the colors it can't cover
  idle.forEach((p,order)=>{
    const heads=p.heads||[];
    const map=defaultMapping(need, heads);
    let total=0; const miss=[];
    need.forEach(n=>{
      const hi=map[n.i], h=hi!=null?heads[hi]:null;
      const d=(h && h.loaded && n.hex && h.hex) ? colorDist(n.hex,h.hex) : 1e9;
      if(d>=MATCH_THRESHOLD || matMismatch(n.type, h && h.material)) miss.push(n);
      else total+=d;
    });
    if(!miss.length){ if(!best || total<best.total) best={ printer:p.id, name:p.name, map, total, order }; }
    else shortBy.push({ p, miss, map, total });
  });
  if(best) return { printer:best.printer, name:best.name, map:best.map, total:best.total };
  // Fewest missing colors first, then the closest of what does match.
  shortBy.sort((a,b)=>a.miss.length-b.miss.length || a.total-b.total);
  const c=shortBy[0];
  const what=c.miss.map(n=>(n.hex||"a color")+(n.type?" "+normMat(n.type):"")).join(", ");
  // v2.41 "Send anyway" (owner, 2026-10-12): the owner's eye beats a fixed
  // threshold - light blue standing in for cyan is a call he can make. The
  // closest printer is offered when it misses at most SEND_ANYWAY_MAX colors
  // and every color still has a head to go to; what each stand-in is, and
  // any material mismatch, is spelled out before anything is sent.
  const heads=c.p.heads||[];
  const subs=c.miss.map(n=>{
    const hi=c.map[n.i], h=hi!=null?heads[hi]:null;
    return { i:n.i, hex:n.hex||"", type:normMat(n.type), head:hi!=null?hi:null, headHex:h&&h.hex||"", headMat:normMat(h&&h.material),
             matWarn:matWarnText(n.type, h&&h.material) };
  });
  const sendable=c.miss.length<=SEND_ANYWAY_MAX && subs.every(x=>x.head!=null);
  return { printer:null, reason:"No idle printer has every color loaded. Closest is "+c.p.name+", missing "+what+".",
           closest:{ printer:c.p.id, name:c.p.name, map:c.map, subs, sendable } };
}
const SEND_ANYWAY_MAX = 2;

// "14h26m" / "9m" — compact remaining-time formatting for the fleet cards.
function fmtDur(sec){
  if(sec==null||!isFinite(sec)||sec<0) return "—";
  sec=Math.round(sec); const h=Math.floor(sec/3600), m=Math.floor((sec%3600)/60);
  return h?`${h}h${String(m).padStart(2,'0')}m`:`${m}m`;
}

// ---- Live chamber-camera tiles ---------------------------------------------
// The U1 cam is a ~1 fps snapshot stream (server proxies Snapmaker's monitor.jpg
// through /api/camera). Because renderFleet() rebuilds every card, the <img>
// elements are kept in JS (keyed by printer id) and re-attached after each render
// — moving an existing node doesn't reload it, so frames never flicker. An
// IntersectionObserver streams a card only while it's on screen; the server's
// idle reaper stops the printer's stream ~60s after a card scrolls out of view.
const CAMERAS = { imgs:{}, visible:new Set(), obs:null, big:null };
const CAM_POLL_MS = 1600;

// On-demand cameras (per-device preference). Default is "demand": cards show a
// "Live view" button and only stream the ones you open — saves data on cellular
// and keeps cards clean. Flip to "auto" per device in Settings to stream every
// online card like before. CAMON tracks which cards are open this session.
let CAMMODE = (typeof localStorage!=="undefined" && localStorage.getItem("u1.camMode")==="auto") ? "auto" : "demand";
const CAMON = new Set();
function camShouldShow(id){ return CAMMODE==="auto" || CAMON.has(id); }
function setCamMode(mode){
  CAMMODE = (mode==="auto") ? "auto" : "demand";
  try{ localStorage.setItem("u1.camMode", CAMMODE); }catch{}
  if(CAMMODE==="demand") CAMON.clear();   // dropping to on-demand closes all open tiles
  renderFleet();
}

function camObserver(){
  if(CAMERAS.obs || !("IntersectionObserver" in window)) return CAMERAS.obs;
  CAMERAS.obs = new IntersectionObserver(ents=>{
    ents.forEach(e=>{
      const id=+e.target.dataset.camid;
      if(e.isIntersecting) CAMERAS.visible.add(id); else CAMERAS.visible.delete(id);
    });
  }, { root:null, rootMargin:"120px", threshold:0.01 });
  return CAMERAS.obs;
}
function makeCamEl(id){
  const el=document.createElement("div"); el.className="campair"; el.dataset.camid=id;
  const a=document.createElement("img"), b=document.createElement("img");
  a.className=b.className="camframe";
  [a,b].forEach(im=>{ im.alt="camera"; im.addEventListener("click",()=>openCamBig(id)); });
  el.appendChild(a); el.appendChild(b);
  const rec={ el, a, b, front:null };
  const obs=camObserver();
  if(obs) obs.observe(el); else CAMERAS.visible.add(id);   // no IO support → always stream
  return rec;
}
// Re-attach persistent camera pairs into the freshly-rendered card slots.
function mountCameras(){
  const present=new Set();
  document.querySelectorAll(".camtile[data-cam]").forEach(slot=>{
    const id=+slot.dataset.cam; present.add(id);
    const rec=CAMERAS.imgs[id] || (CAMERAS.imgs[id]=makeCamEl(id));
    if(rec.el.parentNode!==slot) slot.appendChild(rec.el);  // move, no reload → no flicker
  });
  // Forget tiles for printers that went offline / were removed.
  Object.keys(CAMERAS.imgs).forEach(k=>{
    if(present.has(+k)) return;
    const rec=CAMERAS.imgs[k];
    if(CAMERAS.obs){ try{ CAMERAS.obs.unobserve(rec.el); }catch{} }
    CAMERAS.visible.delete(+k); delete CAMERAS.imgs[k];
  });
}
// One staggered ticker refreshes only the on-screen tiles (and the open modal).
// Double-buffer: load the next frame into the hidden <img> of the pair and only
// swap it in once it has fully decoded — so a tile never blanks or shows a
// partial/errored frame. That mid-load repaint is what read as "flashing" when
// several streams refreshed at once on desktop.
// v2.35 (issue #4): one request in flight per tile, never a pile. The ticker
// used to point the back buffer at a new frame every 1.6 s whether or not
// the last one had arrived. A frame can take the server up to ~8 s (two
// 3.5 s tries at the printer plus a warm-up), so a camera having a slow
// spell stacked requests, and a browser allows six connections to one host
// on HTTP/1.1 - one of which is the live-update stream. Four cards with two
// frames each in flight took every slot, the status polls queued behind
// them, and the whole page looked frozen until the tab was closed. Now a
// tile asks for its next frame only after the last one loaded or failed,
// with a 12 s cap in case neither event ever fires.
const CAM_BUSY_MAX_MS = 12000;
function camRequest(img, id, rec){
  if(rec && rec.busy && Date.now()-rec.busyAt < CAM_BUSY_MAX_MS) return;
  if(rec){ rec.busy=true; rec.busyAt=Date.now(); }
  img.src="/api/camera?id="+id+"&t="+Date.now();
}
function tickCameras(){
  [...CAMERAS.visible].forEach((id,i)=>{
    const rec=CAMERAS.imgs[id]; if(!rec) return;
    setTimeout(()=>{
      if(rec.busy && Date.now()-rec.busyAt < CAM_BUSY_MAX_MS) return;
      const back = rec.front===rec.a ? rec.b : rec.a;
      back.onload=()=>{ rec.busy=false; back.classList.add("show"); if(rec.front && rec.front!==back) rec.front.classList.remove("show"); rec.front=back; };
      back.onerror=()=>{ rec.busy=false; };   // blip → keep the last good frame, don't flash to placeholder
      camRequest(back, id, rec);
    }, i*180);
  });
  if(CAMERAS.big!=null){
    const b=document.getElementById("cambig");
    if(b){
      const rec=CAMERAS.bigrec || (CAMERAS.bigrec={ busy:false, busyAt:0 });
      b.onload=()=>{ rec.busy=false; }; b.onerror=()=>{ rec.busy=false; };
      camRequest(b, CAMERAS.big, rec);
    }
  }
}
setInterval(()=>{ if(document.hidden) return; tickCameras(); }, CAM_POLL_MS);   // H11: no frames while hidden
// Tap-to-enlarge lightbox — lives outside #fleet so renderFleet never wipes it.
function ensureCamModal(){
  if(document.getElementById("cammodal")) return;
  const m=document.createElement("div");
  m.id="cammodal"; m.className="cammodal";
  m.innerHTML=`<div class="cambox"><img id="cambig" alt="camera"><div class="camname" id="camname"></div></div>`;
  m.addEventListener("click",closeCamBig);
  document.body.appendChild(m);
}
function openCamBig(id){
  ensureCamModal(); CAMERAS.big=id;
  const p=(FLEET||[]).find(x=>x.id===id);
  const nm=document.getElementById("camname"); if(nm) nm.textContent=p?p.name:("Printer "+id);
  const b=document.getElementById("cambig"); if(b) b.src="/api/camera?id="+id+"&t="+Date.now();
  document.getElementById("cammodal").classList.add("show");
}
function closeCamBig(){
  CAMERAS.big=null;
  const m=document.getElementById("cammodal"); if(m) m.classList.remove("show");
}
document.addEventListener("keydown",e=>{ if(e.key==="Escape") closeCamBig(); });

// ---- Spool Match -----------------------------------------------------------
// Runs the color-match engine in reverse: given a printer's loaded heads, which
// library files can it print right now? Reuses colorDist + MATCH_THRESHOLD (the
// same math as the head match rings) and the /api/library-palettes index.
let LIBPAL = null;
const MATCHOPEN = new Set();
let EXPANDED = null;          // pid|name of the one open inline preview
// v2.16: a printer with four common colors loaded matches most of the library
// (U1 currently returns 93), and a 93-row wall is not an answer to "what can I
// print right now" — the top of a list sorted by coverage is. Show five, then
// let the list be opened. MATCHMORE holds the pids the user has opened.
const MATCH_PREVIEW = 5;
const MATCHMORE = new Set();
const MAPCACHE = {};          // name -> /api/map result, cached across expands
async function loadLibPalettes(){
  try{ const d=await (await fetch("/api/library-palettes?"+tparam())).json(); LIBPAL=d.files||[]; }
  catch(e){ LIBPAL=[]; }
}
function loadedHeadList(p){
  return (p.heads||[]).map((h,i)=>({ i, hex:(h&&h.loaded)?h.hex:null, material:(h&&h.loaded)?(h.material||null):null })).filter(h=>h.hex);
}
// Greedy nearest distinct head - a file "covers" a color if a still-free loaded
// head is within threshold. Returns coverage + which file-color indices matched
// (for the dots).
// 2.53.1 (GitHub issue #8): the head must also hold the right MATERIAL. Red PLA
// loaded does not cover a file sliced for red PETG, so that file no longer
// shows up as printable. Same rule as the printer card (matMismatch): material
// is compared only when both the file and the head name one. `wrongMat` counts
// the colors that are loaded, but only in another material, so the row can say so.
function matchFile(fileColors, heads, fileTypes){
  const used=new Set(), matchedIdx=[]; let wrongMat=0;
  const types=Array.isArray(fileTypes)?fileTypes:[];
  fileColors.forEach((fc,ci)=>{
    let best=-1, bd=MATCH_THRESHOLD, near=false;
    heads.forEach(h=>{
      if(used.has(h.i)) return;
      const d=colorDist(fc,h.hex);
      if(d>=MATCH_THRESHOLD) return;
      if(matMismatch(types[ci], h.material)){ near=true; return; }
      if(d<bd){ bd=d; best=h.i; }
    });
    if(best>=0){ used.add(best); matchedIdx.push(ci); }
    else if(near) wrongMat++;
  });
  return { matched:matchedIdx.length, total:fileColors.length, pct: fileColors.length? matchedIdx.length/fileColors.length : 0, matchedIdx, wrongMat };
}
async function renderMatch(){
  if(!LIBPAL) await loadLibPalettes();
  const grid=$("matchgrid");
  const online=(FLEET||[]).filter(p=>p.online && (p.ptype||"u1")===activeType().slug);
  $("matchcount").textContent = online.length+" printer"+(online.length===1?"":"s")+" online";
  grid.innerHTML = online.map(p=>{
    const heads=loadedHeadList(p);
    const matches=(LIBPAL||[])
      .filter(f=>Array.isArray(f.colors) && f.colors.length>0)
      .map(f=>({ f, m:matchFile(f.colors, heads, f.types) }))
      .filter(x=>x.m.pct>=0.5)
      .sort((a,b)=> b.m.pct-a.m.pct || a.f.name.localeCompare(b.f.name));
    const swrow=(p.heads||[]).map((h,i)=>{
      if(!h||!h.loaded) return `<span class="msw empty">T${i+1}</span>`;
      const bg=(h.colors&&h.colors.length>1)?`linear-gradient(135deg,${h.colors.join(",")})`:(h.hex||"#3a3f49");
      return `<span class="msw" style="background:${bg}" title="T${i+1} ${esc(h.material||'')} ${h.hex||''}"></span>`;
    }).join("");
    const open=MATCHOPEN.has(p.id);
    // Truncate to the top MATCH_PREVIEW by coverage — unless the user opened
    // this printer's full list, or the one expanded preview card belongs to a
    // file below the cut (collapsing the row you just opened is worse than a
    // long list).
    const expandedHere = EXPANDED && EXPANDED.startsWith(p.id + "|") ? EXPANDED.slice(String(p.id).length + 1) : null;
    const expandedRank = expandedHere ? matches.findIndex(x => x.f.name === expandedHere) : -1;
    const showAll = MATCHMORE.has(p.id) || expandedRank >= MATCH_PREVIEW;
    const shown = showAll ? matches : matches.slice(0, MATCH_PREVIEW);
    const hidden = matches.length - shown.length;
    const rows = matches.length ? shown.map(x=>{
      const dots=x.f.colors.map((c,ci)=>`<span class="mdot${x.m.matchedIdx.includes(ci)?' on':''}" style="background:${c}" title="${esc((x.f.types||[])[ci]||'')} ${c}"></span>`).join("");
      const pctTxt = x.m.matched===x.m.total ? "exact" : Math.round(x.m.pct*100)+"%";
      const key=p.id+"|"+x.f.name, exp=(EXPANDED===key);
      const row=`<div class="mrow${exp?' exp':''}"><span class="mdots">${dots}</span>`+
             `<span class="mname" data-expand="${encodeURIComponent(x.f.name)}" data-pid="${p.id}">${esc(x.f.name)}</span>`+
             `<span class="mpct${x.m.matched===x.m.total?' full':''}" title="${x.m.matched} of ${x.m.total} colors covered${x.m.wrongMat?` - ${x.m.wrongMat} more loaded only in a different material`:''}">${pctTxt}</span>`+
             `<button class="btn primary mprint" data-file="${encodeURIComponent(x.f.name)}" data-pid="${p.id}">Print</button></div>`;
      return row + (exp ? jobCardHtml(x.f.name, MAPCACHE[x.f.name]) : "");
    }).join("") : `<div class="mempty">No library files match this loaded filament yet.</div>`;
    // "Show all" / "Show top 5" footer. Only when there is something to reveal
    // — a printer with four matches never grows a control that does nothing.
    const moreBtn = (hidden > 0 || (showAll && matches.length > MATCH_PREVIEW))
      ? `<div class="mmorewrap"><button class="mmore" data-more="${p.id}">`
        + (showAll ? `Show top ${MATCH_PREVIEW}` : `Show all ${matches.length} →`)
        + `</button></div>`
      : "";
    const mtag = p.maintenance ? `<span class="mmaint" title="Out of service since ${esc(new Date(p.maintenance.since||Date.now()).toLocaleString())}${p.maintenance.note?" — "+esc(p.maintenance.note):""}">⚒ maintenance</span>` : "";
    return `<div class="matchcard${open?' open':''}${p.maintenance?' maint':''}">`+
      `<button class="matchhead" data-mtoggle="${p.id}"><span class="mpn">${esc(p.name)}</span>${mtag}<span class="mswrow">${swrow}</span>`+
      `<span class="mcount">${matches.length} match${matches.length===1?'':'es'}</span><span class="mchev">${open?'▾':'▸'}</span></button>`+
      `<div class="mlist" style="${open?'':'display:none'}">${rows}${moreBtn}</div></div>`;
  }).join("") || `<div class="mempty">No printers online.</div>`;
  grid.querySelectorAll("[data-mtoggle]").forEach(b=>b.addEventListener("click",()=>{
    const id=+b.dataset.mtoggle; MATCHOPEN.has(id)?MATCHOPEN.delete(id):MATCHOPEN.add(id); renderMatch();
  }));
  // Show all / show top 5. Collapsing also drops the expanded preview if it
  // belonged to a row that is about to be hidden — otherwise the card would
  // survive with no row above it.
  grid.querySelectorAll("[data-more]").forEach(b=>b.addEventListener("click",()=>{
    const id=+b.dataset.more;
    if(MATCHMORE.has(id)){
      MATCHMORE.delete(id);
      if(EXPANDED && EXPANDED.startsWith(id+"|")) EXPANDED=null;
    } else MATCHMORE.add(id);
    renderMatch();
  }));
  // Click a file name → toggle an inline preview card (single open across the list).
  // v2.19: the expander is a <span>, so it was never in the tab order — the
  // whole Match list was mouse-only, and no focus ring could fire on something
  // that cannot take focus. tabindex + role + Enter/Space fixes it in the one
  // place that can: the markup. aria-expanded lets a screen reader say whether
  // the card below is open.
  grid.querySelectorAll(".mname[data-expand]").forEach(el=>{
    const toggle = async ()=>{
      const name=decodeURIComponent(el.dataset.expand), key=(+el.dataset.pid)+"|"+name;
      if(EXPANDED===key){ EXPANDED=null; renderMatch(); return; }
      if(!MAPCACHE[name]){
        try{ const m=await (await fetch("/api/map?file="+encodeURIComponent(name)+"&"+tparam())).json(); if(!m.error) MAPCACHE[name]=m; }catch(e){}
      }
      EXPANDED=key; renderMatch();
    };
    el.tabIndex=0;
    el.setAttribute("role","button");
    el.setAttribute("aria-expanded", String(EXPANDED===((+el.dataset.pid)+"|"+decodeURIComponent(el.dataset.expand))));
    el.addEventListener("click", toggle);
    el.addEventListener("keydown", e=>{
      if(e.key==="Enter"||e.key===" "||e.key==="Spacebar"){ e.preventDefault(); toggle(); }
    });
  });
  grid.querySelectorAll(".mprint").forEach(b=>b.addEventListener("click",(e)=>{
    e.stopPropagation(); matchPrint(decodeURIComponent(b.dataset.file), +b.dataset.pid);
  }));
}
// Inline preview card for a match row — mirrors the Selected-job card (thumbnail,
// filament chips, meta) using the file's /api/map, cached in MAPCACHE.
function jobCardHtml(name, m){
  if(!m) return `<div class="mdetail"><div class="mempty">Couldn't load preview.</div></div>`;
  const need=(m.palette||[]).filter(s=>s.used);
  const meta=(m.meta||[]).join("  ·  ");
  const chips=need.map(s=>`<span class="mchip"><span class="sw" style="background:${s.hex||'#3a3f49'}"></span><span class="mct">${esc(s.type||'PLA')}</span><span class="mcx">P${s.i+1} · ${s.hex||'—'}${s.wt? ' · '+s.wt+' g':''}</span></span>`).join("");
  const over=need.length>(m.physicalHeads||4) && !m.isFS;
  const hint = `Uses <b style="color:var(--ink)">${need.length}</b> of ${m.paletteCount} palette colors. `+
    (m.isFS ? `<b style="color:var(--ink)">Full Spectrum</b> (${esc(m.fsFork||'mixed')}) — blends across the 4 heads, no swap needed.`
     : over ? `<b style="color:var(--bad)">More than the U1's 4 toolheads</b> — needs a swap or re-slice.`
     : `Load these into any heads; confirm mapping on the machine at start.`);
  return `<div class="mdetail">`+
    (meta?`<div class="mdmeta">${esc(meta)}</div>`:"")+
    `<div class="mdthumbwrap"><img class="mdthumb" src="/api/thumb?file=${encodeURIComponent(name)}&${tparam()}" onerror="this.parentNode.style.display='none'"></div>`+
    `<div class="mdchips">${chips}</div>`+
    `<div class="mdhint">${hint}</div></div>`;
}
// Pick a file for a printer → set it up in the normal flow and jump to that
// card so the user confirms the auto-mapping and hits Print (no surprise prints).
async function matchPrint(file, pid){
  setView("dash");
  await selectFile(file);
  requestAnimationFrame(()=>{
    const btn=document.querySelector('.pcard .btn[data-id="'+pid+'"]');
    const card=btn?btn.closest(".pcard"):null;
    if(card){ card.scrollIntoView({behavior:"smooth", block:"center"}); card.classList.add("flash"); setTimeout(()=>card.classList.remove("flash"),1600); }
  });
}
function setView(v){
  // Feature-gated views can't normally be reached (their tabs are stripped
  // server-side), but deep links / stale state fall back to the dashboard.
  const HF = window.HUB_FEATURES || {};
  if ((v==="match" && HF.match===false) || (v==="spools" && HF.spools===false)) v = "dash";
  if (HubModules._mods[v] === undefined && v!=="dash" && v!=="match" && v!=="spools") v = "dash";
  document.querySelectorAll(".vtab").forEach(t=>t.classList.toggle("on", t.dataset.view===v));
  document.body.dataset.view = v;   // v2.35: gold.css widens some views on big screens (issue #4)
  const dash=$("dashview"), match=$("matchview"), spool=$("spoolview");
  dash.style.display = v==="dash" ? "" : "none";
  match.style.display = v==="match" ? "" : "none";
  spool.style.display = v==="spools" ? "" : "none";
  for (const [name, def] of Object.entries(HubModules._mods))
    if (def.el) def.el.style.display = v===name ? "" : "none";
  if(v==="match") renderMatch();
  if(v==="spools") renderSpoolView();
  const md = HubModules._mods[v];
  if (md && md.onShow) { try { md.onShow(); } catch(e) { console.error("module '"+v+"' onShow failed", e); } }
}
// A plain load with no hash never calls setView; the dashboard is simply the
// view already showing, so mark it (the wide-screen rule keys off this).
if(document.body && !document.body.dataset.view) document.body.dataset.view="dash";

// ---- Client module registry (v2.11) -----------------------------------------
// Browser-side twin of the server's module loader. A client module file
// (injected by the server only when its feature is enabled) calls
//   HubModules.register("dispatch", { tab:"Dispatch", mount(el){..}, onShow(){..}, onFleet(f){..} })
// and gets a nav tab, a view container wired into setView, and fleet pushes.
// Dispatch is the first user; core views may migrate onto this later.
window.HubModules = {
  _mods: {},
  feature(n){ return !((window.HUB_FEATURES||{})[n]===false); },
  register(name, def){
    if (!this.feature(name)) return;
    this._mods[name] = def;
    const el = document.createElement("div");
    el.id = "modview-" + name; el.style.display = "none";
    $("dashview").parentNode.appendChild(el);
    def.el = el;
    if (def.tab) document.querySelectorAll(".viewtabs").forEach(tabs => {
      const b = document.createElement("button");
      b.className = "vtab"; b.dataset.view = name; b.textContent = def.tab;
      b.addEventListener("click", () => setView(name));
      tabs.appendChild(b);
    });
    if (def.mount) { try { def.mount(el); } catch(e) { console.error("module '"+name+"' mount failed", e); } }
    if (def.fileAction) {
      const b = document.getElementById("dispadd");
      if (b) { b.textContent = def.fileLabel || ("Send to " + name); b.style.display = ""; }
    }
  },
  fleetTick(fleet){
    for (const def of Object.values(this._mods))
      if (def.onFleet) { try { def.onFleet(fleet); } catch(e){} }
  },
  // S4 (2.44): named server events (the Dispatch plan today) reach the module that wants them.
  event(name, data){
    for (const def of Object.values(this._mods))
      if (def.onEvent) { try { def.onEvent(name, data); } catch(e){} }
  },
  // A module may claim the currently-selected file ("Send to X"). First one
  // wins; core shows the button only when something offers it.
  fileAction(){
    for (const [name, def] of Object.entries(this._mods))
      if (def.fileAction) return { name, label: def.fileLabel || ("Send to " + name), run: def.fileAction };
    return null;
  }
};
document.querySelectorAll(".vtab").forEach(t=>t.addEventListener("click",()=>{
  if(t.dataset.view==="match") LIBPAL=null;   // refresh palettes on entry (cheap; server-cached)
  setView(t.dataset.view);
}));

// ---- Spools (RFID wrap-up, v2.9) --------------------------------------------
// Hub-side scanning only — no printer reads tags for this. Web NFC is the
// PRIMARY (and only shipped) adapter: Chrome/Android reads the tag UID right
// in this page via NDEFReader (needs HTTPS — the Cloudflare tunnel provides
// it). iOS Safari has NO Web NFC, so the scan button is feature-detected and
// simply absent there — never a dead button. USB readers and QR labels are
// architected server-side (same spool_id engine) but deferred to their own
// hardware gates.
let NDEF=null, SPOOLS=[], BINDUID=null, SLOTVIEW=[], PENDINGLOAD=null;
function nfcSupported(){ return "NDEFReader" in window; }
// One swatch renderer for every place a spool's color appears. Solids are a
// flat fill; gradients blend smoothly; "multi" (silk duals/tris, coextruded)
// gets hard diagonal segments so it reads as distinct colors at 34px.
function swatchCss(sp){
  const hx=(sp.hexes&&sp.hexes.length>=2)?sp.hexes:null;
  if(!hx) return "#"+(sp.hex||"888888");
  const cs=hx.map(h=>"#"+h);
  if(sp.color_style==="gradient") return "linear-gradient(135deg,"+cs.join(",")+")";
  const n=cs.length, stops=cs.map((c,i)=>`${c} ${Math.round(i*100/n)}% ${Math.round((i+1)*100/n)}%`).join(",");
  return "linear-gradient(135deg,"+stops+")";
}
function pendingLoadLabel(){
  if(!PENDINGLOAD) return "";
  const p=(FLEET||[]).find(x=>x.id===PENDINGLOAD.printer);
  return (p?p.name:"printer")+" · T"+(PENDINGLOAD.slot+1);
}
// One motion, both flows: record the loadout, then push the spool's measured
// color onto the head via the verified /api/setcolor path (best-effort — a
// printing/official head just keeps its color; the loadout still records).
async function loadSpoolIntoSlot(printer, slot, sid, sp){
  await post("/api/slots/assign",{printer, slot, spool_id:sid});
  let colored=false, matNote="";
  // v2.22.1: material rides with the color so the head registers as loaded.
  try{
    const rr=await post("/api/setcolor",{printer, slot, hex:"#"+sp.hex, material:sp.material||"", material_variant:sp.material_variant||""});
    colored=true;
    if(rr&&rr.material) matNote=rr.material.confirmed?" + material":" — "+(rr.warning||"material not taken");
  }catch(e){}
  PICKOPEN=null;
  await loadFleet();
  const st=$("pst-"+printer);
  if(st){ st.className="pstatus ok"; st.textContent="T"+(slot+1)+" ← "+(sp.color_name||("#"+sp.hex))+" ✓"+(colored?" (color"+matNote+" set)":" (loadout recorded — color unchanged)"); }
}
// Loadout (v2.9): which spool is physically in which printer slot. Hub-side
// state only — closing the scan→bind→LOAD loop so a scanned tag can be
// recorded into a machine, and the recommender/print memory know the shelf.
async function loadSlotmap(){
  try{ SLOTVIEW=(await (await fetch("/api/slots")).json()).printers||[]; }catch(e){ SLOTVIEW=[]; }
}
function spoolLocation(sid){
  for(const p of SLOTVIEW) for(const [k,v] of Object.entries(p.slots||{}))
    if(v.spool_id===sid) return {printer:p.printer, name:p.name, slot:+k};
  return null;
}
function slotOccupant(printerId, slot){
  const p=SLOTVIEW.find(x=>x.printer===printerId);
  return p && p.slots && p.slots[slot] ? p.slots[slot] : null;
}
async function renderSpoolView(){
  renderScanCtl();
  await Promise.all([loadSpools(), loadFcMeta()]);
}
function renderScanCtl(){
  const ctl=$("scanctl");
  // QR is the second shipped adapter: any camera (iOS included) reads a label
  // WE printed, which encodes the spool_id directly — no UID involved.
  const camOk = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  // v2.24: when the camera API is missing, say WHY instead of hiding the
  // button. Nearly always it is the page being plain http on a LAN address:
  // browsers only hand out the camera on a secure origin (https, or
  // localhost). A user on http://192.168.x.x:4545 saw no QR button at all and
  // filed it as "QR scanning doesn't work on my phone" (Reddit, 2026-09).
  const insecure = !window.isSecureContext;
  const qrWhy = insecure
    ? "Camera access needs HTTPS. Open the Hub through its tunnel address (Settings → Remote access), or on this computer as http://localhost:" + (location.port || 80) + "."
    : "This browser has no camera API.";
  const qrBtn = camOk
    ? `<button class="scanbtn" id="qrscan" style="background:var(--panel-2);color:var(--ink);border:1px solid var(--field)">⌗ Scan QR label</button>`
    : `<button class="scanbtn" id="qrscan-off" disabled title="${esc(qrWhy)}" style="background:var(--panel-2);color:var(--ink-faint);border:1px dashed var(--line)">⌗ Scan QR label</button>`;
  const qrNote = camOk ? "" : `<div class="subnote" style="margin-top:6px">QR scanning is off here: ${esc(qrWhy)}</div>`;
  const labelLink = `<a class="gear" href="/labels.html" target="_blank" style="text-decoration:none">🏷 Print QR labels</a>`;
  // v2.16: most filament arrives on a plain disposable roll with no tag on it.
  // The bind panel never needed a UID — /api/spools/bind treats `uid` as
  // optional and mints a tagless spool_id without it — but the ONLY caller was
  // handleUid(), so every route in started with a tag you don't have. This is
  // that missing door: identity first, printed QR label second, no NFC anywhere.
  const newBtn = `<button class="scanbtn" id="newroll" style="background:var(--panel-2);color:var(--ink);border:1px solid var(--field)">＋ New roll (no tag)</button>`;
  if(nfcSupported()){
    ctl.innerHTML=`<div class="row" style="gap:10px;flex-wrap:wrap"><button class="scanbtn" id="nfcscan">📶 Tap to scan a spool tag</button>${qrBtn}${newBtn}${labelLink}</div>
      <div class="subnote" style="margin-top:8px">NFC: hold the tag to the back of the phone (HTTPS + Android Chrome). QR: point the camera at a printed spool label. No tag at all? <b>New roll</b> makes the record first and prints its own label.</div>${qrNote}
      <div class="row" style="margin-top:10px"><input class="field" id="uidmanual" placeholder="…or type a tag UID (hex)" style="max-width:260px"><button class="btn ghost" id="uidgo">Look up</button></div>`;
    $("nfcscan").addEventListener("click",startScan);
  } else {
    ctl.innerHTML=`<div class="row" style="gap:10px;flex-wrap:wrap">${qrBtn}${newBtn}${labelLink}</div>
      <div class="subnote" style="margin-top:8px">No Web NFC in this browser (Android Chrome over HTTPS is the NFC scanner)${camOk?" — but QR labels scan fine with this camera":""}. <b>New roll</b> needs no tag or NFC at all: describe the filament, print the QR, stick it on.</div>${qrNote}
      <div class="row" style="margin-top:10px"><input class="field" id="uidmanual" placeholder="tag UID (hex)" style="max-width:260px"><button class="btn ghost" id="uidgo">Look up</button></div>`;
  }
  const qb=$("qrscan");
  if(qb) qb.addEventListener("click",startQrScan);
  const nb=$("newroll");
  if(nb) nb.addEventListener("click",()=>openBindPanel(null));   // null uid ⇒ tagless spool
  $("uidgo").addEventListener("click",()=>{ const v=$("uidmanual").value.trim(); if(v) handleUid(v); });
  $("uidmanual").addEventListener("keydown",e=>{ if(e.key==="Enter"){ const v=$("uidmanual").value.trim(); if(v) handleUid(v); } });
}

// ---- QR label scanning ------------------------------------------------------
// Native BarcodeDetector where available (Android Chrome); vendored jsQR
// (Apache-2.0, © Cosmo Wolfe) everywhere else — which is what makes this the
// iOS path. Payload must be "u1spool:<spool_id>"; anything else is ignored
// with a message, never a bind.
let QRSTREAM=null, QRRAF=0, QRDETECT=null;
function stopQrScan(){
  cancelAnimationFrame(QRRAF); QRRAF=0;
  if(QRSTREAM){ QRSTREAM.getTracks().forEach(t=>t.stop()); QRSTREAM=null; }
  const m=$("qrmodal"); if(m) m.classList.remove("show");
}
async function loadJsQR(){
  if(window.jsQR) return window.jsQR;
  await new Promise((ok,bad)=>{ const s=document.createElement("script"); s.src="/vendor/jsQR.js"; s.onload=ok; s.onerror=()=>bad(new Error("couldn't load QR decoder")); document.head.appendChild(s); });
  return window.jsQR;
}
function ensureQrModal(){
  if($("qrmodal")) return;
  const m=document.createElement("div");
  m.id="qrmodal"; m.className="modal";
  m.innerHTML=`<div class="modalbox" style="max-width:440px"><div class="modalhdr"><span>Scan a spool QR label</span><button class="modalx" id="qrx">✕</button></div>
    <video id="qrvideo" playsinline muted style="width:100%;border-radius:9px;background:#000"></video>
    <div class="scanstate" id="qrstate" style="margin-top:8px">Point the camera at the label…</div></div>`;
  document.body.appendChild(m);
  $("qrx").addEventListener("click",stopQrScan);
  m.addEventListener("click",e=>{ if(e.target===m) stopQrScan(); });
}
async function startQrScan(){
  ensureQrModal();
  const st=$("qrstate"), video=$("qrvideo");
  $("qrmodal").classList.add("show");
  st.textContent="Starting camera…";
  try{
    QRSTREAM=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"}});
    video.srcObject=QRSTREAM; await video.play();
  }catch(e){
    st.textContent = location.protocol!=="https:"&&location.hostname!=="localhost"
      ? "Camera needs HTTPS — open the Hub through its tunnel URL."
      : "Camera error: "+e.message;
    return;
  }
  st.textContent="Point the camera at the label…";
  let native=null;
  if("BarcodeDetector" in window){
    try{ native=new BarcodeDetector({formats:["qr_code"]}); }catch{ native=null; }
  }
  const jsqr = native ? null : await loadJsQR().catch(()=>null);
  if(!native && !jsqr){ st.textContent="No QR decoder available in this browser."; return; }
  const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d",{willReadFrequently:true});
  let last=0;
  const tick=async (ts)=>{
    if(!QRSTREAM) return;
    QRRAF=requestAnimationFrame(tick);
    if(ts-last<120 || !video.videoWidth) return;   // ~8 fps is plenty
    last=ts;
    let text=null;
    try{
      if(native){
        const codes=await native.detect(video);
        if(codes.length) text=codes[0].rawValue;
      } else {
        canvas.width=video.videoWidth; canvas.height=video.videoHeight;
        ctx.drawImage(video,0,0);
        const img=ctx.getImageData(0,0,canvas.width,canvas.height);
        const r=jsqr(img.data,img.width,img.height);
        if(r) text=r.data;
      }
    }catch{}
    if(text){
      const m=/^u1spool:(\S+)$/.exec(String(text).trim());
      if(!m){ st.textContent="Not a Hub spool label — keep aiming, or print labels from the Spools tab."; return; }
      stopQrScan();
      handleSpoolId(m[1]);
    }
  };
  QRRAF=requestAnimationFrame(tick);
}
async function handleSpoolId(sid){
  const st=$("scanstate");
  st.textContent="Looking up label…";
  try{
    const d=await post("/api/spools/resolve",{spool_id:sid});
    if(d.known){ st.textContent=""; showSpoolResult(d.spool, d.spool_id, null); }
    else { st.textContent="Label "+sid+" isn't bound on this Hub (was the spool forgotten?)."; }
  }catch(e){ st.textContent="This label doesn't match any spool here — it may be from another Hub or a forgotten spool."; }
}
async function startScan(){
  const st=$("scanstate");
  try{
    NDEF = NDEF || new NDEFReader();
    await NDEF.scan();
    st.textContent="Scanning… hold a tag to the phone.";
    NDEF.onreading = ev=>{ if(ev.serialNumber) handleUid(ev.serialNumber); };
    NDEF.onreadingerror = ()=>{ st.textContent="Couldn't read that tag — try again."; };
  }catch(e){
    st.textContent = location.protocol!=="https:" ? "Web NFC needs HTTPS — open the Hub through its tunnel URL." : ("NFC error: "+e.message);
  }
}
async function handleUid(uid){
  const st=$("scanstate");
  st.textContent="Looking up tag…";
  try{
    const d=await post("/api/spools/resolve",{uid});
    if(d.known){
      st.textContent="";
      showSpoolResult(d.spool, d.spool_id, d.uid);
    } else {
      st.textContent="New tag — tell the Hub what's on this spool (one time only).";
      openBindPanel(d.uid);
    }
  }catch(e){ st.textContent="Lookup failed: "+e.message; }
}
// Known tag → identity card, now with the loop closed: "Load to printer"
// records which machine + slot the spool physically went into (Hub-side
// slots.json). On an eligible U1 head the checkbox ALSO pushes the spool's
// measured hex via the existing hardware-verified /api/setcolor route, so
// Spool Match sees it like an official RFID roll. Any printer — any type,
// even offline — is a valid target: recording where filament went must not
// depend on the printer being reachable.
function headCountOf(p){
  if(p.caps && p.caps.heads) return p.caps.heads;
  if(Array.isArray(p.heads) && p.heads.length) return p.heads.length;
  return (p.ptype||"u1")==="u1" ? 4 : 1;   // offline fallback: type is the best guess we have
}
function showSpoolResult(sp, sid, uid){
  const bp=$("bindpanel"); bp.style.display="";
  const fleet=(FLEET||[]);
  const loc=spoolLocation(sid);
  const popts=fleet.map(p=>`<option value="${p.id}">${esc(p.name)}${p.online?"":" (offline)"}</option>`).join("");
  bp.innerHTML=`<div class="fshead">${uid?"Scanned spool":"Spool"}</div>
    <div class="spoolrow"><span class="spoolsw" style="background:${esc(swatchCss(sp))}"></span>
    <div class="spoolmeta"><div class="spoolname">${esc(sp.color_name||("#"+sp.hex))}</div>
    <div class="spoolsub">${esc([sp.brand,sp.material_variant].filter(Boolean).join(" · "))}${sp.hot_end_temp?` · ${sp.hot_end_temp}°/${sp.bed_temp||"—"}°`:""} · #${esc(sp.hex)}${uid?` · tag ${esc(uid)}`:""}</div></div></div>
    <div class="spoolsub" id="loadloc" style="margin-top:8px">${loc?`Loaded in <b>${esc(loc.name)} · T${loc.slot+1}</b>`:"Not loaded in any printer"}</div>
    ${fleet.length?`<div class="row" style="margin-top:8px;flex-wrap:wrap;align-items:center">
      <select class="field" id="loadprinter" style="max-width:190px">${popts}</select>
      <select class="field" id="loadslot" style="max-width:90px"></select>
      <button class="btn primary" id="loadgo">Load here</button>
      ${loc?'<button class="btn ghost" id="unloadgo">Unload</button>':""}
    </div>
    <div class="row" style="margin-top:6px"><label class="hint" id="pushwrap" style="display:none;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" id="pushcolor" checked> also set that head's color on the printer</label></div>
    <div class="subnote" id="loadhint" style="margin-top:4px"></div>`:""}
    <div class="row" style="margin-top:8px;flex-wrap:wrap;gap:8px">
      <a class="btn${uid?" ghost":" primary"}" href="/labels.html?id=${encodeURIComponent(sid)}" target="_blank" style="text-decoration:none">🏷 Print QR label</a>
      <button class="btn ghost" id="bindclose">Close</button><span class="pstatus" id="loadst"></span></div>
    ${uid?"":`<div class="subnote" style="margin-top:6px">This roll has no tag — the printed QR <b>is</b> its tag. Scanning it later opens this same card.</div>`}`;
  $("bindclose").addEventListener("click",()=>{ bp.style.display="none"; });
  if(!fleet.length) return;
  const psel=$("loadprinter"), ssel=$("loadslot");
  const syncSlots=()=>{
    const p=fleet.find(x=>x.id===+psel.value); if(!p) return;
    const n=headCountOf(p);
    ssel.innerHTML=Array.from({length:n},(_,i)=>`<option value="${i}">T${i+1}</option>`).join("");
    if(loc && loc.printer===p.id && loc.slot<n) ssel.value=String(loc.slot);
    syncHint();
  };
  const syncHint=()=>{
    const p=fleet.find(x=>x.id===+psel.value); if(!p) return;
    const slot=+ssel.value;
    const occ=slotOccupant(p.id, slot);
    const hint=$("loadhint");
    hint.textContent = occ && occ.spool_id!==sid
      ? "T"+(slot+1)+" currently holds "+(occ.spool.color_name||("#"+occ.spool.hex))+" — loading here replaces it."
      : "";
    // Color push is only offered where the verified write path applies:
    // online U1-class head, filament present, not an official (color-locked)
    // Snapmaker spool, printer idle.
    const h=(p.heads||[])[slot];
    const can=p.online && p.caps && p.caps.multiColor && h && h.loaded && !h.official && p.state!=="printing" && p.state!=="paused";
    $("pushwrap").style.display = can ? "flex" : "none";
  };
  psel.addEventListener("change",syncSlots);
  ssel.addEventListener("change",syncHint);
  if(loc) psel.value=String(loc.printer);
  syncSlots();
  $("loadgo").addEventListener("click",async ()=>{
    const st=$("loadst"); st.className="pstatus work"; st.textContent="Recording…";
    const pid=+psel.value, slot=+ssel.value;
    try{
      await post("/api/slots/assign",{printer:pid,slot,spool_id:sid});
      let msg="Loaded ✓";
      if($("pushwrap").style.display!=="none" && $("pushcolor").checked){
        // v2.22.1: the material goes with the color, so the head registers
        // as loaded on the touchscreen and not just painted the right shade.
        try{
          const rr=await post("/api/setcolor",{printer:pid,slot,hex:"#"+sp.hex,material:sp.material||"",material_variant:sp.material_variant||""});
          msg=(rr&&rr.material&&rr.material.confirmed)?"Loaded + head color & material set ✓":(rr&&rr.warning)?"Loaded + color set ✓ — "+rr.warning:"Loaded + head color set ✓";
          loadFleet();
        }
        catch(e){ msg="Loaded ✓ — but color push failed: "+e.message; }
      }
      st.className="pstatus ok"; st.textContent=msg;
      await loadSpools();
      const p=fleet.find(x=>x.id===pid);
      $("loadloc").innerHTML="Loaded in <b>"+esc(p?p.name:"printer")+" · T"+(slot+1)+"</b>";
    }catch(e){ st.className="pstatus err"; st.textContent=e.message; }
  });
  const un=$("unloadgo");
  if(un) un.addEventListener("click",async ()=>{
    const st=$("loadst"); st.className="pstatus work"; st.textContent="Unloading…";
    try{
      await post("/api/slots/clear",{spool_id:sid});
      st.className="pstatus ok"; st.textContent="Unloaded ✓";
      un.style.display="none";
      $("loadloc").textContent="Not loaded in any printer";
      await loadSpools();
    }catch(e){ st.className="pstatus err"; st.textContent=e.message; }
  });
}
// Edit a bound spool in place (v2.12) — refill a roll, fix a typo, tweak
// temps. Goes through /api/spools/update: tag UIDs and loadout stay bound
// because the spool_id never changes; nothing on the tag is rewritten.
function openSpoolEdit(sp){
  const bp=$("bindpanel"); bp.style.display="";
  const sid=sp.spool_id, lbl="display:flex;flex-direction:column;gap:3px";
  bp.innerHTML=`<div class="fshead">Edit spool</div>
    <div class="subnote" style="margin-bottom:8px">Changes stick to this spool's identity — its tag${(sp.uids||[]).length===1?"":"s"} and loadout stay bound.</div>
    <div class="row" style="flex-wrap:wrap;gap:8px;align-items:flex-end">
      <label class="hint" style="${lbl};flex:1 1 100%">Color name<input class="field" id="edName" value="${esc(sp.color_name||"")}" maxlength="80"></label>
      <label class="hint" style="${lbl};flex:1 1 44%">Brand<input class="field" id="edBrand" value="${esc(sp.brand||"")}" maxlength="80"></label>
      <label class="hint" style="${lbl};flex:1 1 44%">Material<input class="field" id="edMat" value="${esc(sp.material_variant||"")}" maxlength="40"></label>
      <label class="hint" style="${lbl};flex:0 0 auto">Color<input type="color" id="edHex" value="#${esc(sp.hex)}" style="width:52px;height:34px;padding:2px;border-radius:7px;border:1px solid var(--line-soft);background:none"></label>
      <label class="hint" style="${lbl};flex:0 0 auto">Hot end °C<input class="field" id="edHot" type="number" inputmode="numeric" value="${sp.hot_end_temp??""}" style="width:90px"></label>
      <label class="hint" style="${lbl};flex:0 0 auto">Bed °C<input class="field" id="edBed" type="number" inputmode="numeric" value="${sp.bed_temp??""}" style="width:90px"></label>
    </div>
    <div class="subnote" id="edMeasNote" style="display:none;margin-top:6px">Changing the color drops this spool's measured colorimeter data — it becomes a user color.</div>
    <div class="row" style="margin-top:10px"><button class="btn primary" id="edSave">Save</button><button class="btn ghost" id="edCancel">Cancel</button><span class="pstatus" id="edSt"></span></div>`;
  if(sp.lab){
    const orig=("#"+sp.hex).toUpperCase();
    $("edHex").addEventListener("input",()=>{ $("edMeasNote").style.display = $("edHex").value.toUpperCase()!==orig ? "" : "none"; });
  }
  $("edCancel").addEventListener("click",()=>{ bp.style.display="none"; });
  $("edSave").addEventListener("click",async ()=>{
    const st=$("edSt"); st.className="pstatus work"; st.textContent="Saving…";
    const num=v=>{ const n=parseInt(v,10); return Number.isFinite(n)?n:null; };
    const patch={ color_name:$("edName").value.trim(), brand:$("edBrand").value.trim(), material_variant:$("edMat").value.trim(),
      hex:$("edHex").value.replace(/^#/,""), hot_end_temp:num($("edHot").value), bed_temp:num($("edBed").value) };
    try{
      const d=await post("/api/spools/update",{spool_id:sid, patch});
      st.className="pstatus ok"; st.textContent="Saved ✓";
      await loadSpools();
      showSpoolResult(d.spool, sid, (sp.uids||[])[0]||null);
    }catch(e){ st.className="pstatus err"; st.textContent=e.message; }
  });
}
// Unknown tag → the one-time association prompt, in the settled order:
// 1) search the bundled snapshot  2) sample from a loaded head  3) manual hex.
function openBindPanel(uid){
  BINDUID=uid;
  const bp=$("bindpanel"); bp.style.display="";
  const idle=(FLEET||[]).filter(p=>p.online && (p.ptype||"u1")===activeType().slug && p.caps && p.caps.multiColor);
  const sampleOpts=idle.flatMap(p=>(p.heads||[]).map((h,i)=>h&&h.loaded?`<option value="${p.id}:${i}">${esc(p.name)} · T${i+1}${h.hex?" · "+esc(h.hex):""}</option>`:"").filter(Boolean));
  bp.innerHTML=`<div class="fshead">${uid?`New tag ${esc(uid)} — what's on this spool?`:`New roll — what's on it?`}</div>
    ${uid?"":`<div class="subnote" style="margin:0 0 8px">No tag needed. Describe the filament, and the Hub gives it an ID you can print as a QR label for a disposable roll.</div>`}
    ${uid&&SPOOLS.length?`<div class="subnote" style="margin:0 0 8px">Already bound this filament? Tap it to attach this tag — no duplicate gets created:</div>
    <div class="fcres" style="max-height:150px;margin-bottom:10px">${SPOOLS.map(sp=>`<button class="fcitem" data-attach="${esc(sp.spool_id)}"><span class="sw" style="background:${esc(swatchCss(sp))}"></span><span class="fi"><span class="fin">${esc(sp.color_name||("#"+sp.hex))}</span><div class="fim">${esc([sp.brand,sp.material_variant].filter(Boolean).join(" · "))}${sp.uids.length?` · tag ${sp.uids.map(esc).join(", ")}`:""}</div></span></button>`).join("")}</div>
    <div class="subnote" style="margin:0 0 8px">…or it's a new spool:</div>`:""}
    <div class="fcsearch">
      <input class="field" id="fcq" placeholder="Search filaments — color, brand, material (e.g. galaxy black PLA)">
      <div class="fcres" id="fcres"><div class="subnote">Type to search ~2,266 measured swatches.</div></div>
    </div>
    ${sampleOpts.length?`<div class="row" style="margin-top:12px"><select class="field" id="samplesel" style="max-width:260px">${sampleOpts.join("")}</select><button class="btn ghost" id="samplego">Bind to this loaded color</button></div>`:""}
    <div class="subnote" style="margin:10px 0 6px">…or describe it yourself:</div>
    <div class="row">
      <select class="field" id="mcmode" style="max-width:150px">
        <option value="solid">Solid</option>
        <option value="multi2">Dual-color</option>
        <option value="multi3">Tri-color</option>
        <option value="grad2">Gradient (2)</option>
        <option value="grad3">Gradient (3)</option>
      </select>
      <button class="mcsw" id="manualhex" data-hex="#888888" style="background:#888888" title="Pick color 1"></button>
      <button class="mcsw" id="manualhex2" data-hex="#DDDDDD" style="background:#DDDDDD;display:none" title="Pick color 2"></button>
      <button class="mcsw" id="manualhex3" data-hex="#444444" style="background:#444444;display:none" title="Pick color 3"></button>
      <span id="mcprev" style="width:34px;height:34px;border-radius:7px;border:1px solid rgba(255,255,255,.2);flex:none"></span>
    </div>
    <div id="mcpick" style="display:none"></div>
    <div class="row" style="margin-top:8px">
      <input class="field" id="manualname" placeholder="color name (optional)" style="max-width:180px">
      <input class="field" id="manualbrand" placeholder="manufacturer (optional)" style="max-width:180px">
    </div>
    <div class="row" style="margin-top:8px">
      <select class="field" id="manualtype" style="max-width:110px">
        <option value="">type —</option>
        <option>PLA</option><option>PETG</option><option>ABS</option><option>ASA</option>
        <option>TPU</option><option>PC</option><option value="PA">PA (Nylon)</option>
        <option>PVA</option><option>HIPS</option><option>Other</option>
      </select>
      <select class="field" id="manualvariant" style="max-width:130px">
        <option value="">variant —</option>
        <option>Basic</option><option>Matte</option><option>Silk</option><option>Glow</option>
        <option>Sparkle</option><option>Translucent</option><option>Wood-fill</option>
        <option value="CF">Carbon fiber</option><option>High-Speed</option>
      </select>
      <input class="field" id="manualhot" type="number" inputmode="numeric" placeholder="hotend °C" style="max-width:105px">
      <input class="field" id="manualbed" type="number" inputmode="numeric" placeholder="bed °C" style="max-width:90px">
    </div>
    <div class="row" style="margin-top:8px">
      <label class="hint" style="display:flex;align-items:center;gap:5px;cursor:pointer"><input type="checkbox" id="savelocal" checked> save to my library</label>
      <button class="btn ghost" id="manualgo">Bind this spool</button>
    </div>
    <div class="row" style="margin-top:8px"><button class="btn ghost" id="bindcancel">Cancel</button><span class="pstatus" id="bindst"></span></div>`;
  const q=$("fcq");
  let deb=null;
  q.addEventListener("input",()=>{ clearTimeout(deb); deb=setTimeout(()=>fcSearch(q.value.trim()),250); });
  q.focus();
  $("bindcancel").addEventListener("click",()=>{ bp.style.display="none"; BINDUID=null; PENDINGLOAD=null; });
  bp.querySelectorAll("[data-attach]").forEach(b=>b.addEventListener("click",()=>bindSpool({spool_id:b.dataset.attach})));
  const sg=$("samplego");
  if(sg) sg.addEventListener("click",async ()=>{
    const [pid,slot]=$("samplesel").value.split(":").map(Number);
    bindSpool({sample:{printer:pid,slot}});
  });
  const mcVal=id=>$(id).dataset.hex;
  $("manualgo").addEventListener("click",()=>{
    const mode=$("mcmode").value;
    const n=/3$/.test(mode)?3:(/2$/.test(mode)?2:1);
    const cs=[mcVal("manualhex"),mcVal("manualhex2"),mcVal("manualhex3")].slice(0,n);
    const type=$("manualtype").value, variant=$("manualvariant").value;
    bindSpool({identity:{
      hex:cs[0],
      hexes:n>1?cs:undefined,
      color_style:n>1?(mode.startsWith("grad")?"gradient":"multi"):undefined,
      color_name:$("manualname").value.trim(),
      brand:$("manualbrand").value.trim(),
      material:type,
      // Convention matches the FilamentColors records ("PLA Matte"): basic or
      // blank variant collapses to just the type.
      material_variant:(!variant||variant==="Basic")?type:(type?type+" "+variant:variant),
      hot_end_temp:$("manualhot").value||undefined,
      bed_temp:$("manualbed").value||undefined
    }, saveLocal:$("savelocal").checked});
  });
  // Color-mode plumbing: show 1–3 pickers and keep the live preview honest.
  const mcSync=()=>{
    const mode=$("mcmode").value, n=/3$/.test(mode)?3:(/2$/.test(mode)?2:1);
    $("manualhex2").style.display=n>=2?"":"none";
    $("manualhex3").style.display=n>=3?"":"none";
    const cs=[mcVal("manualhex"),mcVal("manualhex2"),mcVal("manualhex3")].slice(0,n);
    $("mcprev").style.background=swatchCss({hex:cs[0].slice(1),hexes:n>1?cs.map(c=>c.slice(1)):null,color_style:mode.startsWith("grad")?"gradient":"multi"});
  };
  $("mcmode").addEventListener("input",mcSync);
  // Our own full-palette picker — Chrome-for-Android's native color dialog is
  // an HSV-slider mess (and renders half-invisible on dark pages), so the
  // swatch buttons open a Hub-styled panel instead: 12 hues × 5 shades plus a
  // 12-step grayscale ramp, and a hex/name field (resolveColor handles "tan").
  const mcPalette=(()=>{
    const cells=[];
    for(let i=0;i<12;i++){ const v=Math.round(255-(i*255/11)); cells.push("#"+((1<<24)|(v<<16)|(v<<8)|v).toString(16).slice(1).toUpperCase()); }
    const hsl=(h,S,L)=>{const a=S*Math.min(L,1-L),f=n=>{const k=(n+h/30)%12;const c=L-a*Math.max(Math.min(k-3,9-k,1),-1);return Math.round(255*c).toString(16).padStart(2,"0");};return ("#"+f(0)+f(8)+f(4)).toUpperCase();};
    for(const l of [.82,.66,.5,.36,.22]) for(let h=0;h<360;h+=30) cells.push(hsl(h,.92,l));
    return cells;
  })();
  let MCTARGET=null;
  function openMcPick(id){
    MCTARGET=id;
    const pk=$("mcpick"), cur=mcVal(id);
    pk.style.display="";
    pk.innerHTML=`<div class="cpop" style="margin-top:6px">
      <div class="cpophdr">Color ${id==="manualhex"?1:id==="manualhex2"?2:3} — tap a swatch, or type a hex / name</div>
      <div class="cpgrid" style="grid-template-columns:repeat(12,1fr)">${mcPalette.map(h=>`<span class="cpsw" data-mcc="${h}" title="${h}" style="background:${h}"></span>`).join("")}</div>
      <div class="cprow">
        <input class="cpin" id="mcin" value="${esc(cur)}" placeholder="#RRGGBB or name" spellcheck="false" autocomplete="off">
        <span id="mcinprev" style="width:30px;height:30px;border-radius:6px;border:1px solid rgba(255,255,255,.25);flex:none;background:${esc(cur)}"></span>
        <button class="btn primary" id="mcset">Set</button>
        <button class="btn ghost" id="mcclose">Close</button>
      </div></div>`;
    const setColor=h=>{ $(MCTARGET).dataset.hex=h; $(MCTARGET).style.background=h; mcSync(); };
    pk.querySelectorAll("[data-mcc]").forEach(c=>c.addEventListener("click",()=>{ setColor(c.dataset.mcc); $("mcin").value=c.dataset.mcc; $("mcinprev").style.background=c.dataset.mcc; }));
    $("mcin").addEventListener("input",()=>{ const h=resolveColor($("mcin").value); if(h){ $("mcinprev").style.background=h; } });
    $("mcset").addEventListener("click",()=>{ const h=resolveColor($("mcin").value); if(!h){ $("mcin").style.borderColor="var(--bad)"; return; } setColor(h.toUpperCase()); pk.style.display="none"; });
    $("mcclose").addEventListener("click",()=>{ pk.style.display="none"; });
  }
  ["manualhex","manualhex2","manualhex3"].forEach(id=>$(id).addEventListener("click",()=>openMcPick(id)));
  mcSync();
}
async function fcSearch(q){
  const box=$("fcres");
  if(!q){ box.innerHTML='<div class="subnote">Type to search.</div>'; return; }
  try{
    const d=await (await fetch("/api/filaments/search?q="+encodeURIComponent(q)+"&page_size=25")).json();
    if(!d.results.length){ box.innerHTML='<div class="subnote">No match — use the color picker below (it saves into your local library).</div>'; return; }
    box.innerHTML=d.results.map(s=>`<button class="fcitem" data-sid="${s.id}"><span class="sw" style="background:#${esc(s.hex)}"></span><span class="fi"><span class="fin">${esc(s.color_name)}</span><div class="fim">${esc([s.brand,s.material_variant].filter(Boolean).join(" · "))}${s.hot_end_temp?` · ${s.hot_end_temp}°/${s.bed_temp||"—"}°`:""}${s.color_source!=="measured"?" · "+esc(s.color_source):""}</div></span></button>`).join("");
    box.querySelectorAll(".fcitem").forEach(b=>b.addEventListener("click",()=>bindSpool({swatch_id:+b.dataset.sid})));
  }catch(e){ box.innerHTML='<div class="subnote">Search failed: '+esc(e.message)+'</div>'; }
}
async function bindSpool(body){
  const st=$("bindst");
  if(st){ st.className="pstatus work"; st.textContent="Binding…"; }
  try{
    const d=await post("/api/spools/bind",{...body, uid:BINDUID||undefined});
    $("bindpanel").style.display="none"; BINDUID=null;
    $("scanstate").textContent="";
    if(PENDINGLOAD){                       // scan started at a printer card — finish the job
      const t=PENDINGLOAD, lbl=pendingLoadLabel(); PENDINGLOAD=null;
      await loadSpoolIntoSlot(t.printer, t.slot, d.spool_id, d.spool);
      $("scanstate").textContent=(d.spool.color_name||("#"+d.spool.hex))+" bound and loaded into "+lbl+" ✓";
      setView("dash");
      return;
    }
    await loadSpools();
    showSpoolResult(d.spool, d.spool_id, d.uid);
  }catch(e){ if(st){ st.className="pstatus err"; st.textContent=e.message; } }
}
async function loadSpools(){
  if (window.HUB_FEATURES && window.HUB_FEATURES.spools === false) { SPOOLS = []; return; }
  await loadSlotmap();   // loadout renders inline on the rows — fetch first
  try{ SPOOLS=(await (await fetch("/api/spools")).json()).spools||[]; }catch(e){ SPOOLS=[]; }
  // v2.16: inventory (grams left / price / buy link) lives in the resources
  // module, keyed by the same spool_id. Fetched separately and merged for
  // display only — rfid.js still owns spools.json and nothing here writes to
  // it, so the two features can never fight over the same file.
  const RES_ON = !(window.HUB_FEATURES && window.HUB_FEATURES.resources === false);
  let INV = {};
  if (RES_ON) {
    try {
      const rs = await (await fetch("/api/resources/spools")).json();
      for (const s of (rs.spools || [])) INV[s.id] = s;
    } catch(e){}
  }
  const invCell = (id, key, val, pre, post, ph) =>
    `<button class="invf${val==null||val===""?" unset":""}" data-inv="${esc(id)}" data-k="${key}">`
    + (val==null||val===""? ph : (pre||"")+esc(String(val))+(post||"")) + `</button>`;
  const invLine = sp => {
    if (!RES_ON) return "";
    const v = INV[sp.spool_id] || {};
    return `<div class="spoolinv">`
      + invCell(sp.spool_id,"remaining_g", v.remaining_g, "", " g left", "set grams")
      + invCell(sp.spool_id,"cost_per_roll", v.cost_per_roll, "$", "/roll", "set price")
      // v2.20: always offer a way to buy. Before this the link appeared only if
      // you had already pasted a purchase URL, so a shelf where nobody had done
      // that (i.e. every real shelf) showed "add buy link" and nothing else. The
      // server now hands back v.buy — the spool's own URL when it has one, an
      // Amazon search for that brand/material/color when it does not.
      //
      // v2.21: the "add buy link" cell is GONE, and the link says the same
      // thing in both cases. A deliberate call, and it is right twice over. Every
      // row was carrying a chore ("paste a URL for this roll") that nobody was
      // ever going to do nine times, sitting directly above a control that
      // already worked without it — so the chore read as the primary action and
      // the working control as a fallback. And "Search" vs "Buy" made you read
      // the button to learn which kind of link you happened to have, which is a
      // distinction the code cares about and a person restocking a color does
      // not. A saved purchase_url still wins as the destination; the title
      // still says where the click lands.
      + (v.buy
          ? `<a class="invbuy" href="${esc(v.buy.url)}" target="_blank" rel="noopener"
               title="${v.buy.kind === "search"
                 ? "Searches Amazon for this filament" + (v.buy.tagged ? " (affiliate link)" : "")
                 : esc(v.buy.url) + (v.buy.tagged ? " (affiliate link)" : "")}"
             >Replenish on Amazon ↗</a>`
          : "")
      + `</div>`;
  };
  $("spoolcount").textContent=SPOOLS.length+" bound";
  const list=$("spoollist");
  if(!SPOOLS.length){ list.innerHTML='<div class="subnote">No spools bound yet — scan a tag to start.</div>'; return; }
  list.innerHTML=SPOOLS.map(sp=>{ const loc=spoolLocation(sp.spool_id); return `<div class="spoolrow"><span class="spoolsw" style="background:${esc(swatchCss(sp))}"></span>
    <div class="spoolmeta"><div class="spoolname">${esc(sp.color_name||("#"+sp.hex))}${loc?` <span style="font-family:var(--mono);font-size:10px;font-weight:400;color:var(--signal)">▸ ${esc(loc.name)} T${loc.slot+1}</span>`:""}</div>
    <div class="spoolsub">${esc([sp.brand,sp.material_variant].filter(Boolean).join(" · "))}${sp.hot_end_temp?` · ${sp.hot_end_temp}°/${sp.bed_temp||"—"}°`:""}${sp.uids.length?` · tag ${sp.uids.map(esc).join(", ")}`:" · no tag"}${sp.color_source&&sp.color_source!=="measured"?` · ${esc(sp.color_source)}`:""}</div>${invLine(sp)}</div>
    <a class="qbtn" href="/labels.html?id=${encodeURIComponent(sp.spool_id)}" target="_blank" title="Print QR label" style="text-decoration:none">🏷</a>
    <button class="qbtn" data-edit="${esc(sp.spool_id)}" title="Edit this spool">✎</button>
    <button class="qbtn" data-show="${esc(sp.spool_id)}" title="Details / load to printer">→</button>
    <button class="qbtn qx" data-forget="${esc(sp.spool_id)}" title="Forget this spool">✕</button></div>`; }).join("");
  list.querySelectorAll("[data-show]").forEach(b=>b.addEventListener("click",()=>{
    const sp=SPOOLS.find(x=>x.spool_id===b.dataset.show);
    if(sp) showSpoolResult(sp, sp.spool_id, sp.uids[0]||null);
  }));
  list.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>{
    const sp=SPOOLS.find(x=>x.spool_id===b.dataset.edit);
    if(sp) openSpoolEdit(sp);
  }));
  list.querySelectorAll("[data-forget]").forEach(b=>b.addEventListener("click",async ()=>{
    if(!confirm("Forget this spool and its tag binding?")) return;
    try{ await post("/api/spools/forget",{spool_id:b.dataset.forget}); loadSpools(); }catch(e){ alert(e.message); }
  }));
  // Inline inventory edit. Swaps the chip for an input in place — Enter or blur
  // commits, Escape reverts. Blank clears the value back to unset rather than
  // storing 0, because "I don't know" and "none left" are different answers and
  // the Resources tab treats them differently.
  list.querySelectorAll("[data-inv]").forEach(b=>b.addEventListener("click",()=>{
    const id=b.dataset.inv, k=b.dataset.k, cur=(INV[id]||{})[k];
    const inp=document.createElement("input");
    inp.className="invf editing";
    inp.type = k==="purchase_url" ? "url" : "number";
    if(k!=="purchase_url"){ inp.min="0"; inp.step = k==="cost_per_roll" ? "0.01" : "10"; }
    inp.value = cur==null ? "" : cur;
    inp.placeholder = k==="purchase_url" ? "https://…" : (k==="cost_per_roll" ? "24.99" : "grams");
    b.replaceWith(inp); inp.focus(); inp.select();
    let done=false;
    const commit=async ()=>{
      if(done) return; done=true;
      const raw=inp.value.trim();
      try{
        await post("/api/resources/inventory",{ spool_id:id, [k]: raw==="" ? null : (k==="purchase_url"?raw:Number(raw)) });
      }catch(e){ alert("Could not save: "+e.message); }
      loadSpools();
    };
    inp.addEventListener("keydown",e=>{
      if(e.key==="Enter"){ e.preventDefault(); commit(); }
      if(e.key==="Escape"){ done=true; loadSpools(); }
    });
    inp.addEventListener("blur",commit);
  }));
}
async function loadFcMeta(){
  try{
    const m=await (await fetch("/api/filaments/meta")).json();
    $("fcmeta").textContent=m.count+" swatches"+(m.localCount?` + ${m.localCount} local`:"")+(m.fetchedAt?` · updated ${new Date(m.fetchedAt).toLocaleDateString()}`:"");
  }catch(e){}
}
$("fcrefresh").addEventListener("click",async ()=>{
  const b=$("fcrefresh"); b.disabled=true; b.textContent="Updating…";
  try{
    const r=await fetch("/api/filaments/refresh",{method:"POST"});
    const d=await r.json();
    if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    b.textContent="Updated ✓ ("+d.count+")";
    loadFcMeta();
  }catch(e){ b.textContent="Update failed"; alert(e.message); }
  setTimeout(()=>{ b.textContent="Update filament library"; b.disabled=false; },2500);
});

// Diagnostics bundle (v2.9 beta support): user-initiated download, nothing is
// ever sent anywhere by the Hub. Server sanitizes (IPs → aliases, tokens
// stripped) before the file exists; the user reviews and attaches to an issue.
$("diagDl").addEventListener("click",async ()=>{
  const b=$("diagDl"), st=$("diagMsg");
  b.disabled=true; st.className="pstatus work"; st.textContent="Collecting (fetches each printer's log tail — a few seconds)…";
  try{
    const r=await fetch("/api/diagnostics");
    if(!r.ok) throw new Error("HTTP "+r.status);
    const blob=await r.blob();
    const a=document.createElement("a");
    a.href=URL.createObjectURL(blob);
    a.download="u1hub-diagnostics-"+new Date().toISOString().slice(0,19).replace(/[:T]/g,"-")+".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
    st.className="pstatus ok"; st.textContent="Saved — review it, then attach to a GitHub issue.";
  }catch(e){ st.className="pstatus err"; st.textContent="Export failed: "+e.message; }
  b.disabled=false;
});

// v2.21: the ↗ on a card goes through the Hub, not to the printer's LAN IP.
//
// The owner: "if I'm outside of the network I can't access the printers Klipper
// pages." The direct link only ever worked from the house, and it looked
// identical from a phone on cellular — a link that is dead exactly when you
// most want it (something has gone wrong and you are not there). /p/<id>/ is
// the same UI relayed by the Hub, so it works wherever the Hub does and rides
// the tunnel's HTTPS and the password gate with it.
//
// One link, not two, and never a guess about which network you are on: a rule
// like "direct on the LAN, proxied when remote" gets VPN and split-DNS wrong,
// and being wrong means a dead link with no explanation. The local hop through
// the Hub costs a few milliseconds on a machine that is already talking to all
// nine printers twice a minute. The direct address is still in the tooltip for
// when the Hub itself is the thing that is down.
// v2.21.1: auto-switch by how THIS page was loaded, which is the one signal
// that reliably tells "I'm on the LAN" from "I'm coming in over the tunnel".
// On the LAN the link goes STRAIGHT to the printer's own IP — no Hub proxy in
// the path, so the printer's own page and its live WebSocket just work, with
// nothing of ours that can break. Only when the Hub page itself arrived over a
// public hostname (the tunnel) do we route the link through /p/<id>/, so a
// phone away from home still reaches the pages. A deliberate call, 2026-09-01, after
// the tunnel's WebSocket turned out to die at Cloudflare's edge (an Access /
// zone toggle we couldn't chase down): the LAN case is the one that has to be
// bulletproof, and it now is.
function onLan(){
  const h = location.hostname;
  return h === "localhost" || /^127\./.test(h)
    || /^10\./.test(h) || /^192\.168\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h)          // 172.16–172.31
    || /\.local$/i.test(h) || h.indexOf(".") === -1;  // bare hostname = LAN box
}
function klipperHref(p){
  if(!p.url) return "#";
  if(window.HUB_FEATURES && window.HUB_FEATURES.klipper === false) return p.url;
  return onLan() ? p.url : "/p/" + p.id + "/";
}
function klipperTitle(p){
  if((window.HUB_FEATURES && window.HUB_FEATURES.klipper === false) || onLan())
    return "Open " + p.name + "'s Klipper UI directly (" + p.url + ")";
  return "Open " + p.name + "'s Klipper UI through the Hub — works from anywhere the Hub does. Direct: " + p.url;
}

function renderFleet(){
  const need=neededColors();
  const wrap=$("fleet");
  // H5 (2.44): cards with a push in flight survive the rebuild untouched.
  const keep=new Map();
  if(PUSHING.size) wrap.querySelectorAll(".pcard[data-printer]").forEach(el=>{ const i=parseInt(el.dataset.printer,10); if(PUSHING.has(i)) keep.set(i, el); });
  wrap.innerHTML="";
  let online=0;
  // Only the active type's instances render — cross-class targets are hidden,
  // so a file can't even be OFFERED to the wrong printer class.
  const fleetShown=(FLEET||[]).filter(p=>(p.ptype||"u1")===activeType().slug);
  fleetShown.forEach(p=>{
    if(p.online) online++;
    if(keep.has(p.id)){ wrap.appendChild(keep.get(p.id)); return; }
    const card=document.createElement("div");
    card.dataset.printer=String(p.id);
    card.className="pcard"+(p.online?"":" offline")+(p.maintenance?" maint":"");
    // status pill
    let pillCls="off", pillTxt="Offline";
    if(p.online){
      if(p.state==="printing"){ pillCls="busy";
        // Remaining time, matching the touchscreen: slicer estimate × remaining
        // fraction (computed server-side as etaSec from header-corrected byte
        // progress). Falls back to Fluidd's self-correcting formula if file
        // metadata was unavailable.
        let rem="";
        if(typeof p.etaSec==="number"){ rem=" · ~"+fmtDur(p.etaSec)+" left"; }
        else if(p.progress>0 && p.printDuration>0){ rem=" · ~"+fmtDur(p.printDuration/p.progress - p.printDuration)+" left"; }
        pillTxt="Printing "+Math.round((p.progress||0)*100)+"%"+rem;
      }
      else if(p.state==="paused"){ pillCls="busy"; pillTxt="Paused"; }
      else if(p.state==="error"){ pillCls="err"; pillTxt=p.klippy?"Firmware stopped":"Error"; }
      else { pillCls="idle"; pillTxt="Idle"; }
    }
    // v2.20: a machine you took out of service must say so HERE, not only on
    // the Dispatch guide. It shipped Dispatch-only, so a printer down for
    // maintenance sat on the Dash reading "IDLE" — an invitation to send it the
    // very work you had just told the scheduler not to send it.
    //
    // It overrides the idle/offline pill but NOT printing or paused: a job
    // still on the bed is the more urgent fact, and the strip below says the
    // rest. Manual printing is deliberately still allowed — after a repair you
    // want to test-print — but nobody can now do it without having read the
    // word "maintenance" first.
    if(p.maintenance && !(p.online && (p.state==="printing"||p.state==="paused"))){
      pillCls="maint"; pillTxt="Maintenance";
    }
    // heads — capability-gated, not type-gated: a printer without the
    // Snapmaker color API (caps.multiColor false) has no head grid at all.
    const busy = p.online && (p.state==="printing"||p.state==="paused");
    const multiCap = !p.caps || p.caps.multiColor !== false;   // unknown caps → render as before
    const heads=multiCap ? (p.heads||[]) : [];
    const headsHtml=heads.map((h,i)=>{
      if(!h || !h.loaded) return `<div class="h empty"><div class="sw"></div><div class="lab"><div class="ht">T${i+1}</div><div class="hm">—</div></div></div>`;
      // advisory match: is this head close to any needed color?
      let match=false;
      if(need.length){ for(const n of need){ if(n.hex && h.hex && colorDist(n.hex,h.hex)<MATCH_THRESHOLD){ match=true; break; } } }
      // Multi-color spools (filament_color_multi, read path hardware-
      // confirmed) render as a gradient; single colors as a flat swatch.
      const bg = (h.colors&&h.colors.length>1) ? `linear-gradient(135deg, ${h.colors.join(", ")})` : (h.hex||'#3a3f49');
      // Idle + loaded = editable: tapping the swatch opens the Hub color
      // picker (common colors + hex / CSS-name input). Writes go through
      // /api/setcolor (same gcode the touchscreen uses) and the swatch only
      // updates after the printer confirms the change.
      // Official RFID spools are color-locked in firmware (write rejected with
      // "official filament, not configurable!") — don't offer the picker on them.
      const editable = p.online && !busy && !h.official;
      const lockTitle = h.official ? ` title="Official Snapmaker RFID spool — color comes from the tag"` : "";
      // Identity line — only for tag-verified official spools. The useful bit is
      // the sub-type (SnapSpeed vs Basic) you can't otherwise see; vendor + SKU
      // ride in the tooltip. Third-party heads render exactly as before.
      const idTip = h.official ? [h.vendor||"Snapmaker", h.material||"", h.sub||"", h.sku?("· SKU "+h.sku):""].filter(Boolean).join(" ") : "";
      const idLine = h.official
        ? `<div class="hid" title="${esc(idTip)}"><span class="lk">🔒</span>${esc(h.vendor||"Snapmaker")}${h.sub?(" · "+esc(h.sub)):""}</div>`
        : "";
      return `<div class="h${match?' match':''}${editable?' editable':''}"><div class="sw" style="background:${bg}"${editable?` data-pickopen="${p.id}:${i}" title="Change T${i+1} color"`:lockTitle}></div>`+
             `<div class="lab"><div class="ht">T${i+1}</div><div class="hm">${esc(h.material||'')}</div><div class="ht" style="margin-top:2px">${h.colors?h.colors.join(" "):(h.hex||"")}</div>${idLine}</div></div>`;
    }).join("");
    // factual heads-loaded, plus a separate ADVISORY color-match note
    let matchHtml="";
    if(p.online && multiCap){
      const loadedCount=heads.filter(h=>h&&h.loaded).length;
      if(need.length){
        let got=0;
        need.forEach(n=>{ if(heads.some(h=>h&&h.hex&&n.hex&&colorDist(n.hex,h.hex)<MATCH_THRESHOLD)) got++; });
        const note = got===need.length ? "all colors look close" : `~${got} of ${need.length} colors look close`;
        matchHtml=`<span class="matchline">${loadedCount}/4 heads loaded · <span class="approx">${note}</span></span>`;
      } else {
        matchHtml=`<span class="matchline">${loadedCount}/4 heads loaded</span>`;
      }
    } else if(p.online && p.caps){
      matchHtml=`<span class="matchline">${p.caps.heads===1?"single extruder":"generic Klipper · "+p.caps.heads+" extruders"}</span>`;
    }
    const canSend = p.online && SELECTED && !busy;
    // per-color head picker (default: greedy nearest distinct head)
    let mapHtml="";
    if(canSend && need.length){
      const dft=defaultMapping(need, heads);
      const loaded=heads.map((h,hi)=>({hi,h})).filter(x=>x.h&&x.h.loaded);
      if(loaded.length){
        const rows=need.map(n=>{
          const saved=MAPSEL[p.id+":"+n.i];
          let chosen=(saved!==undefined)?String(saved):String(dft[n.i] ?? "");
          // No greedy default (more needed colors than free heads) → fall back to
          // the first loaded head, matching the old <select>'s auto-select-first.
          if(chosen==="") chosen=String(loaded[0].hi);
          // guard: if the remembered head is no longer loaded (filament pulled since), fall back
          if(!(heads[+chosen] && heads[+chosen].loaded)) chosen=String(loaded[0].hi);
          // one swatch per physical head so the row lines up 1:1 with the head cards above;
          // empty heads render as dashed, non-selectable placeholders
          const sws=heads.map((h,hi)=>{
            if(!h || !h.loaded){
              return `<div class="cmsw empty" title="T${hi+1} · empty"><span class="cmswt">T${hi+1}</span></div>`;
            }
            const bg=(h.colors&&h.colors.length>1)?`linear-gradient(135deg, ${h.colors.join(", ")})`:(h.hex||'#3a3f49');
            const sel=(chosen===String(hi))?" sel":"";
            // subtle dot marks the head the matcher recommends (greedy nearest)
            const rec=(dft[n.i]!==undefined && String(dft[n.i])===String(hi))?" rec":"";
            const tip=`T${hi+1}${h.hex?(" · "+h.hex):""}${h.material?(" "+esc(h.material)):""}`;
            return `<button type="button" class="cmsw${sel}${rec}" data-card="${p.id}" data-pi="${n.i}" data-hi="${hi}" data-mat="${esc(h.material||'')}" style="background:${bg}" title="${esc(tip)}"><span class="cmswt">T${hi+1}</span></button>`;
          }).join("");
          // v2.40.2: say so when the chosen head holds a different material.
          const warn=matWarnText(n.type, heads[+chosen] && heads[+chosen].material);
          return `<div class="cmaprow" data-card="${p.id}" data-need="${esc(n.type||'')}"><span class="fsw" style="background:${n.hex||'#3a3f49'}"></span>`+
                 `<span class="flab">P${n.i+1} ${n.hex||''}${n.type?(" "+esc(n.type)):""}</span><span class="arrow">→</span>`+
                 `<div class="cmswatches">${sws}</div>`+
                 `<span class="cmwarn" style="color:var(--bad);font-size:11.5px;margin-left:6px${warn?"":";display:none"}">${esc(warn)}</span></div>`;
        }).join("");
        mapHtml=`<div class="cmap"><div class="cmaphdr">Send each color from →</div>${rows}</div>`;
      }
    }
    card.innerHTML=`
      <div class="top">${p.url
        ? `<a class="pn pnlink" href="${esc(klipperHref(p))}" target="_blank" rel="noopener" title="${esc(klipperTitle(p))}">${esc(p.name)}<span class="pnout">↗</span></a>`
        : `<span class="pn">${esc(p.name)}</span>`}<span style="display:flex;align-items:center;gap:7px">${p.online?`<button class="statsbtn${STATSOPEN.has(p.id)?' on':''}" data-statsbtn="${p.id}" title="Temps &amp; job stats">▁▂▅</button>`:""}${moveBtnHtml(p, busy)}${diskChip(p)}<span class="pill ${pillCls}"><span class="dot"></span>${pillTxt}</span></span></div>
      ${p.maintenance ? `<div class="maintline">⚒ Out of service${
        p.online && (p.state==="printing"||p.state==="paused") ? " after this print" : ""
      }${p.maintenance.note ? ` — <span class="mnote">${esc(p.maintenance.note)}</span>` : ""}
        <span class="mnote">· the scheduler is routing around it</span></div>` : ""}
      ${p.upkeep && (p.upkeep.due || p.upkeep.soon) ? `<div class="upkeepline" data-upkeep="${p.id}" title="Open the Logbook for ${esc(p.name)}"><span class="lgb-pill ${p.upkeep.due ? "due" : "soon"}">${p.upkeep.due ? "due" : "soon"}</span>${esc(p.upkeep.next || "")}${(p.upkeep.due + p.upkeep.soon) > 1 ? ` <span class="mnote">+${p.upkeep.due + p.upkeep.soon - 1} more</span>` : ""}</div>` : ""}
      ${p.online ? (camShouldShow(p.id)
        ? `<div class="camtile" data-cam="${p.id}">${CAMMODE==="demand"?`<button class="camclose" data-camclose="${p.id}" title="Hide camera">✕</button>`:""}</div>`
        : `<button class="camopen" data-camopen="${p.id}">📷 Live view</button>`) : ""}
      ${p.state==="printing"?`<div class="progress"><i style="width:${Math.round((p.progress||0)*100)}%"></i></div>`:""}
      ${(p.state==="printing"||p.state==="paused")&&p.filename?`<div class="fnamerow">${PTHUMB_BAD.has(p.id+"|"+p.filename)?"":`<img class="cthumb" loading="lazy" data-k="${esc(p.id+"|"+p.filename)}" src="/api/pthumb?id=${p.id}&file=${encodeURIComponent(p.filename)}" onerror="PTHUMB_BAD.add(this.dataset.k);this.remove()">`}<div class="fname" title="${esc(p.filename)}">${esc(p.filename.replace(/\.gcode$/i,""))}${p.layer?` · L${p.layer.cur}/${p.layer.total}`:""}</div></div>`:""}
      ${(p.state==="error"||p.state==="paused")&&p.message?`<div class="errline" title="${esc(p.message)}">${p.state==="paused"?"⏸ Paused: ":""}${esc(p.message)}</div>`:""}
      ${heads.length?`<div class="heads">${headsHtml}</div>`:""}
      ${PICKOPEN && PICKOPEN.id===p.id && !busy && heads.length ? colorPopHtml(p) : ""}
      ${p.online?`<div class="bedrow"><span class="bedlabel">Bed</span><span class="bedtemp">${p.bed?Math.round(p.bed.temp)+'° / '+Math.round(p.bed.target)+'°':'—'}</span>`+
        `<input class="bedset" id="bedin-${p.id}" type="number" min="0" max="120" placeholder="°C"><button class="btn ghost bedbtn" data-bed="${p.id}">Set</button><button class="btn ghost bedbtn" data-bed="${p.id}" data-off="1">Off</button></div>`:""}
      ${p.online && p.light && controlsOn() ? lightRowHtml(p) : ""}
      ${p.plug?powerRowHtml(p, busy):""}
      ${mapHtml}
      ${matchHtml?`<div class="matchrow">${matchHtml}</div>`:""}
      <div class="foot">
        ${p.online && p.klippy
          // 2.47.2: Klipper is down - Resume/Print cannot work, Restart can.
          ? ctlBtn(p.id,"restart","Restart firmware","ghost")
          : busy
          ? (p.state==="paused"
                ? ctlBtn(p.id,"resume","Resume","ghost")
                : ctlBtn(p.id,"pause","Pause","ghost"))
            + ctlBtn(p.id,"cancel","Cancel","danger")
            + (p.plate&&p.plate.total>1?`<button class="btn ghost" data-plate="${p.id}">Plate ${p.plate.total-p.plate.excluded}/${p.plate.total}</button>`:"")
          : `<button class="btn ghost" ${canSend?"":"disabled"} data-id="${p.id}" data-start="0">Upload</button>`
            + `<button class="btn primary" ${canSend?"":"disabled"} data-id="${p.id}" data-start="1">Print</button>`
        }
      </div>
      <div class="pstatus" id="pst-${p.id}"></div>
      ${p.online&&STATSOPEN.has(p.id)?statsPanelHtml(p.id):""}
      ${moveBtnHtml(p, busy)&&MOVEOPEN.has(p.id)?movePanelHtml(p.id):""}`;
    wrap.appendChild(card);
  });
  mountCameras();
  hydratePower();                              // repaint plug rows from cache (survives the 5 s rebuild)
  if(FLEET.some(p=>p.plug)){ refreshPower(); startPowerPoll(); }
  $("fleetcount").textContent=online+"/"+fleetShown.length+" online"+(FLEET.length!==fleetShown.length?" · "+esc(activeType().label):"");
  wrap.querySelectorAll("button[data-statsbtn]").forEach(b=>{
    b.addEventListener("click",()=>{
      const id=parseInt(b.dataset.statsbtn,10);
      if(STATSOPEN.has(id)){ STATSOPEN.delete(id); }
      else { STATSOPEN.add(id); fetchCardStats(id); }
      renderFleet();
    });
  });
  wrap.querySelectorAll("button[data-id]").forEach(b=>{
    b.addEventListener("click",()=>pushTo(parseInt(b.dataset.id,10), b.dataset.start==="1"));
  });
  wrap.querySelectorAll(".cmsw:not(.empty)").forEach(sw=>{
    sw.addEventListener("click",()=>{
      MAPSEL[sw.dataset.card+":"+sw.dataset.pi]=sw.dataset.hi;
      // reflect the pick immediately without a full fleet re-render (snappier on mobile)
      const row=sw.closest(".cmaprow");
      if(row){ row.querySelectorAll(".cmsw").forEach(x=>x.classList.remove("sel")); }
      sw.classList.add("sel");
      const w=row && row.querySelector(".cmwarn");
      if(w){ const t=matWarnText(row.dataset.need, sw.dataset.mat); w.textContent=t; w.style.display=t?"":"none"; }
    });
  });
  wrap.querySelectorAll("button[data-bed]").forEach(b=>{
    b.addEventListener("click",()=>setBed(parseInt(b.dataset.bed,10), b.dataset.off==="1"));
  });
  wrap.querySelectorAll("button[data-light]").forEach(b=>{
    b.addEventListener("click",()=>setLight(parseInt(b.dataset.light,10), b.dataset.on==="1"));
  });
  wrap.querySelectorAll("button[data-power]").forEach(b=>{
    b.addEventListener("click",()=>setPower(parseInt(b.dataset.power,10), b.dataset.on==="1"));
  });
  wrap.querySelectorAll("button[data-camopen]").forEach(b=>{
    b.addEventListener("click",()=>{ CAMON.add(parseInt(b.dataset.camopen,10)); renderFleet(); });
  });
  wrap.querySelectorAll("button[data-camclose]").forEach(b=>{
    b.addEventListener("click",(e)=>{ e.stopPropagation(); CAMON.delete(parseInt(b.dataset.camclose,10)); renderFleet(); });
  });
  wrap.querySelectorAll("[data-pickopen]").forEach(el=>{
    el.addEventListener("click",()=>{
      const [id,slot]=el.dataset.pickopen.split(":").map(Number);
      PICKOPEN=(PICKOPEN&&PICKOPEN.id===id&&PICKOPEN.slot===slot)?null:{id,slot};
      renderFleet();
      const inp=document.getElementById("cpin"); if(inp){ inp.focus(); inp.select(); }
    });
  });
  wirePickPopover(wrap);
  wrap.querySelectorAll("button[data-ctl]").forEach(b=>{
    b.addEventListener("click",()=>ctl(parseInt(b.dataset.ctl,10), b.dataset.act));
  });
  wrap.querySelectorAll("button[data-plate]").forEach(b=>{
    b.addEventListener("click",()=>openPlate(parseInt(b.dataset.plate,10)));
  });
}

let PUSHES=0;
// H5 (2.44): the printers with a push in flight. renderFleet keeps THEIR cards
// as they are (progress bar, listeners) and rebuilds every other card, so one
// upload no longer freezes the whole dashboard for its duration.
const PUSHING=new Set();
async function pushTo(printer, start, force, mapOverride){
  if(!SELECTED){ return; }
  const map={};
  if(mapOverride) Object.entries(mapOverride).forEach(([k,v])=>{ map[k]=v; });
  else document.querySelectorAll('.cmaprow[data-card="'+printer+'"] .cmsw.sel').forEach(sw=>{ map[sw.dataset.pi]=parseInt(sw.dataset.hi,10); });
  const mapped=Object.keys(map).length;
  const st=$("pst-"+printer);
  if(st){ st.className="pstatus work"; st.innerHTML=pushBar(0,"Starting upload…"); }
  PUSHES++; PUSHING.add(printer);
  try{
    const r=await fetch("/api/print",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({file:SELECTED,printer,start,map,type:activeType().slug,force:!!force,...sendOptions()})});
    const d=await r.json();
    // Send-time class guard: the server sniffed the gcode against this
    // printer's detected capabilities and wants a human decision.
    if(r.status===409 && d.classWarning){
      if(st){ st.className="pstatus"; st.textContent=""; }
      if(confirm(d.error)) return await pushTo(printer, start, true, mapOverride);
      return;
    }
    if(!r.ok||d.error||!d.jobId) throw new Error(d.error||("HTTP "+r.status));
    if(d.note && st){ st.className="pstatus work"; st.innerHTML=pushBar(0,d.note); }
    await pollJob(d.jobId, st, start, mapped);
  }catch(e){ if(st){ st.className="pstatus err"; st.textContent=e.message; } }
  finally{ PUSHES=Math.max(0,PUSHES-1); PUSHING.delete(printer); }
  loadFleet(); loadQueue();
}
function pushBar(pct, label){
  return `<div class="pushbar"><div class="pushlabel">${esc(label)}</div><div class="pbar"><i style="width:${pct}%"></i></div></div>`;
}
// H5 (2.44): a poll that cannot reach the Hub stops after 15 misses in a row
// (about 6 s) instead of spinning forever - a Hub restart or a dropped tunnel
// mid-upload used to leave the card at "Uploading 37%" and, through PUSHES,
// block every fleet re-render until the page was reloaded.
const POLL_MAX_MISSES=15;
async function pollJob(jobId, st, start, mapped){
  let misses=0;
  for(;;){
    await new Promise(r=>setTimeout(r,400));
    let d;
    try{ d=await (await fetch("/api/print-status?job="+encodeURIComponent(jobId))).json(); misses=0; }
    catch(e){
      if(++misses>=POLL_MAX_MISSES){
        if(st){ st.className="pstatus err"; st.textContent="Lost contact with the Hub while sending - the upload may still finish; check the printer's card once the Hub is back."; }
        return;
      }
      continue;
    }
    if(d.error){ if(st){ st.className="pstatus err"; st.textContent=d.error; } return; }
    if(st){
      if(d.phase==="upload" && d.total){ const pct=Math.min(100,Math.round(d.sent/d.total*100)); st.className="pstatus work"; st.innerHTML=pushBar(pct,"Uploading "+pct+"%"); }
      else if(d.phase==="preparing"){ st.className="pstatus work"; st.innerHTML=pushBar(0,"Preparing the copy for this printer…"); }
      else if(d.phase==="mapping"){ st.className="pstatus work"; st.innerHTML=pushBar(100,"Setting head mapping…"); }
      else if(d.phase==="starting"){ st.className="pstatus work"; st.innerHTML=pushBar(100,"Starting print…"); }
    }
    if(d.done){
      if(st){ st.className="pstatus ok"; st.textContent=(start?"Printing on "+((d.result&&d.result.printer)||""):"Uploaded")+(mapped?" — heads mapped":"")+(d.result&&d.result.bed?" · bed "+d.result.bed.initial+"°":"")+(d.result&&d.result.trayPrime&&d.result.trayPrime.primes?" · "+d.result.trayPrime.primes+" tray prime"+(d.result.trayPrime.primes===1?"":"s"):""); }
      return;
    }
  }
}

// Low-disk warning chip: appears only when a printer reports under 2 GiB free
// (disk_usage via /server/files/directory?extended=true — endpoint confirmed
// live on stock firmware). Hover shows free / total.
const DISK_WARN_BYTES = 2 * 1024 * 1024 * 1024;
function diskChip(p){
  if(!p.online || typeof p.diskFree !== "number" || p.diskFree >= DISK_WARN_BYTES) return "";
  const gib = b => (b/1073741824).toFixed(1);
  const tip = "Printer storage low: " + gib(p.diskFree) + " GB free" + (p.diskTotal ? " of " + gib(p.diskTotal) + " GB" : "");
  return `<span class="pill err" title="${esc(tip)}"><span class="dot"></span>Disk ${gib(p.diskFree)} GB</span>`;
}

// ---- Hub color picker (popover) ----------------------------------------
// Accepts #RRGGBB / RRGGBB / #RGB hex, or any CSS color name ("tan",
// "salmon", ...). Names resolve via the canvas fillStyle normalizer — the
// browser does name-to-hex natively, no lookup table needed. Two different
// sentinel pre-fills distinguish "invalid input" from a real parse.
let PICKOPEN=null; // {id, slot, val}
const COMMON_COLORS=[["White","FFFFFF"],["Silver","C0C0C0"],["Gray","808080"],["Black","000000"],["Red","FF0000"],["Orange","FFA500"],["Gold","FFD700"],["Yellow","FFFF00"],["Tan","D2B48C"],["Brown","8B4513"],["Lime","00FF00"],["Green","008000"],["Teal","008080"],["Cyan","00FFFF"],["Blue","0000FF"],["Navy","000080"],["Purple","800080"],["Magenta","FF00FF"],["Pink","FFC0CB"],["Beige","F5F5DC"]];
const CP_MATS=["PLA","PETG","ABS","ASA","TPU","PVA","PA","PC"];   // the base types core/filament.js may send
function resolveColor(str){
  str=String(str||"").trim();
  if(!str) return null;
  let m=/^#?([0-9a-fA-F]{6})$/.exec(str);
  if(m) return "#"+m[1].toUpperCase();
  m=/^#?([0-9a-fA-F]{3})$/.exec(str);
  if(m){ const h=m[1]; return ("#"+h[0]+h[0]+h[1]+h[1]+h[2]+h[2]).toUpperCase(); }
  const ctx=resolveColor._c||(resolveColor._c=document.createElement("canvas").getContext("2d"));
  ctx.fillStyle="#010203"; ctx.fillStyle=str; const a=ctx.fillStyle;
  ctx.fillStyle="#040506"; ctx.fillStyle=str; const b=ctx.fillStyle;
  if(a!==b) return null;                       // didn't parse — sentinels leaked through
  if(/^#[0-9a-f]{6}$/i.test(a)) return a.toUpperCase();
  return null;                                 // parsed to rgba() etc — no alpha here
}
function colorPopHtml(p){
  const cur=(p.heads&&p.heads[PICKOPEN.slot]&&p.heads[PICKOPEN.slot].hex)||"";
  const val=(PICKOPEN.val!==undefined)?PICKOPEN.val:cur;
  const res=resolveColor(val);
  const grid=COMMON_COLORS.map(([n,h])=>`<span class="cpsw" data-pickswatch="#${h}" title="${n}" style="background:#${h}"></span>`).join("");
  // v2.41.1: the material rides with the color, the way the touchscreen does
  // it. Without one the printer keeps the head's vendor at NONE and resets
  // the color to white at its next spool read (see core/filament.js).
  const curMat=String((p.heads&&p.heads[PICKOPEN.slot]&&p.heads[PICKOPEN.slot].material)||"").toUpperCase();
  const matSel=(PICKOPEN.mat!==undefined)?PICKOPEN.mat:(CP_MATS.includes(curMat)?curMat:"PLA");
  const matOpts=CP_MATS.map(m=>`<option value="${m}"${m===matSel?" selected":""}>${m}</option>`).join("");
  return `<div class="cpop">
    <div class="cpophdr">T${PICKOPEN.slot+1} color — tap one, or type a hex / name (e.g. tan)</div>
    <div class="cpgrid">${grid}</div>
    <div class="cprow">
      <input class="cpin" id="cpin" value="${esc(val)}" placeholder="#RRGGBB or name" spellcheck="false" autocomplete="off">
      <input type="color" class="cpprev${res?"":" dim"}" id="cpprev" value="${res||"#888888"}" title="Open full color picker">
      <select class="cpmat" id="cpmat" title="Material - the printer only keeps the color when the head has one">${matOpts}</select>
      <button class="btn primary" id="cpapply" ${res?"":"disabled"}>Apply</button>
      <button class="btn ghost" id="cpcancel">Cancel</button>
    </div>
    ${nfcSupported()||"BarcodeDetector" in window?`<div class="cprow" style="border-top:1px solid var(--line-soft);padding-top:9px">
      ${nfcSupported()?`<button class="btn ghost" id="cpscan">📶 Scan spool → load here</button>`:""}
      <span class="pstatus" id="cpscanst" style="flex:1;min-width:0"></span>
    </div>`:""}
  </div>`;
}
function wirePickPopover(wrap){
  const cpin=document.getElementById("cpin");
  if(!cpin) return;
  const prev=document.getElementById("cpprev"), apply=document.getElementById("cpapply");
  cpin.addEventListener("input",()=>{
    if(PICKOPEN) PICKOPEN.val=cpin.value;
    const r=resolveColor(cpin.value);
    if(prev){ if(r){ prev.value=r; prev.classList.remove("dim"); } else { prev.classList.add("dim"); } }
    if(apply) apply.disabled=!r;
  });
  // The preview doubles as the full-spectrum droplet: picking there feeds the
  // text field, so grid, names, hex, and droplet all land in the same place.
  if(prev) prev.addEventListener("input",()=>{ cpin.value=prev.value.toUpperCase(); cpin.dispatchEvent(new Event("input")); });
  cpin.addEventListener("keydown",e=>{
    if(e.key==="Enter") commitPick();
    else if(e.key==="Escape"){ PICKOPEN=null; renderFleet(); }
  });
  const cpmat=document.getElementById("cpmat");
  if(cpmat) cpmat.addEventListener("change",()=>{ if(PICKOPEN) PICKOPEN.mat=cpmat.value; });
  wrap.querySelectorAll("[data-pickswatch]").forEach(s=>{
    s.addEventListener("click",()=>{ cpin.value=s.dataset.pickswatch; cpin.dispatchEvent(new Event("input")); cpin.focus(); });
  });
  if(apply) apply.addEventListener("click",commitPick);
  const cancel=document.getElementById("cpcancel");
  if(cancel) cancel.addEventListener("click",()=>{ PICKOPEN=null; renderFleet(); });
  // Scan-to-load (v2.9): the reverse of the Spools-view flow. You're standing
  // at the printer, popover open on the slot you're feeding — tap scan, tap
  // the spool's tag, and the Hub records the loadout AND sets the head color
  // in one motion (same verified /api/setcolor path as Apply).
  const scanBtn=document.getElementById("cpscan");
  if(scanBtn) scanBtn.addEventListener("click",async ()=>{
    if(!PICKOPEN) return;
    const target={printer:PICKOPEN.id, slot:PICKOPEN.slot};
    const st=document.getElementById("cpscanst");
    const say=(cls,msg)=>{ if(st){ st.className="pstatus "+cls; st.textContent=msg; } };
    try{
      NDEF = NDEF || new NDEFReader();
      try{ await NDEF.scan(); }
      catch(e){ if(!/ongoing|progress|already/i.test(String(e.message))) throw e; }  // a live scan session is reusable — only the handler below matters
      say("work","Hold the spool's tag to the phone…");
      NDEF.onreading = async ev=>{
        if(!ev.serialNumber) return;
        NDEF.onreading = null;                        // one tag per press — no stray hijacks later
        try{
          const d=await post("/api/spools/resolve",{uid:ev.serialNumber});
          if(d.known){
            say("work","Loading "+(d.spool.color_name||("#"+d.spool.hex))+"…");
            await loadSpoolIntoSlot(target.printer, target.slot, d.spool_id, d.spool);
          } else {
            // Unknown tag: bind it once in the Spools view — the pending
            // target makes the load happen automatically right after.
            PENDINGLOAD=target;
            setView("spools");
            await loadSpools();
            $("scanstate").textContent="New tag — bind it once and it'll load straight into "+pendingLoadLabel()+".";
            openBindPanel(d.uid);
            window.scrollTo({top:0,behavior:"smooth"});
          }
        }catch(e){ say("err",e.message); }
      };
      NDEF.onreadingerror = ()=>say("err","Couldn't read that tag — try again.");
    }catch(e){
      say("err", location.protocol!=="https:" ? "Web NFC needs HTTPS — open the Hub via its tunnel URL." : ("NFC error: "+e.message));
    }
  });
}
function commitPick(){
  if(!PICKOPEN) return;
  const inp=document.getElementById("cpin");
  const hex=inp?resolveColor(inp.value):null;
  if(!hex) return;
  const {id,slot}=PICKOPEN;
  const ms=document.getElementById("cpmat");
  const mat=ms?ms.value:"";
  PICKOPEN=null;
  setColor(id,slot,hex,mat);
}

// ---- Filament color: tap a swatch on an idle printer to change it ----
// Server verifies the write against print_task_config before reporting ok,
// so a green status here means the printer itself confirmed the new color.
async function setColor(printer, slot, hex, material){
  const st=$("pst-"+printer);
  if(st){ st.className="pstatus work"; st.textContent="Setting T"+(slot+1)+" color…"; }
  try{
    const r=await fetch("/api/setcolor",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({printer,slot,hex,material:material||undefined})});
    const d=await r.json(); if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    // v2.41.1: a warning means the color is on the head now but will not
    // survive the printer's next spool read - show it, never a bare tick.
    if(st && d.warning){ st.className="pstatus err"; st.textContent=d.warning; }
    else if(st){ st.className="pstatus ok"; st.textContent="T"+(slot+1)+" set to "+d.hex+" — confirmed by printer"; }
    loadFleet();
  }catch(e){ if(st){ st.className="pstatus err"; st.textContent=e.message; } }
}

// H14 (2.45): a pause/resume/cancel in flight is remembered per printer, so
// the card's buttons stay disabled (and the tapped one keeps its spinner)
// across the fleet re-renders that happen while the printer answers. A
// second tap used to send a second command.
const CTLBUSY=new Map();   // printer id -> action in flight
function ctlBtn(id, act, label, kind){
  const cur=CTLBUSY.get(id);
  const mine=cur===act;
  return `<button class="btn ${kind}${mine?" busy":""}" data-ctl="${id}" data-act="${act}"${cur?" disabled":""}>${label}</button>`;
}
function ctlSetBusy(printer, act){
  const card=document.querySelector('.pcard[data-printer="'+printer+'"]'); if(!card) return;
  card.querySelectorAll("button[data-ctl]").forEach(b=>{
    b.disabled=!!act;
    b.classList.toggle("busy", !!act && b.dataset.act===act);
  });
}
async function ctl(printer, act){
  if(act==="cancel" && !confirm("Cancel this print? This can't be undone.")) return;
  // 2.47.2: a firmware restart clears whatever print was stopped on the bed.
  if(act==="restart"){
    const pp=(FLEET||[]).find(x=>x.id===printer);
    if(!confirm("Restart "+(pp?pp.name:"this printer")+"'s firmware? The print that stopped can't be resumed after this. Fix the cause first (the reason is on the card)." )) return;
  }
  if(CTLBUSY.has(printer)) return;
  const st=$("pst-"+printer);
  if(st){ st.className="pstatus work"; st.textContent={pause:"Pausing…",resume:"Resuming…",cancel:"Cancelling…",restart:"Restarting firmware…"}[act]; }
  CTLBUSY.set(printer, act); ctlSetBusy(printer, act);
  try{
    const r=await fetch("/api/printctl",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({printer,action:act})});
    // 2.47.2: never assume the answer is JSON. Through a tunnel or proxy an
    // error can come back as an HTML page, and "Unexpected token '<'" told
    // nobody anything (U7, 2026-10-28).
    const raw=await r.text(); let d;
    try{ d=JSON.parse(raw); }catch{ d={ error:"HTTP "+r.status+(/^\s*</.test(raw)?" - an error page came back instead of the Hub's answer; the printer may still have done it, check the card":"") }; }
    if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    CTLBUSY.delete(printer);
    if(st){ st.className="pstatus ok"; st.textContent={pause:"Paused",resume:"Resumed",cancel:"Cancelled",restart:"Firmware restarted"}[act]; }
    loadFleet();
  }catch(e){
    // Re-enable on error and say why on the card's own status line.
    CTLBUSY.delete(printer); ctlSetBusy(printer, null);
    if(st){ st.className="pstatus err"; st.textContent=e.message; }
  }
}

// ---- Plate map (exclude-object) ----
let PLATE_PRINTER=null, PLATE_TIMER=null;
function openPlate(printer){ PLATE_PRINTER=printer; $("platemodal").classList.add("show"); refreshPlate(); if(PLATE_TIMER) clearInterval(PLATE_TIMER); PLATE_TIMER=setInterval(refreshPlate,3000); }
function closePlate(){ $("platemodal").classList.remove("show"); if(PLATE_TIMER){ clearInterval(PLATE_TIMER); PLATE_TIMER=null; } PLATE_PRINTER=null; }
async function refreshPlate(){
  if(PLATE_PRINTER===null) return;
  let d;
  try{ d=await (await fetch("/api/plate?printer="+PLATE_PRINTER)).json(); }catch(e){ return; }
  if(d.error){ $("platewrap").innerHTML='<div class="platenote">'+esc(d.error)+'</div>'; return; }
  const fp=FLEET.find(f=>f.id===PLATE_PRINTER);
  const live=d.objects.length-(d.excluded||[]).length;
  $("platetitle").textContent=(fp?fp.name:"Plate")+" — "+live+" of "+d.objects.length+" still printing";
  $("platewrap").innerHTML=plateSVG(d);
  $("platewrap").querySelectorAll("[data-obj]").forEach(el=>el.addEventListener("click",()=>skipObject(el.dataset.obj)));
}
function plateSVG(d){
  const objs=(d.objects||[]).filter(o=>o.polygon&&o.polygon.length>2);
  if(!objs.length) return '<div class="platenote">No objects reported for this print.</div>';
  let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
  objs.forEach(o=>o.polygon.forEach(pt=>{ minX=Math.min(minX,pt[0]);minY=Math.min(minY,pt[1]);maxX=Math.max(maxX,pt[0]);maxY=Math.max(maxY,pt[1]); }));
  const pad=8, W=maxX-minX, H=maxY-minY, exSet=new Set(d.excluded||[]);
  const polys=objs.map(o=>{
    const pts=o.polygon.map(pt=>pt[0].toFixed(1)+","+(minY+maxY-pt[1]).toFixed(1)).join(" "); // flip Y for front view
    const isCur=o.name===d.current, isEx=exSet.has(o.name);
    const cls=isEx?"po ex":(isCur?"po cur":"po");
    return `<polygon class="${cls}" points="${pts}"${isEx?"":' data-obj="'+esc(o.name)+'"'}></polygon>`;
  }).join("");
  // Orientation marker — confirmed on hardware that the plate front maps to the
  // bottom edge of this view (Y is flipped above).
  const fs=Math.max(5, W*0.045);
  const label=`<text x="${((minX+maxX)/2).toFixed(1)}" y="${(maxY+pad*0.75).toFixed(1)}" text-anchor="middle" class="plate-front" font-size="${fs.toFixed(1)}">▼ FRONT OF BED ▼</text>`;
  return `<svg viewBox="${(minX-pad).toFixed(1)} ${(minY-pad).toFixed(1)} ${(W+2*pad).toFixed(1)} ${(H+2*pad+fs).toFixed(1)}" class="platesvg">${polys}${label}</svg>`;
}
async function skipObject(name){
  if(!confirm("Skip this object? It stops printing and can't be brought back — the rest of the plate keeps going.")) return;
  try{
    const r=await fetch("/api/exclude",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({printer:PLATE_PRINTER,name})});
    const d=await r.json(); if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    refreshPlate();
  }catch(e){ alert("Couldn't skip: "+e.message); }
}

// ---- Smart-plug power control -------------------------------------------------
// POWER caches the last reading per printer id so the 5 s fleet re-render can
// repaint the row instantly (renderFleet rebuilds innerHTML, wiping live values);
// refreshPower() then pulls fresh readings for every plugged printer on its own
// 6 s tick, so watts stay live without forcing a whole-fleet redraw.
let POWER = {};          // id -> { on, watts, energyWh, metered } | { on:null, err }
let POWER_TIMER = null;

function powerRowHtml(p, busy){
  const c = POWER[p.id] || {};
  const metered = p.plug && p.plug.type === "shelly";
  let dotCls = "off", draw;
  if(c.err){ draw = `<span class="dim">${esc(c.err)}</span>`; }
  else if(c.on === true){ dotCls = "on"; draw = (metered && typeof c.watts === "number") ? (c.watts.toFixed(1)+" W") : "On"; }
  else if(c.on === false){ draw = metered ? `<span class="dim">0.0 W · off</span>` : `<span class="dim">Off</span>`; }
  else { draw = `<span class="dim">…</span>`; }
  // Off is hard-blocked while printing/paused (the server enforces this too);
  // On is always allowed — including on an offline printer you want to wake.
  const offDisabled = busy ? " disabled" : "";
  const offTitle = busy ? ` title="Can't cut power while printing or paused"` : "";
  return `<div class="powerrow" data-pwrow="${p.id}">`+
    `<span class="plabel">Power</span><span class="pdot ${dotCls}"></span>`+
    `<span class="pdraw" id="pw-${p.id}">${draw}</span>`+
    `<span class="pbtns">`+
      `<button class="btn ghost pbtn" data-power="${p.id}" data-on="1">On</button>`+
      `<button class="btn ghost pbtn" data-power="${p.id}" data-on="0"${offDisabled}${offTitle}>Off</button>`+
    `</span></div>`;
}

function paintPowerRow(id){
  const span = $("pw-"+id); if(!span) return;
  const row = span.closest(".powerrow");
  const dot = row ? row.querySelector(".pdot") : null;
  const c = POWER[id] || {};
  const pl = ((FLEET.find(x=>x.id===id)||{}).plug) || {};
  const metered = pl.type === "shelly";
  if(c.err){ span.innerHTML = `<span class="dim">${esc(c.err)}</span>`; if(dot) dot.className="pdot off"; return; }
  if(c.on === true){ span.innerHTML = (metered && typeof c.watts==="number") ? (c.watts.toFixed(1)+" W") : "On"; if(dot) dot.className="pdot on"; }
  else if(c.on === false){ span.innerHTML = metered ? `<span class="dim">0.0 W · off</span>` : `<span class="dim">Off</span>`; if(dot) dot.className="pdot off"; }
  else { span.innerHTML = `<span class="dim">…</span>`; if(dot) dot.className="pdot off"; }
}

function hydratePower(){
  document.querySelectorAll(".powerrow[data-pwrow]").forEach(row=>{
    paintPowerRow(parseInt(row.dataset.pwrow,10));
  });
}

async function refreshPower(){
  const plugged = FLEET.filter(p=>p.plug);
  await Promise.all(plugged.map(async p=>{
    try{
      const r = await fetch("/api/power?id="+p.id);
      const d = await r.json();
      if(!r.ok || d.error) throw new Error(d.error || ("HTTP "+r.status));
      POWER[p.id] = { on: d.on, watts: d.watts, energyWh: d.energyWh, metered: d.metered };
    }catch(e){ POWER[p.id] = { on: null, err: "unreachable" }; }
    paintPowerRow(p.id);
  }));
}

// live readings tick independently of the fleet poll (only if a plug exists)
function startPowerPoll(){
  if(POWER_TIMER) return;
  POWER_TIMER = setInterval(()=>{ if(document.hidden) return; if(FLEET.some(p=>p.plug)) refreshPower(); }, 6000);
}

async function setPower(id, on){
  const st = $("pst-"+id);
  if(st){ st.className="pstatus work"; st.textContent = on ? "Powering on…" : "Powering off…"; }
  try{
    const r = await fetch("/api/power",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({id,on})});
    const d = await r.json(); if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    POWER[id] = { on: d.on, watts: d.watts, energyWh: d.energyWh, metered: d.metered };
    paintPowerRow(id);
    if(st){ st.className="pstatus ok"; st.textContent = on ? "Powered on" : "Powered off"; }
    // flipping the plug changes reachability — nudge the fleet to re-poll
    setTimeout(loadFleet, on ? 4000 : 800);
  }catch(e){ if(st){ st.className="pstatus err"; st.textContent=e.message; } }
}

// ---- Chamber light (2.49) -----------------------------------------------------
// The fleet record says whether a printer has a light and whether it is on
// (p.light, null when the printer has none - then no row is drawn). The
// button asks for the opposite; the card then shows what the printer itself
// reports back, never what was asked for.
const LIGHTBUSY=new Set();   // printer ids with a light change in flight
function controlsOn(){ return !(window.HUB_FEATURES && window.HUB_FEATURES.controls === false); }
function lightRowHtml(p){
  const on=!!(p.light && p.light.on);
  const busy=LIGHTBUSY.has(p.id);
  return `<div class="bedrow lightrow" data-lightrow="${p.id}">`+
    `<span class="bedlabel">Light</span><span class="pdot ${on?"on":"off"}"></span>`+
    `<span class="bedtemp">${on?"On":"Off"}</span>`+
    `<button class="btn ghost bedbtn lightbtn${busy?" busy":""}" data-light="${p.id}" data-on="${on?"0":"1"}" aria-pressed="${on}"${busy?" disabled":""}>${on?"Turn off":"Turn on"}</button></div>`;
}
async function setLight(printer, on){
  if(LIGHTBUSY.has(printer)) return;
  const st=$("pst-"+printer);
  if(st){ st.className="pstatus work"; st.textContent=on?"Turning the light on…":"Turning the light off…"; }
  LIGHTBUSY.add(printer);
  const btn=document.querySelector('button[data-light="'+printer+'"]'); if(btn){ btn.disabled=true; btn.classList.add("busy"); }
  try{
    const r=await fetch("/api/light",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({printer,on})});
    const raw=await r.text(); let d;
    try{ d=JSON.parse(raw); }catch{ d={ error:"HTTP "+r.status }; }
    if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    const pp=(FLEET||[]).find(x=>x.id===printer); if(pp && d.light) pp.light=d.light;
    LIGHTBUSY.delete(printer);
    renderFleet();
    const st2=$("pst-"+printer);
    if(st2){ st2.className="pstatus ok"; st2.textContent=d.light&&d.light.on?"Light on":"Light off"; }
  }catch(e){
    LIGHTBUSY.delete(printer);
    renderFleet();
    const st2=$("pst-"+printer);
    if(st2){ st2.className="pstatus err"; st2.textContent=e.message; }
  }
}

// ---- Send options: plate / bed temperature / bed level / flow cal (2.51) -----
// The U1 has no plate setting; the plate is in the sliced file. /api/bedplan
// reads what the selected file heats the bed to and what its own slicer
// config says each other plate would use. Choosing one here sends a copy with
// those temperatures; the file in the library is untouched. Everything resets
// to "as sliced" when another file is selected, so a choice never rides along
// to the next job by accident.
let BEDPLAN=null, BEDOPT={plate:"", custom:"", bedLevel:false, flowCal:false};
async function loadBedPlan(name){
  BEDPLAN=null; BEDOPT={plate:"", custom:"", bedLevel:false, flowCal:false}; renderBedOpts();
  try{
    const d=await (await fetch("/api/bedplan?file="+encodeURIComponent(name)+"&"+tparam())).json();
    if(SELECTED!==name) return;
    BEDPLAN=(d && d.known)?d:null;
  }catch(e){ BEDPLAN=null; }
  renderBedOpts();
}
// The bed this send will use, or null for "as sliced".
function bedChoice(){
  if(!BEDPLAN) return null;
  if(BEDOPT.plate==="custom"){
    const n=parseInt(BEDOPT.custom,10);
    return (Number.isInteger(n) && n>=1 && n<=120) ? {initial:n, other:n} : null;
  }
  const pl=(BEDPLAN.plates||[]).find(x=>x.key===BEDOPT.plate);
  if(!pl) return null;
  return (pl.initial===BEDPLAN.sliced.initial && pl.other===BEDPLAN.sliced.other) ? null : {initial:pl.initial, other:pl.other};
}
function sendOptions(){
  const o={}, bed=bedChoice();
  if(bed) o.bed=bed;
  if(BEDOPT.bedLevel||BEDOPT.flowCal) o.prefs={bedLevel:BEDOPT.bedLevel, flowCal:BEDOPT.flowCal};
  return o;
}
function renderBedOpts(){
  const el=$("bedopts"); if(!el) return;
  if(!SELECTED || !controlsOn()){ el.innerHTML=""; return; }
  const u1=(activeType().slug||"u1")==="u1";
  let plate="";
  if(BEDPLAN){
    const s=BEDPLAN.sliced, t=p=>p.initial===p.other?p.initial+"°":p.initial+"° / "+p.other+"°";
    const opts=[`<option value="">As sliced${s.plate?" · "+esc(s.plate):""} · ${t(s)}</option>`]
      .concat((BEDPLAN.plates||[]).filter(p=>!p.current).map(p=>`<option value="${p.key}"${BEDOPT.plate===p.key?" selected":""}>${esc(p.label)} · ${t(p)}</option>`))
      .concat([`<option value="custom"${BEDOPT.plate==="custom"?" selected":""}>Custom temperature</option>`]);
    const bed=bedChoice();
    const picked=(BEDPLAN.plates||[]).find(p=>p.key===BEDOPT.plate);
    // 2.52.2: this file's start gcode is different for the picked plate. The
    // Hub changes temperature only, so say what will NOT change, right here.
    const half=picked&&picked.startDiffers?`<span class="bonote half">Heads up: this file's start code is set up differently for ${esc(picked.label)} (nozzle height at the first layer). Only the bed temperature changes here. Re-slice for that plate to change both.</span>`:"";
    plate=`<span class="bolabel">Plate</span><select id="boplate" aria-label="Build plate for this print">${opts.join("")}</select>`+
      (BEDOPT.plate==="custom"?`<input id="bocustom" type="number" min="1" max="120" inputmode="numeric" placeholder="°C" value="${esc(BEDOPT.custom)}" aria-label="Bed temperature">`:"")+
      `<span class="bonote${bed?" chg":""}">${bed?"This print goes out with the bed at "+(bed.initial===bed.other?bed.initial+"°":bed.initial+"° then "+bed.other+"°")+" (sliced for "+s.initial+"°). The file in the library is not changed.":(BEDOPT.plate==="custom"?"Enter a bed temperature from 1 to 120.":"Temperatures come from this file's own slicer settings.")}</span>`+half;
  }
  const prefs=u1?`<label class="bochk"><input type="checkbox" id="bolevel"${BEDOPT.bedLevel?" checked":""}> Bed level first</label>`+
    `<label class="bochk"><input type="checkbox" id="boflow"${BEDOPT.flowCal?" checked":""}> Flow calibration first</label>`:"";
  el.innerHTML=plate+prefs;
  const sel=$("boplate"); if(sel) sel.addEventListener("change",()=>{ BEDOPT.plate=sel.value; renderBedOpts(); const c=$("bocustom"); if(c) c.focus(); });
  const cu=$("bocustom"); if(cu) cu.addEventListener("input",()=>{ BEDOPT.custom=cu.value; const n=el.querySelector(".bonote"), bed=bedChoice(); if(n){ n.className="bonote"+(bed?" chg":""); n.textContent=bed?"This print goes out with the bed at "+bed.initial+"° (sliced for "+BEDPLAN.sliced.initial+"°). The file in the library is not changed.":"Enter a bed temperature from 1 to 120."; } });
  const lv=$("bolevel"); if(lv) lv.addEventListener("change",()=>{ BEDOPT.bedLevel=lv.checked; });
  const fl=$("boflow"); if(fl) fl.addEventListener("change",()=>{ BEDOPT.flowCal=fl.checked; });
}

// ---- Home and move (2.50) -----------------------------------------------------
// A MOVE button on an idle printer's card opens a panel: home buttons, a step
// size, and one button per direction. The server decides what is allowed (it
// asks the printer before every move); this panel only draws its answer, so a
// printer that starts printing greys the buttons on the next look. Clicks are
// handled by one listener on the document because the panel is redrawn whole.
const MOVEOPEN=new Set(), MOVEDATA={}, MOVESTEP={}, MOVEBUSY=new Map();
const MOVE_STEPS=[0.1,1,10,50];
function moveBtnHtml(p, busy){
  if(!p.online || busy || p.klippy || !controlsOn()) return "";
  return `<button class="statsbtn movebtn${MOVEOPEN.has(p.id)?' on':''}" data-movebtn="${p.id}" title="Home, move and calibrate">MOVE</button>`;
}
function movePanelHtml(id){
  const d=MOVEDATA[id], step=MOVESTEP[id]||10, act=MOVEBUSY.get(id);
  if(!d) return `<div class="movepanel" id="movepanel-${id}"><span class="jcap">Asking the printer…</span></div>`;
  if(d.error) return `<div class="movepanel" id="movepanel-${id}"><span class="jcap">${esc(d.error)}</span></div>`;
  const homed=String(d.homed||"");
  const off=(act||!d.canMove)?" disabled":"";
  const hb=(ax,label)=>`<button class="btn ghost mvb${act==="home:"+ax?" busy":""}" data-home="${id}" data-axes="${ax}"${off}>${label}</button>`;
  const jb=(ax,sign,label)=>{
    const ok=homed.includes(ax);
    return `<button class="btn ghost mvb${act==="jog:"+ax+sign?" busy":""}" data-jog="${id}" data-axis="${ax}" data-sign="${sign}"${(act||!d.canMove||!ok)?" disabled":""}${ok?"":` title="Home ${ax.toUpperCase()} first"`}>${label}</button>`;
  };
  const pos=["x","y","z"].map((a,i)=>{
    const ok=homed.includes(a) && d.pos;
    return `<span class="mvax${ok?"":" unh"}">${a.toUpperCase()} <b>${ok?d.pos[i].toFixed(1):"not homed"}</b></span>`;
  }).join("");
  return `<div class="movepanel" id="movepanel-${id}">`+
    `<div class="mvpos">${pos}</div>`+
    (d.canMove?"":`<div class="jcap">Can't move it while ${esc(d.why)}.</div>`)+
    `<div class="mvrow"><span class="sname">Home</span>${hb("all","All")}${hb("x","X")}${hb("y","Y")}${hb("z","Z")}</div>`+
    `<div class="mvrow"><span class="sname">Step</span>${MOVE_STEPS.map(s=>`<button class="btn ghost mvb mvstep${s===step?" sel":""}" data-step="${id}" data-mm="${s}"${act?" disabled":""}>${s}</button>`).join("")}<span class="jcap">mm</span></div>`+
    `<div class="mvrow"><span class="sname">Jog</span>${jb("x","-","X−")}${jb("x","+","X+")}${jb("y","-","Y−")}${jb("y","+","Y+")}${jb("z","-","Z−")}${jb("z","+","Z+")}</div>`+
    `<div class="jcap">Idle printers only · Z+ moves the nozzle and bed apart</div>`+
    calRowHtml(id, d, act)+`</div>`;
}
// ---- Calibrate (2.52) ---------------------------------------------------------
// The same panel runs the printer's own calibration routines. The list comes
// from the server (/api/calibrate) so the page never names a routine the Hub
// cannot run; what is running and how the last one ended ride along with the
// motion answer the panel already polls.
const CALINFO={}, CALSEL={}, CALTEMP={};
function calAgo(ts){ const m=Math.max(0,Math.round((Date.now()-ts)/60000)); return m<1?"just now":m+" min ago"; }
function calRowHtml(id, d, act){
  const info=CALINFO[id];
  if(!info || !info.routines) return "";
  const sel=CALSEL[id]||info.routines[0].id, r=info.routines.find(x=>x.id===sel)||info.routines[0];
  const cal=d.cal||{}, off=(act||!d.canMove||cal.running)?" disabled":"";
  const temp=r.temp?`<input class="caltemp" type="number" inputmode="numeric" min="${r.temp.min}" max="${r.temp.max}" data-caltemp="${id}" value="${esc(CALTEMP[id+":"+r.id]??r.temp.def)}" aria-label="Temperature"${off}><span class="jcap">°C</span>`:"";
  let line=`<div class="jcap">${esc(r.about)}</div>`;
  if(cal.running) line=`<div class="calstate run">Running ${esc(cal.running.label)} · started ${calAgo(cal.running.startedAt)} · it can't be stopped from the Hub</div>`;
  else if(cal.last) line+=`<div class="calstate ${cal.last.ok?"ok":"bad"}">${esc(cal.last.label)} ${cal.last.ok?"finished "+calAgo(cal.last.finishedAt)+(cal.last.note?" · "+esc(cal.last.note):""):"failed: "+esc(cal.last.error||"")}</div>`;
  return `<div class="mvrow calrow"><span class="sname">Tune</span>`+
    `<select data-calsel="${id}" aria-label="Calibration routine"${off}>${info.routines.map(x=>`<option value="${x.id}"${x.id===r.id?" selected":""}>${esc(x.label)}</option>`).join("")}</select>`+
    temp+`<button class="btn ghost mvb calrun" data-calrun="${id}"${off}>Run</button></div>`+line;
}
async function fetchCalInfo(id){
  try{ const r=await fetch("/api/calibrate?printer="+id); const d=await r.json(); if(r.ok && d.routines){ CALINFO[id]=d; paintMove(id); } }catch(e){}
}
async function calRun(id){
  const info=CALINFO[id]; if(!info) return;
  const r=info.routines.find(x=>x.id===(CALSEL[id]||info.routines[0].id)); if(!r) return;
  const pp=(FLEET||[]).find(x=>x.id===id), name=pp?pp.name:"this printer";
  const say=(cls,txt)=>{ const st=$("pst-"+id); if(st){ st.className="pstatus "+cls; st.textContent=txt; } };
  const body={printer:id, routine:r.id, confirm:true};
  if(r.temp){
    const t=parseInt(CALTEMP[id+":"+r.id]??r.temp.def,10);
    if(!Number.isInteger(t)||t<r.temp.min||t>r.temp.max){ say("err", r.label+" takes "+r.temp.min+" to "+r.temp.max+"°"); return; }
    body.temp=t;
  }
  if(!confirm("Run "+r.label+" on "+name+"?\n\n"+r.about+".\n"+(r.bed?"The bed must be clear. ":"")+"The printer can't be used until it finishes, and it can't be stopped from the Hub.")) return;
  say("work","Starting "+r.label+"…");
  try{
    const x=await fetch("/api/calibrate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const raw=await x.text(); let d; try{ d=JSON.parse(raw); }catch{ d={error:"HTTP "+x.status}; }
    if(!x.ok||d.error) throw new Error(d.error||("HTTP "+x.status));
    say("ok", r.label+" is running");
  }catch(e){ say("err", e.message); }
  fetchMotion(id);
}
document.addEventListener("change", e=>{
  const t=e.target; if(!t || !t.dataset) return;
  if(t.dataset.calsel!==undefined){ const id=parseInt(t.dataset.calsel,10); CALSEL[id]=t.value; paintMove(id); }
  else if(t.dataset.caltemp!==undefined){ const id=parseInt(t.dataset.caltemp,10); const info=CALINFO[id]; const sel=CALSEL[id]||(info&&info.routines[0].id); CALTEMP[id+":"+sel]=t.value; }
});
function paintMove(id){ const el=document.getElementById("movepanel-"+id); if(el) el.outerHTML=movePanelHtml(id); }
async function fetchMotion(id){
  try{
    const r=await fetch("/api/motion?printer="+id);
    const d=await r.json().catch(()=>({error:"HTTP "+r.status}));
    MOVEDATA[id]=(!r.ok||d.error)?{error:d.error||("HTTP "+r.status)}:d;
  }catch(e){ MOVEDATA[id]={error:String(e.message||e)}; }
  paintMove(id);
}
async function moveSend(id, tag, url, body, working, done){
  if(MOVEBUSY.has(id)) return;
  const say=(cls,txt)=>{ const st=$("pst-"+id); if(st){ st.className="pstatus "+cls; st.textContent=txt; } };
  MOVEBUSY.set(id, tag); paintMove(id); say("work", working);
  try{
    const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    const raw=await r.text(); let d;
    try{ d=JSON.parse(raw); }catch{ d={ error:"HTTP "+r.status }; }
    if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    if(d.pos) MOVEDATA[id]=d;
    MOVEBUSY.delete(id); paintMove(id); say("ok", d.pending?d.note:done);
    if(d.pending||!d.pos) fetchMotion(id);
  }catch(e){
    MOVEBUSY.delete(id); say("err", e.message); fetchMotion(id);
  }
}
function moveHome(id, axes){
  const pp=(FLEET||[]).find(x=>x.id===id), name=pp?pp.name:"this printer";
  const z=axes==="all"||axes==="z";
  if(z && !confirm("Home "+(axes==="all"?"all axes":"Z")+" on "+name+"?\n\nHoming Z brings the nozzle to the bed. Only continue if the bed is clear.")) return;
  moveSend(id, "home:"+axes, "/api/motion/home", {printer:id, axes, confirm:z}, "Homing "+(axes==="all"?"all axes":axes.toUpperCase())+"…", "Homed "+(axes==="all"?"all axes":axes.toUpperCase()));
}
function moveJog(id, axis, sign){
  const dist=(sign==="-"?-1:1)*(MOVESTEP[id]||10);
  moveSend(id, "jog:"+axis+sign, "/api/motion/jog", {printer:id, axis, dist}, "Moving "+axis.toUpperCase()+" "+(dist>0?"+":"")+dist+" mm…", "Moved "+axis.toUpperCase()+" "+(dist>0?"+":"")+dist+" mm");
}
document.addEventListener("click", e=>{
  const b=e.target.closest && e.target.closest("button[data-movebtn],button[data-home],button[data-jog],button[data-step],button[data-calrun]");
  if(!b || b.disabled) return;
  if(b.dataset.movebtn!==undefined){
    const id=parseInt(b.dataset.movebtn,10);
    if(MOVEOPEN.has(id)) MOVEOPEN.delete(id); else { MOVEOPEN.add(id); fetchMotion(id); fetchCalInfo(id); }
    renderFleet();
  } else if(b.dataset.home!==undefined) moveHome(parseInt(b.dataset.home,10), b.dataset.axes);
  else if(b.dataset.jog!==undefined) moveJog(parseInt(b.dataset.jog,10), b.dataset.axis, b.dataset.sign);
  else if(b.dataset.calrun!==undefined) calRun(parseInt(b.dataset.calrun,10));
  else if(b.dataset.step!==undefined){ const id=parseInt(b.dataset.step,10); MOVESTEP[id]=parseFloat(b.dataset.mm); paintMove(id); }
});
// An open panel follows the printer (someone may be at the touchscreen too).
setInterval(()=>{ if(document.hidden) return; MOVEOPEN.forEach(id=>{ const el=document.getElementById("movepanel-"+id); if(!MOVEBUSY.has(id) && el && !el.contains(document.activeElement)) fetchMotion(id); }); }, 3000);

async function setBed(printer, off){
  const inp=$("bedin-"+printer);
  const temp=off?0:parseInt((inp&&inp.value)||"",10);
  const st=$("pst-"+printer);
  if(!off && !Number.isFinite(temp)){ if(st){ st.className="pstatus err"; st.textContent="Enter a bed temp first"; } return; }
  if(st){ st.className="pstatus work"; st.textContent=off?"Turning bed off…":("Setting bed to "+temp+"°…"); }
  try{
    const r=await fetch("/api/bedtemp",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({printer,temp})});
    const d=await r.json(); if(!r.ok||d.error) throw new Error(d.error||("HTTP "+r.status));
    if(st){ st.className="pstatus ok"; st.textContent=off?"Bed off":("Bed set to "+d.target+"°"); }
    loadFleet();
  }catch(e){ if(st){ st.className="pstatus err"; st.textContent=e.message; } }
}

// ---- network inventory (load on first expand) ----
let invLoaded=false;
document.querySelectorAll("details.diag").forEach(d=>{
  if(d.querySelector("#invwrap")) d.addEventListener("toggle",()=>{ if(d.open && !invLoaded){ invLoaded=true; loadInventory(); } });
});

// ---- farm stats (refresh on every expand) ----
// Lifetime totals live in each printer's own Moonraker job history — the Hub
// aggregates them on demand. Filament figures are LENGTH (Moonraker tracks
// extruded mm), shown as m/km, never grams.
function fmtHrs(s){ return (s/3600).toFixed(1)+" h"; }
function fmtKm(mm){ return mm>=1e6 ? (mm/1e6).toFixed(2)+" km" : Math.round(mm/1000)+" m"; }
$("farmdiag").addEventListener("toggle", async function(){
  if(!this.open) return;
  const pre=$("farmpre"); pre.textContent="Loading…";
  try{
    const [s,h]=await Promise.all([
      fetch("/api/farm/stats").then(r=>r.json()),
      fetch("/api/farm/history?limit=8").then(r=>r.json())
    ]);
    const lines=[];
    lines.push(`FLEET  ·  ${s.fleet.online}/${s.fleet.total} online  ·  ${s.fleet.jobs} jobs  ·  ${fmtHrs(s.fleet.printTime)} printed  ·  ${fmtKm(s.fleet.filamentMm)} filament  ·  longest ${fmtHrs(s.fleet.longestJob)}`);
    lines.push("");
    s.printers.forEach(p=>{
      lines.push(p.online
        ? `${p.name.padEnd(14)} ${String(p.jobs).padStart(4)} jobs  ${fmtHrs(p.printTime).padStart(9)}  ${fmtKm(p.filamentMm).padStart(8)}`
        : `${p.name.padEnd(14)} offline`);
    });
    lines.push(""); lines.push("RECENT JOBS");
    h.forEach(j=>{
      const d=new Date(j.start*1000);
      lines.push(`${d.toLocaleDateString()} ${d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}  ${j.printer.padEnd(12)} ${j.status.padEnd(11)} ${fmtHrs(j.duration).padStart(7)}  ${j.filename}`);
    });
    pre.textContent=lines.join("\n");
  }catch(e){ pre.textContent="Failed: "+e.message; }
});
async function loadInventory(){
  const wrap=$("invwrap"); wrap.textContent="Loading…";
  try{
    const rows=await (await fetch("/api/inventory")).json();
    let html='<table style="width:100%;border-collapse:collapse;font-family:var(--mono);font-size:11.5px">'+
      '<tr style="color:var(--ink-faint);text-align:left"><th style="padding:5px 8px">Printer</th><th style="padding:5px 8px">IP</th><th style="padding:5px 8px">MAC (for reservation)</th><th style="padding:5px 8px">Serial</th></tr>';
    rows.forEach(r=>{
      if(!r.online){ html+=`<tr><td style="padding:5px 8px">${esc(r.name)}</td><td colspan="3" style="padding:5px 8px;color:var(--bad)">offline — ${esc(r.error||"")}</td></tr>`; return; }
      html+=`<tr style="border-top:1px solid var(--line-soft)"><td style="padding:5px 8px;color:var(--ink)">${esc(r.name)}${r.device_name&&r.device_name!==r.name?` <span style="color:var(--ink-faint)">(${esc(r.device_name)})</span>`:""}</td>`+
            `<td style="padding:5px 8px">${esc(r.ip||"—")}</td>`+
            `<td style="padding:5px 8px;color:var(--signal)">${esc(r.mac||"—")}</td>`+
            `<td style="padding:5px 8px;color:var(--ink-faint)">${esc(r.serial||"—")}</td></tr>`;
    });
    html+='</table><p style="margin-top:10px;color:var(--ink-faint);font-size:11.5px;line-height:1.5">In your router, bind each MAC to its IP (DHCP reservation) so addresses stop changing. The OS hostname is shared (<code>lava</code>), so for names use router DNS / hosts entries pointing at these IPs — not mDNS.</p>';
    wrap.innerHTML=html;
  }catch(e){ wrap.textContent="Could not load inventory: "+e.message; }
}

// ---- settings / discovery / tip ----
$("gear").addEventListener("click",()=>{ $("setup").classList.toggle("show"); refreshAuthLine(); refreshTunnelLine(); const cb=$("camAuto"); if(cb) cb.checked=(CAMMODE==="auto"); });
$("camAuto").addEventListener("change",e=>setCamMode(e.target.checked?"auto":"demand"));
$("manageAuth").addEventListener("click",()=>{ location.href="/auth.html"; });
async function refreshAuthLine(){
  try{
    const a = await (await fetch("/api/auth/status")).json();
    $("authHint").textContent =
      a.mode === "password" ? "password-protected · sessions last 30 days" :
      a.mode === "proxy"    ? "proxy mode — gate off, your reverse proxy handles auth" :
      a.mode === "forward"  ? "forward-auth — identity comes from your proxy" :
                              "open — anyone who can reach this Hub can use it";
    // H24: the trusted-proxy list is editable here; "sign out everywhere"
    // only means something when the Hub itself holds the sessions.
    if (Array.isArray(a.trusted_proxies) && document.activeElement !== $("authProxies")) $("authProxies").value = a.trusted_proxies.join(", ");
    $("authSignoutAll").disabled = a.mode !== "password";
    $("authSignoutAll").title = a.mode === "password" ? "Retire every session on every device, this one included" : "Only in password mode - the Hub holds no sessions in " + a.mode + " mode";
  }catch{ $("authHint").textContent = ""; }
}
// H24 (2.45): trusted proxies, saved through the setup route without a mode
// so nothing else about access changes.
$("authProxiesSave").addEventListener("click", async ()=>{
  const st = $("authMsg");
  const list = $("authProxies").value.split(/[,\s]+/).map(x=>x.trim()).filter(Boolean);
  st.className="pstatus"; st.textContent="Saving…";
  try{
    const r = await fetch("/api/auth/setup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ trusted_proxies: list })});
    const j = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error || ("HTTP "+r.status));
    st.className="pstatus ok"; st.textContent = list.length ? "Saved - " + list.length + " trusted" : "Saved - loopback only";
  }catch(e){ st.className="pstatus err"; st.textContent = e.message; }
});
// H24: every session on every device, this one included - so the page lands
// on the sign-in form right after. A confirm first: there is no undo.
$("authSignoutAll").addEventListener("click", async ()=>{
  if(!confirm("Sign out everywhere?\nEvery device signed in to this Hub, including this one, will have to enter the password again.")) return;
  const st = $("authMsg");
  st.className="pstatus"; st.textContent="Signing out…";
  try{
    const r = await fetch("/api/auth/signout-everywhere",{method:"POST"});
    const j = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error || ("HTTP "+r.status));
    location.replace("/auth.html");
  }catch(e){ st.className="pstatus err"; st.textContent = e.message; }
});
// ---- remote access (Cloudflare tunnel) ----
let tunTimer = null, tunState = null;
async function refreshTunnelLine(){
  try{
    const t = await (await fetch("/api/tunnel/status")).json();
    tunState = t;
    $("tunMode").value = t.mode;
    $("tunAuto").checked = t.autostart;
    $("tunTokenRow").style.display = t.mode === "token" ? "" : "none";
    if (t.tokenSet && !$("tunToken").value) $("tunToken").placeholder = "token saved — paste to replace";
    if (t.hostname && !$("tunHost").value) $("tunHost").value = t.hostname;

    const running = t.state === "running" || t.state === "starting";
    $("tunGo").textContent = !t.binary.present ? "Download cloudflared (~40 MB)"
                            : running ? "Stop tunnel" : "Start tunnel";
    $("tunUrlRow").style.display = (running && t.url) ? "" : "none";
    if (t.url) $("tunUrl").textContent = t.url;

    $("tunHint").textContent =
      t.state === "running"  ? "connected — Hub is reachable over HTTPS" :
      t.state === "starting" ? "starting…" :
      t.state === "error"    ? "error — see below" :
      !t.binary.present      ? "cloudflared not installed yet" :
                               "off — LAN only";
    $("tunMsg").textContent =
      t.error ? t.error :
      (t.authMode !== "password" && !running)
        ? "Requires the Hub password gate — set one under Manage access first."
        : "";
    // poll while the tunnel is settling
    if (running && t.state !== "running") { clearTimeout(tunTimer); tunTimer = setTimeout(refreshTunnelLine, 2000); }
  }catch{ $("tunHint").textContent = ""; }
}
async function tunSaveConfig(){
  const body = { mode: $("tunMode").value, autostart: $("tunAuto").checked,
                 hostname: $("tunHost").value };
  if ($("tunToken").value) body.token = $("tunToken").value;
  await fetch("/api/tunnel/config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
}
$("tunMode").addEventListener("change",()=>{ tunSaveConfig().then(refreshTunnelLine); });
$("tunAuto").addEventListener("change",()=>{ tunSaveConfig(); });
$("tunToken").addEventListener("change",()=>{ tunSaveConfig(); });
$("tunHost").addEventListener("change",()=>{ tunSaveConfig(); });
$("tunCopy").addEventListener("click",()=>{ navigator.clipboard.writeText($("tunUrl").textContent).catch(()=>{}); });
$("tunGo").addEventListener("click", async ()=>{
  if (!tunState) return;
  $("tunGo").disabled = true;
  try{
    if (!tunState.binary.present){
      $("tunMsg").textContent = "Downloading cloudflared from Cloudflare's GitHub releases…";
      const r = await (await fetch("/api/tunnel/download",{method:"POST"})).json();
      $("tunMsg").textContent = r.ok ? "Downloaded cloudflared v"+r.version : (r.error||"Download failed");
    } else if (tunState.state === "running" || tunState.state === "starting"){
      await fetch("/api/tunnel/stop",{method:"POST"});
    } else {
      await tunSaveConfig();
      const r = await (await fetch("/api/tunnel/start",{method:"POST"})).json();
      if (r.error) $("tunMsg").textContent = r.error;
    }
  }catch(e){ $("tunMsg").textContent = e.message; }
  $("tunGo").disabled = false;
  setTimeout(refreshTunnelLine, 800);
});

$("addPrinter").addEventListener("click",()=>addPrinterRow("",""));
$("discover").addEventListener("click",runDiscover);
$("saveCfg").addEventListener("click",saveConfig);

async function loadConfigUI(){
  try{
    const c=await (await fetch("/api/config")).json();
    $("setFolder").value=c.gcodeFolder||"";
    (function(){
      const LBL={power:"Smart plugs",camera:"Chamber cameras",spools:"Spools & RFID",match:"Spool Match",mixer:"FS Mixer","types-beta":"Printer types (beta)",dispatch:"Dispatch scheduler",slicing:"In-app slicing",resources:"Resource Monitor",updates:"Update notices",klipper:"Printer pages via Hub",spoolman:"Spoolman import",notify:"Phone notifications",advisor:"AI pre-flight",models:"Models (3MF library)",margin:"Worth printing",logbook:"Logbook",timelapse:"Timelapses",controls:"Light & machine controls"};
      const cfgF=c.featuresConfig||c.features||{}, liveF=c.features||{};
      const box=$("setFeatures");
      box.innerHTML=Object.keys(cfgF).map(k=>
        `<label style="display:flex;align-items:center;gap:6px;font-size:13px;border:1px solid #333;border-radius:7px;padding:6px 10px"><input type="checkbox" data-feat="${k}" ${cfgF[k]!==false?"checked":""}> ${LBL[k]||k}</label>`).join("");
      $("setFeaturesNote").style.display = Object.keys(cfgF).some(k=>(cfgF[k]!==false)!==(liveF[k]!==false)) ? "" : "none";
      // v2.21: slicing ships unfinished (see MODULE_DEFAULTS — off since 2.12
      // because the CLI path has never passed a live hardware gate). Someone
      // exploring Settings deserves to hear that BEFORE the box is ticked and
      // saved, not after a broken tab appears. confirm(), not alert(): the
      // person chooses, and Cancel puts the box back the way it was.
      const sl=box.querySelector('[data-feat="slicing"]');
      if(sl) sl.addEventListener("change",()=>{
        if(!sl.checked) return;
        const goAhead=confirm("In-app slicing is not yet ready for use.\n\nIf you are interested in developing it, please feel free to fork the project at:\nhttps://github.com/dlgambill/u1hub\n\nEnable it anyway?");
        if(!goAhead) sl.checked=false;
      });
    })();
    loadAffiliateUI();
    if(Array.isArray(c.types)&&c.types.length) TYPES=c.types;
    renderTypeRows();
    $("setPrinters").innerHTML="";
    (c.printers||[]).forEach(p=>addPrinterRow(p.name,p.url,p.plug,p.type,p.id));
    if(!c.configured){ $("setup").classList.add("show"); $("setupmsg").textContent="welcome — add your printers to begin"; if(!$("setPrinters").children.length) addPrinterRow("",""); }
  }catch(e){}
}
// v2.21: the affiliate switch in Settings. State lives in the resources module
// (/api/resources/affiliate); this is a second door to the same switch, so the
// Resources-tab disclosure and this checkbox can never disagree. Applies on
// change — a support choice should not be hostage to the Save button, and the
// setting is not part of the config blob anyway.
async function loadAffiliateUI(){
  const wrap=$("setAffiliate"); if(!wrap) return;
  try{
    const r=await fetch("/api/resources/affiliate");
    if(!r.ok){ wrap.style.display="none"; return; }   // resources module off
    const a=(await r.json()).affiliate||{};
    wrap.style.display="";
    const cb=$("setAffOn");
    cb.checked=a.enabled!==false;
    if(!cb.dataset.wired){
      cb.dataset.wired="1";
      cb.addEventListener("change",async()=>{
        const st=$("setAffStatus"); st.className="pstatus work"; st.textContent="Saving…"; cb.disabled=true;
        try{
          const rr=await fetch("/api/resources/affiliate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({enabled:cb.checked})});
          if(!rr.ok) throw new Error((await rr.json()).error||("HTTP "+rr.status));
          st.className="pstatus ok"; st.textContent=cb.checked?"Thank you! Affiliate links are on.":"Affiliate links are off.";
        }catch(e){ st.className="pstatus err"; st.textContent="Could not save: "+e.message; cb.checked=!cb.checked; }
        cb.disabled=false;
      });
    }
  }catch(e){ wrap.style.display="none"; }
}
// ---- Printer-type management (Settings) -------------------------------------
// Two deliberately separate actions: "Add printer type" names a fleet class
// (Hub makes the slug + folder + accent + tab, once per type); "Add printer"
// puts a physical machine INTO a type. Type edits apply immediately via
// /api/types — they're structural, not part of the Save button's config blob.
function renderTypeRows(){
  const wrap=$("setTypes"); wrap.innerHTML="";
  TYPES.forEach(t=>{
    const row=document.createElement("div");
    row.innerHTML=`<div class="typerow">
      <input type="color" class="taccent" value="${esc(t.accent||"#FFB200")}" title="Accent color for ${esc(t.label)}">
      <input class="field tname" value="${esc(t.label)}" ${t.builtin?'title="Display label — the U1 type itself is built in"':""}>
      <span class="tslug">${t.builtin?"built-in · flat base folder":"folder: "+esc(t.slug)+"/"}</span>
      ${t.builtin?"":'<button class="rm" title="Delete type (gcode files are preserved)">×</button>'}
    </div>`+(t.warning?`<div class="typewarnline">⚠ ${esc(t.warning)}</div>`:"");
    const acc=row.querySelector(".taccent"), nm=row.querySelector(".tname");
    acc.addEventListener("change",async ()=>{ try{ await post("/api/types/update",{slug:t.slug,accent:acc.value}); await loadTypes(); }catch(e){ alert(e.message); } });
    nm.addEventListener("change",async ()=>{ try{ await post("/api/types/update",{slug:t.slug,label:nm.value}); await loadTypes(); refreshPrinterTypeSelects(); }catch(e){ alert(e.message); } });
    const rm=row.querySelector(".rm");
    if(rm) rm.addEventListener("click",async ()=>{
      if(!confirm('Delete printer type "'+t.label+'"?\nIts folder and gcode files stay on disk — only the Hub binding is removed.')) return;
      try{ await post("/api/types/delete",{slug:t.slug}); await loadTypes(); renderTypeRows(); refreshPrinterTypeSelects(); loadFiles(); }
      catch(e){ alert(e.message); }
    });
    wrap.appendChild(row);
  });
}
$("addType").addEventListener("click",async ()=>{
  const nm=$("newTypeName").value.trim(), st=$("typeStatus");
  if(!nm){ st.className="pstatus err"; st.textContent="Give the type a name first"; return; }
  st.className="pstatus work"; st.textContent="Creating…";
  try{
    await post("/api/types",{label:nm});
    st.className="pstatus ok"; st.textContent="Added — its folder and tab are ready";
    $("newTypeName").value="";
    await loadTypes(); renderTypeRows(); refreshPrinterTypeSelects();
  }catch(e){ st.className="pstatus err"; st.textContent=e.message; }
});
function typeSelectHtml(sel){
  return `<select class="field ptype" style="flex:none;width:150px" title="Printer type">`+
    TYPES.map(t=>`<option value="${esc(t.slug)}"${t.slug===(sel||"u1")?" selected":""}>${esc(t.label)}</option>`).join("")+`</select>`;
}
function refreshPrinterTypeSelects(){
  [...$("setPrinters").querySelectorAll(".ptype")].forEach(sel=>{
    const cur=sel.value;
    sel.innerHTML=TYPES.map(t=>`<option value="${esc(t.slug)}"${t.slug===cur?" selected":""}>${esc(t.label)}</option>`).join("");
    if(!TYPES.find(t=>t.slug===sel.value)) sel.value="u1";
  });
}
function addPrinterRow(name,url,plug,ptype,pid){
  const t = (plug && plug.type) || "";
  const ip  = esc((plug && plug.ip)  || "");
  const on  = esc((plug && plug.on)  || "");
  const off = esc((plug && plug.off) || "");
  const block=document.createElement("div"); block.className="pblock";
  if(pid) block.dataset.pid=pid;   // H2: the stable id rides along so a reorder or rename keeps it
  block.innerHTML=
    `<div class="prow">`+
      `<input class="field pname" placeholder="U1" value="${esc(name||"")}">`+
      typeSelectHtml(ptype)+
      `<input class="field purl" placeholder="http://192.168.1.50 (U1) or http://192.168.1.60:7125 (stock Moonraker)" value="${esc(url||"")}">`+
      `<button class="rm" title="Remove">×</button>`+
    `</div>`+
    `<div class="plugrow">`+
      `<span class="pluglab">Smart plug</span>`+
      `<select class="field plugtype">`+
        `<option value=""${t===""?" selected":""}>None</option>`+
        `<option value="shelly"${t==="shelly"?" selected":""}>Shelly (live watts)</option>`+
        `<option value="url"${t==="url"?" selected":""}>Generic on/off URL</option>`+
      `</select>`+
      `<input class="field plugip" placeholder="plug IP, e.g. 192.168.1.60" value="${ip}">`+
      `<input class="field plugon" placeholder="ON url" value="${on}">`+
      `<input class="field plugoff" placeholder="OFF url" value="${off}">`+
      `<span class="plughint"></span>`+
    `</div>`;
  const sel=block.querySelector(".plugtype");
  const elIp=block.querySelector(".plugip"), elOn=block.querySelector(".plugon"),
        elOff=block.querySelector(".plugoff"), hint=block.querySelector(".plughint");
  const sync=()=>{
    const v=sel.value;
    elIp.style.display  = v==="shelly" ? "" : "none";
    elOn.style.display  = v==="url" ? "" : "none";
    elOff.style.display = v==="url" ? "" : "none";
    hint.textContent = v==="shelly" ? "Off is blocked while this printer is printing."
                     : v==="url"    ? "Any local HTTP switch (Tasmota, ESPHome, Home Assistant, DIY). Off is blocked mid-print."
                     : "";
  };
  sel.addEventListener("change",sync); sync();
  block.querySelector(".rm").addEventListener("click",()=>block.remove());
  $("setPrinters").appendChild(block);
}
function gatherPrinters(){
  return [...$("setPrinters").querySelectorAll(".pblock")].map(b=>{
    const rec={ name:b.querySelector(".pname").value.trim(), url:b.querySelector(".purl").value.trim(),
                type:(b.querySelector(".ptype")||{}).value||"u1" };
    if(b.dataset.pid) rec.id=b.dataset.pid;
    const t=b.querySelector(".plugtype").value;
    if(t==="shelly"){
      const ip=b.querySelector(".plugip").value.trim();
      rec.plug = ip ? {type:"shelly", ip} : null;
    } else if(t==="url"){
      const on=b.querySelector(".plugon").value.trim(), off=b.querySelector(".plugoff").value.trim();
      rec.plug = (on&&off) ? {type:"url", on, off} : null;
    } else {
      rec.plug = null; // explicit "None" → clear any existing plug
    }
    return rec;
  }).filter(p=>p.url);
}
async function runDiscover(){
  const w=$("discwrap"); w.innerHTML='<div class="discrow"><span class="di">Scanning the network… (~10s)</span></div>';
  try{
    const d=await (await fetch("/api/discover")).json();
    if(!d.found.length){ w.innerHTML='<div class="discrow"><span class="di">No printers found on '+esc((d.subnets||[]).join(", "))+'. Add manually instead.</span></div>'; return; }
    const have=new Set(gatherPrinters().map(p=>p.url.replace(/\/+$/,"")));
    w.innerHTML="";
    d.found.forEach(f=>{
      const already=have.has(f.url.replace(/\/+$/,"")) || !!f.configured;
      const row=document.createElement("div"); row.className="discrow";
      row.innerHTML=`<span class="di"><b>${esc(f.device_name||f.machine_type||"Printer")}</b> · ${esc(f.ip)}${f.mac?" · "+esc(f.mac):""}</span>`+
        `<button class="btn ghost" ${already?"disabled":""}>${already?(f.configured?"Added — "+esc(f.configured):"Added"):"Add"}</button>`;
      const btn=row.querySelector("button");
      if(!already) btn.addEventListener("click",()=>{ addPrinterRow(f.device_name||"U1", f.url); btn.disabled=true; btn.textContent="Added"; });
      w.appendChild(row);
    });
  }catch(e){
    const msg=/Unexpected token|not valid JSON|DOCTYPE/i.test(e.message)
      ? "This needs the updated server.js — replace it and restart the hub." : e.message;
    w.innerHTML='<div class="discrow"><span class="di" style="color:var(--bad)">Scan failed: '+esc(msg)+'</span></div>';
  }
}
async function saveConfig(){
  const s=$("cfgStatus"); s.className="pstatus work"; s.textContent="Saving…";
  const feats={}; document.querySelectorAll("#setFeatures [data-feat]").forEach(cb=>feats[cb.dataset.feat]=cb.checked);
  const body={ gcodeFolder:$("setFolder").value.trim(), features:feats, printers:gatherPrinters() };
  try{
    const c=await (await fetch("/api/config",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})).json();
    if(c.error) throw new Error(c.error);
    s.className="pstatus ok"; s.textContent="Saved";
    $("setupmsg").textContent="";
    loadFiles(); loadFleet();
  }catch(e){ s.className="pstatus err"; s.textContent=e.message; }
}


// ---- v2.42: Print on best printer ------------------------------------------
// Announce, then send: the choice shows with a 5-second Cancel before anything
// is uploaded, because a wrong guess costs a plate. The pick is re-run on fresh
// fleet data at send time, so a printer that started something else in those
// seconds is never used.
let AUTOPICK=null;   // { timer, file }
function autoPickSay(cls, html){ const st=$("autopickst"); if(st){ st.className="pstatus "+cls; st.innerHTML=html; } }
function autoPickCancel(msg){
  if(AUTOPICK){ clearInterval(AUTOPICK.timer); AUTOPICK=null; }
  autoPickSay("", msg||"");
}
function autoPickFleet(){ return (FLEET||[]).filter(p=>(p.ptype||"u1")===activeType().slug); }
function autoPickStart(){
  if(!SELECTED) return;
  if(AUTOPICK){ autoPickCancel("Cancelled - nothing was sent."); return; }
  const pick=pickBestPrinter(neededColors(), autoPickFleet());
  if(pick.printer==null){ autoPickRefused(pick); return; }
  autoPickCountdown(pick, false);
}
// The refusal, and - when the closest printer only misses a color or two -
// a "Send to U4 anyway" that says what each stand-in head holds.
function autoPickRefused(pick){
  const c=pick.closest;
  if(!c || !c.sendable){ autoPickSay("err", esc(pick.reason)); return; }
  const subs=c.subs.map(x=>'<span style="white-space:nowrap"><i style="display:inline-block;width:10px;height:10px;border-radius:2px;vertical-align:-1px;background:'+esc(x.hex)+'"></i> '+esc(x.hex)+
    " → T"+(x.head+1)+' <i style="display:inline-block;width:10px;height:10px;border-radius:2px;vertical-align:-1px;background:'+esc(x.headHex)+'"></i> '+esc(x.headHex)+
    (x.matWarn?' <b style="color:var(--bad)">('+esc(x.matWarn)+")</b>":"")+"</span>").join(", ");
  autoPickSay("err", esc(pick.reason)+"<br>On "+esc(c.name)+" that would print "+subs+". "+
    '<button class="btn ghost" id="autopickforce" style="font-size:12px;padding:3px 10px">Send to '+esc(c.name)+" anyway</button>");
  const b=$("autopickforce");
  if(b) b.onclick=()=>autoPickCountdown({ printer:c.printer, name:c.name, map:c.map, note:subs }, true);
}
// Announce, count down against the clock, re-check on fresh fleet data, send.
// anyway=true: the printer was chosen by the owner, so the re-check asks only
// that it is still idle and still loaded the same way (its mapping unchanged).
function autoPickCountdown(pick, anyway){
  const file=SELECTED;
  // Counted against the clock, not by ticks: on a busy page (live fleet
  // renders) a 1 s interval can fire every 2 s, and "5s" must mean 5 s.
  const deadline=Date.now()+5000;
  let left=5;
  const show=()=>autoPickSay("work", "Sending to <b>"+esc(pick.name)+"</b> in "+left+"s"+(anyway?", printing "+pick.note+". ":", every color already loaded. ")+
    '<button class="btn ghost" id="autopickx" style="font-size:12px;padding:3px 10px">Cancel</button>');
  show();
  const wireX=()=>{ const x=$("autopickx"); if(x) x.onclick=()=>autoPickCancel("Cancelled - nothing was sent."); };
  wireX();
  AUTOPICK={ file, timer:setInterval(async ()=>{
    if(SELECTED!==file){ autoPickCancel("Cancelled - a different file was selected."); return; }
    const now=Math.ceil((deadline-Date.now())/1000);
    if(now>0){ if(now!==left){ left=now; show(); wireX(); } return; }
    clearInterval(AUTOPICK.timer); AUTOPICK=null;
    autoPickSay("work", "Checking "+esc(pick.name)+" is still free…");
    try{ await loadFleet(); }catch(e){}
    let target=null;
    if(anyway){
      const fresh=autoPickFleet().find(p=>p.id===pick.printer);
      const idle=fresh && fresh.online && !fresh.maintenance && !["printing","paused","error"].includes(fresh.state);
      const map=idle ? defaultMapping(neededColors(), fresh.heads||[]) : null;
      if(!idle) { autoPickSay("err", esc(pick.name)+" is no longer idle. Nothing was sent."); return; }
      if(JSON.stringify(map)!==JSON.stringify(pick.map)){ autoPickSay("err", esc(pick.name)+"'s rolls changed while counting down - press Print on best printer again to see the new match. Nothing was sent."); return; }
      target={ printer:pick.printer, name:pick.name, map };
    } else {
      const again=pickBestPrinter(neededColors(), autoPickFleet());
      if(again.printer!==pick.printer){
        autoPickSay("err", esc(pick.name)+" is no longer a match"+(again.printer!=null?" - press again to send to "+esc(again.name):" - "+esc(again.reason))+". Nothing was sent.");
        return;
      }
      target=again;
    }
    Object.entries(target.map).forEach(([pi,hi])=>{ MAPSEL[target.printer+":"+pi]=String(hi); });
    autoPickSay("ok", "Sent to <b>"+esc(target.name)+"</b> - progress is on its card.");
    pushTo(target.printer, true, false, target.map);
  }, 250) };
}
