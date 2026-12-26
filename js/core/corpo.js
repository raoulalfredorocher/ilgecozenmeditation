/**
 * corpo.js — BMI e plicometria: formule (funzioni pure) e misure salvate.
 *
 *   users/{uid}/direction/corpo {
 *     misure:  [{ id, tipo: 'bmi' | 'plico', data 'AAAA-MM-GG', ts (ms),
 *                 bmi:   peso, altezza, bmi
 *                 plico: sesso, eta, peso?, pliche { sito: [mm, mm, mm] }, somma (mm), dc (g/cm³), grasso (%) }]
 *   }
 *
 * Plicometria a 7 pliche: densità corporea (DC) con le equazioni di Jackson e Pollock, percentuale di grasso con Siri.
 *   uomo  (1978, 18–61 anni)  DC = 1,112 − 0,00043499·S + 0,00000055·S² − 0,00028826·età   doi 10.1079/bjn19780152
 *   donna (1980, 18–55 anni)  DC = 1,097 − 0,00046971·S + 0,00000056·S² − 0,00012828·età   PubMed 7402053
 *   grasso % = 495 / DC − 450            S = somma delle 7 medie (mm)
 */
import { db, auth } from './firebase.js';
import { doc, getDoc, setDoc, onSnapshot } from './firestore.js';

export const SITI = ['petto', 'ascella', 'tricipite', 'scapola', 'addome', 'fianco', 'coscia'];
export const FASCIA_ETA = { M: [18, 61], F: [18, 55] };
const COEFF = { M: [1.112, 0.00043499, 0.00000055, 0.00028826], F: [1.097, 0.00046971, 0.00000056, 0.00012828] };
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/** BMI = peso (kg) / altezza (m)²; 0 se manca un dato. */
export const calcBmi = (peso, cm) => (peso > 0 && cm > 0 ? round(peso / (cm / 100) ** 2, 1) : 0);
/** Fascia dell'OMS per gli adulti. */
export const fasciaBmi = b => (b < 18.5 ? 'Sottopeso' : b < 25 ? 'Normopeso' : b < 30 ? 'Sovrappeso' : 'Obesità');

/** Media delle tre misure di una plica; 0 finché non ci sono tutte e tre. */
export const mediaPlica = v => (v?.length === 3 && v.every(x => x > 0) ? v.reduce((a, b) => a + b, 0) / 3 : 0);
/** Plicometria completa → { somma, dc, grasso }; null se manca un dato. */
export function calcPlico(pliche, sesso, eta) {
  const c = COEFF[sesso], m = SITI.map(s => mediaPlica(pliche?.[s]));
  if (!c || !(eta > 0) || m.some(x => !x)) return null;
  const s = m.reduce((a, b) => a + b, 0), dc = c[0] - c[1] * s + c[2] * s * s - c[3] * eta;
  return { somma: round(s, 1), dc: round(dc, 4), grasso: round(495 / dc - 450, 1) };
}

const ref = uid => doc(db, 'users', uid, 'direction', 'corpo');
const norm = d => ({ misure: d?.misure || [] });
/** Ascolta le misure; callback({ misure }). Restituisce la funzione per smettere. */
export function subscribeCorpo(callback) {
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return () => {};
  return onSnapshot(ref(uid), s => callback(norm(s.exists() ? s.data() : null)), e => console.warn('corpo', e));
}
/** Legge le misure una volta. */
export async function loadCorpo() {
  const s = await getDoc(ref(auth.currentUser.uid));
  return norm(s.exists() ? s.data() : null);
}
/** Cambia il documento partendo dalla versione più recente: fn({ misure }) lo modifica; restituisce il risultato. */
export async function cambiaCorpo(fn) {
  const d = await loadCorpo();
  fn(d);
  await setDoc(ref(auth.currentUser.uid), d);
  return d;
}
/** Ultima misura salvata di un tipo ('bmi' | 'plico'). */
export const ultima = (misure, tipo) => misure.filter(m => m.tipo === tipo).sort((a, b) => b.ts - a.ts)[0] || null;
