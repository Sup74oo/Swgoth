"use strict";
/* ==================================================================
   Optimiseur : redistribue tous les mods équipés du compte vers les
   persos prioritaires, d'après le top 500 (GAC Kyber ou raids).
   Utilise les fonctions et l'état définis dans app.js.
   ================================================================== */

// valeur max approximative d'un jet de secondaire (mod 6 points)
const ROLL = {5:6, 41:46, 48:0.56, 17:2.25, 18:2.25, 53:2.25, 1:428, 55:1.13, 28:830, 56:2.33, 42:9.5, 49:1.7};
const SET_SIZE = {1:2,2:4,3:2,4:4,5:2,6:4,7:2,8:2};

const opt = { count: +(localStorage.getItem("optCount") || 20), result: null, running: false,
              target: "", source: localStorage.getItem("optSource") || "lower", search: "" };

/* ---------------------------------------------------------------- inventaire */
function allMods(player){
  const out = [];
  for (const [owner, u] of Object.entries(player.unites)){
    for (const m of u.mods) out.push({...m, owner, uid: `${owner}|${m.slot}`});
  }
  return out;
}

function inventorySummary(mods){
  const sp = m => m.sec.filter(s=>s[0]===5).reduce((a,s)=>a+s[1],0);
  const speeds = mods.map(sp);
  return {
    total: mods.length,
    six: mods.filter(m=>m.pips>=6).length,
    lvl15: mods.filter(m=>m.lvl>=15).length,
    sp10: speeds.filter(v=>v>=10).length,
    sp15: speeds.filter(v=>v>=15).length,
    sp20: speeds.filter(v=>v>=20).length,
    arrowsSpeed: mods.filter(m=>m.slot===2 && m.pri[0]===5).length,
    bySet: Object.keys(SETS).map(s => ({set:+s, n: mods.filter(m=>m.set===+s).length})).sort((a,b)=>b.n-a.n)
  };
}

/* ---------------------------------------------------------------- notation */
function weightsFor(ref){
  const w = {}, max = Math.max(...ref.sec.map(s=>s.jets), 0.01);
  ref.sec.forEach(s => { if (s.jets >= 0.4) w[s.stat] = s.stat === 5 ? 1 : Math.min(0.6, s.jets / max); });
  return w;
}
function modScore(m, ref, w){
  // stat principale : 100 si c'est la plus jouée, sinon sa part chez le top
  let prim = 100;
  if ([2,4,5,6].includes(m.slot)){
    const r = ref.prim[m.slot] || [];
    prim = m.pri[0] === r[0]?.stat ? 100 : (r.find(x=>x.stat===m.pri[0])?.pct || 0);
  }
  let sec = 0;
  m.sec.forEach(([sid, v]) => { if (w[sid] && ROLL[sid]) sec += (sid === 5 ? 40 : 20) * w[sid] * v / ROLL[sid]; });
  return prim + sec + (m.pips>=6 ? 4 : 0);
}

