/**
 * alberi.js — i cinque alberi della Foresta (focus mode) e il loro disegno su canvas.
 *
 * L'albero non si sceglie: dipende dai minuti della sessione (decisione di Raoul, 15/12/2026).
 *   5-15 Pino · 16-25 Ciliegio · 26-35 Acero · 36-45 Abete · 46-60 Quercia
 * Disegno a macchie morbide con luce dall'alto a sinistra (stile illustrato), niente contorni.
 */
export const MIN_FOCUS = 5;
export const MAX_FOCUS = 60;

export const ALBERI = {
  pino:     { nome: 'Pino',     da: 5,  a: 15 },
  ciliegio: { nome: 'Ciliegio', da: 16, a: 25 },
  acero:    { nome: 'Acero',    da: 26, a: 35 },
  abete:    { nome: 'Abete',    da: 36, a: 45 },
  quercia:  { nome: 'Quercia',  da: 46, a: 60 },
};

/** Tipo di albero per una durata in minuti (fuori fascia = estremo più vicino). */
export function alberoPerMinuti(min) {
  const m = Math.max(MIN_FOCUS, Math.min(MAX_FOCUS, Math.round(min)));
  return Object.keys(ALBERI).find(k => m >= ALBERI[k].da && m <= ALBERI[k].a) || 'pino';
}

/** Generatore pseudo-casuale ripetibile (stesso seme = stesso albero a ogni apertura). */
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const PALETTE = {
  pino:     { dark: '#2E5A3C', mid: '#3F7A4C', light: '#7FB069', trunk: '#7A5238' },
  ciliegio: { dark: '#D9789A', mid: '#F3A6BF', light: '#FFE1EA', trunk: '#6E4636' },
  acero:    { dark: '#B5432F', mid: '#E0703A', light: '#FFC069', trunk: '#6B4532' },
  abete:    { dark: '#1F4A47', mid: '#2F6B5E', light: '#6FA889', trunk: '#5E4030' },
  quercia:  { dark: '#3B6E2E', mid: '#5C9A3C', light: '#B5D867', trunk: '#6A4A33' },
};

/** Tronco affusolato con lato in luce. */
function trunk(ctx, x, y, w, h, col, lean = 0) {
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.quadraticCurveTo(x - w * 0.3 + lean * 0.5, y - h * 0.5, x - w * 0.2 + lean, y - h);
  ctx.lineTo(x + w * 0.2 + lean, y - h);
  ctx.quadraticCurveTo(x + w * 0.3 + lean * 0.5, y - h * 0.5, x + w / 2, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,240,220,.18)';
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y);
  ctx.quadraticCurveTo(x - w * 0.3 + lean * 0.5, y - h * 0.5, x - w * 0.2 + lean, y - h);
  ctx.lineTo(x - w * 0.05 + lean, y - h);
  ctx.quadraticCurveTo(x - w * 0.1, y - h * 0.5, x - w * 0.12, y);
  ctx.closePath();
  ctx.fill();
}

/** Chioma a nuvole: ombra in basso a destra, corpo, luce in alto a sinistra. */
function cloudCrown(ctx, cx, cy, rx, ry, p, r, n = 9) {
  const blobs = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.5;
    const d = 0.45 + r() * 0.35;
    blobs.push({ x: cx + Math.cos(a) * rx * d, y: cy + Math.sin(a) * ry * d, s: (0.42 + r() * 0.25) * Math.min(rx, ry) * 1.25 });
  }
  blobs.push({ x: cx, y: cy, s: Math.min(rx, ry) * 0.8 });
  const pass = (col, dx, dy, k) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    for (const b of blobs) { ctx.moveTo(b.x + dx + b.s * k, b.y + dy); ctx.arc(b.x + dx, b.y + dy, b.s * k, 0, Math.PI * 2); }
    ctx.fill();
  };
  pass(p.dark, rx * 0.06, ry * 0.08, 1);
  pass(p.mid, -rx * 0.03, -ry * 0.04, 0.88);
  // luce: solo le macchie in alto a sinistra
  ctx.fillStyle = p.light;
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  for (const b of blobs) if (b.x < cx + rx * 0.15 && b.y < cy + ry * 0.1) { const s = b.s * 0.48; ctx.moveTo(b.x - b.s * 0.25 + s, b.y - b.s * 0.3); ctx.arc(b.x - b.s * 0.25, b.y - b.s * 0.3, s, 0, Math.PI * 2); }
  ctx.fill();
  ctx.globalAlpha = 1;
}

/**
 * Disegna un albero con la base in (x, y) e altezza h.
 * seed rende ogni albero un po' diverso; sway (radianti circa) lo fa ondeggiare.
 */
