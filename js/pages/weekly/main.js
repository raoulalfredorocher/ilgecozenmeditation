/**
 * main.js — Weekly Check-in: sei passi a tutto schermo che scorrono come un racconto.
 *
 * Settimana: da lunedì a domenica; la chiave è la data della domenica (AAAA-MM-GG).
 * Si apre sulla settimana in corso, oppure su quella indicata da ?w=AAAA-MM-GG (link della mail).
 *
 * Dati (users/{uid}/…):
 *   direction/weekly_checkin/settimane/{domenica}  il check-in della settimana (bozza finché non si completa):
 *     { settimana, dal, stato: 'bozza'|'completo', completedAt, updatedAt,
 *       racconto: { titolo, testo, diarioId }, emozioni: { keys[], testo, ids{ key: [col, id] } },
 *       valori: { amore|prosperita|serenita: { stato: 'si'|'parziale'|'no', quando } },
 *       bucket: { id, titolo, passo, todoist: { id, url } }, riflessione: { apprezzo, errore },
 *       contatti: [{ id, nome }] }
 *   mental_diary/{id}                               voce del diario (data = domenica, tags ['weekly-review'])
 *   emozioni_entries/{famiglia}/log/{id}            appunto dell'emozione, come in Mental Health
 *   bucket_list, crm_contacts                       solo lettura
 *   direction/todoist                               token di Todoist (lo stesso di Skin care)
 */
import { doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection } from '../../core/firestore.js';
import { db, auth } from '../../core/firebase.js';
import { waitForUser } from '../../core/auth-guard.js';
import { subscribeBucketList, subscribeContacts } from '../../core/db.js';
import { escapeHtml as esc, safeUrl } from '../../core/dom.js';
import { EMOTIONS, FAMILIES, labelOf, familyOf } from '../mentale/data.js';
import { primaryWheelSVG, familyWheelSVG, setFamilyHub } from '../mentale/wheel.js';

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const MESI_BREVI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const VALUES = [
  { k: 'amore', name: 'Amore', kj: '愛' },
  { k: 'prosperita', name: 'Prosperità', kj: '繁栄' },
  { k: 'serenita', name: 'Serenità', kj: '平穏' },
];
const STATI = { si: 'Sì', parziale: 'Parziale', no: 'No' };
const TRI = [
  { pts: '150,8 220,129 80,129', c: [150, 82] },
  { pts: '80,129 150,250 10,250', c: [80, 203] },
  { pts: '220,129 290,250 150,250', c: [220, 203] },
];
const LS_TOKEN = 'zen_todoist_token';

// ─── Settimana ──────────────────────────────────────────────────────────────
/** Domenica della settimana (lunedì–domenica) che contiene `d`. */
const sundayOf = d => addDays(d, (7 - d.getDay()) % 7);
const param = new URLSearchParams(location.search).get('w');
const SUN = sundayOf(param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? parseIso(param) : new Date());
const W = iso(SUN), MON = addDays(SUN, -6);
const weekLabel = MON.getMonth() === SUN.getMonth()
  ? `${MON.getDate()}–${SUN.getDate()} ${MESI[SUN.getMonth()]}`
  : `${MON.getDate()} ${MESI_BREVI[MON.getMonth()]} – ${SUN.getDate()} ${MESI_BREVI[SUN.getMonth()]}`;

// ─── Stato ──────────────────────────────────────────────────────────────────
let rec = { racconto: {}, emozioni: { keys: [], testo: '', ids: {} }, valori: {}, bucket: {}, riflessione: {}, contatti: [] };
let dreams = [], contacts = [];
let cur = 0;
let fam = null;            // famiglia aperta nella ruota (null = le sei di base)
let showAllDreams = false;
let peopleQuery = '';
let token = '';
try { token = localStorage.getItem(LS_TOKEN) || ''; } catch { /* ok */ }

const uid = () => auth.currentUser?.uid;
const weekRef = w => doc(db, 'users', uid(), 'direction', 'weekly_checkin', 'settimane', w);
const weeksCol = () => collection(db, 'users', uid(), 'direction', 'weekly_checkin', 'settimane');
const diaryCol = () => collection(db, 'users', uid(), 'mental_diary');
const diaryRef = id => doc(db, 'users', uid(), 'mental_diary', id);
const emoSafe = key => key.replace(/[^a-zA-Z0-9_À-ɏ]/g, '_');
const emoCol = key => collection(db, 'users', uid(), 'emozioni_entries', emoSafe(key), 'log');
const emoRef = (key, id) => doc(db, 'users', uid(), 'emozioni_entries', emoSafe(key), 'log', id);

let saveTimer;
/** Salva la bozza della settimana (subito o dopo una breve pausa mentre scrivi). */
function persist(now = false) {
  clearTimeout(saveTimer);
  const go = () => setDoc(weekRef(W), { ...rec, settimana: W, dal: iso(MON), stato: rec.stato || 'bozza', updatedAt: Date.now() })
    .catch(e => console.warn('weekly salva', e));
  if (now) return go();
  saveTimer = setTimeout(go, 700);
}

