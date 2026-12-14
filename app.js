"use strict";

/* ------------------------------------------------------------------ libellés */
const SETS = {1:"Santé",2:"Attaque",3:"Défense",4:"Vitesse",5:"Chances de critique",6:"Dégâts critiques",7:"Pouvoir",8:"Ténacité"};
const STATS = {1:"Santé",5:"Vitesse",16:"Dégâts critiques %",17:"Pouvoir %",18:"Ténacité %",28:"Protection",41:"Attaque",
  42:"Défense",48:"Attaque %",49:"Défense %",52:"Précision %",53:"Chances de critique %",54:"Évitement des critiques %",
  55:"Santé %",56:"Protection %"};
const PCT = new Set([16,17,18,48,49,52,53,54,55,56]);
const SLOTS = {1:"Carré",2:"Flèche",3:"Losange",4:"Triangle",5:"Cercle",6:"Croix"};
const VARIABLE_SLOTS = [2,4,5,6];
const SHAPES = {
  1:'<rect x="4" y="4" width="16" height="16" rx="2"/>',
  2:'<path d="M4 20 20 4M9 4h11v11"/>',
  3:'<path d="M12 3l9 9-9 9-9-9z"/>',
  4:'<path d="M12 4l9 16H3z"/>',
  5:'<circle cx="12" cy="12" r="8.5"/>',
  6:'<path d="M12 4v16M4 12h16"/>'
};
const shape = s => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">${SHAPES[s]}</svg>`;

/* ------------------------------------------------------------------ état */
const st = {
  status:null, units:{}, mods:null, meta:null, player:null,
  code: localStorage.getItem("code") || "",
  pool: localStorage.getItem("pool") || "gac",
  metaPool: "gac", unit: null, search: ""
};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const unitName = b => st.units[b]?.nom || b;
const fmt = (sid, v) => PCT.has(+sid) ? `${(+v).toFixed(1).replace(".", ",")}\u00a0%` : Math.round(v).toLocaleString("fr-FR");

function toast(msg){ const t=$("#toast"); t.textContent=msg; t.classList.add("show"); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove("show"),2600); }

function avatar(base, cls=""){
  const u = st.units[base]; const ini = unitName(base).replace(/[^\p{L}\s]/gu,"").split(/\s+/).filter(Boolean).map(w=>w[0]).join("").slice(0,2).toUpperCase();
  if (u?.img) return `<img class="avatar ${cls}" src="${esc(u.img)}" alt="" loading="lazy" onerror="this.outerHTML='<div class=&quot;avatar ${cls}&quot;>${esc(ini)}</div>'">`;
  return `<div class="avatar ${cls}">${esc(ini)}</div>`;
}

/* ------------------------------------------------------------------ données */
async function getJSON(path){
  const r = await fetch(`${path}?t=${Date.now()}`, {cache:"no-store"});
  if (!r.ok) throw new Error(`${path} : ${r.status}`);
  return r.json();
}

async function loadAll(manual){
  const btn = $("#btn-refresh"); btn.disabled = true; btn.textContent = "Chargement…";
  try{
    st.status = await getJSON("data/status.json");
    const players = st.status.joueurs || [];
    if (!st.code || !players.some(p=>p.code===st.code)) st.code = players[0]?.code || "";
    [st.units, st.mods, st.meta] = await Promise.all([
      getJSON("data/units.json").catch(()=>({})),
      getJSON("data/mods.json").catch(()=>null),
      getJSON("data/meta.json").catch(()=>null)
    ]);
    await loadPlayer();
    if (manual) toast("Données rechargées");
  }catch(e){
    console.error(e); toast("Impossible de charger les données");
  }finally{
    btn.disabled = false; btn.textContent = "Mise à jour";
    renderAll();
  }
}

async function loadPlayer(){
  st.player = null;
  if (st.code) st.player = await getJSON(`data/joueurs/${st.code}.json`).catch(()=>null);
  localStorage.setItem("code", st.code);
}

