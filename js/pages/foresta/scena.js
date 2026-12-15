/**
 * scena.js — la Foresta a tutto schermo (foresta.html).
 *
 * Storia: a sinistra il bosco antico (sempre verde); poi la parte bruciata dall'uomo, con tronchi
 * carbonizzati e cenere. Ogni focus completato (direction/foresta.alberi, vedi js/ui/focus.js)
 * prende il posto di un tronco, nell'ordine in cui è stato fatto: l'erba torna sotto di lui.
 * Si cammina tenendo premuto a destra o a sinistra dell'avatar (o con le frecce).
 * Tutto disegnato su canvas: nessuna immagine esterna.
 */
import { waitForUser } from '../../core/auth-guard.js';
import { db } from '../../core/firebase.js';
import { doc, getDoc, setDoc } from '../../core/firestore.js';
import { ALBERI, drawTree, drawStump, rng } from '../../foresta/alberi.js';

const BRUCIATI = 100;     // tronchi nella zona bruciata da ripiantare
const SP = 62;            // distanza tra due posti
const ANTICHI = 26;       // alberi del bosco antico
const SPEED = 150;        // px al secondo
const ALT = { pino: 1.0, abete: 0.98, quercia: 0.92, acero: 0.82, ciliegio: 0.78 };
const TIPI = Object.keys(ALBERI);

const cv = document.getElementById('scena');
const ctx = cv.getContext('2d');
let W = 0, H = 0, DPR = 1, GY = 0;

let alberi = [];          // piantati dall'utente, in ordine
let avatar = 'donna';
let world = { b0: 0, slots: [], antichi: [], end: 0 };
let px = 0, dir = 0, facing = 1, walkT = 0, camX = 0;
let ready = false;
let ash = null;            // strato della cenere (canvas fuori schermo)

// ─── Mondo ──────────────────────────────────────────────────────────────
function buildWorld() {
  const r = rng(424242);
  const antichi = [];
  for (let i = 0; i < ANTICHI; i++) {
    for (const row of [0, 1]) {
      antichi.push({ x: 30 + i * 52 + row * 26 + (r() - 0.5) * 18, row, tipo: TIPI[Math.floor(r() * TIPI.length)], h: 0.85 + r() * 0.3, seed: 1000 + i * 7 + row });
    }
  }
  const b0 = 30 + ANTICHI * 52 + 70;
  const n = Math.max(BRUCIATI, alberi.length + 10);
  const slots = [];
  for (let i = 0; i < n; i++) {
    slots.push({ x: b0 + i * SP + (r() - 0.5) * 22, row: i % 2, seed: 5000 + i * 13, h: 0.9 + r() * 0.22, albero: alberi[i] || null, bruciato: i < BRUCIATI });
  }
  world = { b0, slots, antichi, end: b0 + n * SP + 260 };
}

/** Quanto è verde il terreno in x (1 = prato, 0 = cenere). */
function verde(x) {
  const { b0 } = world;
  if (x < b0 - 30) return 1;
  const fine = b0 + alberi.length * SP;          // fin dove arriva la ripiantumazione
  const fineBruciato = b0 + BRUCIATI * SP;
  if (x > fineBruciato + 40) return 1;
  if (x < b0) return Math.min(1, Math.max(0, (b0 - x) / 30) + clamp01((fine - x + 30) / 60));
  return clamp01((fine - x + 30) / 60);
}
const clamp01 = v => Math.max(0, Math.min(1, v));
const mix = (a, b, t) => a + (b - a) * t;
const mixCol = (c1, c2, t) => {
  const p = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const [a, b] = [p(c1), p(c2)];
  return `rgb(${a.map((v, i) => Math.round(mix(v, b[i], t))).join(',')})`;
};

// ─── Disegno ────────────────────────────────────────────────────────────
function resize() {
  DPR = Math.min(devicePixelRatio || 1, 2);
  W = innerWidth; H = innerHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  GY = Math.round(H * 0.66);
}

