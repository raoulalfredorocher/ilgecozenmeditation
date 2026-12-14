/**
 * app.js — Connection: scelta della sessione (template o Custom) · pratica.
 *
 * Il "play" della barra in basso (data-add="#btn-add") è Avvia.
 * Dati: impostazioni e template in localStorage, sessioni su Firestore
 * (collezione meditation_sessions, tramite js/core/db.js).
 */
import { saveSessionDoc } from '../core/db.js';
import { dateKey } from '../core/attivita.js';
import { escapeHtml } from '../core/dom.js';
import { openSheet, closeSheet } from '../ui/shell.js';
import { icon } from '../ui/icons.js';
import * as audio from './audio/synth.js';
import { createSession } from './engine.js';
import { requestWakeLock, releaseWakeLock } from './wakeLock.js';

const $ = id => document.getElementById(id);

// ─── Tipi di intervallo ─────────────────────────────────────────────────────
const KINDS = [
  { name: 'Meditazione',           label: 'Meditazione', cls: 'k-med' },
  { name: 'Meditazione Camminata', label: 'Camminata',   cls: 'k-walk' },
  { name: 'Mantra',                label: 'Mantra',      cls: 'k-mantra' },
  { name: 'Pausa',                 label: 'Pausa',       cls: 'k-rest' },
];
const kindOf = name => KINDS.find(k => k.name === name) || KINDS[0];

const fmtTotal = m => {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
};
const sumMins = steps => steps.reduce((a, s) => a + s.mins, 0);
const bar = (steps, thin = false) =>
  `<span class="bar${thin ? ' thin' : ''}" aria-hidden="true">${steps.map(s =>
    `<i class="${kindOf(s.name).cls}" style="flex:${s.mins}"></i>`).join('')}</span>`;

// ─── Template ───────────────────────────────────────────────────────────────
const TPL_KEY = 'zen_med_templates';
const DEFAULT_TEMPLATES = [
  { name: 'Zazen Full', steps: [
    { mins: 20, name: 'Meditazione' }, { mins: 10, name: 'Meditazione Camminata' },
    { mins: 20, name: 'Meditazione' }, { mins: 10, name: 'Meditazione Camminata' },
    { mins: 20, name: 'Meditazione' }, { mins: 10, name: 'Mantra' } ] },
  { name: 'Zazen Middle', steps: [
    { mins: 20, name: 'Meditazione' }, { mins: 10, name: 'Meditazione Camminata' },
    { mins: 20, name: 'Meditazione' }, { mins: 10, name: 'Mantra' } ] },
  { name: 'Zazen Light', steps: [
    { mins: 10, name: 'Meditazione' }, { mins: 5, name: 'Meditazione Camminata' },
    { mins: 10, name: 'Meditazione' }, { mins: 5, name: 'Mantra' } ] },
  { name: 'Zazen Flash', steps: [
    { mins: 10, name: 'Meditazione' }, { mins: 5, name: 'Meditazione Camminata' }, { mins: 5, name: 'Mantra' } ] },
  { name: 'Meditation Full',  steps: [{ mins: 20, name: 'Meditazione' }] },
  { name: 'Meditation Light', steps: [{ mins: 10, name: 'Meditazione' }] },
];

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* storage pieno o bloccato */ } };

/** Template salvati sul dispositivo; al primo avvio li crea dai predefiniti più quelli della vecchia app. */
function loadTemplates() {
  let list = read(TPL_KEY, null);
  if (!list) {
    // Primo avvio della nuova versione: recupera le sequenze della vecchia app (zen_v4)
    const old = read('zen_v4', []);
    const known = new Set(old.map(p => p.name));
    list = [...DEFAULT_TEMPLATES.filter(p => !known.has(p.name)), ...old]
      .filter(p => p && p.name && Array.isArray(p.steps) && p.steps.length)
      .map(p => ({ name: p.name, steps: p.steps.map(s => ({ mins: +s.mins || 1, name: s.name || 'Meditazione' })), ...(p.sound ? { sound: p.sound, bell: p.bell, volume: p.volume } : {}) }));
    write(TPL_KEY, list);
  }
  return list;
}

// ─── Stato ──────────────────────────────────────────────────────────────────
// Audio uguale per tutte le sessioni: volume a metà, silenzio, rin giapponese.
// Si cambia solo durante la pratica (tre puntini) e vale per quella sessione.
const AUDIO_DEFAULT = { sound: 'silence', bell: 'rin', volume: 0.5 };
const RIN_STRIKES = 3, RIN_GAP = 3.2;