/* ------------------------------------------------------------------ calculs */
function comboOf(mods){
  const size = {1:2,2:4,3:2,4:4,5:2,6:4,7:2,8:2}, cnt = {};
  mods.forEach(m => cnt[m.set] = (cnt[m.set]||0)+1);
  const full = [];
  Object.entries(cnt).forEach(([s,c]) => { for(let i=0;i<Math.floor(c/size[s]);i++) full.push(+s); });
  full.sort((a,b)=> (size[b]-size[a]) || (a-b));
  return full.length ? full.join("-") : "0";
}
function comboLabel(c){
  if (!c || c==="0") return "Aucun set complet";
  const n = {}; c.split("-").forEach(s => n[s]=(n[s]||0)+1);
  return Object.entries(n).map(([s,k]) => SETS[s] + (k>1?` ×${k}`:"")).join(" + ");
}
function secTotals(mods){
  const t = {}; mods.forEach(m => m.sec.forEach(([sid,v]) => t[sid]=(t[sid]||0)+v)); return t;
}
function modSpeed(mods){
  return mods.reduce((a,m)=> a + m.sec.filter(s=>s[0]===5).reduce((x,s)=>x+s[1],0) + (m.pri[0]===5?m.pri[1]:0), 0);
}
function refFor(base){ return st.mods?.pools?.[st.pool]?.unites?.[base] || null; }

function scoreUnit(u, ref){
  if (!u || !ref || !u.mods?.length) return null;
  let s = 0;
  const combo = comboOf(u.mods), sets = ref.sets.map(x=>x.combo);
  if (combo === sets[0]) s += 40; else if (sets.slice(0,3).includes(combo)) s += 25;
  VARIABLE_SLOTS.forEach(sl => {
    const mine = u.mods.find(m=>m.slot===sl)?.pri[0], r = ref.prim[sl] || [];
    if (mine === r[0]?.stat) s += 10; else if (r.slice(1).some(x=>x.stat===mine && x.pct>=15)) s += 6;
  });
  const med = ref.vitesse?.med || 0;
  s += med > 0 ? 20 * Math.min(1, modSpeed(u.mods)/med) : 20;
  if (u.mods.length < 6) s *= u.mods.length/6;
  return Math.round(s);
}
const scoreClass = s => s>=80 ? "good" : s>=55 ? "mid" : "bad";

/* ------------------------------------------------------------------ rendu : onglet Mods */
function renderHeader(){
  const sel = $("#sel-player"), players = st.status?.joueurs || [];
  sel.innerHTML = players.length
    ? players.map(p => `<option value="${esc(p.code)}" ${p.code===st.code?"selected":""}>${esc(p.nom || p.code)}</option>`).join("")
    : `<option>Aucun profil</option>`;
  document.querySelectorAll("#seg-pool button").forEach(b => b.classList.toggle("on", b.dataset.pool===st.pool));
  const g = st.status?.genere;
  $("#lbl-compiled").textContent = g
    ? "Compilé le " + new Date(g).toLocaleString("fr-FR",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})
    : (st.status?.message || "Pas encore compilé");
  const n = st.mods?.pools?.[st.pool]?.joueurs;
  $("#lbl-pool").textContent = n ? `${n} joueurs de référence (${st.pool==="gac"?"top GAC Kyber":"meilleures guildes de raid"})` : "";
}

function renderPlayerCard(){
  const p = st.player, box = $("#player-card");
  if (!st.status?.genere){
    box.innerHTML = `<div class="notice">Aucune donnée pour l'instant. Lance le workflow « Compilation SWGOH » une première fois sur GitHub (onglet Actions), puis touche « Mise à jour ».</div>`;
    return;
  }
  if (!p){ box.innerHTML = `<div class="notice">Profil introuvable pour ce code allié.</div>`; return; }
  const owned = Object.keys(p.unites).filter(b => st.units[b]).length;
  box.innerHTML = `<div class="group"><div class="hero">
      <div class="avatar">${esc((p.nom||"?").slice(0,2).toUpperCase())}</div>
      <div class="grow"><h3>${esc(p.nom)}</h3>
        <div class="row-sub">${esc(p.guilde || "Sans guilde")} · ${p.code.replace(/(\d{3})(\d{3})(\d{3})/,"$1-$2-$3")}</div>
        <div class="row-sub">${owned} persos${p.ligue?` · Ligue ${esc(p.ligue.toLowerCase())}`:""}${p.skill?` · cote ${p.skill}`:""}</div></div>
    </div></div>`;
}

