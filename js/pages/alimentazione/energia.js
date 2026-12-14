/**
 * energia.js — l'unico grafico di Diet: consumo e kcal ingerite, settimana per settimana.
 *
 * Per ogni giorno una barra del CONSUMO, a tre strati (tutti da tdeeParts di state.js, cioè dayBalance di core/bilancio.js):
 *   • basale     = metabolismo (Katch-McArdle con la % di grasso, altrimenti Mifflin) × fattore di attività
 *   • passi      = NEAT: kcal dei passi dell'orologio oltre quelli già inclusi nel fattore (4.000 per × 1,2)
 *   • allenamento = kcal dell'orologio al netto del riposo, con il tetto dei pesi (3 kcal/kg/ora); entra tutto, anche < 40 min
 * Sopra, una linea per le kcal INGERITE (diario) e il DELTA tra le due: rosa se hai mangiato più del consumo, blu se meno.
 * Le settimane scorrono di lato (dalla più vecchia a quella in corso); un tocco su un giorno ne mostra il dettaglio.
 * Senza passi dell'orologio per un giorno passato vale la media del profilo: lo strato è tratteggiato ("stima").
 */
import {
  state, totals, tdeeParts, planFor, dateKey, parseKey, addDays, weekdayIdx, hasProfile, profileAt, DAY_SHORT,
} from './state.js';
import { stepsBase, MIN_ALLENAMENTO } from '../../core/bilancio.js';

const WEEKS = 12;                                     // settimane scorribili (il registro allenamenti arriva a 120 giorni)
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const GIORNI = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const kc = n => Math.round(n).toLocaleString('it-IT');
const sgn = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.round(Math.abs(n)).toLocaleString('it-IT');
const dlbl = k => { const d = parseKey(k); return `${d.getDate()} ${MESI[d.getMonth()]}`; };

let root = null;
let sel = null;                                        // giorno scelto (AAAA-MM-GG)
let weekIdx = null;                                    // settimana visibile (indice), per non perderla ai ridisegni

/** Lunedì della settimana che contiene `k`. */
const monday = k => addDays(k, -weekdayIdx(parseKey(k)));

/** Numeri di un giorno, o null per i giorni futuri / senza profilo. */
export function dayEnergy(k) {
  const today = dateKey();
  if (k > today) return null;
  const p = tdeeParts(k, planFor(parseKey(k)).day.type);
  if (!p) return null;
  const meals = state.diary[k] || [];
  const ing = meals.length ? Math.round(totals(meals).kcal) : null;
  const cons = Math.round(p.base + p.passi + p.workout);
  return { k, base: p.base, neat: p.passi, wo: p.workout, cons, ing, delta: ing == null ? null : ing - cons, stima: !p.realSteps, oggi: k === today };
}

