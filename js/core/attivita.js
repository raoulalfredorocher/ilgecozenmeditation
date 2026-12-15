/**
 * attivita.js — cosa hai fatto, giorno per giorno, in tutte le aree: allenamento, alimentazione,
 * meditazione e journaling. Serve al calendario "Il mio mese" e alla striscia della settimana in Home.
 * Legge solo i dati dell'utente (users/{uid}/…) e solo l'intervallo di date richiesto.
 */
import { db, auth } from './db.js';
import { mergeManual } from './salute-merge.js';
import { contaAllenamento } from './bilancio.js';
import { loadProfilo, conProfilo } from './profilo.js';
import {
  collection, query, where, getDocs, getDoc, doc, documentId,
} from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';

/** Le quattro aree, con il colore dei puntini e la pagina di dettaglio. */
export const AREAS = [
  { id: 'allenamento', label: 'Allenamento', color: 'var(--geco-blue)', href: 'calendario.html' },
  { id: 'cibo', label: 'Alimentazione', color: 'var(--success)', href: 'calendario.html' },
  { id: 'meditazione', label: 'Meditazione', color: 'var(--sakura)', href: 'calendario.html' },
  { id: 'journaling', label: 'Journaling', color: 'var(--warning)', href: 'salute-mentale.html' },
];

/** Data → 'AAAA-MM-GG' nell'ora locale (default: oggi). */
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** 'AAAA-MM-GG' → Date a mezzanotte locale. */
export const parseKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
/** Chiave 'AAAA-MM-GG' spostata di n giorni (n negativo = indietro), sul calendario locale. */
export const addDays = (k, n) => { const d = parseKey(k); d.setDate(d.getDate() + n); return dateKey(d); };
const num = v => +v || 0;
/** Ora (ms) dell'ultima lettura di Zepp, dall'ultimo loadRange che ha letto i dati dell'orologio (null se mai). */
export let watchSyncTs = null;
/** Pesate della bilancia (salute_giorni.bilancia) lette dall'ultimo loadRange con la fonte 'salute': servono al peso del giorno nel fabbisogno. */
export let bilanciaLetta = {};

/**
 * Attività dal giorno `from` al giorno `to` (compresi, 'AAAA-MM-GG').
 * Restituisce { 'AAAA-MM-GG': { allenamento: [...] (solo sessioni da almeno 40 minuti), brevi: [...] (le altre: contano solo nel fabbisogno), cibo: {...}|null, meditazione: {...}|null, journaling: [...], salute: {...}|null (dati dell'orologio) } }
 * solo per i giorni in cui c'è qualcosa. Un'area che non si riesce a leggere viene saltata.
 * `fonti` (facoltativo): elenco delle sole fonti da leggere, tra 'allenamento', 'cibo', 'meditazione',
 * 'salute', 'umore', 'journaling'; se manca le legge tutte. I campi delle fonti non lette restano vuoti.
 */
