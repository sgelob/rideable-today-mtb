"use strict";
const CAP = 30, TZ = "Europe/Rome";
const LABEL = {go:"Go", care:"Soft in places", mud:"Muddy, skip it", off:"Stay off", ice:"Frozen firm", snow:"Snow cover"};
let LOC = LOCATIONS[0], ZONES = LOC.zones;

/* ---------- model: pure functions ---------- */
function cls(idx){ return idx < 30 ? "go" : idx < 55 ? "care" : idx < 75 ? "mud" : "off"; }
function meanT(temp, i, n){ let s=0,c=0; for(let k=Math.max(0,i-n+1);k<=i;k++){ if(temp[k]!=null){s+=temp[k];c++;} } return c? s/c : 5; }
function minT(temp, i, n){ let m=99; for(let k=Math.max(0,i-n+1);k<=i;k++){ if(temp[k]!=null && temp[k]<m) m=temp[k]; } return m; }
/* returns per-hour {idx, c} for one zone over the whole series */
function simulate(zone, w){
  const n = w.time.length, out = new Array(n), drain = Math.LN2 / zone.half;
  let W = CAP * 0.5;
  for(let i=0;i<n;i++){
    const rain = w.rain[i] || 0, et = w.et0[i] || 0, t = w.temp[i];
    const frozen = meanT(w.temp, i, 8) <= -1;
    W = Math.min(CAP, W + rain);
    if(!frozen){ W -= W * drain; W -= et * zone.ke * (W / CAP); }
    if(W < 0) W = 0;
    let idx = 100 * W / CAP;
    const thaw = !frozen && minT(w.temp, i, 12) <= -1 && t != null && t >= 1.5 && idx > 25;
    if(thaw) idx = Math.min(100, idx + 12);
    const wetRain = rain >= 0.5, snow = (w.snow[i] || 0) > 0.03; /* snow depth in metres */
    out[i] = {idx, frozen, thaw, snow, c: snow ? "snow" : (frozen && !wetRain) ? "ice" : cls(idx)};
  }
  return out;
}
/* hours from index i until the zone first reads "go", or null */
function hoursToGo(sim, i){ for(let k=i;k<sim.length;k++){ if(sim[k].c==="go"||sim[k].c==="ice") return k-i; } return null; }

/* ---------- time helpers ---------- */
const fmtDay = new Intl.DateTimeFormat("en-GB",{timeZone:TZ,weekday:"short"});
const fmtDayNum = new Intl.DateTimeFormat("en-GB",{timeZone:TZ,day:"numeric"});
const fmtKey = new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"});
const fmtHour = new Intl.DateTimeFormat("en-GB",{timeZone:TZ,hour:"numeric",hour12:false});
const fmtClock = new Intl.DateTimeFormat("en-GB",{timeZone:TZ,weekday:"short",hour:"2-digit",minute:"2-digit"});
const hourOf = s => Number(fmtHour.format(new Date(s*1000)));
function whenText(s, nowS){
  const d = new Date(s*1000), h = hourOf(s);
  const part = h < 6 ? "night" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
  const same = fmtKey.format(d) === fmtKey.format(new Date(nowS*1000));
  return (same ? "this " : fmtDay.format(d) + " ") + part;
}

