/**
 * guida.js — l'allenamento guidato, a tutto schermo.
 *
 * Si sceglie la scheda e la guida accompagna dall'inizio alla fine:
 *   promemoria smartwatch → riscaldamento → per ogni esercizio le serie (ripetizioni e carico già pronti,
 *   oppure il conto alla rovescia se è a tempo) con il recupero tra una serie e l'altra → stretching →
 *   promemoria smartwatch → riepilogo e registro.
 * Ogni 15 minuti ricorda di bere.
 * Durante la sessione: Nota (finisce nelle note della sessione) e Pausa (il tempo in pausa non conta nella durata;
 * ini e fine restano quelli veri, così l'unione con l'allenamento dell'orologio non cambia).
 * Esercizi a tempo più lunghi di 10 s: 5 s di preparazione e 5 s di chiusura DENTRO la durata (45 s = 5 + 35 + 5).
 *
 * Tutti i tempi si calcolano dall'orologio (Date.now), quindi non si fermano se lo schermo si spegne
 * o la pagina va in background. Lo stato si salva a ogni passaggio: se l'app si chiude si riprende da dove eri.
 * A fine sessione tutto finisce in UN documento compatto del registro (vedi state.js): niente sotto-collezioni.
 */
import { escapeHtml as esc } from '../../core/dom.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { state, planById, addSession, updateSession, num, exType, fmtClock, fmtKg, fmtDur, lastTimeFor, dateKey, DEFAULT_WARMUP, DEFAULT_STRETCH, FEEDBACK } from './state.js';
import { esercizioOf } from './catalogo.js';
import { openEsercizio } from './esercizi.js';

const KEY = 'geco_wk', PENDING = 'geco_wk_pending', MAX_AGE = 8 * 3600e3, WATER_EVERY = 15 * 60e3;
const RING = 2 * Math.PI * 88;
const PREP = 5, CLOSE = 5;        // secondi di preparazione e di chiusura degli esercizi a tempo
let S = null, el = null, timer = 0, wake = null, ac = null, savePromise = null, lastBeepSec = -1, bannerT = 0, lastPhase = '';

const store = {
  get: k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ok */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* ok */ } },
};

// ─── Avvio, ripresa, stato ───────────────────────────────────────────────
/** Sessione salvata in localStorage e non più vecchia di 8 ore: { allenamento, scheda, stage }, altrimenti null. */
export function activeInfo() {
  const s = store.get(KEY);
  if (!s || Date.now() - (s.updated || 0) > MAX_AGE) { if (s) store.del(KEY); return null; }
  return { allenamento: s.planName, scheda: s.schedaName, stage: s.stage };
}
/** C'è una sessione da riprendere? */
export const hasActive = () => !!activeInfo();
/** Scarta la sessione in corso (solo quella salvata nel telefono, il registro non cambia). */
export function discard() { store.del(KEY); S = null; }

const busy = createSheet({ title: 'Allenamento in corso', body: `
  <div class="stack"><p class="note" id="bz-txt"></p>
    <button type="button" class="btn accent block" id="bz-resume">Riprendi quello in corso</button>
    <button type="button" class="btn block text-danger" id="bz-new">Scartalo e inizia il nuovo</button></div>` });
let bzNext = null;
busy.$('#bz-resume').addEventListener('click', () => { busy.close(); resume(); });
busy.$('#bz-new').addEventListener('click', () => { busy.close(); discard(); bzNext?.(); });

/** Avvia la guida su una scheda; se un'altra sessione è aperta chiede prima se riprenderla o scartarla. */
export function startSession(planId, schedaIdx) {
  if (hasActive()) {
    const a = activeInfo();
    busy.$('#bz-txt').textContent = `Hai già un allenamento aperto: ${a.allenamento} · ${a.scheda}.`;
    bzNext = () => startSession(planId, schedaIdx);
    return busy.open();
  }
  const p = planById(planId), sc = p?.schede[schedaIdx];
  if (!sc?.esercizi.length) return toast('Questa scheda non ha esercizi');
  S = {
    planId, planName: p.nome, schedaName: sc.nome, startedAt: null, updated: Date.now(), stage: 'watch-start',
    rwMin: num(p.riscaldamento ?? DEFAULT_WARMUP), stMin: num(p.stretching ?? DEFAULT_STRETCH),
    exs: sc.esercizi.map(e => ({ n: e.nome, g: e.gruppo || 'Altro', t: exType(e), d: e.desc || '', s: [], c: e.cat || '', ss: e.ss || '',
      p: [num(e.serie) || 1, num(e.rep), num(e.kg), num(e.tempo), num(e.recupero)] })),
    ei: 0, rw: 0, st: 0, acqua: 0, lastWater: 0,
    reps: 0, kg: 0, shownAt: 0, running: false, runEnd: 0, phaseStart: 0, phaseEnd: 0, total: 0, lastRef: null,
  };
  open();
}
/** Riapre la sessione salvata in localStorage da dove eri. */
export function resume() {
  const s = store.get(KEY);
  if (!s) return;
  S = s;
  open();
}