// ─── Schermate ──────────────────────────────────────────────────────────────
const SLIDES = [
  { id: 'hello', render: slideHello },
  { id: 'racconto', render: slideRacconto },
  { id: 'emozioni', render: slideEmozioni },
  { id: 'valori', render: slideValori },
  { id: 'bucket', render: slideBucket },
  { id: 'riflessione', render: slideRiflessione },
  { id: 'persone', render: slidePersone },
  { id: 'fine', render: slideFine },
];
const stepTag = n => `<div class="wk-step">Step ${n} di 6</div>`;
const tick = '<span class="tick">✓</span>';

function slideHello() {
  const ora = new Date().getHours();
  const saluto = ora < 13 ? 'Buongiorno' : ora < 18 ? 'Buon pomeriggio' : 'Buonasera';
  const done = rec.stato === 'completo';
  return `<section class="wk-slide wk-hello">
    <div class="wk-step">Weekly Check-in</div>
    <div class="wk-big">${saluto}.</div>
    <h1 class="wk-h">La tua settimana<br/>${esc(weekLabel)}</h1>
    <p class="wk-p">Sei passi, pochi minuti: racconto, emozioni, valori, un sogno, una riflessione e due persone da sentire.</p>
    ${done ? '<div class="wk-done-badge">✓ Check-in già completato: puoi rivederlo</div>' : ''}
    <div class="wk-swipe"><i>→</i> Scorri o tocca Avanti</div>
  </section>`;
}

function slideRacconto() {
  const r = rec.racconto || {};
  return `<section class="wk-slide">
    ${stepTag(1)}
    <h2 class="wk-h">Raccontami la settimana</h2>
    <p class="wk-p">O qualcosa di rilevante che è successo.</p>
    <div class="wk-card">
      <label class="wk-lbl" for="rc-t">Titolo</label>
      <input class="wk-in" id="rc-t" maxlength="120" value="${esc(r.titolo || '')}" placeholder="Una frase per ricordarla"/>
      <label class="wk-lbl" for="rc-d">Descrizione</label>
      <textarea class="wk-in" id="rc-d" placeholder="Com'è andata?">${esc(r.testo || '')}</textarea>
    </div>
    <button type="button" class="wk-btn${r.diarioId ? ' ok' : ''}" id="rc-save">${r.diarioId ? `${tick} Salvato nel Diario` : 'Salva nel Diario'}</button>
    <p class="wk-note">Va nel Diario di Mental Health con la data di domenica ${SUN.getDate()} ${MESI[SUN.getMonth()]} e il tag #weekly-review.</p>
  </section>`;
}

function slideEmozioni() {
  const e = rec.emozioni;
  const saved = Object.keys(e.ids || {}).length > 0;
  return `<section class="wk-slide">
    ${stepTag(2)}
    <h2 class="wk-h">Hai provato qualcuna di queste emozioni?</h2>
    <div class="wk-wheel no-swipe" id="emo-wheel"></div>
    <div class="wk-chips" id="emo-chips"></div>
    <div class="wk-card">
      <label class="wk-lbl" for="emo-t">Il contesto</label>
      <textarea class="wk-in sm" id="emo-t" placeholder="Quando le hai sentite, cosa le ha accese?">${esc(e.testo || '')}</textarea>
    </div>
    <button type="button" class="wk-btn${saved ? ' ok' : ''}" id="emo-save">${saved ? `${tick} Emozioni salvate` : 'Salva emozioni'}</button>
  </section>`;
}

function triSVG(cls = 'wk-tri') {
  return `<svg class="${cls}" viewBox="0 0 300 258" role="group" aria-label="Triforza dei valori">
    ${TRI.map((t, i) => {
      const v = VALUES[i], st = rec.valori?.[v.k]?.stato || '';
      return `<polygon class="tri t${i} ${st}" points="${t.pts}" data-v="${v.k}" tabindex="0" role="button" aria-label="${v.name}${st ? ': ' + STATI[st] : ''}"/>
        <text class="kj" x="${t.c[0]}" y="${t.c[1]}">${v.kj}</text>
        <text class="nm" x="${t.c[0]}" y="${t.c[1] + 28}">${v.name}</text>`;
    }).join('')}
  </svg>`;
}

function slideValori() {
  return `<section class="wk-slide">
    ${stepTag(3)}
    <h2 class="wk-h">Verifica la coerenza con i tuoi valori</h2>
    <p class="wk-p">Tocca un triangolo: sei stato fedele ad Amore, Prosperità e Serenità?</p>
    <div id="tri-host">${triSVG()}</div>
    <div class="wk-legend"><span style="--c:var(--yes)">Sì</span><span style="--c:var(--part)">Parziale</span><span style="--c:var(--no)">No</span></div>
    <div class="wk-vals" id="tri-vals">${valsHTML()}</div>
  </section>`;
}
function valsHTML() {
  return VALUES.map(v => {
    const x = rec.valori?.[v.k] || {};
    return `<button type="button" class="wk-val" data-v="${v.k}"><span class="dot ${x.stato || ''}"></span>
      <span><b>${v.name}${x.stato ? ` · ${STATI[x.stato]}` : ''}</b><small>${esc(x.quando || 'Tocca per rispondere')}</small></span></button>`;
  }).join('');
}