/** SVG di una settimana: 7 barre impilate (basale, passi, allenamento) + linea delle kcal ingerite + delta. */
function weekSvg(mon, max) {
  const W = 343, H = 196, top = 22, bot = 22, ch = H - top - bot, cw = W / 7, bw = 26;
  const y = v => top + ch - (v / max) * ch;
  let out = '';
  for (let i = 0; i < 7; i++) {
    const k = addDays(mon, i), e = dayEnergy(k), cx = cw * i + cw / 2, x = cx - bw / 2;
    const on = k === sel;
    out += `<g class="en-day${on ? ' on' : ''}${e ? '' : ' fut'}" data-k="${k}">
      <rect class="en-hit" x="${cw * i}" y="0" width="${cw}" height="${H}"/>`;
    if (on) out += `<rect class="en-sel" x="${cw * i + 3}" y="2" width="${cw - 6}" height="${H - 4}" rx="8"/>`;
    if (e) {
      const y0 = y(0), yb = y(e.base), yn = y(e.base + e.neat), yw = y(e.cons);
      out += `<rect class="en-b" x="${x}" y="${yb}" width="${bw}" height="${y0 - yb}" rx="3"/>`;
      if (e.neat > 0) out += `<rect class="en-n${e.stima ? ' stima' : ''}" x="${x}" y="${yn}" width="${bw}" height="${yb - yn}"/>`;
      if (e.wo > 0) out += `<rect class="en-w" x="${x}" y="${yw}" width="${bw}" height="${yn - yw}"/>`;
      if (e.ing != null) {
        const yi = y(e.ing), up = e.delta > 0;
        // il delta: rosa sopra la barra (più del consumo), blu dentro la barra (meno del consumo)
        out += `<rect class="en-d ${up ? 'up' : 'dn'}" x="${x - 3}" y="${Math.min(yi, yw)}" width="${bw + 6}" height="${Math.max(1, Math.abs(yi - yw))}" rx="2"/>
          <line class="en-i" x1="${x - 5}" x2="${x + bw + 5}" y1="${yi}" y2="${yi}"/>
          <text class="en-dl ${up ? 'up' : 'dn'}" x="${cx}" y="${Math.min(yi, yw) - 6}" text-anchor="middle">${sgn(e.delta)}</text>`;
      }
    }
    out += `<text class="en-x${k === dateKey() ? ' today' : ''}" x="${cx}" y="${H - 6}" text-anchor="middle">${DAY_SHORT[i]} ${parseKey(k).getDate()}</text></g>`;
  }
  return `<svg class="en-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Consumo e kcal ingerite della settimana">
    <line class="en-base" x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>${out}</svg>`;
}

/** Riepilogo di una settimana: somme sui giorni con il diario compilato (gli altri non hanno un delta). */
function weekSum(mon) {
  let cons = 0, ing = 0, n = 0;
  for (let i = 0; i < 7; i++) { const e = dayEnergy(addDays(mon, i)); if (e?.ing != null) { cons += e.cons; ing += e.ing; n++; } }
  return { cons, ing, delta: ing - cons, n };
}

/** Dettaglio del giorno scelto, con la regola e i numeri veri. */
function detail(k) {
  const e = dayEnergy(k);
  const d = parseKey(k), titolo = `${GIORNI[weekdayIdx(d)]} ${dlbl(k)}`;
  if (!e) return `<div class="en-det"><div class="en-det-h"><b>${titolo}</b></div><p class="s">Giorno che deve ancora venire.</p></div>`;
  const f = profileAt(k), lav = parseFloat(f.lavoro) || 1.2, bmr = Math.round(e.base / lav);
  const passi = state.health?.[k]?.passi;
  const ses = state.workouts[k]?.sessioni || [];
  const brevi = ses.filter(s => s.durata < MIN_ALLENAMENTO).length;
  const row = (lbl, sub, v, cls = '') => `<div class="en-r ${cls}"><span><b>${lbl}</b>${sub ? `<small>${sub}</small>` : ''}</span><em>${v}</em></div>`;
  return `<div class="en-det">
    <div class="en-det-h"><b>${titolo}</b>${e.oggi ? '<span class="en-tag">in corso</span>' : ''}</div>
    ${row('<i class="sw b"></i>Basale', `metabolismo ${kc(bmr)} × ${String(lav).replace('.', ',')}`, kc(e.base))}
    ${row('<i class="sw n"></i>Passi', passi != null ? `${kc(passi)} passi, oltre i ${kc(stepsBase(lav))} già nel fattore` : 'nessun dato dall\'orologio: passi medi del profilo', `+${kc(e.neat)}`)}
    ${row('<i class="sw w"></i>Allenamento', ses.length ? `${ses.length === 1 ? '1 sessione' : `${ses.length} sessioni`}, ${kc(ses.reduce((a, s) => a + s.durata, 0))} min${brevi ? ` · ${brevi} sotto i ${MIN_ALLENAMENTO} min (solo nel consumo)` : ''}` : 'nessuno', `+${kc(e.wo)}`)}
    ${row('Consumo', '', kc(e.cons), 'tot')}
    ${row('<i class="sw i"></i>Ingerite', e.ing == null ? 'diario non compilato' : 'dal diario', e.ing == null ? '–' : kc(e.ing))}
    ${e.delta != null ? row('Delta', e.delta < 0 ? 'hai mangiato meno di quanto hai consumato' : 'hai mangiato più di quanto hai consumato', `${sgn(e.delta)} kcal`, `dl ${e.delta > 0 ? 'up' : 'dn'}`) : ''}
  </div>`;
}