function unitOptions(){
  const p = st.player, pool = st.mods?.pools?.[st.pool]?.unites || {};
  const q = st.search.trim().toLowerCase();
  const match = b => !q || unitName(b).toLowerCase().includes(q);
  const mine = p ? Object.keys(p.unites).filter(b => st.units[b] && p.unites[b].mods.length && match(b)) : [];
  const others = Object.keys(pool).filter(b => !(p && p.unites[b]?.mods.length) && match(b));
  const sortFr = a => a.sort((x,y)=>unitName(x).localeCompare(unitName(y),"fr"));
  return {mine: sortFr(mine), others: sortFr(others)};
}

function renderUnitSelect(){
  const {mine, others} = unitOptions(), sel = $("#sel-unit");
  if (!st.unit || ![...mine,...others].includes(st.unit)) st.unit = mine[0] || others[0] || null;
  const opt = b => `<option value="${esc(b)}" ${b===st.unit?"selected":""}>${esc(unitName(b))}</option>`;
  sel.innerHTML = (mine.length?`<optgroup label="Mes persos (${mine.length})">${mine.map(opt).join("")}</optgroup>`:"")
    + (others.length?`<optgroup label="Autres persos">${others.map(opt).join("")}</optgroup>`:"")
    || `<option>Aucun résultat</option>`;
}