export function drawTree(ctx, tipo, x, y, h, seed = 1, sway = 0) {
  const p = PALETTE[tipo] || PALETTE.quercia;
  const r = rng(seed);
  const lean = sway * h * 0.08;
  ctx.save();
  // ombra a terra
  ctx.fillStyle = 'rgba(20,40,30,.22)';
  ctx.beginPath(); ctx.ellipse(x + h * 0.05, y, h * 0.28, h * 0.045, 0, 0, Math.PI * 2); ctx.fill();

  if (tipo === 'abete') {
    trunk(ctx, x, y, h * 0.08, h * 0.25, p.trunk);
    const tiers = 4 + Math.floor(r() * 2);
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers;
      const by = y - h * (0.14 + t * 0.66), w = h * (0.36 - t * 0.26), th = h * 0.34;
      const off = lean * (0.4 + t);
      ctx.fillStyle = p.dark;
      ctx.beginPath(); ctx.moveTo(x - w + off, by); ctx.quadraticCurveTo(x + off, by + th * 0.15, x + w + off, by); ctx.lineTo(x + off * 1.2, by - th); ctx.closePath(); ctx.fill();
      ctx.fillStyle = p.mid;
      ctx.beginPath(); ctx.moveTo(x - w * 0.9 + off, by - th * 0.04); ctx.quadraticCurveTo(x - w * 0.2 + off, by + th * 0.02, x + w * 0.15 + off, by - th * 0.05); ctx.lineTo(x + off * 1.2, by - th); ctx.closePath(); ctx.fill();
      ctx.fillStyle = p.light; ctx.globalAlpha = 0.5;
      ctx.beginPath(); ctx.moveTo(x - w * 0.55 + off, by - th * 0.12); ctx.lineTo(x - w * 0.1 + off, by - th * 0.1); ctx.lineTo(x + off * 1.2, by - th); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
    }
  } else if (tipo === 'pino') {
    // pino domestico: tronco alto e inclinato, chioma ad ombrello
    const tl = (r() - 0.5) * h * 0.12 + lean;
    trunk(ctx, x, y, h * 0.07, h * 0.7, p.trunk, tl);
    ctx.strokeStyle = p.trunk; ctx.lineWidth = h * 0.025; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x + tl * 0.8, y - h * 0.62); ctx.lineTo(x + tl - h * 0.16, y - h * 0.74); ctx.moveTo(x + tl * 0.9, y - h * 0.65); ctx.lineTo(x + tl + h * 0.18, y - h * 0.76); ctx.stroke();
    cloudCrown(ctx, x + tl, y - h * 0.8, h * 0.42, h * 0.13, p, r, 11);
  } else if (tipo === 'ciliegio') {
    trunk(ctx, x, y, h * 0.1, h * 0.45, p.trunk, lean * 0.5);
    ctx.strokeStyle = p.trunk; ctx.lineWidth = h * 0.03; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y - h * 0.38); ctx.quadraticCurveTo(x - h * 0.1, y - h * 0.5, x - h * 0.22, y - h * 0.55); ctx.moveTo(x, y - h * 0.4); ctx.quadraticCurveTo(x + h * 0.12, y - h * 0.52, x + h * 0.24, y - h * 0.56); ctx.stroke();
    cloudCrown(ctx, x + lean, y - h * 0.66, h * 0.38, h * 0.27, p, r, 10);
    // fiori chiari sparsi
    ctx.fillStyle = '#FFFFFF'; ctx.globalAlpha = 0.85;
    for (let i = 0; i < 16; i++) { const a = r() * Math.PI * 2, d = r(); ctx.beginPath(); ctx.arc(x + lean + Math.cos(a) * h * 0.32 * d, y - h * 0.66 + Math.sin(a) * h * 0.22 * d, h * 0.012 + r() * h * 0.01, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
  } else if (tipo === 'acero') {
    trunk(ctx, x, y, h * 0.09, h * 0.5, p.trunk, lean * 0.5);
    cloudCrown(ctx, x + lean, y - h * 0.64, h * 0.32, h * 0.32, p, r, 10);
  } else { // quercia: larga e piena
    trunk(ctx, x, y, h * 0.16, h * 0.46, p.trunk, lean * 0.4);
    ctx.strokeStyle = p.trunk; ctx.lineWidth = h * 0.04; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y - h * 0.36); ctx.quadraticCurveTo(x - h * 0.18, y - h * 0.44, x - h * 0.3, y - h * 0.5); ctx.moveTo(x, y - h * 0.38); ctx.quadraticCurveTo(x + h * 0.2, y - h * 0.45, x + h * 0.32, y - h * 0.52); ctx.stroke();
    cloudCrown(ctx, x + lean, y - h * 0.64, h * 0.5, h * 0.3, p, r, 13);
  }
  ctx.restore();
}

/** Tronco bruciato (la parte di bosco ancora da ripiantare). */
export function drawStump(ctx, x, y, h, seed = 1) {
  const r = rng(seed);
  ctx.save();
  ctx.fillStyle = 'rgba(30,25,22,.25)';
  ctx.beginPath(); ctx.ellipse(x, y, h * 0.2, h * 0.035, 0, 0, Math.PI * 2); ctx.fill();
  const tall = r() < 0.45;
  const th = tall ? h * (0.45 + r() * 0.25) : h * (0.1 + r() * 0.08);
  const w = h * (tall ? 0.06 : 0.11);
  ctx.fillStyle = '#2B2422';
  ctx.beginPath();
  ctx.moveTo(x - w / 2, y); ctx.lineTo(x - w * 0.35, y - th); ctx.lineTo(x - w * 0.05, y - th * 0.94); ctx.lineTo(x + w * 0.15, y - th * 1.04); ctx.lineTo(x + w * 0.4, y - th * 0.9); ctx.lineTo(x + w / 2, y);
  ctx.closePath(); ctx.fill();
  if (tall) {
    ctx.strokeStyle = '#2B2422'; ctx.lineWidth = w * 0.3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y - th * 0.6); ctx.lineTo(x + (r() < 0.5 ? -1 : 1) * h * 0.12, y - th * 0.8); ctx.stroke();
  }
  // braci e luce di taglio
  ctx.fillStyle = 'rgba(255,190,140,.12)';
  ctx.fillRect(x - w * 0.45, y - th * 0.9, w * 0.18, th * 0.85);
  ctx.restore();
}