export async function loadRange(from, to, fonti = null) {
  const uid = auth?.currentUser?.uid;
  const days = {};
  if (!db || !uid) return days;
  const day = k => (days[k] ||= { allenamento: [], brevi: [], cibo: null, meditazione: null, journaling: [], salute: null, umore: null });
  const col = name => collection(db, 'users', uid, name);
  const t0 = parseKey(from).getTime(), t1 = parseKey(to).getTime() + 86400000;

  // Le letture partono insieme; ognuna scrive solo il proprio campo di day(k), quindi non si sovrascrivono.
  const loaders = {
    // Allenamento
    allenamento: async () => {
      const snap = await getDocs(query(col('allenamenti_registro'), where('data', '>=', from), where('data', '<=', to)));
      snap.forEach(d => {
        const r = d.data();
        if (!r.data) return;
        const sets = (r.es || []).reduce((a, e) => a + (e.s || []).filter(s => !s.f).length, 0);
        day(r.data)[contaAllenamento(r) ? 'allenamento' : 'brevi'].push({
          id: d.id, orologio: r.orologio || '', kcal: r.kcal ?? null, scheda: r.schedaNome || '', piano: r.allenamentoNome || '', durata: num(r.durata), serie: sets,
          es: r.es || null, rw: num(r.rw), st: num(r.st), acqua: num(r.acqua), feedback: r.feedback || null, note: r.note || '',
        });
      });
    },
    // Diario alimentare (un documento per giorno)
    cibo: async () => {
      const snap = await getDocs(query(col('food_diary'), where(documentId(), '>=', from), where(documentId(), '<=', to)));
      snap.forEach(d => {
        const meals = d.data().meals || [];
        if (!meals.length) return;
        day(d.id).cibo = meals.reduce((a, m) => ({
          kcal: a.kcal + num(m.kcal), prot: a.prot + num(m.prot), carb: a.carb + num(m.carb), fat: a.fat + num(m.fat), pasti: a.pasti + 1,
        }), { kcal: 0, prot: 0, carb: 0, fat: 0, pasti: 0, meals });
      });
    },
    // Meditazione
    meditazione: async () => {
      const snap = await getDocs(query(col('meditation_sessions'), where('ts', '>=', t0), where('ts', '<', t1)));
      snap.forEach(d => {
        const r = d.data();
        const m = day(dateKey(new Date(num(r.ts)))).meditazione ||= { mins: 0, n: 0, sessions: [] };
        m.mins += num(r.totalMins); m.n++;
        m.sessions.push({ id: d.id, ts: num(r.ts), mins: num(r.totalMins), steps: (r.steps || []).map(x => ({ mins: num(x.mins), name: x.name || '' })) });
      });
    },
    // Dati dell'orologio (Zepp): un solo documento con tutti i giorni
    salute: async () => {
      const [snap, man] = await Promise.all([getDoc(doc(db, 'users', uid, 'direction', 'salute_giorni')), getDoc(doc(db, 'users', uid, 'direction', 'salute_manuale'))]);
      watchSyncTs = snap.exists() ? (snap.data().sync?.ts ?? null) : null;
      bilanciaLetta = snap.exists() ? (snap.data().bilancia || {}) : {};
      const all = mergeManual(snap.exists() ? (snap.data().days || {}) : {}, man.exists() ? (man.data().days || {}) : {});
      Object.keys(all).filter(k => k >= from && k <= to).forEach(k => { day(k).salute = all[k]; });
    },
    // Umore del giorno (1-5): un solo documento con tutti i giorni
    umore: async () => {
      const snap = await getDoc(doc(db, 'users', uid, 'direction', 'umore_giorni'));
      const all = snap.exists() ? (snap.data().days || {}) : {};
      Object.keys(all).filter(k => k >= from && k <= to).forEach(k => { day(k).umore = all[k].v; });
    },
    // Journaling (diario di Salute mentale)
    journaling: async () => {
      const snap = await getDocs(query(col('mental_diary'), where('data', '>=', from), where('data', '<=', to)));
      snap.forEach(d => {
        const r = d.data();
        if (!r.data) return;
        day(r.data).journaling.push({ id: d.id, titolo: r.titolo || (r.testo || '').slice(0, 40) || 'Senza titolo', ora: r.ora || '', testo: r.testo || '', emozioni: Array.isArray(r.emozioni) ? r.emozioni : [] });
      });
    },
  };
  const LABEL = { cibo: 'diario alimentare' };
  await Promise.all(Object.entries(loaders)
    .filter(([id]) => !fonti || fonti.includes(id))
    .map(([id, load]) => load().catch(e => console.warn(`calendario: ${LABEL[id] || id}`, e))));
  return days;
}

/** Aree con qualcosa in quel giorno (per i puntini). */
export function areasOf(d) {
  if (!d) return [];
  return [d.allenamento?.length && 'allenamento', d.cibo && 'cibo', d.meditazione && 'meditazione', d.journaling?.length && 'journaling'].filter(Boolean);
}

/** Profilo dell'utente per calcolare il fabbisogno: misure da macros/profiles + sesso, nascita, altezza, attività da direction/profilo; null se manca. */
export async function loadProfile() {
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return null;
  try {
    const [snap, profilo] = await Promise.all([getDoc(doc(db, 'users', uid, 'macros', 'profiles')), loadProfilo()]);
    const form = snap.exists() ? (snap.data().tdeeForm || null) : null;
    return form || profilo ? conProfilo(form, profilo) : null;
  } catch (e) { console.warn('calendario: profilo', e); return null; }
}