/** Disegna la sezione nel contenitore `el`. */
export function renderEnergy(el) {
  root = el;
  if (!hasProfile()) {
    root.innerHTML = `<div class="en"><div class="en-h"><b>Consumo e alimentazione</b></div>
      <p class="s">Compila il profilo (menu ⋯ → Il mio profilo) per vedere il consumo di ogni giorno.</p></div>`;
    return;
  }
  const today = dateKey();
  if (!sel) sel = state.diary[today]?.length ? today : addDays(today, -1);
  const lastMon = monday(today);
  const mons = Array.from({ length: WEEKS }, (_, i) => addDays(lastMon, -7 * (WEEKS - 1 - i)));
  root.innerHTML = `<div class="en">
    <div class="en-h"><b>Consumo e alimentazione</b><span class="s">kcal al giorno</span></div>
    <div class="en-track">${mons.map(m => {
      const days = Array.from({ length: 7 }, (_, i) => dayEnergy(addDays(m, i))).filter(Boolean);
      const max = Math.max(2400, ...days.map(e => Math.max(e.cons, e.ing || 0))) * 1.1;
      const s = weekSum(m);
      return `<section class="en-week" data-mon="${m}">
        <div class="en-wh"><b>${dlbl(m)} – ${dlbl(addDays(m, 6))}</b><span class="s">${m === lastMon ? 'questa settimana' : ''}</span></div>
        <div class="en-kpi">
          <div><em>${s.n ? kc(s.cons) : '–'}</em><span>consumo</span></div>
          <div><em>${s.n ? kc(s.ing) : '–'}</em><span>ingerite</span></div>
          <div class="dl ${s.delta > 0 ? 'up' : 'dn'}"><em>${s.n ? sgn(s.delta) : '–'}</em><span>delta${s.n && s.n < 7 ? ` · ${s.n} gg col diario` : ''}</span></div>
        </div>
        ${weekSvg(m, max)}
      </section>`;
    }).join('')}</div>
    <div class="en-leg"><span><i class="sw b"></i>Basale</span><span><i class="sw n"></i>Passi</span><span><i class="sw w"></i>Allenamento</span><span><i class="sw i"></i>Ingerite</span><span><i class="sw dn"></i>Deficit</span><span><i class="sw up"></i>Eccesso</span></div>
    <div id="en-detail">${detail(sel)}</div>
  </div>`;
  const tr = root.querySelector('.en-track');
  // si apre sulla settimana in corso (o su quella che stavi guardando)
  const go = () => { tr.scrollLeft = (weekIdx ?? WEEKS - 1) * tr.clientWidth; };
  go(); requestAnimationFrame(go);
  tr.addEventListener('scroll', () => { if (tr.clientWidth) weekIdx = Math.round(tr.scrollLeft / tr.clientWidth); }, { passive: true });
}

/** Tocco su un giorno: si sceglie e si mostra il dettaglio (le barre si ridisegnano solo nella sua settimana). */
export function wireEnergy(el) {
  el.addEventListener('click', e => {
    const g = e.target.closest('.en-day');
    if (!g || g.classList.contains('fut')) return;
    sel = g.dataset.k;
    el.querySelectorAll('.en-day').forEach(x => {
      const on = x.dataset.k === sel;
      x.classList.toggle('on', on);
      x.querySelector('.en-sel')?.remove();
      if (on) {
        const hit = x.querySelector('.en-hit');
        const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        r.setAttribute('class', 'en-sel'); r.setAttribute('rx', '8');
        r.setAttribute('x', +hit.getAttribute('x') + 3); r.setAttribute('y', 2);
        r.setAttribute('width', +hit.getAttribute('width') - 6); r.setAttribute('height', +hit.getAttribute('height') - 4);
        hit.after(r);
      }
    });
    el.querySelector('#en-detail').innerHTML = detail(sel);
  });
}
