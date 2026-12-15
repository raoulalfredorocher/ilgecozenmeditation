/**
 * main.js — Direction: due schede.
 *   Direction  piramide dei tre valori, missione, linea della vita (90 anni), aree di vita (i Saggi).
 *   Goals      per ogni area: macro goal (M1, M2…) e micro goal collegati alle macro. Solo testo, niente punteggi.
 *
 * Dati nel tuo account (mai nel repo):
 *   users/{uid}/direction/data       { v: 2, values: { amore, prosperita, serenita }, mission,
 *                                      sections: [{ id, kanji, title, icon, intro, areas: [{ id, name, group, sub, ragione, missione }] }] }
 *   users/{uid}/direction/obiettivi  { v: 2, goals: { <idArea>: { macro: [{ n, t }], micro: [{ m: ['M1'], t }] } } }
 * Ogni testo si modifica con un tocco. I goal si leggono, si modificano e si eliminano (niente aggiunta, niente spunte).
 * In Goals compaiono solo le aree che hanno goal (Nutrimento dell'anima resta solo nelle aree di vita).
 */
import { waitForUser } from '../../core/auth-guard.js';
import { db, auth } from '../../core/db.js';
import { doc, getDoc, setDoc } from '../../core/firestore.js';
import { ageFromBirth } from '../../core/vita.js';
import { loadProfilo, conProfilo } from '../../core/profilo.js';
import { icon } from '../../ui/icons.js';
import { openSheet, closeSheet } from '../../ui/shell.js';
import { escapeHtml as esc } from '../../core/dom.js';

const LIFE_YEARS = 90;
const VALUES = [
  { k: 'amore', name: 'Amore', kj: '愛' },
  { k: 'prosperita', name: 'Prosperità', kj: '繁栄' },
  { k: 'serenita', name: 'Serenità', kj: '平穏' },
];

const D = { values: {}, mission: '', sections: [] };   // direction/data
const G = { goals: {} };                                // direction/obiettivi
let selVal = -1;
const open = { dir: new Set(), goals: new Set() };

const ref = n => doc(db, 'users', auth.currentUser.uid, 'direction', n);
const saveData = () => setDoc(ref('data'), { v: 2, values: D.values, mission: D.mission, sections: D.sections }).catch(e => console.error('direction', e));
const saveGoals = () => setDoc(ref('obiettivi'), { v: 2, goals: G.goals }).catch(e => console.error('goals', e));
const nl = s => esc(s || '').replace(/\n/g, '<br>');
const goalsOf = id => (G.goals[id] ||= { macro: [], micro: [] });