/* ---------- data ---------- */
async function load(points){
  const url = "https://api.open-meteo.com/v1/forecast?latitude=" + points.map(p=>p.lat).join(",") +
    "&longitude=" + points.map(p=>p.lon).join(",") +
    "&elevation=" + points.map(p=>p.elev).join(",") +
    "&hourly=precipitation,et0_fao_evapotranspiration,temperature_2m,snow_depth" +
    "&past_days=14&forecast_days=4&timeformat=unixtime&timezone=Europe%2FRome";
  const ctl = new AbortController(); const timer = setTimeout(()=>ctl.abort(), 10000);
  try{
    const r = await fetch(url,{signal:ctl.signal});
    if(!r.ok) throw new Error("HTTP " + r.status);
    let j = await r.json(); if(!Array.isArray(j)) j = [j];
    return j.map(x => ({time:x.hourly.time, rain:x.hourly.precipitation, et0:x.hourly.et0_fao_evapotranspiration,
      temp:x.hourly.temperature_2m, snow:x.hourly.snow_depth || []}));
  } finally { clearTimeout(timer); }
}
/* example week, used only when the weather service cannot be reached */
function example(){
  const now = Math.floor(Date.now()/3600000)*3600, start = now - 14*86400, n = 18*24;
  const w = {time:[],rain:[],et0:[],temp:[],snow:[]};
  const events = [[-9,14,22],[-8,2,9],[-3,10,11],[3,8,7]]; /* day offset, start hour, total mm */
  for(let i=0;i<n;i++){
    const s = start + i*3600, h = hourOf(s), day = Math.floor((s-now)/86400);
    let r = 0; for(const [d,h0,mm] of events){ if(day===d && h>=h0 && h<h0+6) r = mm/6; }
    w.time.push(s); w.rain.push(r);
    w.et0.push(h>=9&&h<=15 ? 0.05 : 0);
    w.temp.push(6 + 4*Math.sin((h-9)/24*2*Math.PI) - (day===1||day===2 ? 8 : 0));
    w.snow.push(0);
  }
  return [w, w];
}

/* climbs.json is optional: any failure resolves null and the section stays hidden */
async function loadClimbs(fetchImpl = fetch){
  try{
    const r = await fetchImpl("climbs.json");
    if(!r.ok) return null;
    return await r.json();
  }catch(e){ return null; }
}

/* the "Normally X: reason." line, only when today's verdict differs from the base one */
function climbReasonLine(row){
  if(!row.reason || row.verdict === row.base) return null;
  return "Normally " + VERDICT_LABEL[row.base] + ": " + row.reason + ".";
}

/* "Zone · 1.2 km · avg 7% · steepest 12%", leaving out whatever is missing */
function climbMeta(row){
  return [row.zoneName,
    row.lengthKm == null ? "" : row.lengthKm + " km",
    row.avgPct == null ? "" : "avg " + row.avgPct + "%",
    row.maxPct == null ? "" : "steepest " + row.maxPct + "%"].filter(Boolean).join(" · ");
}

/* the list folds after 15 rows until the reader asks for all of them */
const CLIMB_FOLD = 15;
function climbFold(total, open){
  if(open || total <= CLIMB_FOLD) return {shown: total, more: null};
  return {shown: CLIMB_FOLD, more: "Show all " + total + " climbs"};
}

/* ---------- render ---------- */
const $ = id => document.getElementById(id);
function el(tag, attrs, text){ const e = document.createElement(tag); for(const k in attrs||{}) e.setAttribute(k, attrs[k]); if(text!=null) e.textContent = text; return e; }

