/**
 * compagnia.js — Giochi da compagnia: passatempi per due persone sullo stesso telefono.
 * Niente punteggi salvati, niente dati in Firestore: si gioca, si ricomincia.
 * Giochi tradizionali di carta e matita, con grafica propria: Tris, Quattro in fila, Quadratini, L'ultimo sasso.
 */
import { createSheet } from '../../ui/dialog.js';

const P = ['blu', 'rosa'];
const dot = p => `<i class="cp-dot ${P[p]}"></i>`;
const turnLine = (p, txt = 'tocca a') => `<span class="cp-turn">${dot(p)} ${txt} <b>${P[p] === 'blu' ? 'Blu' : 'Rosa'}</b></span>`;
const endLine = w => w < 0 ? '<span class="cp-turn">Pareggio</span>' : `<span class="cp-turn win">${dot(w)} Vince <b>${w ? 'Rosa' : 'Blu'}</b></span>`;

/** Elenco dei giochi: chiave, nome, una riga di regole. */
export const DUO = [
  { k: 'tris', n: 'Tris', d: 'Tre segni in fila, in orizzontale, verticale o diagonale.', t: '1 min' },
  { k: 'fila', n: 'Quattro in fila', d: 'Le pedine cadono in basso: allineane quattro prima dell’altro.', t: '5 min' },
  { k: 'quadri', n: 'Quadratini', d: 'Traccia un lato a turno; chi chiude un quadrato lo colora e rigioca.', t: '5 min' },
  { k: 'sassi', n: 'L’ultimo sasso', d: 'Togli quanti sassi vuoi da una sola fila: chi prende l’ultimo perde.', t: '2 min' },
];

/** Disegno della scheda (icona) di ogni gioco. */
const ART = {
  tris: '<svg viewBox="0 0 48 48"><path d="M17 6v36M31 6v36M6 17h36M6 31h36" stroke="currentColor" stroke-width="2" fill="none" opacity=".35"/><path d="M9 9l5 5M14 9l-5 5" stroke="var(--hn-blue)" stroke-width="2.5"/><circle cx="24" cy="24" r="3.5" stroke="var(--hn-pink)" stroke-width="2.5" fill="none"/><path d="M34 34l5 5M39 34l-5 5" stroke="var(--hn-blue)" stroke-width="2.5"/></svg>',
  fila: '<svg viewBox="0 0 48 48">' + [0, 1, 2, 3].map(i => `<circle cx="${9 + i * 10}" cy="${39 - i * 10}" r="4" fill="var(--hn-blue)"/>`).join('') + '<circle cx="29" cy="39" r="4" fill="var(--hn-pink)"/><circle cx="39" cy="39" r="4" fill="var(--hn-pink)"/></svg>',
  quadri: '<svg viewBox="0 0 48 48"><rect x="10" y="10" width="14" height="14" fill="var(--hn-blue)" opacity=".35"/><path d="M10 10h14v14H10z" stroke="var(--hn-blue)" stroke-width="2.5" fill="none"/><path d="M24 24h14v14" stroke="var(--hn-pink)" stroke-width="2.5" fill="none"/>' + [10, 24, 38].flatMap(x => [10, 24, 38].map(y => `<circle cx="${x}" cy="${y}" r="2.2" fill="currentColor"/>`)).join('') + '</svg>',
  sassi: '<svg viewBox="0 0 48 48">' + [[1, 14], [3, 26], [5, 38]].map(([n, y], r) => Array.from({ length: n }, (_, i) => `<ellipse cx="${24 - (n - 1) * 4 + i * 8}" cy="${y}" rx="3.4" ry="2.8" fill="${r === 1 && i === 2 ? 'var(--hn-pink)' : 'var(--hn-blue)'}" opacity="${r === 1 && i === 2 ? 1 : .55}"/>`).join('')).join('') + '</svg>',
};

/** Le schede dei giochi da mettere nella pagina. */
export const duoHtml = () => `
  <p class="s cp-intro">Passatempi per due persone sullo stesso telefono. Nessun punteggio: si gioca e si ricomincia.</p>
  <div class="cp-grid">${DUO.map(g => `<button type="button" class="cp-card" data-duo="${g.k}"><span class="cp-art">${ART[g.k]}</span>
    <span class="nm">${g.n}</span><span class="gmt">${g.d}</span><span class="cp-t">2 giocatori · ${g.t}</span></button>`).join('')}</div>`;