// ─── Schede in alto ──────────────────────────────────────────────────────
function show(t) {
  document.getElementById('tab-dir').hidden = t !== 'dir';
  document.getElementById('tab-goals').hidden = t !== 'goals';
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === t)));
  history.replaceState(null, '', t === 'goals' ? '#goals' : location.pathname);
  scrollTo({ top: 0 });
}
document.querySelector('.dr-tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
show(/^#(goals|obiettivi)$/.test(location.hash) ? 'goals' : 'dir');

// ─── Foglio di modifica ──────────────────────────────────────────────────
const edOv = document.getElementById('ed-overlay'), edIn = document.getElementById('ed-input'), edMac = document.getElementById('ed-macros');
const edDel = document.getElementById('ed-delete');
let onSave = null, onDelete = null, macSel = null;
function edit(label, value, save, { macros = null, picked = [], del = null } = {}) {
  onDelete = del;
  edDel.hidden = !del; delete edDel.dataset.sure; edDel.textContent = 'Elimina';
  document.getElementById('ed-label').textContent = label;
  edIn.value = value || '';
  onSave = save;
  edMac.hidden = !macros;
  macSel = macros ? new Set(picked) : null;
  if (macros) {
    edMac.innerHTML = macros.length ? macros.map(m => `<button type="button" data-m="${esc(m.n)}" aria-pressed="${macSel.has(m.n)}">${esc(m.n)}</button>`).join('') : '<span class="g-none">Aggiungi prima un macro goal</span>';
  }
  openSheet('ed-overlay');
  setTimeout(() => edIn.focus(), 250);
}
edMac.addEventListener('click', e => {
  const b = e.target.closest('[data-m]'); if (!b) return;
  macSel.has(b.dataset.m) ? macSel.delete(b.dataset.m) : macSel.add(b.dataset.m);
  b.setAttribute('aria-pressed', String(macSel.has(b.dataset.m)));
});
document.getElementById('ed-cancel').addEventListener('click', () => closeSheet(edOv));
// Elimina chiede un secondo tocco, per non perdere un goal per sbaglio
edDel.addEventListener('click', () => {
  if (!edDel.dataset.sure) { edDel.dataset.sure = '1'; edDel.textContent = 'Tocca di nuovo per eliminare'; return; }
  closeSheet(edOv); onDelete?.();
});
edOv.addEventListener('click', e => { if (e.target === edOv) closeSheet(edOv); });
document.getElementById('ed-save').addEventListener('click', () => {
  const v = edIn.value.trim();
  closeSheet(edOv);
  if (!v && onDelete) return;   // un goal non resta mai vuoto: per toglierlo c'è Elimina
  onSave?.(v, macSel ? [...macSel].sort() : null);
});
const arOv = document.getElementById('ar-overlay');
arOv.addEventListener('click', e => { if (e.target === arOv) closeSheet(arOv); });

// ─── Piramide dei valori ────────────────────────────────────────────────
// Tre triangoli dentro un triangolo: Amore in cima, Prosperità e Serenità alla base.
const TRI = [
  { pts: '150,8 220,129 80,129', c: [150, 89] },
  { pts: '80,129 150,250 10,250', c: [80, 210] },
  { pts: '220,129 290,250 150,250', c: [220, 210] },
];
function renderValues() {
  document.getElementById('pyramid').innerHTML = `
    <svg class="pyr${selVal >= 0 ? ' sel' : ''}" viewBox="0 0 300 258" role="group" aria-label="Piramide dei valori">
      <polygon class="hole" points="80,129 220,129 150,250"/>
      ${TRI.map((t, i) => `<polygon class="tri t${i}${selVal === i ? ' on' : ''}" points="${t.pts}" data-v="${i}" tabindex="0" role="button" aria-label="${VALUES[i].name}"/>
        <text class="kj${VALUES[i].kj.length > 1 ? ' small' : ''}" x="${t.c[0]}" y="${t.c[1]}">${VALUES[i].kj}</text>`).join('')}
    </svg>`;
  document.getElementById('vals').className = 'vals' + (selVal >= 0 ? ' sel' : '');
  document.getElementById('vals').innerHTML = VALUES.map((v, i) => `
    <div class="val${selVal === i ? ' on' : ''}">
      <span class="mk" style="background:var(${['--hn-pink', '--hn-blue', '--hn-sky'][i]})"></span>
      <div><div class="nm">${v.name}</div>
      <button class="ed tx${D.values[v.k] ? '' : ' empty'}" type="button" data-ev="${v.k}">${nl(D.values[v.k]) || 'Tocca per scrivere cosa significa per te'}</button></div>
    </div>`).join('');
}
document.getElementById('pyramid').addEventListener('click', e => {
  const t = e.target.closest('[data-v]'); if (!t) return;
  selVal = selVal === +t.dataset.v ? -1 : +t.dataset.v;
  renderValues();
});
document.getElementById('vals').addEventListener('click', e => {
  const b = e.target.closest('[data-ev]'); if (!b) return;
  const v = VALUES.find(x => x.k === b.dataset.ev);
  edit(v.name, D.values[v.k], t => { D.values[v.k] = t; saveData(); renderValues(); });
});

// ─── Missione ───────────────────────────────────────────────────────────
function renderMission() {
  const b = document.getElementById('mission');
  b.classList.toggle('empty', !D.mission);
  b.innerHTML = nl(D.mission) || 'Tocca per scrivere la tua Main Quest';
}
document.getElementById('mission').addEventListener('click', () => edit('Main Quest', D.mission, t => { D.mission = t; saveData(); renderMission(); }));

// ─── Linea della vita: sempre su 90 anni ────────────────────────────────
const fmt = n => n.toFixed(1).replace('.', ',');
function renderLife(profile) {
  const age = ageFromBirth(profile?.nascita);
  const sub = document.getElementById('life-sub');
  if (!age) {
    document.getElementById('life-pct').textContent = '–';
    sub.innerHTML = 'Aggiungi la data di nascita nel profilo per vedere la linea. <a href="#" id="life-prof">Apri il profilo</a>';
    document.getElementById('life-prof').addEventListener('click', async e => { e.preventDefault(); (await import('../../ui/profilo-sheet.js')).openProfiloForm(); });
    return;
  }
  const pct = Math.min(age / LIFE_YEARS * 100, 100);
  document.getElementById('life-pct').textContent = fmt(pct) + '%';
  sub.innerHTML = `${fmt(age)} anni vissuti · ${fmt(Math.max(LIFE_YEARS - age, 0))} davanti a te`;
  requestAnimationFrame(() => {
    document.getElementById('life-fill').style.width = pct + '%';
    document.getElementById('life-dot').style.left = pct + '%';
  });
}

// ─── Aree di vita (Saggi) ───────────────────────────────────────────────
const chev = `<svg class="sec-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>`;
const chevR = chev.replace('sec-chev', 'chev-r');
function secHead(s, sub, which) {
  return `<button class="sec-head" type="button" data-sec="${esc(s.id)}" data-w="${which}" aria-expanded="${open[which].has(s.id)}">
    <span class="sec-ic">${icon(s.icon || 'star')}</span>
    <span class="sec-t"><b>${esc(s.title)}</b><small>${sub}</small></span>
    ${s.kanji ? `<span class="sec-kj" aria-hidden="true">${esc(s.kanji)}</span>` : ''}${chev}</button>`;
}
function areaRows(s, row) {
  let grp = '', out = '';
  s.areas.forEach((a, ai) => {
    if ((a.group || '') !== grp) { grp = a.group || ''; if (grp) out += `<div class="area-grp">${esc(grp)}</div>`; }
    out += row(a, ai);
  });
  return out;
}
function renderAree() {
  const el = document.getElementById('aree');
  if (!D.sections.length) { el.innerHTML = '<div class="dr-card dr-empty">Nessuna area di vita.</div>'; return; }
  el.innerHTML = D.sections.map((s, si) => `
    <section class="dr-card sec${open.dir.has(s.id) ? ' open' : ''}">
      ${secHead(s, `${s.areas.length} ${s.areas.length === 1 ? 'area' : 'aree'}`, 'dir')}
      <div class="sec-body">
        <div class="sec-intro"><button class="ed${s.intro ? '' : ' empty'}" type="button" data-intro="${si}">${nl(s.intro) || 'Tocca per scrivere la direzione di quest’area'}</button></div>
        ${areaRows(s, (a, ai) => `<button class="area" type="button" data-area="${si}:${ai}">
          <span class="area-t"><b>${esc(a.name)}</b>${a.sub ? `<small>${esc(a.sub)}</small>` : ''}</span>${chevR}</button>`)}
      </div>
    </section>`).join('');
}
function toggle(e) {
  const h = e.target.closest('.sec-head'); if (!h) return false;
  const set = open[h.dataset.w], id = h.dataset.sec;
  set.has(id) ? set.delete(id) : set.add(id);
  h.closest('.sec').classList.toggle('open', set.has(id));
  h.setAttribute('aria-expanded', String(set.has(id)));
  return true;
}
document.getElementById('aree').addEventListener('click', e => {
  if (toggle(e)) return;
  const i = e.target.closest('[data-intro]');
  if (i) { const s = D.sections[+i.dataset.intro]; return edit(s.title, s.intro, t => { s.intro = t; saveData(); renderAree(); }); }
  const a = e.target.closest('[data-area]');
  if (a) { const [si, ai] = a.dataset.area.split(':').map(Number); openArea(si, ai); }
});

/** Foglio dell'area: ragione e missione, entrambe modificabili. */
function openArea(si, ai) {
  const a = D.sections[si].areas[ai];
  document.getElementById('ar-label').textContent = a.group ? `${a.group} · ${a.name}` : a.name;
  const f = (k, lbl) => `<div><div class="ar-lbl">${lbl}</div><button class="ed${a[k] ? '' : ' empty'}" type="button" data-f="${k}">${nl(a[k]) || 'Tocca per scrivere'}</button></div>`;
  const body = document.getElementById('ar-body');
  body.innerHTML = f('ragione', 'Ragione') + f('missione', 'Missione');
  body.onclick = e => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    const k = b.dataset.f;
    closeSheet(arOv);
    edit(`${a.name} · ${k === 'ragione' ? 'Ragione' : 'Missione'}`, a[k], t => { a[k] = t; saveData(); openArea(si, ai); });
  };
  openSheet('ar-overlay');
}

// ─── Goals ──────────────────────────────────────────────────────────────
function renderGoals() {
  const el = document.getElementById('tab-goals');
  if (!D.sections.length) { el.innerHTML = '<div class="dr-card dr-empty">Nessun goal.</div>'; return; }
  const hasG = a => G.goals[a.id] && (G.goals[a.id].macro.length || G.goals[a.id].micro.length);
  el.innerHTML = D.sections.filter(s => s.areas.some(hasG)).map(s0 => {
    const s = { ...s0, areas: s0.areas.filter(hasG) };
    const nMac = s.areas.reduce((n, a) => n + (G.goals[a.id]?.macro.length || 0), 0);
    const nMic = s.areas.reduce((n, a) => n + (G.goals[a.id]?.micro.length || 0), 0);
    return `<section class="dr-card sec${open.goals.has(s.id) ? ' open' : ''}">
      ${secHead(s, `${nMac} macro · ${nMic} micro`, 'goals')}
      <div class="sec-body">${s.areas.map(a => {
        const g = G.goals[a.id] || { macro: [], micro: [] };
        return `<div class="g-area">
          <div class="g-name">${a.group ? `<small>${esc(a.group)} · </small>` : ''}${esc(a.name)}</div>
          <div class="g-lbl">Macro goal</div>
          ${g.macro.length ? `<ul class="g-list">${g.macro.map((m, i) => `<li class="g-it"><span class="g-tag mac">${esc(m.n)}</span><button class="ed" type="button" data-g="${esc(a.id)}" data-k="macro" data-i="${i}">${esc(m.t)}</button></li>`).join('')}</ul>` : '<div class="g-none">Da definire</div>'}
          <div class="g-lbl">Micro goal</div>
          ${g.micro.length ? `<ul class="g-list">${g.micro.map((m, i) => `<li class="g-it"><span class="g-tag mic">${esc((m.m || []).join('·') || '—')}</span><button class="ed" type="button" data-g="${esc(a.id)}" data-k="micro" data-i="${i}">${esc(m.t)}</button></li>`).join('')}</ul>` : '<div class="g-none">Da definire</div>'}
        </div>`;
      }).join('')}</div>
    </section>`;
  }).join('');
}
/** Rinumera le macro (M1, M2…) e aggiorna i riferimenti dei micro dopo una cancellazione. */
function renumber(g) {
  const map = {};  // M2 eliminato: M3 diventa M2 e i micro che puntavano a M3 ora puntano a M2; quelli solo su M2 restano senza macro
  g.macro.forEach((m, i) => { map[m.n] = 'M' + (i + 1); m.n = 'M' + (i + 1); });
  g.micro.forEach(m => { m.m = (m.m || []).map(x => map[x]).filter(Boolean); });
}
document.getElementById('tab-goals').addEventListener('click', e => {
  if (toggle(e)) return;
  const b = e.target.closest('[data-k]'); if (!b) return;
  const g = goalsOf(b.dataset.g), list = g[b.dataset.k], i = +b.dataset.i, it = list[i];
  const del = () => { list.splice(i, 1); if (b.dataset.k === 'macro') renumber(g); saveGoals(); renderGoals(); };
  if (b.dataset.k === 'macro') edit(`Macro goal ${it.n}`, it.t, t => { it.t = t; saveGoals(); renderGoals(); }, { del });
  else edit('Micro goal', it.t, (t, m) => { it.t = t; it.m = m; saveGoals(); renderGoals(); }, { macros: g.macro, picked: it.m || [], del });
});

// ─── Avvio ──────────────────────────────────────────────────────────────
function renderAll() { renderValues(); renderMission(); renderAree(); renderGoals(); }
renderAll();
renderLife(null);

waitForUser().then(async () => {
  const [d, o, p, prof] = await Promise.all([getDoc(ref('data')), getDoc(ref('obiettivi')), getDoc(doc(db, 'users', auth.currentUser.uid, 'macros', 'profiles')), loadProfilo()]);
  const dd = d.exists() ? d.data() : {};
  if (dd.v === 2) { D.values = dd.values || {}; D.mission = dd.mission || ''; D.sections = dd.sections || []; }
  const od = o.exists() ? o.data() : {};
  if (od.v === 2) G.goals = od.goals || {};
  renderAll();
  renderLife(conProfilo(p.exists() ? p.data().tdeeForm : null, prof));
  addEventListener('zen:profilo', e => renderLife(conProfilo(p.exists() ? p.data().tdeeForm : null, e.detail)));
}).catch(e => console.error('direction', e));