function slideBucket() {
  return `<section class="wk-slide">
    ${stepTag(4)}
    <h2 class="wk-h">Pianifica un passo verso un sogno</h2>
    <p class="wk-p">Scegli un obiettivo della tua Bucket List e decidi la prossima micro-azione concreta.</p>
    <div id="bk-host"></div>
  </section>`;
}
function bucketHTML() {
  const active = dreams.filter(d => !d.done);
  if (!active.length) return `<p class="wk-empty">Nessun sogno da realizzare nella Bucket List. <a class="wk-link" href="bucket-list.html">Aggiungine uno</a></p>`;
  const b = rec.bucket || {};
  const shown = showAllDreams ? active : active.slice(0, 6);
  if (!showAllDreams && b.id && !shown.some(d => d._docId === b.id)) {
    const sel = active.find(d => d._docId === b.id); if (sel) shown[shown.length - 1] = sel;
  }
  return `<div class="wk-dreams">${shown.map(d => {
      const img = d.img ? safeUrl(d.img) : '';
      return `<button type="button" class="wk-dream${img ? ' img' : ''}" data-d="${esc(d._docId)}" aria-pressed="${b.id === d._docId}"${img ? ` style="background-image:url('${esc(img)}')"` : ''}><span>${esc(d.title || 'Senza titolo')}</span></button>`;
    }).join('')}</div>
    ${active.length > 6 && !showAllDreams ? `<button type="button" class="wk-more" id="bk-more">Mostra tutti (${active.length})</button>` : ''}
    ${b.id ? `<div class="wk-card">
      <label class="wk-lbl" for="bk-p">Prossimo passo per «${esc(b.titolo || '')}»</label>
      <input class="wk-in" id="bk-p" maxlength="200" value="${esc(b.passo || '')}" placeholder="Es. chiedere tre preventivi"/>
      <button type="button" class="wk-btn${b.todoist?.id ? ' ok' : ''}" id="bk-add">${b.todoist?.id ? `${tick} Nei task di lunedì` : 'Aggiungi ai task della prossima settimana'}</button>
      <p class="wk-note" id="bk-note">${b.todoist?.id ? `Task in Todoist per lunedì ${addDays(SUN, 1).getDate()} ${MESI[addDays(SUN, 1).getMonth()]}. <a href="${esc(b.todoist.url)}" target="_blank" rel="noopener">Apri</a>` : `Diventa una task Todoist con scadenza lunedì ${addDays(SUN, 1).getDate()} ${MESI[addDays(SUN, 1).getMonth()]}.`}</p>
    </div>` : ''}`;
}

function slideRiflessione() {
  const r = rec.riflessione || {};
  return `<section class="wk-slide">
    ${stepTag(5)}
    <h2 class="wk-h">Riflessione e apprendimento</h2>
    <div class="wk-card">
      <label class="wk-lbl" for="rf-a">Una cosa che ho apprezzato di me</label>
      <textarea class="wk-in sm" id="rf-a" maxlength="600" placeholder="Questa settimana mi è piaciuto come…">${esc(r.apprezzo || '')}</textarea>
    </div>
    <div class="wk-card">
      <label class="wk-lbl" for="rf-e">Un errore e cosa ho imparato</label>
      <textarea class="wk-in sm" id="rf-e" maxlength="600" placeholder="Ho sbagliato quando… e ho imparato che…">${esc(r.errore || '')}</textarea>
    </div>
    <p class="wk-note">Si salva da solo nello storico del check-in.</p>
  </section>`;
}

function slidePersone() {
  return `<section class="wk-slide">
    ${stepTag(6)}
    <h2 class="wk-h">Scegli 2 persone da contattare</h2>
    <p class="wk-p">Cerca nel tuo CRM personale chi vuoi sentire questa settimana.</p>
    <div id="pp-host"></div>
    <a class="wk-link" href="armonia-sociale.html?da=weekly&amp;w=${W}">Apri Armonia Sociale →</a>
  </section>`;
}

// ─── Contatti: ricerca nella rubrica di Armonia Sociale ─────────────────────
function person(c) {
  const nome = `${c.nome || ''} ${c.cognome || ''}`.trim() || 'Senza nome';
  return { id: c._docId, nome, bestie: !!(c.isBestie ?? c.besties), foto: safeUrl(c.foto || c.fotoUrl || ''), place: c.paese || c.abita || '' };
}
function personRow(p) {
  const on = rec.contatti.some(x => x.id === p.id);
  const ini = p.nome.split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
  const sub = [p.bestie && '★ Bestie', p.place].filter(Boolean).join(' · ');
  return `<button type="button" class="wk-person" data-p="${esc(p.id)}" aria-pressed="${on}">
    ${p.foto ? `<img class="av" src="${esc(p.foto)}" alt="" referrerpolicy="no-referrer" loading="lazy"/>` : `<span class="av">${esc(ini)}</span>`}
    <span class="tx"><b>${esc(p.nome)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="ck">✓</span></button>`;
}
function peopleHTML() {
  if (!contacts.length) return '<p class="wk-empty">Nessun contatto in Armonia Sociale.</p>';
  const chosen = rec.contatti.map(x => contacts.find(c => c._docId === x.id)).filter(Boolean).map(person);
  const q = peopleQuery.trim().toLowerCase();
  const found = q ? contacts.map(person).filter(p => p.nome.toLowerCase().includes(q) && !chosen.some(s => s.id === p.id))
    .sort((a, b) => a.nome.localeCompare(b.nome)).slice(0, 8) : [];
  return `${chosen.length ? `<div class="wk-people">${chosen.map(personRow).join('')}</div>` : ''}
    <div class="wk-card">
      <label class="wk-lbl" for="pp-q">Cerca nella tua rubrica</label>
      <input class="wk-in" id="pp-q" type="search" value="${esc(peopleQuery)}" placeholder="Nome o cognome" autocomplete="off"/>
      <div class="wk-people" id="pp-found">${found.map(personRow).join('')}${q && !found.length ? '<p class="wk-empty">Nessun contatto trovato.</p>' : ''}</div>
    </div>
    <p class="wk-note">${rec.contatti.length}/2 scelti${rec.contatti.length ? ': ' + rec.contatti.map(x => esc(x.nome)).join(', ') : ''}.</p>`;
}