function render(series, isExample){
  const w0 = series[0], nowS = Date.now()/1000;
  let iNow = 0; for(let i=0;i<w0.time.length;i++){ if(w0.time[i] <= nowS) iNow = i; }
  const sims = ZONES.map(z => simulate(z, series[Math.min(z.pt, series.length-1)]));
  const now = sims.map(s => s[iNow]);

  /* verdict */
  const rank = {ice:0, go:0, care:1, mud:2, off:3, snow:3};
  const okCount = now.filter(x => rank[x.c] === 0).length, softCount = now.filter(x => x.c==="care").length;
  const snowCount = now.filter(x => x.c==="snow").length;
  let best = -1; now.forEach((x,i)=>{ if(x.c !== "snow" && (best < 0 || x.idx < now[best].idx)) best = i; });
  const worstC = now.reduce((a,x)=> rank[x.c] > rank[a] ? x.c : a, "go");
  const rainNext = w0.rain.slice(iNow, iNow+6).reduce((a,b)=>a+(b||0),0);
  let answer, c;
  if(snowCount === ZONES.length){ answer = "Snow on the trails"; c = "ice"; }
  else if(okCount === ZONES.length){ answer = now.every(x=>x.c==="ice") ? "Yes, frozen firm" : "Yes, go ride"; c = now.every(x=>x.c==="ice") ? "ice" : "go"; }
  else if(okCount > 0){ answer = "Yes, in " + okCount + " of " + ZONES.length + " zones"; c = "care"; }
  else if(softCount > 0){ answer = "Only just"; c = "care"; }
  else if(now.every(x=>x.c==="off"||x.c==="snow")){ answer = "No. Stay off"; c = "off"; }
  else { answer = "No, too muddy"; c = "mud"; }
  $("verdict").dataset.c = c; $("answer").textContent = answer;
  $("why").textContent = (best < 0 ? "Every zone is under snow."
    : "Driest right now: " + ZONES[best].name + " (" + ZONES[best].trails + "), mud index " + Math.round(now[best].idx) + "."
      + (snowCount ? " " + snowCount + " of " + ZONES.length + " " + (snowCount === 1 ? "zone is" : "zones are") + " under snow." : ""))
    + (rainNext >= 1 ? " About " + rainNext.toFixed(1) + " mm of rain is due in the next 6 hours." : "");

  const rain3 = w0.rain.slice(Math.max(0,iNow-71), iNow+1).reduce((a,b)=>a+(b||0),0);
  let lastRain = null; for(let i=iNow;i>=0;i--){ if((w0.rain[i]||0) >= 0.5){ lastRain = iNow - i; break; } }
  /* best daylight window in the next 72 h: lowest average index across zones */
  let bw = null; for(let i=iNow;i<Math.min(w0.time.length, iNow+72);i++){ const h = hourOf(w0.time[i]); if(h<9||h>15) continue;
    const avg = sims.reduce((a,s)=>a+s[i].idx*(s[i].c==="ice"?0.3:1),0)/sims.length; if(!bw || avg < bw.avg - 2) bw = {i, avg}; }
  const facts = $("facts"); facts.textContent = "";
  const fact = (k,v) => { const s = el("span"); s.append(el("b",null,k+" "), document.createTextNode(v)); facts.append(s); };
  fact("Rain, last 3 days", rain3.toFixed(1) + " mm");
  fact("Last rain", lastRain==null ? "over 2 weeks ago" : lastRain < 2 ? "now" : lastRain < 48 ? lastRain + " h ago" : Math.round(lastRain/24) + " days ago");
  fact("Air now", (w0.temp[iNow]==null ? "n/a" : Math.round(w0.temp[iNow]) + " °C"));
  if(bw) fact("Best window", whenText(w0.time[bw.i], nowS));

  /* zones */
  const box = $("zones"); box.textContent = "";
  ZONES.forEach((z, zi) => {
    const sim = sims[zi], cur = sim[iNow], row = el("div",{class:"zone"});
    const head = el("div"); head.append(el("h3",null,z.name), el("p",{class:"small muted"}, z.trails + " · " + z.note));
    row.append(head, el("span",{class:"pill","data-c":cur.c}, LABEL[cur.c]));
    const meter = el("div",{class:"meter"}), track = el("div",{class:"track",role:"img","aria-label":"Mud index " + Math.round(cur.idx) + " of 100"});
    const fill = el("div",{class:"fill","data-c":cur.c}); fill.style.width = Math.max(3, cur.idx) + "%"; track.append(fill);
    meter.append(track, el("span",{class:"num"}, String(Math.round(cur.idx)))); row.append(meter);
    const h = hoursToGo(sim, iNow);
    let when;
    if(cur.c === "snow") when = "Snow on the ground. Mud index is for when it melts.";
    else if(cur.c === "ice") when = "Frozen ground. Ride before it thaws" + (cur.idx > 50 ? "; there is mud underneath." : ".");
    else if(cur.thaw) when = "Thawing after frost: the top layer is greasy.";
    else if(h === 0) when = "Dry enough now.";
    else if(h == null) when = "Not expected to dry within the 3-day forecast.";
    else when = "Dry enough from " + whenText(w0.time[iNow+h], nowS) + (sim[iNow+h].c==="ice" ? " (frozen)." : ".");
    row.append(el("p",{class:"when"}, when));
    const strip = el("div",{class:"strip","aria-hidden":"true"});
    for(let b=0;b<24;b++){ const i = iNow + b*3 + 1; if(i >= sim.length){ strip.append(el("i")); continue; }
      const hr = hourOf(w0.time[i]); const cell = el("i",{"data-c":sim[i].c, title: fmtClock.format(new Date(w0.time[i]*1000)) + " · " + Math.round(sim[i].idx)});
      if(hr < 7 || hr >= 18) cell.classList.add("night"); strip.append(cell); }
    row.append(strip);
    const days = el("div",{class:"days"}); ["next 24 h","24 to 48 h","48 to 72 h"].forEach(t => days.append(el("span",null,t))); row.append(days);
    box.append(row);
  });

  CLIMB_CTX = {classById: Object.fromEntries(ZONES.map((z, i) => [z.id, now[i].c])), nameById: Object.fromEntries(ZONES.map(z => [z.id, z.name])), locId: LOC.id};
  paintClimbs();

  chart(w0, nowS);
  $("updated").textContent = (isExample ? "Example data · " : "Updated ") + fmtClock.format(new Date());
}