// ═══ Motore comune: un foglio, un gioco alla volta ═══════════════════════
const sheet = createSheet({ title: '', body: '' });
let game = null, first = 0;
/** Apre un gioco; chi inizia si alterna a ogni nuova partita. */
export function openDuo(k) {
  const g = DUO.find(x => x.k === k); if (!g) return;
  sheet.setTitle(g.n);
  first = 0; game = GAMES[k](); game.k = k; draw(); sheet.open();
}
function draw() {
  sheet.setBody(`<div class="cp-play">
    <div class="cp-head" id="cp-head">${game.over ? endLine(game.winner) : turnLine(game.turn)}</div>
    ${game.html()}
    <p class="s cp-rule">${game.rule}</p>
    <button type="button" class="pbtn soft block" id="cp-new">Nuova partita</button></div>`);
}
sheet.el.addEventListener('click', e => {
  if (e.target.closest('#cp-new')) { const k = game.k; first = 1 - first; game = GAMES[k](first); game.k = k; return draw(); }
  if (!game || game.over) return;
  const c = e.target.closest('[data-m]'); if (!c) return;
  if (game.move(c.dataset.m)) draw();
});

// ═══ Tris ═══════════════════════════════════════════════════════════════
const LINES3 = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const X = '<svg viewBox="0 0 40 40"><path d="M10 10l20 20M30 10L10 30" stroke="var(--hn-blue)" stroke-width="4" stroke-linecap="round"/></svg>';
const O = '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="11" stroke="var(--hn-pink)" stroke-width="4" fill="none"/></svg>';
function tris(start = 0) {
  const b = Array(9).fill(-1); let win = [];
  return {
    turn: start, over: false, winner: -1,
    rule: 'Blu gioca la croce, Rosa il cerchio. Chi inizia cambia a ogni partita.',
    html() { return `<div class="cp-tris">${b.map((v, i) => `<button type="button" class="cp-cell${win.includes(i) ? ' hit' : ''}" data-m="${i}" ${v >= 0 ? 'disabled' : ''} aria-label="Casella ${i + 1}">${v === 0 ? X : v === 1 ? O : ''}</button>`).join('')}</div>`; },
    move(m) {
      const i = +m; if (b[i] >= 0) return false;
      b[i] = this.turn;
      const l = LINES3.find(l => l.every(j => b[j] === this.turn));
      if (l) { win = l; this.over = true; this.winner = this.turn; }
      else if (b.every(v => v >= 0)) { this.over = true; this.winner = -1; }
      else this.turn = 1 - this.turn;
      return true;
    },
  };
}

// ═══ Quattro in fila (6 righe × 7 colonne, le pedine cadono) ═══════════════
function fila(start = 0) {
  const R = 6, C = 7, b = Array.from({ length: R }, () => Array(C).fill(-1)); let win = [];
  const four = (r, c, p) => {
    for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const cells = [[r, c]];
      for (const s of [1, -1]) for (let k = 1; k < 4; k++) { const y = r + dr * k * s, x = c + dc * k * s; if (b[y]?.[x] === p) cells.push([y, x]); else break; }
      if (cells.length >= 4) return cells;
    }
    return null;
  };
  return {
    turn: start, over: false, winner: -1,
    rule: 'Tocca una colonna: la pedina scende fino in fondo. Valgono righe, colonne e diagonali.',
    html() {
      return `<div class="cp-fila">${Array.from({ length: C }, (_, c) => `<button type="button" class="cp-col" data-m="${c}" ${b[0][c] >= 0 ? 'disabled' : ''} aria-label="Colonna ${c + 1}">${b.map((row, r) =>
        `<i class="cp-hole${row[c] === 0 ? ' blu' : row[c] === 1 ? ' rosa' : ''}${win.some(([y, x]) => y === r && x === c) ? ' hit' : ''}"></i>`).join('')}</button>`).join('')}</div>`;
    },
    move(m) {
      const c = +m; let r = R - 1; while (r >= 0 && b[r][c] >= 0) r--;
      if (r < 0) return false;
      b[r][c] = this.turn;
      const w = four(r, c, this.turn);
      if (w) { win = w; this.over = true; this.winner = this.turn; }
      else if (b[0].every(v => v >= 0)) { this.over = true; this.winner = -1; }
      else this.turn = 1 - this.turn;
      return true;
    },
  };
}

