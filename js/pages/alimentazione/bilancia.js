/**
 * bilancia.js — le pesate della bilancia smart (Zepp Life) nel Profilo di Alimentazione.
 * I dati li scrive ogni ora scripts/sync_zepp.py in direction/salute_giorni.bilancia:
 *   { 'AAAA-MM-GG': { peso, grasso, acqua, muscoli, ossa, viscerale, metabolismo, bmi, proteine, punteggio, ora } }
 * In cima l'ultima pesata, poi l'andamento nel periodo scelto (7 / 14 / 30 giorni / Storico).
 */
import { seriesChart, lastDays, longDay, fmtAvg, it } from '../../core/salute-charts.js';
import { scaleHistory } from '../../core/bilancio.js';
import { dateKey } from './state.js';

const d1 = n => (Math.round(n * 10) / 10).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** La bilancia dà i muscoli in kg (valori grandi) o in % (sotto 25 non può essere una massa per un adulto). */
const muscoliKg = bil => Object.values(bil).some(x => +x.muscoli > 25);

const un = u => (u === '%' ? '%' : u ? ` ${u}` : '');
/** Metriche dei grafici della bilancia: { title, unit, get, fmt, rif? }. */
function metriche(bil) {
  const mk = muscoliKg(bil);
  return [
    { title: 'Peso', unit: 'kg', get: d => d.peso, fmt: d1 },
    { title: 'Grasso corporeo', unit: '%', get: d => d.grasso, fmt: d1, rif: 'La % di grasso della bilancia (impedenza) oscilla di 1–2 punti da un giorno all\'altro con l\'acqua nel corpo: conta l\'andamento. Per il fabbisogno si usa la media degli ultimi 7 giorni.' },
    { title: mk ? 'Massa muscolare' : 'Muscoli', unit: mk ? 'kg' : '%', get: d => d.muscoli, fmt: d1 },
    { title: 'Acqua corporea', unit: '%', get: d => d.acqua, fmt: d1 },
    { title: 'Grasso viscerale', unit: '', get: d => d.viscerale, fmt: fmtAvg, rif: 'Indice della bilancia: 1–9 normale, 10–14 alto, 15 e oltre molto alto.' },
  ];
}

/** Scheda di una misura: ultimo valore, frase sul periodo (media, minimo–massimo, variazione), grafico delle pesate unite da una linea. */
function card(m, days, bil) {
  const pts = days.map(k => ({ d: k, y: +m.get(bil[k] || {}) })).filter(p => p.y > 0);
  if (!pts.length) return '';
  const v = pts.map(p => p.y), avg = v.reduce((a, b) => a + b, 0) / v.length, dv = v[v.length - 1] - v[0];
  const story = `${pts.length} ${pts.length === 1 ? 'pesata' : 'pesate'} nel periodo · media ${m.fmt(avg)}${un(m.unit)} (da ${m.fmt(Math.min(...v))} a ${m.fmt(Math.max(...v))})`
    + (pts.length > 1 ? `. Dalla prima all'ultima: ${dv > 0 ? '+' : dv < 0 ? '−' : '±'}${m.fmt(Math.abs(dv))}${un(m.unit)}.` : '.');
  pts.forEach(p => { p.t = `${longDay(p.d)}: ${m.fmt(p.y)}${un(m.unit)}`; });
  return `<div class="card gz-card"><div class="gz-top"><div><div class="section-title" style="margin:0">${m.title}</div><div class="gz-big">${m.fmt(v[v.length - 1])}${m.unit ? ` <small>${m.unit}</small>` : ''}</div></div></div>
    <p class="gz-story">${story}</p>${seriesChart([{ name: m.title, color: 'var(--primary)', points: pts }], { label: `${m.title}: ${story}`, fmt: x => (+x.toFixed(1)).toLocaleString('it-IT') })}${m.rif ? `<p class="gz-rif">${m.rif}</p>` : ''}</div>`;
}

/** Giorni del periodo: gli ultimi n, oppure dalla prima pesata a oggi (Storico). */
function giorni(bil, periodo) {
  if (periodo !== 'all') return lastDays(+periodo);
  const ks = Object.keys(bil).sort();
  if (!ks.length) return [];
  const out = [], d = new Date(ks[0] + 'T12:00:00'), oggi = dateKey();
  while (dateKey(d) <= oggi) { out.push(dateKey(d)); d.setDate(d.getDate() + 1); }
  return out;
}

/** Blocco HTML della bilancia ('' se non ci sono pesate). */
export function bilanciaHtml(bil = {}, periodo = '30') {
  const ks = Object.keys(bil).filter(k => +bil[k]?.peso > 0).sort();
  if (!ks.length) return `<p class="note">Bilancia: nessuna pesata ancora arrivata da Zepp Life. Appena ne arriva una, peso e % di grasso si aggiornano da soli (la sincronizzazione gira ogni ora).</p>`;
  const k = ks[ks.length - 1], u = bil[k], mk = muscoliKg(bil);
  const t = [
    [`${d1(u.peso)}`, 'kg'],
    u.grasso && [`${d1(u.grasso)}`, '% grasso'],
    u.muscoli && [`${d1(u.muscoli)}`, mk ? 'kg muscoli' : '% muscoli'],
    u.acqua && [`${d1(u.acqua)}`, '% acqua'],
    u.viscerale && [`${fmtAvg(u.viscerale)}`, 'grasso viscerale'],
    u.ossa && [`${d1(u.ossa)}`, 'kg ossa'],
    u.metabolismo && [`${it(u.metabolismo)}`, 'kcal metabolismo'],
    u.bmi && [`${d1(u.bmi)}`, 'BMI'],
  ].filter(Boolean);
  const per = [['7', '7 gg'], ['14', '14 gg'], ['30', '30 gg'], ['all', 'Storico']];
  const days = giorni(bil, periodo);
  const grafici = metriche(bil).map(m => card(m, days, bil)).join('');
  return `<div class="field-lbl">Dalla bilancia · ${longDay(k)}${u.ora ? `, ${u.ora}` : ''}</div>
    <div class="gz-tiles">${t.map(([b, l]) => `<div><b>${b}</b><span>${l}</span></div>`).join('')}</div>
    ${(() => { const h = scaleHistory(bil).pop(); return `<p class="note" style="margin-top:var(--space-2)">Nel fabbisogno (TDEE) di oggi: peso ${d1(h.peso)} kg${h.bf ? ` e grasso ${d1(h.bf)}%, la media delle pesate degli ultimi 7 giorni` : ''}.</p>`; })()}
    <div class="segmented" role="group" aria-label="Periodo dei grafici" style="margin-top:var(--space-3)">${per.map(([v, l]) => `<button type="button" data-bper="${v}" aria-pressed="${v === periodo}">${l}</button>`).join('')}</div>
    ${grafici || '<p class="note">Nessuna pesata in questo periodo.</p>'}`;
}