// ─── Riepilogo finale ───────────────────────────────────────────────────────
function slideFine() {
  const done = rec.stato === 'completo';
  const nEmo = rec.emozioni.keys.length;
  const val = VALUES.map(v => rec.valori?.[v.k]?.stato).filter(Boolean);
  return `<section class="wk-slide">
    <div class="wk-step">La tua settimana in breve</div>
    <h2 class="wk-h xl">${done ? 'Archiviata.' : 'Ecco fatto.'}</h2>
    <div class="wk-wrap">
      <div class="wk-tile w"><span class="t">Il racconto</span><span class="v">${esc(rec.racconto?.titolo || '—')}</span></div>
      <div class="wk-tile"><span class="n">${nEmo}</span><span class="t">${nEmo === 1 ? 'emozione' : 'emozioni'}</span></div>
      <div class="wk-tile"><span class="n">${val.filter(s => s === 'si').length}/3</span><span class="t">valori rispettati</span></div>
      <div class="wk-tile w">${triSVG('wk-tri')}</div>
      <div class="wk-tile w"><span class="t">Prossimo passo</span><span class="v">${rec.bucket?.passo ? `${esc(rec.bucket.passo)} · <i>${esc(rec.bucket.titolo || '')}</i>` : '—'}</span></div>
      <div class="wk-tile w"><span class="t">Da contattare</span><span class="v">${rec.contatti.length ? rec.contatti.map(x => esc(x.nome)).join(' · ') : '—'}</span></div>
    </div>
    <button type="button" class="wk-btn${done ? ' ok' : ''}" id="wk-complete">${done ? `${tick} Check-in completato` : 'Completa Weekly Check-in'}</button>
    <button type="button" class="wk-btn ghost" id="wk-hist-open2">Vedi lo storico</button>
  </section>`;
}

// ─── Disegno e navigazione ──────────────────────────────────────────────────
function renderSlide(i) {
  const host = $('wk-deck');
  const old = host.querySelector('.wk-slide.on');
  const tmp = document.createElement('div');
  tmp.innerHTML = SLIDES[i].render().trim();
  const el = tmp.firstElementChild;
  el.dataset.i = i;
  host.append(el);
  afterRender(SLIDES[i].id, el);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (old) { old.classList.remove('on'); if (+old.dataset.i < i) old.classList.add('left'); setTimeout(() => old.remove(), 600); }
    if (old && +old.dataset.i > i) { el.style.transition = 'none'; el.style.transform = 'translateX(-30%)'; el.offsetWidth; el.style.transition = ''; el.style.transform = ''; }
    el.classList.add('on');
  }));
  document.body.dataset.tone = String(i);
  $('wk-bars').innerHTML = SLIDES.map((_, k) => `<span class="${k <= i ? 'done' : ''}"><i></i></span>`).join('');
  $('wk-prev').hidden = i === 0;
  $('wk-next').hidden = i === SLIDES.length - 1;
  $('wk-next').textContent = i === 0 ? 'Iniziamo' : i === SLIDES.length - 2 ? 'Vedi il riepilogo' : 'Avanti';
}
function go(i) {
  if (i < 0 || i >= SLIDES.length || i === cur) return;
  flushInputs();
  cur = i;
  renderSlide(i);
}
$('wk-next').addEventListener('click', () => go(cur + 1));
$('wk-prev').addEventListener('click', () => go(cur - 1));
document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea, select') || !$('wk-modal').hidden || !$('wk-hist').hidden) return;
  if (e.key === 'ArrowRight') go(cur + 1);
  if (e.key === 'ArrowLeft') go(cur - 1);
});

// scorrimento col dito: orizzontale deciso, non sopra i campi o la ruota
let sx = 0, sy = 0, swOk = false;
$('wk-deck').addEventListener('touchstart', e => {
  const t = e.touches[0]; sx = t.clientX; sy = t.clientY;
  swOk = !e.target.closest('input, textarea, select, .no-swipe');
}, { passive: true });
$('wk-deck').addEventListener('touchend', e => {
  if (!swOk) return;
  const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) go(cur + (dx < 0 ? 1 : -1));
}, { passive: true });