function sky(g) {
  const s = ctx.createLinearGradient(0, 0, 0, GY);
  s.addColorStop(0, mixCol('#8C8A94', '#7FC0E6', g));
  s.addColorStop(0.55, mixCol('#C9B9AA', '#CBE8F2', g));
  s.addColorStop(1, mixCol('#E9C6A2', '#FCE6CB', g));
  ctx.fillStyle = s; ctx.fillRect(0, 0, W, GY + 2);
  // sole e alone
  const sx = W * 0.76, sy = H * 0.17;
  const glow = ctx.createRadialGradient(sx, sy, 10, sx, sy, W * 0.7);
  glow.addColorStop(0, 'rgba(255,248,225,.9)'); glow.addColorStop(0.15, 'rgba(255,236,200,.35)'); glow.addColorStop(1, 'rgba(255,236,200,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, GY);
  ctx.fillStyle = '#FFF9EA'; ctx.beginPath(); ctx.arc(sx, sy, 26, 0, Math.PI * 2); ctx.fill();
}

const NUVOLE = Array.from({ length: 7 }, (_, i) => { const r = rng(77 + i); return { x: i * 260 + r() * 120, y: 0.07 + r() * 0.22, s: 0.7 + r() * 0.7 }; });
function clouds(t) {
  const span = 7 * 260;
  for (const c of NUVOLE) {
    let x = ((c.x - camX * 0.06 + t * 6) % span + span) % span - 200;
    const y = H * c.y, s = 46 * c.s;
    const blob = (col, dy, k) => {
      ctx.fillStyle = col; ctx.beginPath();
      [[0, 0, 1], [-1.1, 0.35, 0.7], [1.1, 0.3, 0.75], [-0.5, -0.45, 0.8], [0.55, -0.35, 0.7], [1.9, 0.5, 0.45], [-1.9, 0.55, 0.4]]
        .forEach(([dx, dy2, r]) => { ctx.moveTo(x + dx * s + r * s * k, y + dy2 * s + dy); ctx.arc(x + dx * s, y + dy2 * s + dy, r * s * k, 0, Math.PI * 2); });
      ctx.fill();
    };
    blob('rgba(214,206,232,.85)', s * 0.18, 0.95);
    blob('rgba(255,255,255,.95)', 0, 0.9);
    blob('rgba(255,250,240,1)', -s * 0.12, 0.6);
  }
}

function ridge(par, base, amp, f1, f2, col, seed) {
  ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, GY);
  for (let x = 0; x <= W + 8; x += 8) {
    const wx = (x + camX * par) / 100;
    const y = base - amp * (0.55 * Math.sin(wx * f1 + seed) + 0.3 * Math.sin(wx * f2 + seed * 2) + 0.15 * Math.sin(wx * f2 * 2.7));
    ctx.lineTo(x, y);
  }
  ctx.lineTo(W, GY); ctx.closePath(); ctx.fill();
}