const SET_KEY = 'zen_med_settings';
const DRAFT_KEY = 'zen_med_custom';
const CUSTOM = '__custom__';
const saved = read(SET_KEY, {});
const S = { tpl: typeof saved.tpl === 'string' ? saved.tpl : null, ...AUDIO_DEFAULT };
const saveSettings = () => write(SET_KEY, { tpl: S.tpl });
let templates = loadTemplates();
if (S.tpl !== CUSTOM && !templates.some(t => t.name === S.tpl)) S.tpl = templates[0]?.name ?? CUSTOM;

/** Bozza del Custom: nome + blocchi. `editing` = nome del template che si sta modificando (null = nuovo). */
const newBlock = (prev) => ({ mins: prev ? prev.mins : 20, name: prev ? prev.name : 'Meditazione' });
let draft = read(DRAFT_KEY, null);
if (!draft || !Array.isArray(draft.steps) || !draft.steps.length) draft = { name: '', steps: [newBlock()], editing: null };
const saveDraft = () => write(DRAFT_KEY, draft);

/** Cosa parte quando premi Avvia: il template scelto oppure il Custom. */
const plan = () => (S.tpl === CUSTOM ? draft.steps : templates.find(t => t.name === S.tpl)?.steps) || [newBlock()];

// ─── Foglio generico ────────────────────────────────────────────────────────
function showSheet(title, build) {
  $('app-sheet-title').textContent = title;
  const body = $('app-sheet-body');
  body.innerHTML = '';
  build(body);
  openSheet('app-sheet');
}
const closeAppSheet = () => closeSheet($('app-sheet'));

/** Pulsante che chiede conferma con un secondo tocco. */
function armedButton(label, onConfirm, cls = 'cn-btn danger') {
  const b = document.createElement('button');
  b.type = 'button'; b.className = cls; b.textContent = label;
  let armed = false, t;
  b.addEventListener('click', () => {
    if (armed) { clearTimeout(t); onConfirm(); return; }
    armed = true; b.textContent = 'Tocca ancora per confermare'; b.classList.add('armed');
    t = setTimeout(() => { armed = false; b.textContent = label; b.classList.remove('armed'); }, 3500);
  });
  return b;
}

// ═══════════════════════════════════════════════════════════════════════════
// IMPOSTA — tendina dei template + Custom, blocchi della sessione scelta
// ═══════════════════════════════════════════════════════════════════════════
const blocksWord = n => `${n} ${n === 1 ? 'blocco' : 'blocchi'}`;
const metaOf = steps => `${fmtTotal(sumMins(steps))} · ${blocksWord(steps.length)}`;
let listOpen = false;

function renderPicker() {
  const isCustom = S.tpl === CUSTOM;
  const t = templates.find(x => x.name === S.tpl);
  $('tpl-cur-name').textContent = isCustom ? 'Custom' : t?.name || '—';
  $('tpl-cur-meta').textContent = isCustom ? 'Crea la tua sessione a blocchi' : t ? metaOf(t.steps) : '';
  $('tpl-toggle').setAttribute('aria-expanded', String(listOpen));
  $('tpl-pick').classList.toggle('open', listOpen);
  const list = $('tpl-list');
  list.hidden = !listOpen;
  list.innerHTML = '';
  const row = (name, meta, value, extra = '') => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = `cn-opt${extra}`; b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(S.tpl === value));
    b.innerHTML = `<span class="cn-opt-t"><b>${escapeHtml(name)}</b><small>${escapeHtml(meta)}</small></span>${S.tpl === value ? icon('check', 'cn-ok') : ''}`;
    b.addEventListener('click', () => { S.tpl = value; listOpen = false; saveSettings(); renderSetup(); });
    list.appendChild(b);
  };
  templates.forEach(x => row(x.name, metaOf(x.steps), x.name));
  row('Custom', 'Crea la tua sessione a blocchi', CUSTOM, ' custom');
}