/* ---------- climbs ---------- */
let CLIMBS = null, CLIMB_CTX = null, CLIMBS_OPEN = false;
function renderClimbs(rows){
  const sec = $("climbs-section"), box = $("climbs"), more = $("climbs-more");
  box.textContent = "";
  sec.hidden = rows.length === 0;
  const fold = climbFold(rows.length, CLIMBS_OPEN);
  more.hidden = !fold.more;
  more.textContent = fold.more || "";
  rows.forEach((r, i) => {
    const row = el("div",{class:"climb"+(r.greyed ? " greyed" : "")});
    if(i >= fold.shown) row.hidden = true;
    const head = el("div"), title = el("h3");
    title.append(r.href ? el("a",{href:r.href, target:"_blank", rel:"noopener"}, r.name) : document.createTextNode(r.name));
    if(r.unchecked) title.append(document.createTextNode(" "), el("span",{class:"small muted unchecked"}, "unchecked"));
    head.append(title, el("p",{class:"small muted"}, climbMeta(r)));
    const reasonLine = climbReasonLine(r);
    if(reasonLine) head.append(el("p",{class:"small"}, reasonLine));
    if(r.note) head.append(el("p",{class:"small muted"}, r.note));
    const pill = el("span",{class:"pill","data-v":r.greyed ? "grey" : r.verdict}, VERDICT_LABEL[r.verdict] + (r.verdict !== r.base ? " today" : ""));
    row.append(head, pill);
    box.append(row);
  });
}
// A broken climbs.json hides the section; it must never stop the rest of render().
function paintClimbs(){
  try{
    const ctx = CLIMB_CTX;
    const entries = ctx && CLIMBS && CLIMBS.areas && CLIMBS.areas[ctx.locId];
    renderClimbs(climbRows(Array.isArray(entries) ? entries : [], ctx ? ctx.classById : {}, ctx ? ctx.nameById : {}));
  }catch(e){
    $("climbs-section").hidden = true;
  }
}