// ═══ Quadratini (griglia di 4 × 4 quadrati) ══════════════════════════════
function quadri(start = 0) {
  const N = 4, H = {}, V = {}, box = {};
  const owned = p => Object.values(box).filter(v => v === p).length;
  const closed = (r, c) => H[`${r},${c}`] !== undefined && H[`${r + 1},${c}`] !== undefined && V[`${r},${c}`] !== undefined && V[`${r},${c + 1}`] !== undefined;
  const S = 64, M = 14, W = N * S + M * 2;
  return {
    turn: start, over: false, winner: -1,
    rule: 'Tocca lo spazio tra due punti per tracciare un lato. Chi chiude un quadrato lo colora e gioca ancora. A fine partita vince chi ha più quadrati.',
    html() {
      let s = `<svg class="cp-quadri" viewBox="0 0 ${W} ${W}">`;
      for (const k in box) { const [r, c] = k.split(',').map(Number); s += `<rect x="${M + c * S + 4}" y="${M + r * S + 4}" width="${S - 8}" height="${S - 8}" rx="6" class="${P[box[k]]}"/>`; }
      for (let r = 0; r <= N; r++) for (let c = 0; c < N; c++) { const k = `${r},${c}`, v = H[k]; s += `<g data-m="h${k}" class="ln${v !== undefined ? ' on ' + P[v] : ''}"><rect x="${M + c * S + 8}" y="${M + r * S - 12}" width="${S - 16}" height="24" fill="transparent"/><line x1="${M + c * S + 8}" y1="${M + r * S}" x2="${M + (c + 1) * S - 8}" y2="${M + r * S}"/></g>`; }
      for (let r = 0; r < N; r++) for (let c = 0; c <= N; c++) { const k = `${r},${c}`, v = V[k]; s += `<g data-m="v${k}" class="ln${v !== undefined ? ' on ' + P[v] : ''}"><rect x="${M + c * S - 12}" y="${M + r * S + 8}" width="24" height="${S - 16}" fill="transparent"/><line x1="${M + c * S}" y1="${M + r * S + 8}" x2="${M + c * S}" y2="${M + (r + 1) * S - 8}"/></g>`; }
      for (let r = 0; r <= N; r++) for (let c = 0; c <= N; c++) s += `<circle cx="${M + c * S}" cy="${M + r * S}" r="4.5" class="pt"/>`;
      return s + `</svg><div class="cp-count">${dot(0)} ${owned(0)} <span>·</span> ${dot(1)} ${owned(1)}</div>`;
    },
    move(m) {
      const t = m[0], k = m.slice(1), L = t === 'h' ? H : V;
      if (L[k] !== undefined) return false;
      L[k] = this.turn;
      const [r, c] = k.split(',').map(Number);
      const cand = t === 'h' ? [[r - 1, c], [r, c]] : [[r, c - 1], [r, c]];
      let got = 0;
      for (const [y, x] of cand) if (y >= 0 && x >= 0 && y < N && x < N && box[`${y},${x}`] === undefined && closed(y, x)) { box[`${y},${x}`] = this.turn; got++; }
      if (Object.keys(box).length === N * N) { this.over = true; const a = owned(0), b = owned(1); this.winner = a === b ? -1 : a > b ? 0 : 1; }
      else if (!got) this.turn = 1 - this.turn;
      return true;
    },
  };
}

// ═══ L'ultimo sasso (file di 1, 3, 5, 7: chi prende l'ultimo perde) ══════
function sassi(start = 0) {
  const rows = [1, 3, 5, 7].map(n => Array(n).fill(true)); let pick = null; // { r, n }
  const left = () => rows.flat().filter(Boolean).length;
  return {
    turn: start, over: false, winner: -1,
    rule: 'Tocca un sasso: si tolgono quello e tutti quelli alla sua destra nella stessa fila. Poi conferma. Chi è costretto a prendere l’ultimo sasso perde.',
    html() {
      return `<div class="cp-sassi">${rows.map((row, r) => `<div class="cp-row">${row.map((on, i) => on
        ? `<button type="button" class="cp-stone${pick && pick.r === r && i >= pick.i ? ' sel' : ''}" data-m="s${r},${i}" aria-label="Sasso"></button>`
        : '<i class="cp-stone gone"></i>').join('')}</div>`).join('')}</div>
        <button type="button" class="pbtn block" data-m="ok" ${pick ? '' : 'disabled'}>${pick ? `Togli ${rows[pick.r].slice(pick.i).filter(Boolean).length}` : 'Scegli i sassi'}</button>`;
    },
    move(m) {
      if (m === 'ok') {
        if (!pick) return false;
        const row = rows[pick.r]; for (let i = pick.i; i < row.length; i++) row[i] = false;
        pick = null;
        if (!left()) { this.over = true; this.winner = 1 - this.turn; } else this.turn = 1 - this.turn;
        return true;
      }
      const [r, i] = m.slice(1).split(',').map(Number);
      pick = pick && pick.r === r && pick.i === i ? null : { r, i };
      return true;
    },
  };
}

const GAMES = { tris, fila, quadri, sassi };
