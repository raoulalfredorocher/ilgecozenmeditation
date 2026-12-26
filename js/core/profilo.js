/**
 * profilo.js — il profilo dell'utente: l'unica fonte dei dati personali, letta da tutta l'app.
 *
 *   users/{uid}/direction/profilo  {
 *     nome, cognome, foto (dataURL JPEG piccolo, '' = quella di Google), sesso ('M'|'F'), nascita ('AAAA-MM-GG'),
 *     nazione (codice di core/vita.js), altezza (cm), lavoro (fattore di attività quotidiana),
 *     email, telefono, indirizzo, cap, citta, fuso (es. 'Europe/Rome'),
 *     ice: { nome, relazione, telefono }, sangue, allergie, aggiornato (ms)
 *   }
 *
 * Il peso NON sta qui: è una misura che cambia, vive nello storico delle misure (macros/profiles.tdeeForm.history)
 * e nelle pesate della bilancia. Il profilo lo mostra (ultima misura) e, se lo cambi, aggiunge una misura di oggi.
 *
 * Sesso, nascita, nazione, altezza e attività prima stavano in macros/profiles.tdeeForm: `conProfilo` li sovrappone
 * a quel modulo, così chi calcola il TDEE (Diet, Calendario, Grafici) e la linea della vita (Direction) usano il profilo.
 */
import { db, auth } from './firebase.js';
import { doc, getDoc, setDoc, onSnapshot } from './firestore.js';

/** Campi del corpo che il profilo fornisce ai calcoli (prima stavano nel modulo del TDEE). */
export const CAMPI_CORPO = ['sesso', 'nascita', 'nazione', 'altezza', 'lavoro'];
/** Campi che servono perché il profilo sia completo (gli altri sono facoltativi). */
export const CAMPI_OBBLIGATORI = ['nome', 'cognome', 'sesso', 'nascita', 'altezza'];

const ref = uid => doc(db, 'users', uid, 'direction', 'profilo');
const vuoto = v => v == null || v === '';

let cache = null;   // { uid, data }
/** Legge il profilo (una volta per pagina; poi dalla memoria). null se non c'è ancora. */
export async function loadProfilo(force = false) {
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return null;
  if (!force && cache?.uid === uid) return cache.data;
  try {
    const snap = await getDoc(ref(uid));
    cache = { uid, data: snap.exists() ? snap.data() : null };
  } catch (e) { console.warn('profilo', e); return cache?.uid === uid ? cache.data : null; }
  return cache.data;
}

/** Ascolta il profilo; callback(dati | null). Restituisce la funzione per smettere. */
export function subscribeProfilo(callback) {
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) { callback(null); return () => {}; }
  return onSnapshot(ref(uid), snap => {
    cache = { uid, data: snap.exists() ? snap.data() : null };
    callback(cache.data);
    dispatchEvent(new CustomEvent('zen:profilo', { detail: cache.data }));
  }, e => { console.warn('profilo', e); callback(null); });
}

/** Salva il profilo (sovrascrive tutto il documento) e avvisa le altre parti della pagina con l'evento 'zen:profilo'. */
export async function saveProfilo(data) {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw new Error('Non hai fatto l\'accesso');
  const d = { ...data, aggiornato: Date.now() };
  await setDoc(ref(uid), d);
  cache = { uid, data: d };
  dispatchEvent(new CustomEvent('zen:profilo', { detail: d }));
  return d;
}

/** Il modulo del TDEE (tdeeForm) con i campi del corpo presi dal profilo, dove il profilo li ha. */
export function conProfilo(form, profilo) {
  const out = { ...(form || {}) };
  if (profilo) for (const k of CAMPI_CORPO) if (!vuoto(profilo[k])) out[k] = profilo[k];
  return out;
}
/** Il modulo del TDEE senza i campi che ormai stanno nel profilo (per non tenerli in due posti). */
export function senzaProfilo(form, profilo) {
  const out = { ...(form || {}) };
  if (profilo) for (const k of CAMPI_CORPO) if (!vuoto(profilo[k])) delete out[k];
  if (profilo && !vuoto(profilo.nascita)) delete out.eta;   // l'età si calcola dalla data di nascita
  return out;
}