/** Copia nel record ciò che è scritto nei campi visibili (prima di cambiare schermata). */
function flushInputs() {
  const v = id => $(id)?.value;
  if ($('rc-t')) rec.racconto = { ...rec.racconto, titolo: v('rc-t').trim(), testo: v('rc-d').trim() };
  if ($('emo-t')) rec.emozioni.testo = v('emo-t').trim();
  if ($('bk-p')) rec.bucket = { ...rec.bucket, passo: v('bk-p').trim() };
  if ($('rf-a')) rec.riflessione = { apprezzo: v('rf-a').trim(), errore: v('rf-e').trim() };
}

function setBtn(btn, ok, label) {
  btn.disabled = false;
  btn.classList.toggle('ok', ok);
  btn.innerHTML = ok ? `${tick} ${label}` : label;
}

function afterRender(id, el) {
  // ogni campo scritto salva la bozza da solo
  el.querySelectorAll('input.wk-in:not([type=search]), textarea.wk-in').forEach(i => i.addEventListener('input', () => { flushInputs(); persist(); }));
  if (id === 'racconto') {
    const btn = $('rc-save');
    el.querySelectorAll('#rc-t, #rc-d').forEach(i => i.addEventListener('input', () => { if (rec.racconto.diarioId) setBtn(btn, false, 'Aggiorna nel Diario'); }));
    btn.addEventListener('click', saveRacconto);
  }
  if (id === 'emozioni') { drawWheel(); $('emo-save').addEventListener('click', saveEmozioni); $('emo-t').addEventListener('input', () => { if (Object.keys(rec.emozioni.ids || {}).length) setBtn($('emo-save'), false, 'Aggiorna emozioni'); }); }
  if (id === 'valori') {
    el.addEventListener('click', e => { const t = e.target.closest('[data-v]'); if (t) openValue(t.dataset.v); });
    el.addEventListener('keydown', e => { const t = e.target.closest('polygon[data-v]'); if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openValue(t.dataset.v); } });
  }
  if (id === 'bucket') drawBucket();
  if (id === 'persone') drawPeople();
  if (id === 'fine') {
    $('wk-complete').addEventListener('click', complete);
    $('wk-hist-open2').addEventListener('click', openHistory);
    el.querySelectorAll('.tri').forEach(t => { t.style.cursor = 'default'; });
  }
}

// ─── Step 1: Diario ─────────────────────────────────────────────────────────
async function saveRacconto() {
  flushInputs();
  const { titolo, testo, diarioId } = rec.racconto;
  const btn = $('rc-save');
  if (!titolo && !testo) { btn.textContent = 'Scrivi almeno il titolo'; setTimeout(() => setBtn(btn, false, 'Salva nel Diario'), 1600); return; }
  btn.disabled = true; btn.textContent = 'Salvo…';
  const now = new Date();
  const payload = { titolo, testo, data: W, ora: `${pad(now.getHours())}:${pad(now.getMinutes())}`, tags: ['weekly-review'], weekly: W };
  try {
    if (diarioId) await updateDoc(diaryRef(diarioId), payload);
    else rec.racconto.diarioId = (await addDoc(diaryCol(), { ...payload, emozioni: [], createdAt: Date.now() })).id;
    await persist(true);
    setBtn(btn, true, 'Salvato nel Diario');
  } catch (e) {
    console.error('weekly diario', e);
    setBtn(btn, false, 'Non salvato: riprova');
  }
}

