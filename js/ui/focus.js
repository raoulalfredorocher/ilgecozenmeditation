/**
 * focus.js — Focus mode: ogni sessione completata pianta un albero nella Foresta.
 *
 * - Home: interruttore "Focus" accanto al logo. Acceso → "Sei sicuro…?" (No = resta in Home,
 *   Sì = scegli i minuti 5-60). L'albero dipende dai minuti (alberi.js) e non si cambia.
 * - Durante la sessione: schermata piena con il conto alla rovescia. La fine è un orario
 *   salvato sul telefono (localStorage): se chiudi o ricarichi l'app, il conto continua.
 * - Fine: l'albero va in users/{uid}/direction/foresta.alberi (arrayUnion: salvarlo due volte non lo duplica).
 * - Interrompi: nessun albero, nessun albero morto.
 */
import { createSheet } from './dialog.js';
import { escapeHtml } from '../core/dom.js';
import { db } from '../core/firebase.js';
import { doc, getDoc, setDoc, arrayUnion } from '../core/firestore.js';
import { waitForUser } from '../core/auth-guard.js';
import { ALBERI, alberoPerMinuti, drawTree, MIN_FOCUS, MAX_FOCUS } from '../foresta/alberi.js';

const LS = 'zen_focus';
const read = () => { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch { return null; } };
const write = v => { try { if (v) localStorage.setItem(LS, JSON.stringify(v)); else localStorage.removeItem(LS); } catch { /* ok */ } };
const isHome = () => /(^|\/)(index\.html)?$/.test(location.pathname);
const ARTICOLO = { pino: 'un', ciliegio: 'un', acero: "un'", abete: "un'", quercia: "una" };

let overlay, tick, wakeLock, sw;

/** Interruttore nella barra in alto della Home. */
export function mountFocusSwitch(container) {
  const label = document.createElement('label');
  label.className = 'focus-sw';
  label.innerHTML = '<input type="checkbox" role="switch" aria-label="Focus mode"/><span class="focus-sw-track"><span></span></span><span class="focus-sw-t">Focus</span>';
  container.append(label);
  sw = label.querySelector('input');
  sw.checked = !!read();
  sw.addEventListener('change', () => { if (sw.checked) askConfirm(); else if (read()) askStop(); });
}

const setSwitch = on => { if (sw) sw.checked = on; };

function askConfirm() {
  let avanti = false;
  const s = createSheet({ title: 'Focus mode', removeOnClose: true, onClose: () => { if (!avanti && !read()) setSwitch(false); }, body: `<div class="stack">
    <p style="margin:0;font-size:var(--fs-lg);text-align:center">Sei sicuro di voler entrare in focus mode?</p>
    <button type="button" class="btn block primary" id="fc-si">Sì</button>
    <button type="button" class="btn block" id="fc-no">No</button></div>` });
  s.$('#fc-no').addEventListener('click', () => { s.close(); setSwitch(false); if (!isHome()) location.href = 'index.html'; });
  s.$('#fc-si').addEventListener('click', () => { avanti = true; s.close(); setTimeout(askMinutes, 380); });
  s.open();
}

function askMinutes() {
  let min = 25;
  const s = createSheet({ title: 'Quanti minuti?', removeOnClose: true, onClose: () => { if (!read()) setSwitch(false); }, body: `<div class="stack focus-pick">
    <div class="focus-pick-row"><canvas width="320" height="320" aria-hidden="true"></canvas>
      <div><div class="focus-pick-min"><b id="fc-min">25</b> min</div><div class="focus-pick-tree" id="fc-tree"></div>
      <div class="zen-muted" style="font-size:var(--fs-xs)">L'albero dipende dai minuti</div></div></div>
    <input type="range" id="fc-range" min="${MIN_FOCUS}" max="${MAX_FOCUS}" step="5" value="25" aria-label="Minuti"/>
    <div class="focus-pick-scale">${Object.values(ALBERI).map(a => `<span>${a.nome}<small>${a.da}-${a.a}</small></span>`).join('')}</div>
    <button type="button" class="btn block primary" id="fc-go">Inizia</button></div>` });
  const cv = s.$('canvas'), ctx = cv.getContext('2d');
  ctx.scale(2, 2);
  const paint = () => {
    const tipo = alberoPerMinuti(min);
    s.$('#fc-min').textContent = min;
    s.$('#fc-tree').textContent = ALBERI[tipo].nome;
    s.$$('.focus-pick-scale span').forEach((el, i) => el.classList.toggle('on', Object.keys(ALBERI)[i] === tipo));
    ctx.clearRect(0, 0, 160, 160);
    drawTree(ctx, tipo, 80, 152, 112, 7);
  };
  s.$('#fc-range').addEventListener('input', e => { min = +e.target.value; paint(); });
  s.$('#fc-go').addEventListener('click', () => {
    const now = Date.now();
    write({ inizio: now, fine: now + min * 60000, min, tipo: alberoPerMinuti(min) });
    s.close();
    showOverlay();
  });
  paint();
  s.open();
}