/** Il profilo ha tutti i campi obbligatori? */
export const profiloCompleto = p => !!p && CAMPI_OBBLIGATORI.every(k => !vuoto(p[k]));
/** "Nome Cognome" dal profilo, altrimenti il nome dell'account Google. */
export const nomeCompleto = (p, user = auth?.currentUser) =>
  [p?.nome, p?.cognome].filter(Boolean).join(' ').trim() || user?.displayName || '';
/** Foto del profilo: quella caricata, altrimenti quella di Google. */
export const fotoProfilo = (p, user = auth?.currentUser) => p?.foto || user?.photoURL || '';

// ─── Peso: una misura dello storico (macros/profiles.tdeeForm.history) ──
const oggiKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const misureRef = uid => doc(db, 'users', uid, 'macros', 'profiles');
/** Peso attuale: l'ultima misura a mano fino a oggi (kg, numero) o 0. */
export async function pesoAttuale() {
  const uid = auth?.currentUser?.uid;
  if (!db || !uid) return 0;
  try {
    const snap = await getDoc(misureRef(uid));
    const f = snap.exists() ? (snap.data().tdeeForm || {}) : {};
    const oggi = oggiKey();
    const h = (f.history || []).filter(x => x.date && x.date <= oggi && parseFloat(x.peso)).sort((a, b) => a.date.localeCompare(b.date));
    return parseFloat(h.length ? h[h.length - 1].peso : f.peso) || 0;
  } catch (e) { console.warn('profilo: peso', e); return 0; }
}
/** Registra il peso di oggi nello storico delle misure (sostituisce una misura di oggi già presente, tiene la sua % di grasso). */
export async function registraPeso(peso) {
  const uid = auth?.currentUser?.uid;
  if (!db || !uid || !(parseFloat(peso) > 0)) return;
  const snap = await getDoc(misureRef(uid));
  const d = snap.exists() ? snap.data() : { profiles: [], activeIdx: null };
  const f = senzaProfilo(d.tdeeForm, cache?.data);   // i campi del profilo restano solo nel profilo
  const date = oggiKey();
  const prima = (f.history || []).find(x => x.date === date);
  f.history = [...(f.history || []).filter(x => x.date !== date), { ...prima, date, peso: String(peso), bf: prima?.bf ?? '' }];
  f.peso = String(peso);
  await setDoc(misureRef(uid), { ...d, tdeeForm: f });
}
/** Il modulo del TDEE di oggi, con i dati del profilo (peso, storico, sesso, altezza…): serve a mostrare come cambia il fabbisogno. */
export async function moduloTdee() {
  const [snap, p] = await Promise.all([getDoc(misureRef(auth.currentUser.uid)), loadProfilo()]);
  return conProfilo(snap.exists() ? snap.data().tdeeForm : {}, p);
}
/** Porta nello storico `history` le % di grasso delle proprie plicometrie [{ data, ts, peso, grasso }], segnate con `plico: true`. */
export function conPliche(history, pliche) {
  const h = (history || []).map(({ plico, ...x }) => (plico ? { ...x, bf: '' } : x));   // via quelle vecchie: contano solo le misure salvate ora
  for (const m of [...pliche].sort((a, b) => a.ts - b.ts)) {
    const x = h.find(y => y.date === m.data);
    if (x) Object.assign(x, { bf: m.grasso, plico: true });
    else h.push({ date: m.data, peso: String(m.peso), bf: m.grasso, plico: true });
  }
  return h;
}
/** Riallinea lo storico delle misure (TDEE) alle proprie plicometrie salvate. */
export async function registraPliche(pliche) {
  const uid = auth.currentUser.uid, snap = await getDoc(misureRef(uid));
  const d = snap.exists() ? snap.data() : { profiles: [], activeIdx: null };
  const f = senzaProfilo(d.tdeeForm, await loadProfilo());
  f.history = conPliche(f.history, pliche);
  await setDoc(misureRef(uid), { ...d, tdeeForm: f });
}