function chart(w, nowS){
  const byDay = new Map();
  w.time.forEach((s,i) => { const k = fmtKey.format(new Date(s*1000)); const o = byDay.get(k) || {mm:0, s}; o.mm += w.rain[i]||0; byDay.set(k,o); });
  const today = fmtKey.format(new Date(nowS*1000)), days = [...byDay.entries()];
  const W = 720, H = 190, padL = 30, padB = 26, padT = 18, max = Math.max(10, Math.ceil(Math.max(...days.map(d=>d[1].mm))/5)*5);
  const bw = (W - padL - 8) / days.length, y = v => padT + (H - padT - padB) * (1 - v/max);
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS,"svg");
  svg.setAttribute("viewBox","0 0 " + W + " " + H); svg.setAttribute("role","img"); svg.setAttribute("aria-label","Daily rainfall, last 14 days and forecast");
  const add = (tag, a, text) => { const e = document.createElementNS(NS, tag); for(const k in a) e.setAttribute(k, a[k]); if(text!=null) e.textContent = text; svg.append(e); return e; };
  [0, max/2, max].forEach(v => { add("line",{x1:padL,x2:W-8,y1:y(v),y2:y(v),stroke:"var(--line)","stroke-width":1}); add("text",{x:padL-6,y:y(v)+4,"text-anchor":"end"}, String(v)); });
  days.forEach(([k,o],i) => {
    const x = padL + i*bw, future = k > today, h = Math.max(o.mm > 0 ? 2 : 0, y(0) - y(Math.min(o.mm,max)));
    add("rect",{x:x+3,y:y(0)-h,width:bw-6,height:h,rx:2,fill:"var(--rain)",opacity: future ? .45 : 1});
    if(o.mm >= 1) add("text",{x:x+bw/2,y:y(0)-h-4,"text-anchor":"middle",class:"val"}, o.mm.toFixed(0));
    add("text",{x:x+bw/2,y:H-8,"text-anchor":"middle","font-weight": k===today ? 700 : 400, fill: k===today ? "var(--ink)" : null}, k===today ? "today" : fmtDayNum.format(new Date(o.s*1000)));
  });
  const box = $("chart"); box.textContent = ""; box.append(svg);
}

/* ---------- location selector ---------- */
const STORE_KEY = "rideable.location";
function findLoc(id){ return LOCATIONS.find(l => l.id === id); }
function initialLoc(){
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("loc");
  let saved = null; try{ saved = localStorage.getItem(STORE_KEY); }catch(e){}
  return findLoc(fromHash) || findLoc(saved) || findLoc(DEFAULT_LOC);
}
function buildPicker(){
  const sel = $("loc");
  for(const g of [...new Set(LOCATIONS.map(l => l.group))]){
    const og = el("optgroup",{label:g});
    LOCATIONS.filter(l => l.group === g).forEach(l => og.append(el("option",{value:l.id}, l.name)));
    sel.append(og);
  }
  sel.addEventListener("change", () => show(findLoc(sel.value)));
  window.addEventListener("hashchange", () => { const l = initialLoc(); if(l !== LOC) show(l); });
}

let reqId = 0;
async function show(loc){
  LOC = loc; ZONES = loc.zones;
  $("loc").value = loc.id;
  $("brand").textContent = loc.name.toUpperCase() + " · MTB TRAIL CONDITIONS";
  $("where").textContent = loc.sub;
  document.title = "Rideable today? " + loc.name;
  try{ localStorage.setItem(STORE_KEY, loc.id); }catch(e){}
  const hash = loc.id === DEFAULT_LOC ? "" : "#loc=" + loc.id;
  /* some origins (data:, sandboxed previews) refuse URL changes; the selector still works without it */
  try{ if(location.hash !== hash) history.replaceState(null, "", location.pathname + location.search + hash); }catch(e){}
  $("updated").textContent = "Loading weather…"; $("answer").textContent = "Checking the ground…";
  $("verdict").dataset.c = ""; $("why").textContent = ""; $("facts").textContent = "";
  $("zones").textContent = ""; $("chart").textContent = "";
  CLIMB_CTX = null; CLIMBS_OPEN = false; paintClimbs(); /* drop the previous area's rows until this area's weather is in; a new area starts folded */
  const my = ++reqId;
  try{
    const data = await load(loc.points);
    if(my !== reqId) return;
    $("notice").hidden = true; render(data, false);
  }catch(e){
    if(my !== reqId) return;
    const n = $("notice"); n.hidden = false;
    n.textContent = "The weather service could not be reached from here, so the numbers below are an example week, not today's conditions. Open this file in a normal browser tab for live data.";
    render(example(), true);
  }
}

buildPicker();
show(initialLoc());
loadClimbs().then(d => { CLIMBS = d; paintClimbs(); });
$("climbs-more").addEventListener("click", () => {
  CLIMBS_OPEN = true;
  paintClimbs();
  /* keep keyboard focus in the list: the first row that was folded */
  const first = $("climbs").children[CLIMB_FOLD];
  const link = first && first.querySelector("a");
  if(link) link.focus();
});