// ─── Step 2: ruota delle emozioni ───────────────────────────────────────────
function drawWheel() {
  const host = $('emo-wheel');
  const sel = new Set(rec.emozioni.keys);
  if (!fam) {
    host.innerHTML = `<div class="wk-wheel-head"><span>Tocca un'emozione di base per vedere le sfumature</span></div>${primaryWheelSVG()}`;
    host.querySelectorAll('.cell').forEach(c => c.classList.toggle('sel', [...sel].some(k => EMOTIONS[k]?.family === c.dataset.key)));
  } else {
    const f = FAMILIES.find(x => x.key === fam);
    host.innerHTML = `<div class="wk-wheel-head"><button type="button" id="emo-back">← Tutte</button><span>Tocca per scegliere, anche più di una</span></div>${familyWheelSVG(fam)}`;
    host.querySelectorAll('.cell').forEach(c => c.classList.toggle('sel', sel.has(c.dataset.key)));
    const svg = host.querySelector('svg');
    const inFam = [...sel].filter(k => EMOTIONS[k]?.family === fam);
    setFamilyHub(svg, f.label, sel.has(fam) ? `${f.label} ✓` : inFam.length ? `${inFam.length} scelte` : '');
    $('emo-back').addEventListener('click', () => { fam = null; drawWheel(); });
  }
  drawChips();
}
$('wk-deck').addEventListener('click', e => {
  const wheel = e.target.closest('#emo-wheel');
  if (!wheel) return;
  const cell = e.target.closest('.cell');
  if (!fam) { if (cell) { fam = cell.dataset.key; drawWheel(); } return; }
  const key = cell ? cell.dataset.key : e.target.closest('.fhub-g') ? fam : null;
  if (!key) return;
  toggleEmotion(key);
  drawWheel();
});
function toggleEmotion(key) {
  const k = rec.emozioni.keys;
  const i = k.indexOf(key);
  if (i >= 0) k.splice(i, 1); else k.push(key);
  if (Object.keys(rec.emozioni.ids || {}).length) setBtn($('emo-save'), false, 'Aggiorna emozioni');
  persist();
}
function drawChips() {
  const host = $('emo-chips');
  if (!host) return;
  host.innerHTML = rec.emozioni.keys.length
    ? rec.emozioni.keys.map(k => `<button type="button" class="wk-chip" data-chip="${esc(k)}" style="--c:${familyOf(k)?.color || '#fff'}">${esc(labelOf(k))} <b>×</b></button>`).join('')
    : '<span class="wk-empty">Nessuna emozione scelta: puoi anche passare oltre.</span>';
  host.querySelectorAll('[data-chip]').forEach(b => b.addEventListener('click', () => { toggleEmotion(b.dataset.chip); drawWheel(); }));
}
/** Un appunto per ogni emozione scelta, nella raccolta della sua famiglia (come fa Mental Health). */
async function saveEmozioni() {
  flushInputs();
  const btn = $('emo-save');
  const { keys, testo } = rec.emozioni;
  const ids = rec.emozioni.ids || (rec.emozioni.ids = {});
  if (!keys.length && !Object.keys(ids).length) { btn.textContent = 'Scegli almeno un\'emozione'; setTimeout(() => setBtn(btn, false, 'Salva emozioni'), 1600); return; }
  btn.disabled = true; btn.textContent = 'Salvo…';
  const ts = Math.min(Date.now(), SUN.getTime());
  const text = testo || 'Weekly check-in';
  try {
    for (const [k, [col, id]] of Object.entries(ids)) {
      if (!keys.includes(k)) { await deleteDoc(emoRef(col, id)); delete ids[k]; }
    }
    for (const k of keys) {
      const e = EMOTIONS[k];
      const home = e.level > 1 ? e.family : k;
      const tag = e.level > 1 ? k : null;
      if (ids[k]) await updateDoc(emoRef(ids[k][0], ids[k][1]), { text, ts });
      else ids[k] = [home, (await addDoc(emoCol(home), { kind: 'note', text, ts, tag, weekly: W, createdAt: Date.now() })).id];
    }
    await persist(true);
    setBtn(btn, true, keys.length ? 'Emozioni salvate' : 'Emozioni tolte');
  } catch (err) {
    console.error('weekly emozioni', err);
    setBtn(btn, false, 'Non salvate: riprova');
  }
}

// ─── Step 3: Triforza ───────────────────────────────────────────────────────
function openValue(k) {
  const v = VALUES.find(x => x.k === k);
  const x = rec.valori?.[k] || {};
  let stato = x.stato || '';
  $('wk-modal-body').innerHTML = `
    <h3 id="wk-modal-title">${v.kj} ${v.name}</h3>
    <p class="s">Questa settimana sei stato coerente con questo valore?</p>
    <div class="wk-seg" role="group" aria-label="Coerenza">${Object.entries(STATI).map(([s, l]) => `<button type="button" data-s="${s}" aria-pressed="${stato === s}">${l}</button>`).join('')}</div>
    <label class="s" for="vl-q"><b>Quando e in che occasione?</b></label>
    <textarea id="vl-q" placeholder="Gli episodi che lo raccontano">${esc(x.quando || '')}</textarea>
    <button type="button" class="wk-btn" id="vl-ok">Fatto</button>`;
  const m = $('wk-modal');
  m.hidden = false;
  m.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => {
    stato = stato === b.dataset.s ? '' : b.dataset.s;
    m.querySelectorAll('[data-s]').forEach(o => o.setAttribute('aria-pressed', String(o.dataset.s === stato)));
    rec.valori = { ...rec.valori, [k]: { stato, quando: $('vl-q').value.trim() } };
    refreshTri();
  }));
  $('vl-ok').addEventListener('click', () => {
    rec.valori = { ...rec.valori, [k]: { stato, quando: $('vl-q').value.trim() } };
    refreshTri(); persist(true); closeModal();
  });
}
function refreshTri() {
  const host = $('tri-host'); if (host) host.innerHTML = triSVG();
  host?.querySelectorAll('.tri').forEach(t => { t.style.animation = 'none'; });
  const vals = $('tri-vals'); if (vals) vals.innerHTML = valsHTML();
}
function closeModal() {
  const m = $('wk-modal');
  if (m.hidden) return;
  const k = m.querySelector('#vl-q') && Object.keys(rec.valori || {}).length;
  if (k) persist(true);
  m.hidden = true;
}
$('wk-modal').addEventListener('click', e => { if (e.target.id === 'wk-modal') { closeModal(); } });