/** Riepilogo a blocchi del template scelto (sola lettura) con Modifica ed Elimina. */
function renderDetail() {
  const box = $('tpl-detail');
  const t = templates.find(x => x.name === S.tpl);
  box.hidden = !t;
  if (!t) return;
  box.innerHTML = `
    <div class="cn-eyebrow">Blocchi</div>
    ${bar(t.steps)}
    <ol class="cn-steps">${t.steps.map((s, i) => `
      <li><span class="cn-n">${i + 1}</span><span class="cn-tag ${kindOf(s.name).cls}">${escapeHtml(kindOf(s.name).label)}</span><span class="cn-min">${s.mins} min</span></li>`).join('')}</ol>
    <div class="cn-total"><span>Totale</span><b>${fmtTotal(sumMins(t.steps))}</b></div>
    <div class="cn-actions"></div>`;
  const acts = box.querySelector('.cn-actions');
  const edit = document.createElement('button');
  edit.type = 'button'; edit.className = 'cn-btn'; edit.textContent = 'Modifica';
  edit.addEventListener('click', () => {
    draft = { name: t.name, steps: t.steps.map(s => ({ mins: s.mins, name: s.name })), editing: t.name };
    saveDraft(); S.tpl = CUSTOM; saveSettings(); renderSetup();
  });
  acts.append(edit, armedButton('Elimina', () => {
    templates = templates.filter(x => x !== t); write(TPL_KEY, templates);
    S.tpl = templates[0]?.name ?? CUSTOM; saveSettings(); renderSetup();
  }));
}

/** Editor del Custom: nome, poi i blocchi (tag + durata), poi Aggiungi blocco e Salva. */
function renderEditor() {
  const box = $('custom-editor');
  box.hidden = S.tpl !== CUSTOM;
  if (box.hidden) return;
  box.innerHTML = `
    <div class="cn-eyebrow">${draft.editing ? 'Modifica template' : 'Custom'}</div>
    <label class="cn-lbl" for="cu-name">Nome</label>
    <input class="cn-input" id="cu-name" maxlength="28" placeholder="Es. Zazen del mattino" autocomplete="off"/>
    <div class="cn-blocks" id="cu-blocks"></div>
    <button type="button" class="cn-add" id="cu-add">${icon('plus')}<span>Aggiungi blocco</span></button>
    <div class="cn-total" id="cu-total"></div>
    <p class="cn-msg" id="cu-msg" hidden></p>
    <div class="cn-actions">
      <button type="button" class="cn-btn primary" id="cu-save">${draft.editing ? 'Salva modifiche' : 'Salva nell\'elenco'}</button>
      ${draft.editing ? '<button type="button" class="cn-btn" id="cu-cancel">Annulla</button>' : ''}
    </div>`;
  const name = $('cu-name');
  name.value = draft.name;
  name.addEventListener('input', () => { draft.name = name.value; saveDraft(); $('cu-msg').hidden = true; });

  const drawBlocks = () => {
    const wrap = $('cu-blocks');
    wrap.innerHTML = '';
    draft.steps.forEach((s, i) => {
      const el = document.createElement('div');
      el.className = `cn-block ${kindOf(s.name).cls}`;
      el.innerHTML = `
        <div class="cn-block-head">
          <span class="cn-n">${i + 1}</span>
          <b>${i === 0 ? 'Blocco principale' : `Blocco ${i + 1}`}</b>
          ${draft.steps.length > 1 ? `<button type="button" class="cn-x" aria-label="Togli il blocco ${i + 1}">${icon('close')}</button>` : ''}
        </div>
        <div class="cn-lbl">Tag</div>
        <div class="cn-chips" role="group" aria-label="Tag del blocco ${i + 1}">${KINDS.map(k =>
          `<button type="button" class="cn-chip ${k.cls}" data-k="${escapeHtml(k.name)}" aria-pressed="${k.name === s.name}">${k.label}</button>`).join('')}</div>
        <div class="cn-lbl">Durata</div>
        <div class="cn-dur">
          <button type="button" class="cn-step" data-d="-5" aria-label="Meno 5 minuti">−5</button>
          <button type="button" class="cn-step" data-d="-1" aria-label="Meno 1 minuto">${icon('minus')}</button>
          <span class="cn-val"><b>${s.mins}</b> min</span>
          <button type="button" class="cn-step" data-d="1" aria-label="Più 1 minuto">${icon('plus')}</button>
          <button type="button" class="cn-step" data-d="5" aria-label="Più 5 minuti">+5</button>
        </div>`;
      el.querySelectorAll('.cn-chip').forEach(c => c.addEventListener('click', () => { s.name = c.dataset.k; saveDraft(); drawBlocks(); }));
      el.querySelectorAll('.cn-step').forEach(c => c.addEventListener('click', () => {
        s.mins = Math.min(120, Math.max(1, s.mins + Number(c.dataset.d))); saveDraft(); drawBlocks();
      }));
      el.querySelector('.cn-x')?.addEventListener('click', () => { draft.steps.splice(i, 1); saveDraft(); drawBlocks(); });
      wrap.appendChild(el);
    });
    $('cu-total').innerHTML = `<span>Totale · ${blocksWord(draft.steps.length)}</span><b>${fmtTotal(sumMins(draft.steps))}</b>`;
  };
  drawBlocks();

  $('cu-add').addEventListener('click', () => {
    const last = draft.steps[draft.steps.length - 1];
    draft.steps.push(newBlock(last && last.name === 'Meditazione' ? { name: 'Meditazione Camminata', mins: 10 } : last));
    saveDraft(); drawBlocks();
  });
  $('cu-save').addEventListener('click', () => {
    const n = draft.name.trim();
    const msg = $('cu-msg');
    if (!n) { msg.textContent = 'Dai un nome per salvarlo nell\'elenco.'; msg.hidden = false; name.focus(); return; }
    if (n !== draft.editing && templates.some(x => x.name === n)) { msg.textContent = 'C\'è già un template con questo nome.'; msg.hidden = false; return; }
    const entry = { name: n, steps: draft.steps.map(s => ({ mins: s.mins, name: s.name })) };
    templates = draft.editing && templates.some(x => x.name === draft.editing)
      ? templates.map(x => (x.name === draft.editing ? entry : x))
      : [...templates, entry];
    write(TPL_KEY, templates);
    draft = { name: '', steps: [newBlock()], editing: null }; saveDraft();
    S.tpl = n; saveSettings(); renderSetup();
  });
  $('cu-cancel')?.addEventListener('click', () => {
    const back = draft.editing;
    draft = { name: '', steps: [newBlock()], editing: null }; saveDraft();
    S.tpl = templates.some(x => x.name === back) ? back : templates[0]?.name ?? CUSTOM; saveSettings(); renderSetup();
  });
}