function renderUnit(){
  const box = $("#unit-detail"), b = st.unit;
  if (!b){ box.innerHTML = ""; return; }
  const ref = refFor(b), u = st.player?.unites?.[b], mods = u?.mods || [];
  const score = scoreUnit(u, ref);
  const relic = u ? (u.relic ? `Relic ${u.relic}` : `Gear ${u.gear}`) + ` · ${u.etoiles}★` : "Non possédé";
  let h = `<div class="group"><div class="hero">${avatar(b)}
      <div class="grow"><h3>${esc(unitName(b))}</h3><div class="row-sub">${relic}</div></div>
      ${score!=null?`<div class="score"><b class="${scoreClass(score)}">${score}</b><span>conformité</span></div>`:""}
    </div></div>`;
  if (!ref){
    box.innerHTML = h + `<div class="notice">Pas assez de joueurs de référence équipent ce perso pour en tirer une recommandation.</div>`;
    return;
  }
  // Sets
  const myCombo = mods.length ? comboOf(mods) : null;
  h += `<h2 class="section-title">Sets</h2><div class="group">` + ref.sets.slice(0,3).map(s => `
      <div class="row"><div class="grow"><div class="t"><span>${esc(comboLabel(s.combo))}${s.combo===myCombo?' <span class="mark good">✓</span>':""}</span><span>${s.pct} %</span></div>
      <div class="bar"><i style="width:${s.pct}%"></i></div></div></div>`).join("")
    + (myCombo ? `<div class="row"><span class="row-sub">Tes sets</span><span class="kv">${esc(comboLabel(myCombo))}</span></div>` : "")
    + `</div>`;
  // Primaires
  h += `<h2 class="section-title">Stats principales</h2><div class="group">` + VARIABLE_SLOTS.map(sl => {
      const r = ref.prim[sl] || [], mine = mods.find(m=>m.slot===sl);
      const ok = mine && mine.pri[0]===r[0]?.stat, near = mine && !ok && r.slice(1).some(x=>x.stat===mine.pri[0] && x.pct>=15);
      const mark = !mine ? "" : ok ? '<span class="mark good">✓</span>' : near ? '<span class="mark mid">≈</span>' : '<span class="mark bad">✗</span>';
      return `<div class="row"><div class="slot">${shape(sl)}<span>${SLOTS[sl]}</span></div>
        <div class="kv"><span>${r[0]?esc(STATS[r[0].stat]||r[0].stat)+` <small>${r[0].pct} %</small>`:"—"}</span>
        ${r[1]?`<small>sinon ${esc(STATS[r[1].stat]||r[1].stat)} (${r[1].pct} %)</small>`:""}
        ${mine?`<small>Toi : ${esc(STATS[mine.pri[0]]||mine.pri[0])} ${mark}</small>`:""}</div></div>`;
    }).join("") + `</div>
    <p class="section-foot">Carré : toujours Attaque %. Losange : toujours Défense %.</p>`;
  // Secondaires
  const tot = secTotals(mods), sec = ref.sec.filter(s=>s.jets>=0.6).slice(0,6);
  h += `<h2 class="section-title">Stats secondaires prioritaires</h2><div class="group">` + sec.map(s => {
      const max = Math.max(s.moy, tot[s.stat]||0, 0.0001), me = tot[s.stat]||0;
      return `<div class="row"><div class="grow"><div class="t"><span>${esc(STATS[s.stat]||s.stat)}</span>
        <span>top ${fmt(s.stat,s.moy)}${mods.length?` · toi ${fmt(s.stat,me)}`:""}</span></div>
        <div class="bar"><i style="width:${100*s.moy/max}%"></i>${mods.length?`<i class="me" style="width:${100*me/max}%"></i>`:""}</div></div></div>`;
    }).join("") + `</div>
    <p class="section-foot">Total des secondaires sur les 6 mods. Bleu : moyenne des joueurs de référence. Orange : toi.</p>`;
  // Vitesse
  const v = ref.vitesse, mySp = mods.length ? Math.round(modSpeed(mods)) : null;
  h += `<h2 class="section-title">Vitesse apportée par les mods</h2><div class="group">
      <div class="row"><span>Médiane du top</span><span class="row-sub">${v.med} (de ${v.p25} à ${v.p75})</span></div>
      ${mySp!=null?`<div class="row"><span>Toi</span><span class="${mySp>=v.med?"good":mySp>=v.p25?"mid":"bad"}">${mySp}</span></div>`:""}
      <div class="row"><span>Mods 6 points chez le top</span><span class="row-sub">${ref.pct6} %</span></div>
    </div><p class="section-foot">Sans le bonus du set Vitesse. Basé sur ${ref.n} exemplaires.</p>`;
  // Mes mods actuels
  if (mods.length){
    h += `<h2 class="section-title">Tes mods actuels</h2><div class="group">` + mods.map(m => `
      <div class="row"><div class="slot">${shape(m.slot)}<div><div>${esc(STATS[m.pri[0]]||m.pri[0])}</div>
        <div class="row-sub">${esc(SETS[m.set])} · ${m.pips} pts · niv. ${m.lvl}</div></div></div>
        <div class="kv">${m.sec.map(([sid,val,r])=>`<small>${esc(STATS[sid]||sid)} ${fmt(sid,val)}${r>1?` (${r})`:""}</small>`).join("")}</div></div>`).join("") + `</div>`;
  }
  box.innerHTML = h;
}

function renderPriorities(){
  const p = st.player, box = $("#priority-list");
  if (!p || !st.mods){ box.innerHTML = `<div class="empty">—</div>`; return; }
  const list = Object.entries(p.unites)
    .filter(([b,u]) => st.units[b] && u.relic>=5 && u.mods.length)
    .map(([b,u]) => ({b, u, s: scoreUnit(u, refFor(b))}))
    .filter(x => x.s!=null && x.s<80)
    .sort((a,b)=> (a.s-b.s) || (b.u.relic-a.u.relic)).slice(0,8);
  box.innerHTML = list.length ? list.map(x => `
    <div class="row tap" data-unit="${esc(x.b)}">${avatar(x.b,"sm")}
      <div class="grow"><div class="t"><span>${esc(unitName(x.b))}</span><span>R${x.u.relic}</span></div></div>
      <b class="${scoreClass(x.s)}">${x.s}</b><svg class="chev" width="8" height="14" viewBox="0 0 8 14"><path d="M1 1l6 6-6 6" stroke="currentColor" stroke-width="2" fill="none"/></svg>
    </div>`).join("") : `<div class="empty">Rien à signaler : tes persos relic 5+ suivent la référence.</div>`;
}