/* meilleur ensemble de 6 mods pour un perso, parmi les mods libres */
const KEEP_BONUS = 40;   // un mod ne change de perso que si le gain est net
function bestLoadout(ref, w, free, unit){
  const bySlot = {1:[],2:[],3:[],4:[],5:[],6:[]};
  for (const m of free) bySlot[m.slot]?.push({m, s: modScore(m, ref, w) + (m.owner === unit ? KEEP_BONUS : 0)});
  for (const k in bySlot) bySlot[k].sort((a,b)=>b.s-a.s);
  const bestOfSet = (slot, set) => bySlot[slot].find(x => x.m.set === set);

  let best = null;
  const top = ref.sets[0]?.pct || 1;
  for (const c of ref.sets.slice(0,3)){
    // seuls les sets réellement joués par le top comptent (au moins 15 % du choix n° 1)
    if (!c.combo || c.combo === "0" || c.pct < 0.15 * top) continue;
    const need = {};
    c.combo.split("-").forEach(s => need[s] = (need[s]||0) + SET_SIZE[s]);
    const sets = Object.keys(need).map(Number);
    // il reste des emplacements libres si le combo fait moins de 6 mods (ex. un seul set de 4)
    let free6 = 6 - Object.values(need).reduce((a,b)=>a+b,0);
    // énumération des affectations emplacement -> set
    let bestC = null;
    const pick = [];
    (function rec(slot, rest, spare, total){
      if (slot > 6){ if (!bestC || total > bestC.total) bestC = {total, pick: pick.slice()}; return; }
      for (const s of sets){
        if (!rest[s]) continue;
        const x = bestOfSet(slot, s); if (!x) continue;
        rest[s]--; pick.push(x); rec(slot+1, rest, spare, total + x.s); pick.pop(); rest[s]++;
      }
      if (spare > 0 && bySlot[slot][0]){
        const x = bySlot[slot][0]; pick.push(x); rec(slot+1, rest, spare-1, total + x.s); pick.pop();
      }
    })(1, {...need}, free6, 0);
    if (!bestC) continue;
    const total = bestC.total * (0.85 + 0.15 * c.pct / top);
    if (!best || total > best.total) best = {total, combo: c.combo, mods: bestC.pick.map(x=>x.m), complete: true};
  }
  if (!best){
    // pas assez de mods des bons sets : on prend le meilleur mod par emplacement
    const mods = [1,2,3,4,5,6].map(s => bySlot[s][0]?.m).filter(Boolean);
    best = {total: 0, combo: null, mods, complete: false};
  }
  return best;
}

/* ordre de priorité : légendes galactiques, puis relic, puis persos les plus montés chez le top */
function priorityOrder(player){
  const metaRank = {};
  (st.meta?.[st.pool]?.investis || []).forEach((x,i) => metaRank[x.unite] = i);
  return Object.entries(player.unites)
    .filter(([b,u]) => st.units[b] && refFor(b) && u.etoiles >= 7 && (u.relic >= 1 || u.gear >= 12))
    .sort(([a,ua],[b,ub]) =>
      (st.units[b].gl - st.units[a].gl) || (ub.relic - ua.relic) ||
      ((metaRank[a] ?? 999) - (metaRank[b] ?? 999)))
    .map(([b]) => b);
}

function runOptimizer(){
  const p = st.player; if (!p || !st.mods) return null;
  const prio = priorityOrder(p);
  let order = prio.slice(0, opt.count), free = allMods(p);
  if (opt.target){
    // un seul perso : il se sert dans tous les mods, sauf (au choix) ceux des persos plus prioritaires que lui
    order = [opt.target];
    if (opt.source === "lower"){
      const rank = b => { const i = prio.indexOf(b); return i < 0 ? Infinity : i; }, r = rank(opt.target);
      free = free.filter(m => m.owner === opt.target || rank(m.owner) > r);
    }
  }
  const res = [];
  for (const b of order){
    const ref = refFor(b), w = weightsFor(ref), u = p.unites[b];
    let lo = bestLoadout(ref, w, free, b);
    // garde-fou : si le résultat est moins conforme que l'équipement actuel encore disponible, on ne touche à rien
    const ownFree = free.filter(m => m.owner === b);
    if (ownFree.length === u.mods.length && u.mods.length === 6 &&
        scoreUnit({...u, mods: lo.mods}, ref) <= scoreUnit(u, ref) && modSpeed(lo.mods) <= modSpeed(u.mods) + 3){
      lo = {mods: ownFree, combo: comboOf(u.mods), complete: true};
    }
    const used = new Set(lo.mods.map(m=>m.uid));
    free = free.filter(m => !used.has(m.uid));
    const before = scoreUnit(u, ref), after = scoreUnit({...u, mods: lo.mods}, ref);
    const moves = lo.mods.filter(m => m.owner !== b);
    const curBySlot = Object.fromEntries(u.mods.map(m=>[m.slot, m]));
    res.push({
      unit: b, relic: u.relic, combo: lo.combo, complete: lo.complete,
      before, after, spBefore: Math.round(modSpeed(u.mods)), spAfter: Math.round(modSpeed(lo.mods)),
      mods: lo.mods.sort((x,y)=>x.slot-y.slot),
      moves: moves.map(m => ({m, replaced: curBySlot[m.slot]})),
      toLevel: lo.mods.filter(m => m.lvl < 15)
    });
  }
  const changed = res.filter(r => r.moves.length);
  return {order, res, changed, nMoves: changed.reduce((a,r)=>a+r.moves.length,0)};
}