function renderSetup() { renderPicker(); renderDetail(); renderEditor(); }

$('tpl-toggle').addEventListener('click', () => { listOpen = !listOpen; renderPicker(); });
document.addEventListener('click', e => {
  if (listOpen && !$('tpl-pick').contains(e.target)) { listOpen = false; renderPicker(); }
});

/** Suono, volume e campana durante la pratica: cambio immediato, solo per questa sessione. */
function soundPickers(body) {
  audio.SOUND_GROUPS.forEach(g => {
    const box = document.createElement('div');
    box.innerHTML = `<div class="field-lbl">${escapeHtml(g.title)}</div>`;
    const chips = document.createElement('div');
    chips.className = 'chips-wrap';
    g.items.forEach(it => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pill'; b.textContent = it.label; b.dataset.sound = it.id;
      b.setAttribute('aria-pressed', String(S.sound === it.id));
      b.addEventListener('click', () => {
        S.sound = it.id;
        audio.initAudio();
        if (session?.isRunning()) audio.startAmbient(S.sound); else audio.stopAmbient();
        body.querySelectorAll('[data-sound]').forEach(p => p.setAttribute('aria-pressed', String(p.dataset.sound === S.sound)));
      });
      chips.appendChild(b);
    });
    box.appendChild(chips);
    body.appendChild(box);
  });

  const vol = document.createElement('div');
  vol.innerHTML = `<div class="field-lbl">Volume</div><input type="range" min="0" max="100" step="1" aria-label="Volume" value="${Math.round(S.volume * 100)}"/>`;
  const range = vol.querySelector('input');
  range.addEventListener('input', () => { S.volume = range.value / 100; audio.setVolume(S.volume); });
  body.appendChild(vol);

  const bells = document.createElement('div');
  bells.innerHTML = '<div class="field-lbl">Campana</div>';
  const bc = document.createElement('div');
  bc.className = 'chips-wrap';
  audio.BELLS.forEach(bl => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pill'; b.textContent = bl.label; b.dataset.bell = bl.id;
    b.setAttribute('aria-pressed', String(S.bell === bl.id));
    b.addEventListener('click', () => {
      S.bell = bl.id; audio.initAudio(); audio.ring(bl.id, 1);
      bc.querySelectorAll('[data-bell]').forEach(p => p.setAttribute('aria-pressed', String(p.dataset.bell === S.bell)));
    });
    bc.appendChild(b);
  });
  bells.appendChild(bc);
  body.appendChild(bells);
}