// ─── Step 4: Bucket list → Todoist ──────────────────────────────────────────
function drawBucket() {
  const host = $('bk-host');
  if (!host) return;
  host.innerHTML = bucketHTML();
  host.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => {
    flushInputs();
    const d = dreams.find(x => x._docId === b.dataset.d);
    rec.bucket = rec.bucket?.id === d._docId ? {} : { id: d._docId, titolo: d.title || '', passo: '' };
    persist(); drawBucket();
    if (rec.bucket.id) setTimeout(() => $('bk-p')?.focus({ preventScroll: true }), 60);
  }));
  $('bk-more')?.addEventListener('click', () => { showAllDreams = true; drawBucket(); });
  $('bk-p')?.addEventListener('input', () => { flushInputs(); persist(); if (rec.bucket.todoist?.id) setBtn($('bk-add'), false, 'Aggiorna la task'); });
  $('bk-add')?.addEventListener('click', addTask);
}
async function loadToken() {
  if (token) return token;
  try { const t = (await getDoc(doc(db, 'users', uid(), 'direction', 'todoist'))).data()?.token; if (t) { token = t; localStorage.setItem(LS_TOKEN, t); } } catch { /* nessun token */ }
  return token;
}
async function addTask() {
  flushInputs();
  const btn = $('bk-add'), note = $('bk-note');
  const b = rec.bucket;
  if (!b.passo) { $('bk-p').focus(); return; }
  btn.disabled = true; btn.textContent = 'Invio a Todoist…';
  if (!(await loadToken())) {
    setBtn(btn, false, 'Aggiungi ai task della prossima settimana');
    note.innerHTML = 'Il passo è salvato nel check-in. Per mandarlo a Todoist collega prima il token in <a href="personal-brand.html">Personal brand → Skin care</a>.';
    persist(true);
    return;
  }
  const mon = iso(addDays(SUN, 1));
  const body = JSON.stringify({ content: b.passo, description: `Bucket list: ${b.titolo} · Weekly check-in ${weekLabel}`, due_date: mon });
  try {
    const url = b.todoist?.id ? `https://api.todoist.com/api/v1/tasks/${encodeURIComponent(b.todoist.id)}` : 'https://api.todoist.com/api/v1/tasks';
    const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body });
    if (res.status === 401 || res.status === 403) throw new Error('token Todoist non valido');
    if (!res.ok) throw new Error('Todoist risponde ' + res.status);
    const t = await res.json();
    rec.bucket.todoist = { id: t.id, url: `https://app.todoist.com/app/task/${t.id}` };
    await persist(true);
    drawBucket();
  } catch (e) {
    console.error('weekly todoist', e);
    setBtn(btn, false, 'Riprova');
    note.textContent = `Todoist non ha accettato la task (${e.message}). Il passo resta salvato nel check-in.`;
    persist(true);
  }
}

// ─── Step 6: persone ────────────────────────────────────────────────────────
function drawPeople() {
  const host = $('pp-host');
  if (!host) return;
  const focus = document.activeElement?.id === 'pp-q';
  host.innerHTML = peopleHTML();
  const q = $('pp-q');
  if (q) {
    if (focus) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
    q.addEventListener('input', () => { peopleQuery = q.value; drawPeople(); });
  }
  host.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.p;
    const i = rec.contatti.findIndex(x => x.id === id);
    if (i >= 0) rec.contatti.splice(i, 1);
    else {
      peopleQuery = '';
      if (rec.contatti.length >= 2) rec.contatti.shift();
      const c = contacts.find(x => x._docId === id);
      rec.contatti.push({ id, nome: person(c).nome });
    }
    persist(); drawPeople();
  }));
}

// ─── Chiusura ───────────────────────────────────────────────────────────────
async function complete() {
  flushInputs();
  const btn = $('wk-complete');
  btn.disabled = true; btn.textContent = 'Archivio…';
  rec.stato = 'completo';
  rec.completedAt = rec.completedAt || Date.now();
  try {
    await persist(true);
    confetti();
    setTimeout(() => renderSlide(cur), 250);
  } catch (e) {
    console.error('weekly completa', e);
    rec.stato = 'bozza';
    setBtn(btn, false, 'Non archiviato: riprova');
  }
}
function confetti() {
  const host = $('wk-confetti');
  const colors = ['#EE9BB0', '#6EC6E0', '#FFFFFF', '#F2B84B', '#3FBF7F', '#25739E'];
  host.innerHTML = Array.from({ length: 70 }, () => {
    const l = Math.random() * 100, d = 1.6 + Math.random() * 1.6, dl = Math.random() * .5;
    return `<i style="left:${l}%;background:${colors[Math.floor(Math.random() * colors.length)]};animation-duration:${d}s;animation-delay:${dl}s;transform:rotate(${Math.random() * 360}deg)"></i>`;
  }).join('');
  setTimeout(() => { host.innerHTML = ''; }, 3800);
}