/* ------------------------------------------------------------------ rendu : onglet Méta */
function listRows(items, right, sub){
  return items.map(x => `<div class="row">${avatar(x.unite,"sm")}<div class="grow"><div class="t"><span>${esc(unitName(x.unite))}</span><span>${right(x)}</span></div>
    ${sub?`<div class="row-sub">${esc(sub(x))}</div>`:""}</div></div>`).join("");
}
function barRows(items, label, pct, unitKey){
  return items.map(x => `<div class="row">${unitKey?avatar(x[unitKey],"sm"):""}<div class="grow"><div class="t"><span>${label(x)}</span><span>${pct(x)} %</span></div>
    <div class="bar"><i style="width:${Math.min(100,pct(x))}%"></i></div></div></div>`).join("");
}

function renderMeta(){
  const box = $("#meta-content"), m = st.meta?.[st.metaPool];
  document.querySelectorAll("#seg-meta button").forEach(b => b.classList.toggle("on", b.dataset.meta===st.metaPool));
  if (!m){ box.innerHTML = `<div class="notice">Pas encore de données de méta.</div>`; return; }
  let h = `<p class="section-foot" style="margin-top:14px">Calculé sur ${m.joueurs} joueurs ${st.metaPool==="gac"?"du top GAC Kyber":"des meilleures guildes de raid"}.</p>`;

  if (st.metaPool === "gac"){
    const gg = m.swgohgg;
    if (gg?.defenses?.length){
      h += `<h2 class="section-title">Défenses les plus vues${gg.titre?` · ${esc(gg.titre)}`:""}</h2><div class="group">`
        + gg.defenses.slice(0,12).map(d => `<div class="row"><span>${esc(d.chef)}</span><span class="row-sub">${esc(d.vus)} vues · ${esc(d.victoires)} victoires</span></div>`).join("")
        + `</div><p class="section-foot">Source swgoh.gg. « Victoires » : taux de réussite des attaques contre cette défense.</p>`;
    }
    if (m.omicrons?.length){
      h += `<h2 class="section-title">Omicrons GAC les plus posés</h2><div class="group">`
        + barRows(m.omicrons.slice(0,12), x => `${esc(unitName(x.unite))}<div class="row-sub">${esc(x.competence)}</div>`, x=>x.pct, "unite") + `</div>`;
    }
    if (m.equipesArene?.length){
      h += `<h2 class="section-title">Équipes d'arène du top</h2><div class="group">`
        + m.equipesArene.slice(0,10).map(t => `<div class="row"><div class="team">${t.equipe.map(b=>avatar(b,"sm")).join("")}</div>
            <div class="grow" style="text-align:right"><div>${esc(unitName(t.equipe[0]))}</div><div class="row-sub">${t.pct} % des joueurs</div></div></div>`).join("")
        + `</div><p class="section-foot">Chef entouré en orange. Indique les équipes les plus fortes du moment.</p>`;
    }
  } else {
    if (m.raidsJoues?.length){
      h += `<h2 class="section-title">Raids joués par les meilleures guildes</h2><div class="group">`
        + m.raidsJoues.map(r => `<div class="row"><span>${esc(r.raid)}</span><span class="row-sub">${r.guildes} guildes</span></div>`).join("") + `</div>`;
    }
    if (m.omicrons?.length){
      h += `<h2 class="section-title">Omicrons de raid les plus posés</h2><div class="group">`
        + barRows(m.omicrons.slice(0,12), x => `${esc(unitName(x.unite))}<div class="row-sub">${esc(x.competence)}</div>`, x=>x.pct, "unite") + `</div>`;
    }
  }
  if (m.investis?.length){
    h += `<h2 class="section-title">Persos les plus montés (relic 7+)</h2><div class="group">`
      + barRows(m.investis.slice(0,20), x => esc(unitName(x.unite)), x=>x.r7, "unite") + `</div>
      <p class="section-foot">Part des joueurs de référence qui ont ce perso au moins relic 7.</p>`;
  }
  if (m.gl?.length){
    h += `<h2 class="section-title">Légendes galactiques</h2><div class="group">`
      + barRows(m.gl.slice(0,15), x => esc(unitName(x.unite)), x=>x.possede, "unite") + `</div>`;
  }
  box.innerHTML = h;
}