/* ---------------------------------------------------------------- rendu */
function secText(m){
  return m.sec.slice().sort((a,b)=> (b[0]===5)-(a[0]===5))
    .map(([sid,v]) => `${STATS[sid]||sid} ${fmt(sid,v)}`).join(" · ");
}

function renderOptim(){
  const box = $("#optim-content"); if (!box) return;
  document.querySelectorAll("#seg-pool-opt button").forEach(b => b.classList.toggle("on", b.dataset.pool===st.pool));
  document.querySelectorAll("#seg-count button").forEach(b => b.classList.toggle("on", +b.dataset.count===opt.count));
  const sel = $("#sel-player-opt"), players = st.status?.joueurs || [];
  sel.innerHTML = players.map(p => `<option value="${esc(p.code)}" ${p.code===st.code?"selected":""}>${esc(p.nom||p.code)}</option>`).join("") || "<option>Aucun profil</option>";

  const p = st.player;
  renderTargetSelect();
  if (!p || !st.mods){ box.innerHTML = `<div class="notice">Pas encore de données pour ce joueur.</div>`; return; }
  const inv = inventorySummary(allMods(p));
  let h = `<h2 class="section-title">Tes mods</h2><div class="group">
    <div class="row"><span>Mods équipés</span><span class="row-sub">${inv.total}</span></div>
    <div class="row"><span>6 points</span><span class="row-sub">${inv.six} (${Math.round(100*inv.six/Math.max(1,inv.total))} %)</span></div>
    <div class="row"><span>Niveau 15</span><span class="row-sub">${inv.lvl15}</span></div>
    <div class="row"><span>Vitesse secondaire 10+ / 15+ / 20+</span><span class="row-sub">${inv.sp10} / ${inv.sp15} / ${inv.sp20}</span></div>
    <div class="row"><span>Flèches Vitesse</span><span class="row-sub">${inv.arrowsSpeed}</span></div>
    <div class="row"><span class="row-sub">Par set : ${inv.bySet.map(x=>`${SETS[x.set]} ${x.n}`).join(" · ")}</span></div>
  </div>
  <p class="section-foot">Les mods rangés dans l'inventaire ne sont pas publics : seuls les mods équipés sont pris en compte.</p>`;

  if (!opt.result){
    h += `<div class="group"><div class="row"><button class="btn-tint full" id="btn-optim">Calculer les changements</button></div></div>
      <p class="section-foot">${opt.target
        ? `${esc(unitName(opt.target))} prend les meilleurs mods ${opt.source==="lower" ? "de tes persos moins prioritaires que lui" : "de tout ton compte"}, d'après le top 500.`
        : `Tes ${opt.count} persos prioritaires (légendes galactiques, puis relic le plus haut) se servent en premier dans tous tes mods, dans cet ordre.`}</p>`;
    box.innerHTML = h; $("#btn-optim").onclick = () => { opt.result = runOptimizer(); renderOptim(); };
    return;
  }

  const r = opt.result;
  const gain = r.res.reduce((a,x)=>a + (x.after - x.before), 0);
  h += `<h2 class="section-title">Résultat</h2><div class="group">
      <div class="row"><span>Persos à modifier</span><span class="row-sub">${r.changed.length} / ${r.res.length}</span></div>
      <div class="row"><span>Mods à déplacer</span><span class="row-sub">${r.nMoves}</span></div>
      <div class="row"><span>Gain de conformité total</span><span class="${gain>0?"good":"row-sub"}">${gain>0?"+":""}${gain}</span></div>
      <div class="row"><button class="link" id="btn-optim-reset">Recalculer</button></div>
    </div>
    <p class="section-foot">Applique les changements dans l'ordre de la liste : un mod pris à un perso plus bas est remplacé plus loin quand c'est possible.</p>`;

  r.res.forEach((x, i) => {
    const dsc = x.after - x.before;
    h += `<h2 class="section-title">${i+1}. ${esc(unitName(x.unit))}</h2><div class="group">
      <div class="hero">${avatar(x.unit)}<div class="grow"><h3>${esc(unitName(x.unit))}</h3>
        <div class="row-sub">R${x.relic} · ${esc(comboLabel(x.combo || "0"))}${x.complete?"":" (sets incomplets)"}</div>
        <div class="row-sub">Vitesse des mods : ${x.spBefore} → <b>${x.spAfter}</b></div></div>
        <div class="score"><b class="${scoreClass(x.after)}">${x.after}</b><span>${dsc>0?`+${dsc}`:dsc===0?"=":dsc} </span></div></div>`;
    if (!x.moves.length){
      h += `<div class="row"><span class="row-sub">✓ Rien à changer</span></div>`;
    } else {
      h += x.moves.map(({m, replaced}) => `<div class="row"><div class="slot">${shape(m.slot)}<div>
          <div>${esc(STATS[m.pri[0]]||m.pri[0])} · ${esc(SETS[m.set])} <small class="row-sub">${m.pips} pts${m.lvl<15?` · niv. ${m.lvl}`:""}</small></div>
          <div class="row-sub">${esc(secText(m))}</div>
          <div class="row-sub">Pris à <b>${esc(unitName(m.owner))}</b>${replaced?` · remplace ${esc(STATS[replaced.pri[0]]||"")} ${esc(SETS[replaced.set])}`:""}</div>
        </div></div></div>`).join("");
    }
    if (x.toLevel.length) h += `<div class="row"><span class="row-sub">⬆︎ À monter niveau 15 : ${x.toLevel.map(m=>SLOTS[m.slot]).join(", ")}</span></div>`;
    h += `</div>`;
  });
  box.innerHTML = h;
  $("#btn-optim-reset").onclick = () => { opt.result = runOptimizer(); renderOptim(); toast("Recalculé"); };
}

function renderTargetSelect(){
  const sel = $("#sel-target"), p = st.player;
  $("#row-source").style.display = opt.target ? "" : "none";
  document.querySelectorAll("#seg-source button").forEach(b => b.classList.toggle("on", b.dataset.source===opt.source));
  if (!p){ sel.innerHTML = "<option>—</option>"; return; }
  const q = opt.search.trim().toLowerCase();
  const list = Object.keys(p.unites).filter(b => st.units[b] && refFor(b) && (!q || unitName(b).toLowerCase().includes(q)))
    .sort((x,y) => unitName(x).localeCompare(unitName(y), "fr"));
  if (q && list.length && !list.includes(opt.target)) opt.target = list[0];
  if (opt.target && !p.unites[opt.target]) opt.target = "";
  const o = b => `<option value="${esc(b)}" ${b===opt.target?"selected":""}>${esc(unitName(b))} · ${p.unites[b].relic?`R${p.unites[b].relic}`:`G${p.unites[b].gear}`}</option>`;
  sel.innerHTML = (q ? "" : `<option value="" ${!opt.target?"selected":""}>Mes ${opt.count} persos prioritaires</option>`)
    + (list.length ? list.map(o).join("") : `<option value="">Aucun perso trouvé</option>`);
}

function bindOptim(){
  $("#inp-search-opt").oninput = e => { opt.search = e.target.value; if (!opt.search) opt.target = ""; opt.result = null; renderOptim(); };
  $("#sel-target").onchange = e => { opt.target = e.target.value; opt.result = null; renderOptim(); };
  $("#seg-source").onclick = e => { const v = e.target.dataset.source; if (!v) return; opt.source = v; localStorage.setItem("optSource", v); opt.result = null; renderOptim(); };
  $("#seg-count").onclick = e => { const c=+e.target.dataset.count; if(!c) return; opt.count=c; localStorage.setItem("optCount",c); opt.result=null; renderOptim(); };
  $("#seg-pool-opt").onclick = e => { const p=e.target.dataset.pool; if(!p) return; st.pool=p; localStorage.setItem("pool",p); opt.result=null; renderMods(); renderOptim(); };
  $("#sel-player-opt").onchange = async e => { st.code=e.target.value; st.unit=null; opt.result=null; opt.target=""; await loadPlayer(); renderMods(); renderOptim(); };
}