function openSound() { showSheet('Suono di questa sessione', body => soundPickers(body)); }

/** Scarica i template come file (download diretto, non condivisione). */
function downloadTemplates() {
  const blob = new Blob([JSON.stringify(templates.map(t => ({ name: t.name, steps: t.steps })), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'template-meditazione.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

$('btn-more')?.addEventListener('click', () => showSheet('Connection', body => {
  const list = document.createElement('div'); list.className = 'list';
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'list-row'; b.innerHTML = '<span class="grow">Scarica i template</span>';
  b.addEventListener('click', () => { closeAppSheet(); setTimeout(downloadTemplates, 220); });
  list.appendChild(b);
  const have = new Set(templates.map(x => x.name));
  if (DEFAULT_TEMPLATES.some(d => !have.has(d.name))) {
    const r = document.createElement('button');
    r.type = 'button'; r.className = 'list-row'; r.innerHTML = '<span class="grow">Ripristina i template predefiniti</span>';
    r.addEventListener('click', () => {
      templates = [...DEFAULT_TEMPLATES.filter(d => !have.has(d.name)), ...templates];
      write(TPL_KEY, templates); closeAppSheet(); renderSetup();
    });
    list.appendChild(r);
  }
  body.appendChild(list);
}));
$('p-more').addEventListener('click', openSound);
// ═══════════════════════════════════════════════════════════════════════════
// SCHERMATE
// ═══════════════════════════════════════════════════════════════════════════
/** Le sessioni fatte si vedono e si gestiscono nel calendario centrale. */
const openCalendar = (d = new Date()) => { location.href = `calendario.html?d=${dateKey(d)}`; };

// ═══════════════════════════════════════════════════════════════════════════
// PRATICA
// ═══════════════════════════════════════════════════════════════════════════
const ENSO_LEN = 2 * Math.PI * 124;          // circonferenza
const ENSO_ARC = ENSO_LEN * (330 / 360);     // l'ensō resta aperto: 30° di vuoto
let session = null, current = [];

const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function setEnso(p) {
  p = Math.min(Math.max(p, 0), 1);
  $('enso-prog').style.strokeDasharray = `${ENSO_ARC * p} ${ENSO_LEN}`;
  $('enso-tip').setAttribute('transform', `rotate(${-75 + 330 * p} 150 150)`);
}

function setPauseButton(paused) {
  $('p-pause').innerHTML = `${icon(paused ? 'play' : 'pause')}<span>${paused ? 'Riprendi' : 'Pausa'}</span>`;
  $('practice').classList.toggle('paused', paused);
}

/** Aggiorna tempo, intervallo, ensō e segmenti a ogni tick del motore. */
function renderTick(t) {
  $('p-time').textContent = clock(Math.ceil(t.left));
  $('p-step').textContent = kindOf(t.step.name).label;
  $('p-sub').textContent = current.length > 1
    ? `Intervallo ${t.idx + 1} di ${current.length}`
    : `${t.step.mins} minuti`;
  $('p-eyebrow').textContent = `Restano ${clock(Math.ceil(t.totalLeft))}`;
  setEnso(t.stepProgress);
  $('p-segs').querySelectorAll('.p-seg i').forEach((el, i) => {
    el.style.width = `${i < t.idx ? 100 : i === t.idx ? t.stepProgress * 100 : 0}%`;
  });
}

/** Passi realmente svolti dopo `sec` secondi (per salvare una pratica interrotta). */
function doneSteps(sec) {
  const out = [];
  let left = sec;
  for (const s of current) {
    if (left <= 0) break;
    const m = Math.min(s.mins, Math.floor(left / 60));
    if (m > 0) out.push({ mins: m, name: s.name });
    left -= s.mins * 60;
  }
  return out;
}

let saving = Promise.resolve();      // il salvataggio in corso: si aspetta prima di aprire il calendario
function persist(steps) {
  const totalMins = sumMins(steps);
  if (!totalMins) return saving;
  saving = saveSessionDoc({ totalMins, steps }).catch(e => { console.error('salvataggio sessione', e); });
  return saving;
}

const themeMeta = document.querySelector('meta[name="theme-color"]');
const themeMetaOrig = themeMeta?.content;
/** Colora la barra di stato del telefono come la pratica; null = ripristina. */
function setThemeColor(c) { if (themeMeta) themeMeta.content = c || themeMetaOrig; }

/** Avvia la pratica: schermata a tutto schermo, campana e sottofondo, wake lock; a fine pratica salva la sessione. */
function startPractice() {
  if (session) return;
  // Il Custom parte così com'è, anche senza salvarlo; l'audio riparte sempre dai valori fissi
  current = plan().map(s => ({ ...s }));
  Object.assign(S, AUDIO_DEFAULT);
  audio.initAudio();
  audio.setVolume(S.volume);
  audio.stopAmbient(0.4);

  const el = $('practice');
  $('p-segs').innerHTML = current.map(s => `<div class="p-seg" style="flex:${s.mins}"><i></i></div>`).join('');
  el.classList.remove('done', 'paused');
  el.classList.add('on');
  document.documentElement.style.overflow = 'hidden';
  document.documentElement.classList.add('practice-open');
  setThemeColor('#0C171E');
  requestAnimationFrame(() => el.classList.add('show'));
  setPauseButton(false);
  setEnso(0);

  session = createSession(current, {
    onStart() {
      audio.ring(S.bell, RIN_STRIKES, RIN_GAP);
      audio.startAmbient(S.sound);
    },
    onStep() { audio.ring(S.bell, RIN_STRIKES, RIN_GAP); },
    onTick: renderTick,
    onPause() { audio.stopAmbient(1); },
    onResume() { audio.startAmbient(S.sound); },
    onEnd() {
      setEnso(1); $('p-time').textContent = '00:00';
      audio.stopAmbient(4);
      const wait = audio.ring(S.bell, RIN_STRIKES, RIN_GAP);
      releaseWakeLock();
      persist(current);
      setTimeout(showDone, Math.min(wait, 9) * 1000 - 3000);
    },
  });
  requestWakeLock();
  session.start();
}

function showDone() {
  const total = sumMins(current);
  $('p-done-text').textContent = `${fmtTotal(total)} di pratica. Una sessione in più nel calendario.`;
  $('practice').classList.add('done');
}

/** Chiude la schermata della pratica e spegne audio e wake lock (il salvataggio è a parte). */
function closePractice() {
  const el = $('practice');
  el.classList.remove('show');
  setTimeout(() => { el.classList.remove('on', 'done', 'paused'); }, 600);
  document.documentElement.style.overflow = '';
  document.documentElement.classList.remove('practice-open');
  setThemeColor(null);
  releaseWakeLock();
  audio.stopAmbient(1);
  session = null;
}

$('btn-add').addEventListener('click', startPractice);

$('p-pause').addEventListener('click', () => {
  if (!session || session.isDone()) return;
  audio.resumeAudio();
  if (session.isRunning()) { session.pause(); setPauseButton(true); }
  else { session.resume(); setPauseButton(false); }
});

$('p-end').addEventListener('click', () => {
  if (!session || session.isDone()) return;
  const wasRunning = session.isRunning();
  if (wasRunning) { session.pause(); setPauseButton(true); }
  const sec = session.elapsedSeconds();
  const steps = doneSteps(sec);
  showSheet('Terminare la pratica?', body => {
    const keep = document.createElement('button');
    keep.type = 'button'; keep.className = 'btn accent block'; keep.textContent = 'Continua';
    keep.addEventListener('click', () => {
      closeAppSheet();
      if (wasRunning) { session.resume(); setPauseButton(false); }
    });
    body.appendChild(keep);
    if (steps.length) {
      const save = document.createElement('button');
      save.type = 'button'; save.className = 'btn block'; save.textContent = `Termina e salva ${fmtTotal(sumMins(steps))}`;
      save.addEventListener('click', async () => { session.stop(); closeAppSheet(); closePractice(); await persist(steps); openCalendar(); });
      body.appendChild(save);
    }
    const quit = document.createElement('button');
    quit.type = 'button'; quit.className = 'btn block danger'; quit.textContent = 'Esci senza salvare';
    quit.addEventListener('click', () => { session.stop(); closeAppSheet(); closePractice(); });
    body.appendChild(quit);
  });
});

$('p-close').addEventListener('click', () => {
  closePractice();
  saving.then(() => openCalendar());
});

// Schermo spento / app in background: al ritorno il timer si riallinea da solo
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  audio.resumeAudio();
  if (session?.isRunning()) { requestWakeLock(); session.tick(); }
});

// ═══════════════════════════════════════════════════════════════════════════
// AVVIO
// ═══════════════════════════════════════════════════════════════════════════
audio.setVolume(S.volume);
renderSetup();