function open() {
  if (!el) build();
  save();
  el.classList.add('on');
  document.documentElement.style.overflow = 'hidden';
  lockScreen();
  render();
  clearInterval(timer);
  timer = setInterval(tick, 250);
}
function close() {
  clearInterval(timer);
  el.classList.remove('on');
  document.documentElement.style.overflow = '';
  wake?.release?.().catch(() => {}); wake = null;
  S = null;
}
/** Salva lo stato della guida in localStorage a ogni passaggio (per riprendere se l'app si chiude). */
function save() { if (S) { S.updated = Date.now(); store.set(KEY, S); } }

// ─── Schermo acceso, suoni, vibrazione ───────────────────────────────────
async function lockScreen() { try { wake = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S) { lockScreen(); tick(); } });
function beep(times = 1, high = false) {
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)();
    ac.resume?.();
    for (let i = 0; i < times; i++) {
      const o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + i * .22;
      o.frequency.value = high ? 1046 : 880; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(.25, t0 + .02); g.gain.exponentialRampToValueAtTime(.0001, t0 + .18);
      o.start(t0); o.stop(t0 + .2);
    }
  } catch { /* nessun audio */ }
  navigator.vibrate?.(times === 1 ? [150] : [150, 80, 150]);
}

// ─── Struttura ───────────────────────────────────────────────────────────
function build() {
  el = document.createElement('div');
  el.className = 'editor wk';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('data-no-outside-close', '');
  el.innerHTML = `
    <div class="ed-bar">
      <div class="l"><button type="button" class="text-btn" data-act="end" style="color:var(--muted);font-weight:400">Termina</button></div>
      <div class="wk-top-c"><span class="wk-total" id="wk-total">0:00</span>
        <button type="button" class="wk-ib" data-act="pause" id="wk-pause" aria-label="Pausa"><svg class="icon" aria-hidden="true"><use href="#i-pause"/></svg></button></div>
      <div class="r"><button type="button" class="wk-ib" data-act="note" id="wk-note-btn" aria-label="Nota"><svg class="icon" aria-hidden="true"><use href="#i-pen"/></svg></button>
        <button type="button" class="wk-ib" data-act="macro" aria-label="Vedi la scheda completa"><svg class="icon" aria-hidden="true"><use href="#i-more"/></svg></button></div>
    </div>
    <div class="wk-progress"><i id="wk-bar"></i></div>
    <div class="wk-meta"><span id="wk-prog"></span><span id="wk-has-note" hidden>Nota scritta</span></div>
    <div class="ed-scroll wk-body" id="wk-body"></div>
    <div class="wk-banner" id="wk-banner" hidden><span>Bevi qualche sorso d'acqua</span><button type="button" class="btn sm accent" data-act="drank">Bevuto</button></div>`;
  document.body.append(el);
  el.addEventListener('click', onClick);
}

const cur = () => S.exs[S.ei];
const progress = () => {
  const total = S.exs.reduce((a, e) => a + e.p[0], 0), done = S.exs.reduce((a, e) => a + e.s.length, 0);
  return { total, done };
};
const ringHtml = (sub = '') => `<div class="wk-ring"><svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="88" class="rg-bg"/><circle cx="100" cy="100" r="88" class="rg-fg" id="rg" stroke-dasharray="${RING.toFixed(1)}" stroke-dashoffset="0" transform="rotate(-90 100 100)"/></svg>
  <div class="wk-clock" id="clk">0:00</div><div class="wk-sub" id="clk-sub">${sub}</div></div>`;

