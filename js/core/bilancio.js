/**
 * bilancio.js — fabbisogno (TDEE) e bilancio calorico di un giorno. Funzioni pure, condivise da Alimentazione e Calendario.
 *   TDEE = metabolismo basale × vita quotidiana + kcal dei passi + kcal dell'allenamento (misurate dall'orologio)
 *   bilancio = kcal ingerite − TDEE   (negativo = deficit)
 */
import { ageFromBirth } from './vita.js';

/** TDEE di base: Katch-McArdle se c'è la % di grasso, altrimenti Mifflin-St Jeor, × attività quotidiana. */
export function calcTdee(f) {
  if (!f) return 0;
  const peso = parseFloat(f.peso), alt = parseFloat(f.altezza), eta = f.nascita ? ageFromBirth(f.nascita) : parseFloat(f.eta);
  const bf = parseFloat(f.bf), lavoro = parseFloat(f.lavoro) || 1.2;
  if (!peso || !alt || !eta) return 0;
  const bmr = bf > 0
    ? 370 + 21.6 * peso * (1 - bf / 100)
    : (f.sesso === 'F' ? 10 * peso + 6.25 * alt - 5 * eta - 161 : 10 * peso + 6.25 * alt - 5 * eta + 5);
  return Math.round(bmr * lavoro);
}

/**
 * Pesate della bilancia (salute_giorni.bilancia, scritte da scripts/sync_zepp.py) → voci di storico { date, peso, bf, bilancia: true }.
 * Il peso è quello della pesata del giorno; la % di grasso è la media delle pesate degli ultimi 7 giorni
 * (con la bilancia a impedenza oscilla di 1–2 punti da un giorno all'altro, la media è più affidabile).
 */
export function scaleHistory(bil) {
  const ks = Object.keys(bil || {}).filter(k => parseFloat(bil[k]?.peso) > 0).sort();
  return ks.map(k => {
    const da = new Date(new Date(k + 'T12:00:00').getTime() - 6 * 86400000).toISOString().slice(0, 10);
    const g = ks.filter(x => x >= da && x <= k).map(x => parseFloat(bil[x].grasso)).filter(v => v > 0);
    return { date: k, peso: parseFloat(bil[k].peso), bf: g.length ? Math.round(g.reduce((a, b) => a + b, 0) / g.length * 10) / 10 : '', bilancia: true };
  });
}

/**
 * Peso e % di grasso valevoli in una data: l'ultima misura fino a quel giorno, tra lo storico del profilo (misure a mano)
 * e le pesate della bilancia (`profile.bilancia`); nello stesso giorno vale la bilancia.
 * Dopo una plicometria (voci `plico`) la % di grasso resta valida anche per i pesi segnati dopo, finché non se ne misura un'altra.
 */
export function profileOn(profile, key) {
  const p = profile || {};
  const bil = scaleHistory(p.bilancia), conBil = new Set(bil.map(x => x.date));
  const h = [...(p.history || []).filter(x => !conBil.has(x.date)), ...bil]
    .filter(x => x.date && parseFloat(x.peso)).sort((a, b) => a.date.localeCompare(b.date));
  if (!h.length) return p;
  let m = h[0];
  for (const x of h) if (x.date <= key) m = x;
  let bf = m.bf ?? '';
  if (!(parseFloat(bf) > 0)) {
    const prima = h.filter(x => x.date <= key);
    if (prima.some(x => x.plico)) bf = prima.filter(x => parseFloat(x.bf) > 0).pop()?.bf ?? '';
  }
  return { ...p, peso: m.peso, bf };
}

/**
 * Passi già "contati" dal fattore di attività `lavoro`: il metabolismo × 1,2 (sedentario) include già circa 4.000 passi al giorno,
 * × 1,375 circa 6.000, × 1,55 circa 8.000, × 1,725 (o più) circa 10.000; i fattori intermedi vanno alla soglia superiore.
 * Contare tutti i passi sopra il fattore li metterebbe due volte.
 */
export const stepsBase = lavoro => { const l = parseFloat(lavoro) || 1.2; return l <= 1.2 ? 4000 : l <= 1.375 ? 6000 : l <= 1.55 ? 8000 : 10000; };
/** kcal bruciate dai passi oltre quelli già inclusi nel fattore di attività: ~0,0005 kcal per passo per kg di peso. */
export const stepsKcal = (passi, peso, lavoro) => Math.max(0, Math.round(((parseFloat(passi) || 0) - stepsBase(lavoro)) * 0.0005 * (parseFloat(peso) || 0)));
/** Durata minima (minuti) perché una sessione conti come allenamento: sotto (es. le camminate che l'orologio rileva da solo) entra solo nel fabbisogno. */
export const MIN_ALLENAMENTO = 40;
/** La sessione del registro conta come allenamento (conteggi, puntini, record, obiettivi)? */
export const contaAllenamento = r => (parseFloat(r?.durata) || 0) >= MIN_ALLENAMENTO;
/** Allenamento con i pesi? (nel registro: sport dell'orologio "Pesi", oppure sessione fatta nell'app senza sport dell'orologio). */
export const isForza = r => { const o = String(r?.orologio || '').toLowerCase(); return !o || /pesi|forza|strength|weight/.test(o); };

/** kcal dell'allenamento al netto del metabolismo di base di quei minuti (già contato nel fabbisogno di base). */
export const netWorkoutKcal = (kcal, minuti, base, peso, forza) => {
  const net = Math.max(0, Math.round((kcal || 0) - ((base || 0) / 1440) * (minuti || 0)));
  // l'orologio sovrastima le kcal dei pesi (stima dal battito, non dal lavoro): si limita a un'intensità di 4 MET, cioè 3 kcal per kg all'ora oltre il riposo
  return forza && peso ? Math.min(net, Math.round(3 * peso * (minuti || 0) / 60)) : net;
};

/**
 * Bilancio del giorno `key` ('AAAA-MM-GG'). Senza profilo completo restituisce null.
 * Restituisce { peso, base, passi, allenamento, tdee, ingerite, delta, passiDaOrologio } in kcal (delta < 0 = deficit);
 * senza passi dell'orologio usa i passi abituali del profilo.
 * Con `sessioni` ([{ kcal, durata, forza }]) l'allenamento si calcola sessione per sessione: il tetto dei pesi vale solo per le
 * sessioni coi pesi, anche se nello stesso giorno ci sono camminate o altro; senza, si usano i totali (kcalAllenamento, minutiAllenamento, forza).
 */
export function dayBalance(profile, key, { passi, kcalAllenamento, minutiAllenamento, forza, ingerite, sessioni }) {
  const f = profileOn(profile, key), base = calcTdee(f);
  if (!base) return null;
  const kp = stepsKcal(passi ?? f.passi, f.peso, f.lavoro), kw = sessioni
    ? sessioni.reduce((a, s) => a + netWorkoutKcal(+s.kcal || 0, +s.durata || 0, base, parseFloat(f.peso), s.forza), 0)
    : netWorkoutKcal(kcalAllenamento, minutiAllenamento, base, parseFloat(f.peso), forza);
  const tdee = base + kp + kw;
  return { peso: parseFloat(f.peso) || 0, base, passi: kp, allenamento: kw, tdee, ingerite: Math.round(ingerite || 0), delta: Math.round((ingerite || 0) - tdee), passiDaOrologio: passi != null };
}