/** Colline lontane con sagome di alberi (più grigie sopra la zona bruciata). */
function farForest(g) {
  ridge(0.12, GY - H * 0.2, H * 0.08, 0.9, 2.3, mixCol('#A29C9C', '#A9C3D6', g), 1);
  ridge(0.25, GY - H * 0.1, H * 0.05, 1.3, 3.1, mixCol('#8E847C', '#86AFA0', g), 3);
  // sagome di alberi sul crinale vicino
  const par = 0.45, step = 22;
  const start = Math.floor((camX * par) / step) - 1;
  ctx.fillStyle = mixCol('#6F655E', '#6E9A7E', g);
  ctx.beginPath();
  for (let i = start; i < start + W / step + 3; i++) {
    const r = rng(i * 31 + 9);
    const x = i * step - camX * par, h = 18 + r() * 22, y = GY - 8 - r() * 8;
    ctx.moveTo(x, y); ctx.arc(x, y - h * 0.5, h * 0.42, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.fillStyle = mixCol('#7A716A', '#79A688', g);
  ctx.fillRect(0, GY - 14, W, 16);
}

function ground() {
  // prato
  const gr = ctx.createLinearGradient(0, GY - 6, 0, H);
  gr.addColorStop(0, '#8DBF62'); gr.addColorStop(0.35, '#6FA24C'); gr.addColorStop(1, '#3F6E35');
  ctx.fillStyle = gr; ctx.fillRect(0, GY - 6, W, H - GY + 6);
  // cenere sopra, dove non è ancora ricresciuto: strato a parte, sfumato in orizzontale con la ricrescita
  let any = false;
  const mask = ctx.createLinearGradient(0, 0, W, 0);
  for (let i = 0; i <= 24; i++) { const a = 1 - verde(camX + (W * i) / 24); if (a > 0.01) any = true; mask.addColorStop(i / 24, `rgba(0,0,0,${a})`); }
  if (!any) return;
  if (!ash || ash.width !== cv.width || ash.height !== cv.height) { ash = document.createElement('canvas'); ash.width = cv.width; ash.height = cv.height; }
  const a = ash.getContext('2d');
  a.setTransform(DPR, 0, 0, DPR, 0, 0);
  a.globalCompositeOperation = 'source-over';
  a.clearRect(0, 0, W, H);
  const ag = a.createLinearGradient(0, GY - 6, 0, H);
  ag.addColorStop(0, '#786E66'); ag.addColorStop(0.4, '#584E48'); ag.addColorStop(1, '#342C28');
  a.fillStyle = ag; a.fillRect(0, GY - 6, W, H - GY + 6);
  a.globalCompositeOperation = 'destination-in';
  a.fillStyle = mask; a.fillRect(0, 0, W, H);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(ash, 0, 0); ctx.restore();
}

function path() {
  const top = GY + 16, bot = GY + 46;
  ctx.fillStyle = '#C9AE7E';
  ctx.beginPath(); ctx.moveTo(0, top + 3);
  for (let x = 0; x <= W; x += 10) ctx.lineTo(x, top + 3 + Math.sin((x + camX) / 47) * 2);
  for (let x = W; x >= 0; x -= 10) ctx.lineTo(x, bot + 3 + Math.sin((x + camX) / 53) * 2.5);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#E8D3A6';
  ctx.beginPath(); ctx.moveTo(0, top);
  for (let x = 0; x <= W; x += 10) ctx.lineTo(x, top + Math.sin((x + camX) / 47) * 2);
  for (let x = W; x >= 0; x -= 10) ctx.lineTo(x, bot + Math.sin((x + camX) / 53) * 2.5);
  ctx.closePath(); ctx.fill();
  // sassolini
  const step = 34, start = Math.floor(camX / step) - 1;
  for (let i = start; i < start + W / step + 3; i++) {
    const r = rng(i * 17 + 3);
    const x = i * step + r() * step - camX, y = top + 5 + r() * (bot - top - 10);
    ctx.fillStyle = 'rgba(150,120,85,.45)';
    ctx.beginPath(); ctx.ellipse(x, y, 2 + r() * 2.5, 1.2 + r(), 0, 0, Math.PI * 2); ctx.fill();
  }
}

function sign(x, testo, sotto) {
  const sx = x - camX, y = GY + 12;
  if (sx < -120 || sx > W + 120) return;
  ctx.fillStyle = '#7A5238'; ctx.fillRect(sx - 3, y - 54, 6, 54);
  ctx.fillStyle = '#B98A5A';
  ctx.beginPath(); ctx.roundRect(sx - 52, y - 74, 104, sotto ? 38 : 26, 6); ctx.fill();
  ctx.fillStyle = 'rgba(255,240,215,.25)'; ctx.fillRect(sx - 48, y - 71, 96, 3);
  ctx.fillStyle = '#3A2618'; ctx.textAlign = 'center';
  ctx.font = '600 11px -apple-system, system-ui, sans-serif';
  ctx.fillText(testo, sx, y - 57);
  if (sotto) { ctx.font = '500 10px -apple-system, system-ui, sans-serif'; ctx.fillText(sotto, sx, y - 43); }
}

function trees(t, row) {
  const yBase = row === 0 ? GY - 4 : GY + 10;
  const scale = row === 0 ? 0.78 : 1;
  const H0 = Math.min(250, H * 0.36) * scale;
  const vis = x => x - camX > -160 && x - camX < W + 160;
  for (const a of world.antichi) if (a.row === row && vis(a.x)) drawTree(ctx, a.tipo, a.x - camX, yBase, H0 * a.h * ALT[a.tipo], a.seed, Math.sin(t * 1.1 + a.x * 0.01) * 0.5);
  for (const s of world.slots) {
    if (s.row !== row || !vis(s.x)) continue;
    if (s.albero) drawTree(ctx, s.albero.tipo, s.x - camX, yBase, H0 * s.h * ALT[s.albero.tipo], s.seed, Math.sin(t * 1.1 + s.x * 0.01) * 0.5);
    else if (s.bruciato) drawStump(ctx, s.x - camX, yBase, H0 * 0.8, s.seed);
  }
}

/** Fumo leggero sui tronchi ancora bruciati vicino alla telecamera. */
function smoke(t) {
  for (const s of world.slots) {
    if (s.albero || !s.bruciato || s.seed % 3) continue;
    const x = s.x - camX;
    if (x < -40 || x > W + 40) continue;
    for (let k = 0; k < 4; k++) {
      const p = ((t * 0.18 + k / 4 + s.seed * 0.001) % 1);
      ctx.fillStyle = `rgba(200,195,190,${0.22 * (1 - p)})`;
      ctx.beginPath(); ctx.arc(x + Math.sin(p * 6 + s.seed) * 8, GY + 4 - (s.row ? 0 : 14) - 30 - p * 90, 6 + p * 16, 0, Math.PI * 2); ctx.fill();
    }
  }
}

/** Erba in primo piano (scorre più veloce: profondità). */
function foreground(t) {
  const par = 1.35, step = 16, start = Math.floor((camX * par) / step) - 1;
  for (let i = start; i < start + W / step + 3; i++) {
    const r = rng(i * 53 + 1);
    const x = i * step - camX * par, wx = camX + x;
    const g = verde(wx);
    const y = H - 6 - r() * (H - GY - 70) * 0.35;
    const h = (14 + r() * 26) * (0.35 + 0.65 * g);
    ctx.strokeStyle = g > 0.5 ? (r() < 0.5 ? '#3E7A37' : '#56953F') : (r() < 0.5 ? '#4A403A' : '#5C524B');
    ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    ctx.beginPath();
    for (let k = -1; k <= 1; k++) {
      const sw = Math.sin(t * 1.6 + i) * 3 * g;
      ctx.moveTo(x + k * 3, y); ctx.quadraticCurveTo(x + k * 5, y - h * 0.6, x + k * 7 + sw, y - h);
    }
    ctx.stroke();
    if (g > 0.8 && r() < 0.18) { ctx.fillStyle = ['#FFFFFF', '#F7C6D4', '#FFE08A'][Math.floor(r() * 3)]; ctx.beginPath(); ctx.arc(x + 6, y - h, 2.6, 0, Math.PI * 2); ctx.fill(); }
  }
}

const PARTICELLE = Array.from({ length: 26 }, (_, i) => { const r = rng(900 + i); return { x: r(), y: r(), v: 0.3 + r(), p: r() * 6 }; });
function motes(t, g) {
  for (const m of PARTICELLE) {
    if (g > 0.5) { // pollini e lucciole dorate
      const x = ((m.x * W + Math.sin(t * 0.5 + m.p) * 30 - camX * 0.2) % W + W) % W;
      const y = GY - 40 - m.y * H * 0.35 + Math.sin(t * m.v + m.p) * 12;
      ctx.fillStyle = `rgba(255,244,190,${(0.35 + 0.35 * Math.sin(t * 2 + m.p)) * g})`;
      ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
    } else { // cenere che scende
      const x = ((m.x * W + t * 10 * m.v - camX * 0.3) % W + W) % W;
      const y = ((m.y * H + t * 18 * m.v) % H);
      ctx.fillStyle = `rgba(90,84,80,${0.45 * (1 - g)})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
}

/** Raggi di luce dal sole (solo dove il bosco è vivo). */
function rays(g) {
  if (g < 0.05) return;
  ctx.save(); ctx.globalAlpha = 0.07 * g; ctx.fillStyle = '#FFF6D8';
  const sx = W * 0.76, sy = H * 0.17;
  for (let i = 0; i < 4; i++) {
    const a = 1.9 + i * 0.16;
    ctx.beginPath(); ctx.moveTo(sx, sy);
    ctx.lineTo(sx + Math.cos(a) * H * 1.2 - 30, sy + Math.sin(a) * H * 1.2);
    ctx.lineTo(sx + Math.cos(a) * H * 1.2 + 40, sy + Math.sin(a) * H * 1.2);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

// ─── Avatar ─────────────────────────────────────────────────────────────
const LOOK = {
  donna: { hair: '#4A2E28', shirt: '#E78FA8', shirt2: '#C9708C', pants: '#3E5A7A' },
  uomo:  { hair: '#2E2420', shirt: '#4E8DBE', shirt2: '#3A6E98', pants: '#3D4A3A' },
};

/** Avatar in stile illustrato, piedi in (x, y), alto circa s*60 px. */
export function drawAvatar(c, who, x, y, s, face, phase, moving) {
  const L = LOOK[who] || LOOK.donna;
  c.save(); c.translate(x, y); c.scale(face * s, s);
  const bob = moving ? Math.abs(Math.sin(phase)) * -1.6 : 0;
  // ombra
  c.fillStyle = 'rgba(30,40,30,.25)'; c.beginPath(); c.ellipse(0, 0, 13, 3.2, 0, 0, Math.PI * 2); c.fill();
  // gambe
  const leg = (off, ang) => { c.save(); c.translate(off, -20 + bob); c.rotate(ang); c.fillStyle = L.pants; c.beginPath(); c.roundRect(-3, 0, 6, 18, 3); c.fill(); c.fillStyle = '#5B3B2C'; c.beginPath(); c.roundRect(-3.5, 16, 9, 4.5, 2); c.fill(); c.restore(); };
  const sw = moving ? Math.sin(phase) * 0.45 : 0;
  leg(-2, -sw); leg(2, sw);
  // zaino
  c.fillStyle = '#9A6A44'; c.beginPath(); c.roundRect(-12, -38 + bob, 7, 15, 3); c.fill();
  // busto
  c.fillStyle = L.shirt; c.beginPath(); c.roundRect(-7.5, -40 + bob, 15, 22, 6); c.fill();
  c.fillStyle = L.shirt2; c.beginPath(); c.roundRect(-7.5, -24 + bob, 15, 6, 3); c.fill();
  // braccio
  c.save(); c.translate(1, -36 + bob); c.rotate(moving ? -Math.sin(phase) * 0.5 : 0.1);
  c.fillStyle = L.shirt; c.beginPath(); c.roundRect(-2.5, 0, 5, 13, 2.5); c.fill();
  c.fillStyle = '#F4CDB0'; c.beginPath(); c.arc(0, 14, 2.6, 0, Math.PI * 2); c.fill(); c.restore();
  // testa
  const hy = -50 + bob;
  if (who === 'donna') { // capelli lunghi dietro
    c.fillStyle = L.hair; c.beginPath(); c.moveTo(-10, hy - 2); c.quadraticCurveTo(-15, hy + 16, -9, hy + 20); c.lineTo(4, hy + 14); c.lineTo(6, hy); c.closePath(); c.fill();
  }
  c.fillStyle = '#F6D3B5'; c.beginPath(); c.arc(0, hy, 11, 0, Math.PI * 2); c.fill();
  // capelli
  c.fillStyle = L.hair; c.beginPath();
  if (who === 'donna') { c.arc(0, hy - 1, 11.6, Math.PI * 0.95, Math.PI * 2.05); c.quadraticCurveTo(8, hy - 2, 2, hy - 5); c.quadraticCurveTo(-4, hy - 2, -11, hy + 2); }
  else { c.arc(0, hy - 1, 11.4, Math.PI * 1.0, Math.PI * 2.0); c.quadraticCurveTo(7, hy - 5, 0, hy - 6); c.quadraticCurveTo(-6, hy - 4, -11.4, hy - 1); }
  c.fill();
  // occhio e guancia (verso la direzione di marcia)
  c.fillStyle = '#2A2230'; c.beginPath(); c.ellipse(5.5, hy + 1, 1.7, 2.4, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(6, hy + 0.2, 0.7, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(240,140,150,.45)'; c.beginPath(); c.ellipse(4.5, hy + 5, 2.6, 1.5, 0, 0, Math.PI * 2); c.fill();
  c.restore();
}

// ─── Ciclo ──────────────────────────────────────────────────────────────
let last = 0;
function frame(now) {
  const t = now / 1000, dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  if (ready) {
    if (dir) { px = Math.max(40, Math.min(world.end - 40, px + dir * SPEED * dt)); facing = dir; walkT += dt * 9; }
    const target = Math.max(0, Math.min(world.end - W, px - W * 0.45));
    camX += (target - camX) * Math.min(1, dt * 5);
  }
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const g = verde(camX + W / 2);
  sky(g);
  clouds(t);
  rays(g);
  farForest(g);
  ground();
  trees(t, 0);
  // velo di foschia sulla fila lontana
  ctx.fillStyle = `rgba(230,240,240,${0.1})`; ctx.fillRect(0, GY - H * 0.4, W, H * 0.4 + 10);
  trees(t, 1);
  smoke(t);
  path();
  sign(world.b0 - 40, 'Il bosco antico', null);
  sign(world.b0 + 20, 'Qui è passato il fuoco', `${Math.min(alberi.length, BRUCIATI)} / ${BRUCIATI} ripiantati`);
  if (ready) drawAvatar(ctx, avatar, px - camX, GY + 34, Math.max(1, Math.min(1.3, H / 640)), facing, walkT, !!dir);
  foreground(t);
  motes(t, g);
  if (ready) info();
  requestAnimationFrame(frame);
}

// ─── Comandi e testi ────────────────────────────────────────────────────
const fmtData = iso => { try { return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };
let infoKey = '';
function info() {
  const el = document.getElementById('fr-info');
  let best = null, bd = 46;
  for (const s of world.slots) { if (!s.albero) continue; const d = Math.abs(s.x - px); if (d < bd) { bd = d; best = s; } }
  const key = best ? best.seed : '';
  if (key === infoKey) return;
  infoKey = key;
  if (!best) { el.hidden = true; return; }
  const a = best.albero, n = world.slots.indexOf(best) + 1;
  el.textContent = `${ALBERI[a.tipo]?.nome || a.tipo} n. ${n} · ${a.min} min · ${fmtData(a.fine || a.inizio)}`;
  el.hidden = false;
}

function counts() {
  const n = alberi.length, rip = Math.min(n, BRUCIATI);
  document.getElementById('fr-count').textContent = n === 0 ? 'Ancora nessun albero: parti da un focus'
    : rip < BRUCIATI ? `${n} ${n === 1 ? 'albero piantato' : 'alberi piantati'} · ne mancano ${BRUCIATI - rip}` : `Il bosco è tornato · ${n} alberi`;
}

function hideHint() { document.getElementById('fr-hint').classList.add('off'); }

let held = null;
function pointerDir(e) { const ax = px - camX; const d = e.clientX - ax; dir = Math.abs(d) < 16 ? 0 : Math.sign(d); }
cv.addEventListener('pointerdown', e => { held = e.pointerId; cv.setPointerCapture(e.pointerId); pointerDir(e); hideHint(); });
cv.addEventListener('pointermove', e => { if (held === e.pointerId) pointerDir(e); });
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => cv.addEventListener(ev, () => { held = null; dir = 0; }));
addEventListener('keydown', e => { if (e.key === 'ArrowRight') { dir = 1; hideHint(); } else if (e.key === 'ArrowLeft') { dir = -1; hideHint(); } });
addEventListener('keyup', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') dir = 0; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('resize', resize);

function paintAvatarButton() {
  const b = document.getElementById('fr-avatar');
  b.innerHTML = '<canvas width="72" height="84"></canvas>';
  const c = b.querySelector('canvas').getContext('2d');
  c.scale(2, 2); drawAvatar(c, avatar, 18, 40, 0.62, 1, 0, false);
}

function paintPick() {
  document.querySelectorAll('.fr-pick button').forEach(btn => {
    const c = btn.querySelector('canvas').getContext('2d');
    c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 60, 70);
    drawAvatar(c, btn.dataset.av, 30, 66, 1, 1, 0, false);
  });
}

async function saveAvatar(uid) {
  try { localStorage.setItem('zen_foresta_avatar', avatar); } catch { /* ok */ }
  try { await setDoc(doc(db, 'users', uid, 'direction', 'foresta'), { avatar }, { merge: true }); } catch (e) { console.warn('avatar', e); }
}

function askAvatar(uid, first) {
  const box = document.getElementById('fr-intro');
  box.querySelectorAll('p, .fr-intro-k:first-child').forEach(el => { el.hidden = !first; });
  box.hidden = false;
  paintPick();
  box.querySelectorAll('.fr-pick button').forEach(btn => btn.onclick = () => {
    avatar = btn.dataset.av; box.hidden = true; paintAvatarButton(); saveAvatar(uid);
    try { localStorage.setItem('zen_foresta_intro', '1'); } catch { /* ok */ }
  });
}

// ─── Avvio ──────────────────────────────────────────────────────────────
resize();
try { avatar = localStorage.getItem('zen_foresta_avatar') || avatar; } catch { /* ok */ }
buildWorld();
px = camX = 0;
requestAnimationFrame(frame);

waitForUser().then(async user => {
  let data = {};
  try { data = (await getDoc(doc(db, 'users', user.uid, 'direction', 'foresta'))).data() || {}; } catch (e) { console.warn('foresta', e); }
  alberi = (Array.isArray(data.alberi) ? data.alberi : []).filter(a => ALBERI[a?.tipo]).sort((a, b) => String(a.fine || '').localeCompare(String(b.fine || '')));
  if (data.avatar && LOOK[data.avatar]) avatar = data.avatar;
  buildWorld();
  // si parte dal confine tra alberi nuovi e cenere: si vede subito l'ultimo albero piantato
  px = world.b0 + Math.max(0, alberi.length - 0.5) * SP;
  camX = Math.max(0, px - W * 0.45);
  ready = true;
  counts();
  paintAvatarButton();
  document.getElementById('fr-avatar').addEventListener('click', () => askAvatar(user.uid, false));
  let visto = null; try { visto = localStorage.getItem('zen_foresta_intro'); } catch { /* ok */ }
  if (!visto && !data.avatar) askAvatar(user.uid, true);
  setTimeout(hideHint, 6000);
});