// ─── Disegno della schermata ─────────────────────────────────────────────
function render() {
  if (!S || !el) return;
  const body = el.querySelector('#wk-body');
  const { total, done } = progress();
  el.querySelector('#wk-bar').style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  el.querySelector('#wk-prog').textContent = !['ex', 'rest'].includes(S.stage) ? '' : `Serie ${Math.min(done + 1, total)}/${total}`;
  el.querySelector('.ed-bar [data-act="end"]').hidden = ['watch-start', 'watch-stop', 'done'].includes(S.stage);
  const pausable = !!S.startedAt && ['warmup', 'ex', 'rest', 'stretch'].includes(S.stage);
  const pb = el.querySelector('#wk-pause');
  pb.hidden = !pausable;
  pb.classList.toggle('on', !!S.pausedAt);
  pb.setAttribute('aria-label', S.pausedAt ? 'Riprendi' : 'Pausa');
  pb.querySelector('use').setAttribute('href', S.pausedAt ? '#i-play' : '#i-pause');
  el.querySelector('#wk-note-btn').hidden = S.stage === 'done';
  el.querySelector('#wk-has-note').hidden = !S.note || S.stage === 'done';
  const e = S.exs[S.ei];

  if (S.pausedAt) {
    body.innerHTML = `<div class="wk-center"><div class="wk-eyebrow">In pausa</div>
      <h2 class="wk-h">Tempo fermo</h2>
      <p class="note">Il tempo in pausa non conta nella durata dell'allenamento. Quando sei pronto, riprendi da dove eri.</p>
      <button type="button" class="btn accent block wk-cta" data-act="pause">Riprendi</button></div>`;
    return tick();
  }

  if (S.stage === 'watch-start') {
    body.innerHTML = `<div class="wk-center">
      <div class="wk-eyebrow">${esc(S.planName)} · ${esc(S.schedaName)}</div>
      <h2 class="wk-h">Avvia il tuo smartwatch</h2>
      <p class="note">Fai partire l'attività sull'orologio, poi tocca il pulsante: da qui parte il tempo dell'allenamento.</p>
      <div class="wk-sum">${S.exs.length} esercizi · ${progress().total} serie${S.rwMin ? ` · riscaldamento ${S.rwMin} min` : ''}${S.stMin ? ` · stretching ${S.stMin} min` : ''}</div>
      <button type="button" class="btn accent block wk-cta" data-act="begin">Fatto, iniziamo</button>
      <button type="button" class="text-btn" data-act="cancel" style="color:var(--muted)">Annulla</button></div>`;
  } else if (S.stage === 'warmup' || S.stage === 'stretch') {
    const w = S.stage === 'warmup';
    body.innerHTML = `<div class="wk-center"><div class="wk-eyebrow">${w ? 'Riscaldamento' : 'Stretching'}</div>
      ${ringHtml()}
      <p class="note">${w ? 'Mobilità e attivazione, poi si parte con gli esercizi.' : 'Allunga con calma i muscoli che hai lavorato.'}</p>
      <div class="wk-row"><button type="button" class="btn block" data-act="plus-min">+ 1 min</button><button type="button" class="btn accent block" data-act="phase-done">Fatto</button></div></div>`;
  } else if (S.stage === 'ex') {
    const idx = e.s.length, n = e.p[0], next = S.exs[S.ei + 1];
    const last = lastTimeFor(e.n);
    const g = ssOf(S.ei);
    const head = `<div class="wk-eyebrow">${g ? `Superserie · ${S.ei - g.from + 1} di ${g.to - g.from + 1}` : `Esercizio ${S.ei + 1} di ${S.exs.length}`} · ${esc(e.g)}</div><h2 class="wk-h">${esc(e.n)}</h2>
      ${esercizioOf({ cat: e.c, n: e.n }) ? '<button type="button" class="text-btn wk-how" data-act="how">Come si fa ›</button>' : ''}
      <div class="wk-setline">${g ? 'Giro' : 'Serie'} ${idx + 1} di ${n}</div>
      ${g ? `<div class="wk-ss">${S.exs.slice(g.from, g.to + 1).map((x, k) => (g.from + k === S.ei ? `<b>${esc(x.n)}</b>` : esc(x.n))).join(' → ')}</div>` : ''}`;
    const links = `<div class="wk-links"><button type="button" class="text-btn" data-act="skip-set">Salta serie</button>
      <button type="button" class="text-btn" data-act="skip-ex">Salta esercizio</button>
      ${(e.s.length || S.ei > 0) ? '<button type="button" class="text-btn" data-act="undo">Annulla ultima</button>' : ''}</div>`;
    const ssNext = g && (S.ei < g.to ? esc(S.exs[S.ei + 1].n) : idx + 1 < n ? `recupero e giro ${idx + 2}` : '');
    const foot = ssNext ? `<div class="wk-next">Poi: ${ssNext}</div>` : `${next && !(g && S.ei < g.to) ? `<div class="wk-next">Poi: ${esc(next.n)}</div>` : ''}`;
    const split = e.t === 't' && hasSplit(e.p[3]);
    const target = e.t === 't' ? fmtClock(e.p[3]) : `${e.p[1]} ripetizioni${e.p[2] ? ` · ${fmtKg(e.p[2])} kg` : ''}`;
    body.innerHTML = `<div class="wk-center">${head}<div class="wk-target">${target}</div>
      ${split ? `<div class="wk-split"><span data-p="prep">${PREP} s preparazione</span><span data-p="work">${e.p[3] - PREP - CLOSE} s esercizio</span><span data-p="close">${CLOSE} s chiusura</span></div>` : ''}
      ${ringHtml(S.running ? '' : 'pronto')}
      ${last && e.t !== 't' ? `<div class="s wk-last">Ultima volta (${new Date(last.data + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}): ${last.sets.map(x => `${x[0]}×${fmtKg(num(x[1]))}`).join(' · ')}</div>` : ''}
      ${e.d ? `<p class="note">${esc(e.d)}</p>` : ''}
      <button type="button" class="btn accent block wk-cta" data-act="${S.running ? 'set-stop' : 'set-start'}">${S.running ? 'Stop' : 'Avvia'}</button>${links}${foot}</div>`;
  } else if (S.stage === 'rest') {
    const ne = S.exs[S.ei], newEx = S.restNewEx;
    body.innerHTML = `<div class="wk-center"><div class="wk-eyebrow">Recupero</div>${ringHtml('secondi')}
      <div class="wk-next big">${newEx ? `Prossimo esercizio: <b>${esc(ne.n)}</b>` : `Prossima: serie ${ne.s.length + 1} di ${ne.p[0]}`}
        <div class="s">${ne.t === 't' ? `${ne.p[0]} × ${fmtClock(ne.p[3])}` : `${ne.p[1]} ripetizioni${ne.p[2] ? ` · ${fmtKg(ne.p[2])} kg` : ''}`}</div></div>
      <div class="wk-row"><button type="button" class="btn block" data-act="rest-minus">− 15 s</button><button type="button" class="btn block" data-act="rest-plus">+ 15 s</button></div>
      <button type="button" class="btn accent block wk-cta" data-act="rest-skip">Salta il recupero</button></div>`;
  } else if (S.stage === 'watch-stop') {
    body.innerHTML = `<div class="wk-center"><div class="wk-eyebrow">Allenamento finito</div><h2 class="wk-h">Ferma il tuo smartwatch</h2>
      <p class="note">Stoppa l'attività sull'orologio, poi salva la sessione nel registro.</p>
      <button type="button" class="btn accent block wk-cta" data-act="finish">Fatto, salva</button></div>`;
  } else if (S.stage === 'done') {
    const vol = S.exs.reduce((a, x) => a + x.s.reduce((b, s) => b + (s[4] ? 0 : s[0] * s[1]), 0), 0);
    const sets = S.exs.reduce((a, x) => a + x.s.filter(s => !s[4]).length, 0);
    body.innerHTML = `<div class="wk-center"><div class="wk-eyebrow">Ben fatto</div><h2 class="wk-h">Allenamento completato</h2>
      <div class="wk-stats"><div><b>${S.durata}</b><span class="s">minuti</span></div><div><b>${sets}</b><span class="s">serie</span></div><div><b>${Math.round(vol).toLocaleString('it-IT')}</b><span class="s">kg sollevati</span></div></div>
      <div class="field-lbl">Come è andata?</div>
      <div class="chips-wrap" id="wk-fb">${FEEDBACK.map(([v, l]) => `<button type="button" class="pill" data-fb="${v}" aria-pressed="${S.feedback === v}">${l}</button>`).join('')}</div>
      <div class="note-box" style="margin-top:var(--space-3)"><textarea id="wk-note" rows="2" placeholder="Note (facoltative)">${esc(S.note || '')}</textarea></div>
      <p class="note" id="wk-saved">${S.saveState === 'pending' ? 'Salvataggio in attesa di rete: lo ritento da solo.' : 'Salvato nel registro.'}</p>
      <button type="button" class="btn accent block wk-cta" data-act="close">Chiudi</button></div>`;
  }
  tick();
}

// ─── Orologio ────────────────────────────────────────────────────────────
/** Ogni 250 ms: tempo totale, conto alla rovescia e anello, bip di fine recupero e promemoria dell'acqua. */
function tick() {
  if (!S || !el?.classList.contains('on')) return;
  const paused = !!S.pausedAt, now = S.pausedAt || Date.now();
  if (S.startedAt && S.stage !== 'done') el.querySelector('#wk-total').textContent = fmtClock((now - S.startedAt - (S.pauseTot || 0)) / 1000);
  if (paused) return;

  const clk = el.querySelector('#clk');
  if (clk) {
    let end = 0, total = 0;
    if (S.stage === 'warmup' || S.stage === 'stretch' || S.stage === 'rest') { end = S.phaseEnd; total = S.total; }
    else if (S.stage === 'ex' && cur().t === 't') { end = S.running ? S.runEnd : 0; total = cur().p[3]; }
    if (end && S.stage === 'ex' && hasSplit(total)) return timedTick(clk, now, end, total);
    if (end) {
      const rem = Math.max(0, Math.ceil((end - now) / 1000));
      clk.textContent = fmtClock(rem);
      el.querySelector('#rg').style.strokeDashoffset = String(RING * (1 - (total ? Math.min(1, rem / total) : 0)));
      if (S.stage === 'rest' && rem > 0 && rem <= 3 && rem !== lastBeepSec) { lastBeepSec = rem; beep(1); }
      if (rem === 0) onTimeUp();
    } else if (S.stage === 'ex') {
      const t = cur().t === 't', sec = S.running ? Math.floor((now - S.shownAt) / 1000) : 0;
      clk.textContent = fmtClock(t && !S.running ? cur().p[3] : sec);          // serie a ripetizioni: conta in avanti
      el.querySelector('#rg').style.strokeDashoffset = String(t ? 0 : RING * (1 - (S.running ? (sec % 60) / 60 : 0)));
    }
  }
  // promemoria acqua
  if (S.startedAt && ['warmup', 'ex', 'rest', 'stretch'].includes(S.stage) && now - S.lastWater >= WATER_EVERY) {
    S.lastWater = now; save();
    const b = el.querySelector('#wk-banner');
    b.hidden = false; beep(2, true);
    clearTimeout(bannerT); bannerT = setTimeout(() => { b.hidden = true; }, 30000);
  }
}
/** Le tre fasi di un esercizio a tempo: preparazione, esercizio, chiusura (il conto alla rovescia è quello della fase). */
const hasSplit = sec => sec > PREP + CLOSE;
function timedTick(clk, now, end, total) {
  const left = Math.max(0, (end - now) / 1000), el0 = total - left;
  const ph = el0 < PREP ? 'prep' : left > CLOSE ? 'work' : 'close';
  const len = ph === 'prep' ? PREP : ph === 'close' ? CLOSE : total - PREP - CLOSE;
  const rem = ph === 'prep' ? PREP - el0 : ph === 'close' ? left : left - CLOSE;
  const show = Math.max(0, Math.ceil(rem - 1e-6));
  clk.textContent = fmtClock(show);
  el.querySelector('#rg').style.strokeDashoffset = String(RING * (1 - Math.min(1, rem / len)));
  el.querySelector('.wk-ring').dataset.ph = ph;
  el.querySelectorAll('.wk-split [data-p]').forEach(x => x.classList.toggle('on', x.dataset.p === ph));
  el.querySelector('#clk-sub').textContent = ph === 'prep' ? 'preparazione' : ph === 'close' ? 'chiusura' : 'esercizio';
  if (lastPhase && lastPhase !== ph && ph !== 'prep') beep(1, ph === 'work');
  lastPhase = ph;
  if (left <= 0) { lastPhase = ''; onTimeUp(); }
}
/** Pausa: ferma tutto; alla ripresa i tempi si spostano avanti della pausa, che si somma in pauseTot (esclusa dalla durata). */
function togglePause() {
  if (!S) return;
  if (!S.pausedAt) { S.pausedAt = Date.now(); save(); return render(); }
  unpause(); render();
}
function unpause() {
  if (!S?.pausedAt) return;
  const d = Date.now() - S.pausedAt;
  S.pauseTot = (S.pauseTot || 0) + d;
  for (const k of ['phaseStart', 'phaseEnd', 'runEnd', 'shownAt', 'lastWater']) if (S[k]) S[k] += d;
  S.pausedAt = 0; save();
}
function onTimeUp() {
  if (S.pausedAt) return;
  if (S.stage === 'rest') { beep(2, true); lastBeepSec = -1; return endRest(); }
  if (S.stage === 'ex' && S.running) { beep(2, true); return recordTimed(); }
  if ((S.stage === 'warmup' || S.stage === 'stretch') && !S.alerted) { S.alerted = true; beep(2, true); save(); }
}

// ─── Passaggi ────────────────────────────────────────────────────────────
function go(stage, extra = {}) { Object.assign(S, { stage }, extra); save(); render(); }

/** Prepara la serie: ripetizioni dal programma, carico dall'ultima serie, altrimenti dal programma o dall'ultima volta. */
function prepSet() {
  const e = cur(), prev = e.s.filter(s => !s[4]).at(-1);
  S.reps = e.p[1] || 0;
  S.kg = prev ? prev[1] : (e.p[2] || lastTimeFor(e.n)?.sets[0]?.[1] || 0);
  S.shownAt = Date.now(); S.running = false; S.runEnd = 0;
}
function countdown(stage, seconds, extra = {}) {
  const now = Date.now();
  go(stage, { phaseStart: now, phaseEnd: now + seconds * 1000, total: seconds, alerted: false, ...extra });
}
function toFirstExercise() { S.ei = 0; prepSet(); go('ex'); }
function toStretch() {
  if (S.stMin > 0) countdown('stretch', S.stMin * 60); else go('watch-stop');
}
/** La superserie dell'esercizio `i` (esercizi consecutivi con lo stesso `ss`): { from, to }, oppure null se è singolo. */
function ssOf(i) {
  const ss = S.exs[i]?.ss;
  if (!ss) return null;
  let from = i, to = i;
  while (from > 0 && S.exs[from - 1].ss === ss) from--;
  while (to < S.exs.length - 1 && S.exs[to + 1].ss === ss) to++;
  return to > from ? { from, to } : null;
}
/**
 * Superserie: dopo la serie di un esercizio si passa subito al successivo dello stesso giro; a fine giro il recupero
 * (quello dell'ultimo esercizio) e poi si riparte dal primo che ha ancora serie da fare; finiti i giri, l'esercizio dopo.
 */
function afterSsSet(g, rest) {
  const round = cur().s.length, left = k => S.exs[k].s.length < S.exs[k].p[0];
  for (let k = S.ei + 1; k <= g.to; k++) if (left(k) && S.exs[k].s.length < round) { S.ei = k; prepSet(); return go('ex'); }
  const rec = rest ? S.exs[g.to].p[4] : 0;
  let next = -1;
  for (let k = g.from; k <= g.to; k++) if (left(k)) { next = k; break; }
  if (next < 0) {
    if (g.to >= S.exs.length - 1) return toStretch();
    next = g.to + 1;
  }
  S.ei = next; prepSet();
  if (rec > 0) countdown('rest', rec, { restNewEx: true }); else go('ex');
}
/** Dopo una serie (fatta o saltata): recupero, poi la serie o l'esercizio successivo. */
function afterSet(rest) {
  const g = ssOf(S.ei);
  if (g) return afterSsSet(g, rest);
  const e = cur(), exDone = e.s.length >= e.p[0], lastEx = S.ei >= S.exs.length - 1;
  if (exDone && lastEx) return toStretch();
  const rec = rest ? e.p[4] : 0;
  if (exDone) S.ei++;
  prepSet();
  if (rec > 0) countdown('rest', rec, { restNewEx: exDone }); else go('ex');
}
function endRest() {
  if (S.lastRef) { const s = S.exs[S.lastRef[0]]?.s[S.lastRef[1]]; if (s) s[3] = Math.round((Date.now() - S.phaseStart) / 1000); }
  prepSet(); go('ex');
}
function recordSet(flag) {
  const e = cur(), exec = S.running ? Math.round((Date.now() - S.shownAt) / 1000) : 0;
  e.s.push(flag ? [0, 0, exec, 0, flag] : [S.reps, S.kg, exec, 0, 0]);
  (S.hist ||= []).push(S.ei);
  S.lastRef = [S.ei, e.s.length - 1];
  afterSet(!flag);
}
function recordTimed() {
  const e = cur(), exec = Math.min(e.p[3], Math.round((Date.now() - S.shownAt) / 1000));
  e.s.push([0, 0, exec, 0, 0]);
  (S.hist ||= []).push(S.ei);
  S.lastRef = [S.ei, e.s.length - 1];
  afterSet(true);
}
function undo() {
  // in una superserie l'ultima serie può essere di un altro esercizio: si torna a quello (S.hist)
  while (S.hist?.length) {
    const i = S.hist.pop();
    if (!S.exs[i]?.s.length) continue;
    S.ei = i; S.exs[i].s.pop();
    prepSet(); return go('ex');
  }
  let e = cur();
  if (!e.s.length) { if (S.ei === 0) return; S.ei--; e = cur(); }
  e.s.pop();
  prepSet(); go('ex');
}

async function onClick(ev) {
  const t = ev.target;
  const fb = t.closest('[data-fb]');
  if (fb) { S.feedback = S.feedback === fb.dataset.fb ? null : fb.dataset.fb; el.querySelectorAll('[data-fb]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fb === S.feedback))); return; }
  const a = t.closest('[data-act]')?.dataset.act;
  if (!a) return;
  if (a === 'begin') { beep(1); S.startedAt = Date.now(); S.lastWater = S.startedAt; return S.rwMin > 0 ? countdown('warmup', S.rwMin * 60) : toFirstExercise(); }
  if (a === 'cancel') return close(), store.del(KEY);
  if (a === 'how') return openEsercizio({ cat: cur().c, n: cur().n });
  if (a === 'plus-min') { S.phaseEnd += 60000; S.total += 60; S.alerted = false; save(); return tick(); }
  if (a === 'phase-done') {
    const secs = Math.round((Date.now() - S.phaseStart) / 1000);
    if (S.stage === 'warmup') { S.rw = secs; return toFirstExercise(); }
    S.st = secs; return go('watch-stop');
  }
  if (a === 'set-start') { const now = Date.now(); beep(1); lastPhase = ''; return go('ex', { running: true, shownAt: now, runEnd: cur().t === 't' ? now + cur().p[3] * 1000 : 0 }); }
  if (a === 'set-stop') return cur().t === 't' ? recordTimed() : recordSet(0);
  if (a === 'skip-set') return recordSet(1);
  if (a === 'skip-ex') { const e = cur(); while (e.s.length < e.p[0]) { e.s.push([0, 0, 0, 0, 2]); (S.hist ||= []).push(S.ei); } S.lastRef = null; return afterSet(false); }
  if (a === 'undo') return undo();
  if (a === 'rest-plus') { S.phaseEnd += 15000; S.total += 15; save(); return tick(); }
  if (a === 'rest-minus') { S.phaseEnd = Math.max(Date.now() + 1000, S.phaseEnd - 15000); S.total = Math.max(1, S.total - 15); save(); return tick(); }
  if (a === 'rest-skip') return endRest();
  if (a === 'drank') { S.acqua++; el.querySelector('#wk-banner').hidden = true; save(); return toast('Bene, continua così'); }
  if (a === 'macro') return openMacro();
  if (a === 'pause') return togglePause();
  if (a === 'note') return openNote();
  if (a === 'end') return openEnd();
  if (a === 'finish') return finish();
  if (a === 'close') return closeDone();
}

// ─── Vista macro: la scheda completa, con quello che hai già fatto ──────────
const macro = createSheet({ title: 'Scheda completa', body: '<div id="mc-body"></div>' });
function openMacro() {
  if (!S) return;
  const { total, done } = progress();
  const prog = e => `${e.p[0]} × ${e.t === 't' ? fmtDur(e.p[3]) : e.p[1]}${e.p[2] ? ` · ${fmtKg(e.p[2])} kg` : ''}${e.p[4] ? ` · rec. ${fmtDur(e.p[4])}` : ''}`;
  macro.setTitle(`${S.planName} · ${S.schedaName}`);
  macro.$('#mc-body').innerHTML = `<div class="s" style="margin-bottom:6px">${done} serie fatte su ${total}${S.rwMin ? ` · riscaldamento ${S.rwMin} min` : ''}${S.stMin ? ` · stretching ${S.stMin} min` : ''}</div>
    <div class="wk-progress" style="position:static;margin-bottom:var(--space-3)"><i style="width:${total ? Math.round(done / total * 100) : 0}%"></i></div>
    ${S.exs.map((e, i) => { const fatte = e.s.filter(x => !x[4]).length, now = S.stage === 'ex' || S.stage === 'rest' ? i === S.ei : false;
      return `<div class="al-ex" style="${now ? 'border-color:var(--sakura)' : ''}"><div class="al-ex-h"><b>${i + 1}. ${esc(e.n)}${now ? ' <span class="s" style="color:var(--sakura)">· ora</span>' : ''}</b>
        <span class="s">${esc(e.g)} · ${prog(e)}</span></div>
        <div class="s">${e.s.length >= e.p[0] ? '✓ ' : ''}${fatte} su ${e.p[0]} serie${e.s.length ? ` · ${e.s.filter(x => !x[4]).map(x => (e.t === 't' ? fmtClock(x[2]) : `${x[0]}×${fmtKg(x[1])}`)).join(', ')}` : ''}</div>
        ${e.d ? `<div class="s" style="margin-top:4px">${esc(e.d)}</div>` : ''}</div>`; }).join('')}`;
  macro.open();
}

// ─── Nota durante l'allenamento (finisce nelle note della sessione) ────────
const noteSheet = createSheet({ title: 'Nota', body: `
  <div class="stack"><textarea class="input" id="nt-txt" rows="5" placeholder="Carichi, sensazioni, cose da cambiare…"></textarea>
    <button type="button" class="btn accent block" id="nt-save">Salva la nota</button></div>` });
function openNote() {
  if (!S) return;
  noteSheet.$('#nt-txt').value = S.note || '';
  noteSheet.open();
  setTimeout(() => noteSheet.$('#nt-txt').focus(), 250);
}
noteSheet.$('#nt-save').addEventListener('click', () => {
  if (!S) return noteSheet.close();
  S.note = noteSheet.$('#nt-txt').value.trim(); save();
  noteSheet.close(); render();
  toast(S.note ? 'Nota salvata' : 'Nota tolta');
});

// ─── Termina prima del previsto ──────────────────────────────────────────
const endSheet = createSheet({ title: 'Terminare l\'allenamento?', body: `
  <div class="stack"><button type="button" class="btn accent block" id="en-keep">Continua</button>
    <button type="button" class="btn block" id="en-save">Termina e salva quello che hai fatto</button>
    <button type="button" class="btn block text-danger" id="en-drop">Abbandona senza salvare</button></div>` });
let dropArmed = false;
function openEnd() {
  dropArmed = false;
  endSheet.$('#en-drop').textContent = 'Abbandona senza salvare';
  endSheet.$('#en-save').hidden = !progress().done;
  endSheet.open();
}
endSheet.$('#en-keep').addEventListener('click', () => endSheet.close());
endSheet.$('#en-save').addEventListener('click', () => { endSheet.close(); unpause(); go('watch-stop'); });
endSheet.$('#en-drop').addEventListener('click', e => {
  if (!dropArmed) { dropArmed = true; e.currentTarget.textContent = 'Tocca ancora per confermare'; return; }
  endSheet.close(); store.del(KEY); close();
});

// ─── Salvataggio nel registro ────────────────────────────────────────────
function buildDoc() {
  const fine = Date.now();
  return {
    v: 2, data: dateKey(new Date(S.startedAt)), allenamentoId: S.planId, allenamentoNome: S.planName, schedaNome: S.schedaName,
    durata: Math.max(1, Math.round((fine - S.startedAt - (S.pauseTot || 0)) / 60000)), ini: S.startedAt, fine, rw: S.rw || 0, st: S.st || 0, acqua: S.acqua || 0,
    es: S.exs.filter(x => x.s.length).map(x => ({ n: x.n, g: x.g, t: x.t, p: x.p, s: x.s })),
    feedback: null, note: S.note || '', ...(S.pauseTot ? { pausa: Math.round(S.pauseTot / 1000) } : {}),
  };
}
/**
 * Fine sessione: il documento va subito in PENDING (localStorage) e poi nel registro;
 * se la rete tarda più di 5 s si mostra "in attesa" e flushPending lo ritenta alla prossima apertura.
 */
async function finish() {
  const doc = buildDoc();
  S.durata = doc.durata; S.feedback = null; S.note = doc.note; S.saveDoc = doc;
  const pend = store.get(PENDING) || [];
  pend.push(doc); store.set(PENDING, pend);                         // finché non è confermato, resta qui
  savePromise = addSession(doc).then(id => {
    if (!id) throw new Error('nessun id');
    S && (S.docId = id);
    store.set(PENDING, (store.get(PENDING) || []).filter(d => d.fine !== doc.fine));
    return id;
  }).catch(err => { console.error('registro', err); if (S) S.saveState = 'pending'; throw err; });
  savePromise.catch(() => {});
  S.stage = 'done'; S.saveState = 'ok';
  store.del(KEY);                                                    // la sessione è finita: non si riprende più
  render();
  Promise.race([savePromise.then(() => 'ok', () => 'err'), new Promise(r => setTimeout(() => r('slow'), 5000))]).then(r => {
    if (!S) return;
    S.saveState = r === 'ok' ? 'ok' : 'pending';
    const n = el.querySelector('#wk-saved');
    if (n) n.textContent = r === 'ok' ? 'Salvato nel registro.' : 'Salvataggio in attesa di rete: lo ritento da solo.';
  });
}
/**
 * Chiude la fine sessione salvando feedback e note, senza perderli se il salvataggio è lento:
 *   • si scrivono subito in una copia in PENDING (flushPending, alla prossima apertura, salva la sessione
 *     se manca o aggiunge feedback e note se mancano);
 *   • si aspetta l'aggiornamento del documento (al massimo 3 s) prima di passare al Calendario:
 *     cambiare pagina subito poteva interrompere la scrittura.
 */
async function closeDone() {
  const note = el.querySelector('#wk-note')?.value.trim() || '', fb = S.feedback, doc = S.saveDoc, data = doc.data, p = savePromise;
  close();
  if (fb || note !== (doc.note || '')) {
    const pend = store.get(PENDING) || [];
    store.set(PENDING, pend.some(d => d.fine === doc.fine) ? pend.map(d => (d.fine === doc.fine ? { ...d, feedback: fb, note } : d)) : [...pend, { ...doc, feedback: fb, note }]);
    const saved = p.then(id => updateSession(id, { feedback: fb, note }))
      .then(() => store.set(PENDING, (store.get(PENDING) || []).filter(d => d.fine !== doc.fine)))
      .catch(err => console.warn('feedback e note', err));     // restano nella copia in PENDING
    await Promise.race([saved, new Promise(r => setTimeout(r, 3000))]);
  }
  window.dispatchEvent(new CustomEvent('al:saved', { detail: { data } }));
}

/** Salvataggi rimasti in sospeso (rete assente): si ritentano all'apertura della pagina. */
export async function flushPending() {
  const pend = store.get(PENDING) || [];
  for (const doc of pend) {
    const got = state.log.find(r => r.fine === doc.fine);
    if (got) {                                                       // era già arrivato: se mancano feedback e note scritti dopo, si aggiungono
      if ((doc.feedback || doc.note) && !got.feedback && !got.note) { try { await updateSession(got._docId, { feedback: doc.feedback, note: doc.note }); } catch { continue; } }
      store.set(PENDING, (store.get(PENDING) || []).filter(d => d.fine !== doc.fine)); continue;
    }
    try { if (await addSession(doc)) store.set(PENDING, (store.get(PENDING) || []).filter(d => d.fine !== doc.fine)); } catch { /* riprova la prossima volta */ }
  }
}