function askStop() {
  const s = createSheet({ title: 'Interrompere il focus?', removeOnClose: true, onClose: () => setSwitch(!!read()), body: `<div class="stack">
    <p class="zen-muted" style="margin:0">Se ti fermi adesso questo albero non viene piantato.</p>
    <button type="button" class="btn block danger" id="fs-si">Interrompi</button>
    <button type="button" class="btn block" id="fs-no">Continua</button></div>` });
  s.el.style.zIndex = 1200;   // sopra la schermata del focus
  s.$('#fs-si').addEventListener('click', () => { write(null); s.close(); hideOverlay(); setSwitch(false); });
  s.$('#fs-no').addEventListener('click', () => s.close());
  s.open();
}

const mmss = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

function paintTree(canvas, f) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.clearRect(0, 0, 200, 200);
  drawTree(ctx, f.tipo, 100, 192, 130, f.inizio % 997);
}

function frame() {
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'focus-ov';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Focus mode');
    document.body.append(overlay);
    document.documentElement.style.overflow = 'hidden';
  }
  return overlay;
}

function showOverlay() {
  const f = read();
  if (!f) return;
  const R = 120, C = 2 * Math.PI * R;
  frame().innerHTML = `
    <div class="focus-ov-in">
      <div class="focus-ov-k">Focus · ${escapeHtml(ALBERI[f.tipo]?.nome || '')} · ${f.min} min</div>
      <div class="focus-ov-ring">
        <svg viewBox="0 0 260 260" aria-hidden="true"><circle cx="130" cy="130" r="${R}" class="bg"/><circle cx="130" cy="130" r="${R}" class="fg" stroke-dasharray="${C}" stroke-dashoffset="0"/></svg>
        <canvas width="400" height="400" aria-hidden="true"></canvas>
      </div>
      <div class="focus-ov-time">--:--</div>
      <p class="focus-ov-p">Resta qui. Un albero alla volta il bosco torna verde.</p>
      <button type="button" class="btn focus-ov-stop">Interrompi</button>
    </div>`;
  paintTree(overlay.querySelector('canvas'), f);
  overlay.querySelector('.focus-ov-stop').addEventListener('click', askStop);
  const fg = overlay.querySelector('.fg'), time = overlay.querySelector('.focus-ov-time');
  const loop = () => {
    const left = f.fine - Date.now();
    time.textContent = mmss(left);
    fg.setAttribute('stroke-dashoffset', String(C * (1 - Math.max(0, left) / (f.min * 60000))));
    if (left <= 0) complete(f);
  };
  clearInterval(tick);
  tick = setInterval(loop, 500);
  loop();
  try { navigator.wakeLock?.request('screen').then(l => { wakeLock = l; }).catch(() => {}); } catch { /* ok */ }
  setSwitch(true);
}

function hideOverlay() {
  clearInterval(tick);
  overlay?.remove(); overlay = null;
  if (!document.querySelector('.zen-sheet-overlay.open')) document.documentElement.style.overflow = '';
  try { wakeLock?.release(); } catch { /* ok */ }
  wakeLock = null;
}

async function complete(f) {
  clearInterval(tick);
  write(null);
  setSwitch(false);
  try { navigator.vibrate?.([80, 60, 80]); } catch { /* ok */ }
  const nome = ALBERI[f.tipo].nome;
  frame().innerHTML = `
    <div class="focus-ov-in">
      <div class="focus-ov-k">Focus completato · ${f.min} min</div>
      <div class="focus-ov-ring done"><canvas width="400" height="400" aria-hidden="true"></canvas></div>
      <div class="focus-ov-title">Hai piantato ${ARTICOLO[f.tipo]}${ARTICOLO[f.tipo].endsWith("'") ? '' : ' '}${escapeHtml(nome)}</div>
      <p class="focus-ov-p" id="fo-n">Lo metto nella tua foresta…</p>
      <a class="btn block primary" href="foresta.html">Vai alla foresta</a>
      <button type="button" class="btn block focus-ov-close">Chiudi</button>
    </div>`;
  paintTree(overlay.querySelector('canvas'), f);
  overlay.querySelector('.focus-ov-close').addEventListener('click', hideOverlay);
  const msg = overlay.querySelector('#fo-n');
  const albero = { tipo: f.tipo, min: f.min, inizio: new Date(f.inizio).toISOString(), fine: new Date(f.fine).toISOString() };
  try {
    const user = await waitForUser();
    const ref = doc(db, 'users', user.uid, 'direction', 'foresta');
    await setDoc(ref, { alberi: arrayUnion(albero) }, { merge: true });
    const n = ((await getDoc(ref)).data()?.alberi || []).length;
    if (msg) msg.textContent = `La tua foresta ora ha ${n} ${n === 1 ? 'albero' : 'alberi'}.`;
  } catch (e) {
    console.warn('foresta', e);
    if (msg) msg.textContent = 'Non sono riuscito a salvarlo: riprova più tardi.';
    write(f);   // resta da salvare: ci riprova alla prossima apertura
  }
}

/** All'apertura di qualunque pagina: se c'è un focus in corso, riprende (o lo chiude se è già finito). */
export function resumeFocus() {
  if (read()) showOverlay();
}