/* ------------------------------------------------------------------ réglages */
function renderStatus(){
  const s = st.status || {};
  const rows = [
    ["Dernière compilation", s.genere ? new Date(s.genere).toLocaleString("fr-FR") : "jamais"],
    ["Joueurs GAC Kyber", s.pools?.gac ?? "—"], ["Joueurs raids", s.pools?.raids ?? "—"],
    ["Durée", s.duree_min!=null ? `${s.duree_min} min` : "—"]
  ];
  $("#status-box").innerHTML = rows.map(([k,v]) => `<div class="row"><span>${k}</span><span class="row-sub">${esc(v)}</span></div>`).join("")
    + (s.alertes||[]).map(a => `<div class="row"><span class="row-sub">⚠︎ ${esc(a)}</span></div>`).join("");
  $("#inp-token").value = localStorage.getItem("ghToken") || "";
  try{
    const pending = JSON.parse(localStorage.getItem("linkedCodes") || "null");
    const done = (s.joueurs || []).map(p => p.code);
    if (pending && pending.length === done.length && pending.every(c => done.includes(c))) localStorage.removeItem("linkedCodes");
  }catch{}
  renderLinked();
}

function repoFromLocation(){
  // https://<compte>.github.io/<dépôt>/
  const owner = location.hostname.split(".")[0], repo = location.pathname.split("/").filter(Boolean)[0];
  return {owner, repo};
}

function ghContext(){
  const token = ($("#inp-token").value || localStorage.getItem("ghToken") || "").trim();
  if (!token){ toast("Ajoute d'abord un jeton GitHub"); return null; }
  localStorage.setItem("ghToken", token);
  const {owner, repo} = repoFromLocation();
  if (!repo || !location.hostname.endsWith("github.io")){ toast("Disponible une fois l'app en ligne sur GitHub Pages"); return null; }
  const api = `https://api.github.com/repos/${owner}/${repo}`;
  const headers = {Authorization:`Bearer ${token}`, Accept:"application/vnd.github+json"};
  return {api, headers};
}

async function launchCompile(ctx){
  const r = await fetch(`${ctx.api}/actions/workflows/compile.yml/dispatches`, {
    method:"POST", headers: ctx.headers, body: JSON.stringify({ref:"main"})});
  return r.status === 204;
}

async function dispatch(){
  const ctx = ghContext(); if (!ctx) return;
  const btn = $("#btn-dispatch"); btn.disabled = true;
  try{ toast(await launchCompile(ctx) ? "Compilation lancée : environ 5 min" : "Refusé par GitHub : vérifie les droits du jeton"); }
  catch{ toast("GitHub injoignable"); }
  finally{ btn.disabled = false; }
}

/* ---- codes alliés liés : lecture / écriture de config.json via l'API GitHub */
const b64 = s => btoa(unescape(encodeURIComponent(s)));
const unb64 = s => decodeURIComponent(escape(atob(s.replace(/\n/g,""))));

async function editLinkedCodes(change){
  const ctx = ghContext(); if (!ctx) return false;
  const r = await fetch(`${ctx.api}/contents/config.json?ref=main&t=${Date.now()}`, {headers: ctx.headers, cache:"no-store"});
  if (!r.ok){ toast(`Lecture refusée par GitHub (${r.status})`); return false; }
  const file = await r.json(), cfg = JSON.parse(unb64(file.content));
  const before = JSON.stringify(cfg.joueurs);
  cfg.joueurs = change(cfg.joueurs || []);
  if (JSON.stringify(cfg.joueurs) === before){ toast("Rien à changer"); return false; }
  const w = await fetch(`${ctx.api}/contents/config.json`, {method:"PUT", headers: ctx.headers, body: JSON.stringify({
    message: "Codes alliés liés depuis l'app", content: b64(JSON.stringify(cfg, null, 2) + "\n"), sha: file.sha, branch: "main"})});
  if (!w.ok){ toast(`Écriture refusée par GitHub (${w.status}) : droit « Contents » manquant ?`); return false; }
  localStorage.setItem("linkedCodes", JSON.stringify(cfg.joueurs));
  await launchCompile(ctx).catch(()=>false);
  return true;
}