// ─── Storico ────────────────────────────────────────────────────────────────
let history = [];
async function openHistory() {
  flushInputs();
  $('wk-hist').hidden = false;
  $('wk-hist-body').innerHTML = '<p class="wk-note" style="color:var(--muted)">Carico…</p>';
  try {
    const snap = await getDocs(weeksCol());
    history = snap.docs.map(d => d.data()).filter(d => d.settimana).sort((a, b) => b.settimana.localeCompare(a.settimana));
  } catch (e) { console.warn('weekly storico', e); history = []; }
  const years = [...new Set(history.map(h => h.settimana.slice(0, 4)))];
  if (!years.length) years.push(W.slice(0, 4));
  $('wk-year').innerHTML = years.map(y => `<option>${y}</option>`).join('');
  drawHistory();
}
function drawHistory() {
  const y = $('wk-year').value;
  const list = history.filter(h => h.settimana.startsWith(y));
  const body = $('wk-hist-body');
  if (!list.length) { body.innerHTML = '<p class="wk-note" style="color:var(--muted)">Nessun check-in in questo anno.</p>'; return; }
  const done = list.filter(h => h.stato === 'completo').length;
  let html = `<div class="wk-hcard"><h4>${y} · ${done} ${done === 1 ? 'settimana completata' : 'settimane completate'}</h4>
    ${VALUES.map(v => {
      const c = { si: 0, parziale: 0, no: 0 };
      list.forEach(h => { const s = h.valori?.[v.k]?.stato; if (s) c[s]++; });
      const tot = c.si + c.parziale + c.no;
      return `<div class="wk-yrow"><span>${v.name}</span><span class="wk-ybar">${tot ? `<i style="width:${c.si / tot * 100}%;background:var(--yes)"></i><i style="width:${c.parziale / tot * 100}%;background:var(--part)"></i><i style="width:${c.no / tot * 100}%;background:var(--no)"></i>` : ''}</span><span class="xsmall">${tot ? Math.round(c.si / tot * 100) + '%' : '—'}</span></div>`;
    }).join('')}
    <p class="xsmall zen-muted" style="margin:0">Percentuale = settimane con "Sì" sulle settimane in cui hai risposto.</p></div>`;
  let month = -1;
  list.forEach(h => {
    const sun = parseIso(h.settimana), mon = addDays(sun, -6);
    if (sun.getMonth() !== month) { month = sun.getMonth(); html += `<div class="wk-month">${MESI[month]}</div>`; }
    const r = h.riflessione || {};
    html += `<div class="wk-hweek"><button type="button" data-h="${h.settimana}" aria-expanded="false">
        <span>${mon.getDate()} ${MESI_BREVI[mon.getMonth()]} – ${sun.getDate()} ${MESI_BREVI[sun.getMonth()]}</span>
        ${h.stato !== 'completo' ? '<em class="wk-draft">bozza</em>' : ''}
        <span class="wk-hdots" style="flex:0">${VALUES.map(v => `<i class="${h.valori?.[v.k]?.stato || ''}" title="${v.name}"></i>`).join('')}</span></button>
      <div class="wk-hdet" hidden>
        ${h.racconto?.titolo ? `<p><span class="k">Racconto</span>${esc(h.racconto.titolo)}</p>` : ''}
        ${h.emozioni?.keys?.length ? `<p><span class="k">Emozioni</span>${h.emozioni.keys.map(k => esc(labelOf(k))).join(', ')}</p>` : ''}
        ${VALUES.map(v => { const x = h.valori?.[v.k]; return x?.stato ? `<p><span class="k">${v.name} · ${STATI[x.stato]}</span>${esc(x.quando || '')}</p>` : ''; }).join('')}
        ${h.bucket?.passo ? `<p><span class="k">Prossimo passo · ${esc(h.bucket.titolo || '')}</span>${esc(h.bucket.passo)}</p>` : ''}
        ${r.apprezzo ? `<p><span class="k">Ho apprezzato di me</span>${esc(r.apprezzo)}</p>` : ''}
        ${r.errore ? `<p><span class="k">Errore e lezione</span>${esc(r.errore)}</p>` : ''}
        ${h.contatti?.length ? `<p><span class="k">Da contattare</span>${h.contatti.map(c => esc(c.nome)).join(', ')}</p>` : ''}
        <a class="wk-link" style="color:var(--primary)" href="weekly.html?w=${h.settimana}">Apri questa settimana →</a>
      </div></div>`;
  });
  body.innerHTML = html;
}
$('wk-year').addEventListener('change', drawHistory);
$('wk-hist-body').addEventListener('click', e => {
  const b = e.target.closest('[data-h]'); if (!b) return;
  const det = b.nextElementSibling;
  det.hidden = !det.hidden;
  b.setAttribute('aria-expanded', String(!det.hidden));
});
$('wk-hist-open').addEventListener('click', openHistory);
$('wk-hist-close').addEventListener('click', () => { $('wk-hist').hidden = true; });

// ─── Avvio ──────────────────────────────────────────────────────────────────
$('wk-week').textContent = weekLabel;
waitForUser().then(async () => {
  try {
    const d = (await getDoc(weekRef(W))).data();
    if (d) rec = { ...rec, ...d, emozioni: { keys: [], testo: '', ids: {}, ...(d.emozioni || {}) }, contatti: d.contatti || [] };
  } catch (e) { console.warn('weekly carica', e); }
  // ritorno da Armonia Sociale (?s=persone): si riparte dallo step dei contatti
  const back = SLIDES.findIndex(x => x.id === new URLSearchParams(location.search).get('s'));
  cur = back > 0 ? back : 0;
  renderSlide(cur);
  subscribeBucketList(list => { dreams = list; if (SLIDES[cur].id === 'bucket') drawBucket(); });
  subscribeContacts(list => { contacts = list; if (SLIDES[cur].id === 'persone' && document.activeElement?.id !== 'pp-q') drawPeople(); });
});