function renderLinked(){
  const known = Object.fromEntries((st.status?.joueurs || []).map(p => [p.code, p.nom]));
  let codes = (st.status?.joueurs || []).map(p => p.code);
  try{ const pending = JSON.parse(localStorage.getItem("linkedCodes") || "null"); if (pending) codes = pending; }catch{}
  const fmtCode = c => c.replace(/(\d{3})(\d{3})(\d{3})/, "$1-$2-$3");
  $("#linked-list").innerHTML = codes.length ? codes.map(c => `<div class="row">
      <div><div>${esc(known[c] || "En attente de compilation")}</div><div class="row-sub">${fmtCode(c)}</div></div>
      <button class="link danger" data-unlink="${esc(c)}">Retirer</button></div>`).join("")
    : `<div class="empty">Aucun code lié</div>`;
}

async function linkCode(){
  const code = $("#inp-ally").value.replace(/\D/g, "");
  if (code.length !== 9){ toast("Un code allié compte 9 chiffres"); return; }
  const btn = $("#btn-link"); btn.disabled = true;
  try{
    if (await editLinkedCodes(list => list.includes(code) ? list : [...list, code])){
      $("#inp-ally").value = ""; renderLinked(); toast("Code lié : profil disponible dans 5 min environ");
    }
  }catch{ toast("GitHub injoignable"); }
  finally{ btn.disabled = false; }
}

async function unlinkCode(code){
  if (!confirm(`Retirer le code ${code} de l'app ?`)) return;
  try{ if (await editLinkedCodes(list => list.filter(c => c !== code))){ renderLinked(); toast("Code retiré"); } }
  catch{ toast("GitHub injoignable"); }
}

/* ------------------------------------------------------------------ assemblage */
function renderMods(){ renderHeader(); renderPlayerCard(); renderUnitSelect(); renderUnit(); renderPriorities(); }
function renderAll(){ renderMods(); renderMeta(); renderStatus(); if (typeof renderOptim==="function"){ opt.result=null; renderOptim(); } }

function bind(){
  document.querySelectorAll(".tabbar button").forEach(b => b.onclick = () => {
    document.querySelectorAll(".tabbar button").forEach(x => x.classList.toggle("on", x===b));
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.id===`tab-${b.dataset.tab}`));
    $("#title").textContent = {mods:"Mods", meta:"Méta", optim:"Optimiseur"}[b.dataset.tab];
    window.scrollTo(0,0);
  });
  $("#seg-pool").onclick = e => { const p=e.target.dataset.pool; if(!p) return; st.pool=p; localStorage.setItem("pool",p); renderMods(); opt.result=null; renderOptim(); };
  $("#seg-meta").onclick = e => { const p=e.target.dataset.meta; if(!p) return; st.metaPool=p; renderMeta(); };
  $("#sel-player").onchange = async e => { st.code=e.target.value; st.unit=null; await loadPlayer(); renderMods(); opt.result=null; renderOptim(); };
  $("#sel-unit").onchange = e => { st.unit=e.target.value; renderUnit(); };
  $("#inp-search").oninput = e => { st.search=e.target.value; renderUnitSelect(); renderUnit(); };
  $("#btn-refresh").onclick = () => loadAll(true);
  $("#priority-list").onclick = e => {
    const row = e.target.closest("[data-unit]"); if(!row) return;
    st.search=""; $("#inp-search").value=""; st.unit=row.dataset.unit; renderUnitSelect(); renderUnit();
    $("#unit-detail").scrollIntoView({behavior:"smooth", block:"start"});
  };
  const open = v => { $("#sheet").classList.toggle("open",v); $("#sheet-bg").classList.toggle("open",v); };
  $("#btn-settings").onclick = () => open(true);
  $("#btn-close").onclick = $("#sheet-bg").onclick = () => open(false);
  $("#btn-dispatch").onclick = dispatch;
  $("#btn-link").onclick = linkCode;
  $("#linked-list").onclick = e => { const c = e.target.dataset?.unlink; if (c) unlinkCode(c); };
}

bind();
loadAll(false);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(()=>{});
