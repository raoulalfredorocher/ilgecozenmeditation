/**
 * profilo-sheet.js — il modulo "I miei dati": si apre dal Profilo (barra in basso) e, la prima volta, da solo.
 * Salva in direction/profilo (vedi core/profilo.js). Il peso finisce nello storico delle misure.
 */
import { createSheet, toast, compressImage } from './dialog.js';
import { COUNTRIES, ageFromBirth } from '../core/vita.js';
import { escapeHtml as esc } from '../core/dom.js';
import { auth } from '../core/firebase.js';
import { icon } from './icons.js';
import { loadCorpo, ultima } from '../core/corpo.js';
import {
  loadProfilo, saveProfilo, pesoAttuale, registraPeso, profiloCompleto, CAMPI_OBBLIGATORI,
} from '../core/profilo.js';

const ACTIVITY = [['1.2', 'Sedentario'], ['1.375', 'Leggero (in piedi)'], ['1.55', 'Moderato (fisico)'], ['1.725', 'Molto attivo']];
const SANGUE = ['', '0+', '0−', 'A+', 'A−', 'B+', 'B−', 'AB+', 'AB−'];
const FUSI = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return ['Europe/Rome', 'Europe/London', 'Europe/Paris', 'America/New_York', 'Asia/Tokyo']; } })();
const fusoLocale = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome'; } catch { return 'Europe/Rome'; } };

const fld = (id, label, attrs = '', obbl = false) =>
  `<div class="field"><label class="field-lbl" for="${id}">${label}${obbl ? ' *' : ''}</label><input class="input" id="${id}" ${attrs}/></div>`;

const sheet = createSheet({ title: 'I miei dati', className: 'mp-form', body: `
  <div class="stack">
    <p class="note" id="mp-intro" hidden>Compila il tuo profilo una volta: allenamento, salute, Diet e Direction useranno questi dati. I campi con * servono ai calcoli.</p>
    <div class="mp-foto">
      <div id="mp-foto-img"></div>
      <div class="mp-foto-btns">
        <label class="btn sm" for="mp-foto-in">Cambia foto</label>
        <input id="mp-foto-in" type="file" accept="image/*" hidden/>
        <button type="button" class="btn sm ghost" id="mp-foto-google">Usa quella di Google</button>
      </div>
    </div>

    <div class="zen-eyebrow">Chi sei</div>
    <div class="grid-2">
      ${fld('mp-nome', 'Nome', 'autocomplete="given-name"', true)}
      ${fld('mp-cognome', 'Cognome', 'autocomplete="family-name"', true)}
    </div>
    <div class="field"><span class="field-lbl">Sesso *</span>
      <div class="segmented" role="group" aria-label="Sesso"><button type="button" data-mpsex="M">Uomo</button><button type="button" data-mpsex="F">Donna</button></div></div>
    <div class="grid-2">
      ${fld('mp-nasc', 'Data di nascita', 'type="date" autocomplete="bday"', true)}
      <div class="field"><label class="field-lbl" for="mp-naz">Nazionalità</label><select id="mp-naz">${COUNTRIES.map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join('')}</select></div>
    </div>

    <div class="zen-eyebrow">Corpo</div>
    <div class="grid-2">
      ${fld('mp-alt', 'Altezza (cm)', 'type="number" inputmode="numeric" min="100" max="230"', true)}
      ${fld('mp-peso', 'Peso (kg)', 'type="number" inputmode="decimal" min="30" max="250" step="0.1"')}
    </div>
    <div class="field"><label class="field-lbl" for="mp-act">Vita quotidiana (senza passi e allenamento)</label><select id="mp-act">${ACTIVITY.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
    <div class="grid-2">
      <div class="field"><label class="field-lbl" for="mp-sangue">Gruppo sanguigno</label><select id="mp-sangue">${SANGUE.map(v => `<option value="${v}">${v || '—'}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label class="field-lbl" for="mp-allergie">Allergie e intolleranze</label><textarea class="input" id="mp-allergie" rows="2" placeholder="es. lattosio, polline"></textarea></div>
    <p class="note" id="mp-corpo" hidden></p>
    <p class="note">Se cambi il peso, diventa la misura di oggi nello storico di Diet.</p>

    <div class="zen-eyebrow">Contatti</div>
    ${fld('mp-email', 'Email', 'type="email" autocomplete="email" inputmode="email"')}
    ${fld('mp-tel', 'Telefono', 'type="tel" autocomplete="tel" inputmode="tel"')}

    <div class="zen-eyebrow">Residenza</div>
    ${fld('mp-ind', 'Indirizzo', 'autocomplete="street-address" placeholder="Via e numero"')}
    <div class="grid-2">
      ${fld('mp-cap', 'CAP', 'inputmode="numeric" autocomplete="postal-code"')}
      ${fld('mp-citta', 'Città', 'autocomplete="address-level2"')}
    </div>
    <div class="field"><label class="field-lbl" for="mp-fuso">Fuso orario</label><input class="input" id="mp-fuso" list="mp-fusi"/><datalist id="mp-fusi">${FUSI.map(z => `<option value="${z}">`).join('')}</datalist></div>

    <div class="zen-eyebrow">Contatto di emergenza</div>
    <div class="grid-2">
      ${fld('mp-ice-nome', 'Nome')}
      ${fld('mp-ice-rel', 'Chi è', 'placeholder="es. sorella"')}
    </div>
    ${fld('mp-ice-tel', 'Telefono', 'type="tel" inputmode="tel"')}

    <button type="button" class="btn accent block" id="mp-ok">Salva</button>
  </div>` });

let sesso = '', foto = '', pesoPrima = 0;
const $ = s => sheet.$(s);
function drawFoto() {
  const src = foto || auth.currentUser?.photoURL || '';
  $('#mp-foto-img').innerHTML = src
    ? `<img class="avatar" src="${esc(src)}" alt="" width="72" height="72" referrerpolicy="no-referrer"/>`
    : `<span class="dot-icon" style="width:72px;height:72px;border-radius:50%">${icon('user', 'lg')}</span>`;
  $('#mp-foto-google').hidden = !foto;
}
const setSesso = s => { sesso = s; sheet.$$('[data-mpsex]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mpsex === s))); };

sheet.el.addEventListener('click', e => { const b = e.target.closest('[data-mpsex]'); if (b) setSesso(b.dataset.mpsex); });
$('#mp-foto-in').addEventListener('change', async e => {
  const f = e.target.files?.[0];
  if (!f) return;
  try { foto = await compressImage(f, 256, 0.82); drawFoto(); } catch { toast('Immagine non leggibile'); }
  e.target.value = '';
});
$('#mp-foto-google').addEventListener('click', () => { foto = ''; drawFoto(); });

const val = id => $(id).value.trim();
function leggi() {
  return {
    nome: val('#mp-nome'), cognome: val('#mp-cognome'), foto, sesso,
    nascita: val('#mp-nasc'), nazione: $('#mp-naz').value, altezza: val('#mp-alt'), lavoro: $('#mp-act').value,
    sangue: $('#mp-sangue').value, allergie: val('#mp-allergie'),
    email: val('#mp-email'), telefono: val('#mp-tel'),
    indirizzo: val('#mp-ind'), cap: val('#mp-cap'), citta: val('#mp-citta'), fuso: val('#mp-fuso'),
    ice: { nome: val('#mp-ice-nome'), relazione: val('#mp-ice-rel'), telefono: val('#mp-ice-tel') },
  };
}
const NOMI = { nome: 'il nome', cognome: 'il cognome', sesso: 'il sesso', nascita: 'la data di nascita', altezza: "l'altezza" };
$('#mp-ok').addEventListener('click', async () => {
  const p = leggi();
  const manca = CAMPI_OBBLIGATORI.find(k => !p[k]);
  if (manca) return toast(`Manca ${NOMI[manca]}`);
  if (!(ageFromBirth(p.nascita) > 0)) return toast('Data di nascita non valida');
  const peso = parseFloat(val('#mp-peso').replace(',', '.'));
  const btn = $('#mp-ok');
  btn.disabled = true;
  try {
    await saveProfilo(p);
    if (peso > 0 && Math.abs(peso - pesoPrima) >= 0.05) await registraPeso(Math.round(peso * 10) / 10);
    try { localStorage.removeItem('zen_profilo_chiesto'); } catch { /* ok */ }
    sheet.close();
    toast('Profilo salvato');
  } catch (e) { console.error('profilo', e); toast('Salvataggio non riuscito'); }
  finally { btn.disabled = false; }
});

/** Ultimo BMI e ultima plicometria salvati sul proprio profilo da Workout → Misure. */
async function drawCorpo() {
  const el = $('#mp-corpo');
  el.hidden = true;
  try {
    const { misure } = await loadCorpo();
    const n = v => v.toLocaleString('it-IT'), g = m => new Date(m.data + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
    const b = ultima(misure, 'bmi'), p = ultima(misure, 'plico');
    el.innerHTML = [b && `BMI <b>${n(b.bmi)}</b>, misurato il ${g(b)}.`, p && `Grasso corporeo <b>${n(p.grasso)}%</b>, plicometria del ${g(p)}.`].filter(Boolean).join('<br>');
    el.hidden = !el.innerHTML;
  } catch (e) { console.warn('profilo: misure', e); }
}

/**
 * Apre "I miei dati". Se il profilo non c'è ancora, parte dai dati già presenti
 * (modulo del TDEE in Diet e account Google), da confermare.
 */
export async function openProfiloForm({ primaVolta = false } = {}) {
  const [p0, peso] = await Promise.all([loadProfilo(true), pesoAttuale()]);
  let p = p0 || {};
  if (!p0) {
    // prima volta: precompila con quello che l'app sa già (da controllare e salvare)
    let tdee = {};
    try {
      const { db } = await import('../core/firebase.js');
      const { doc, getDoc } = await import('../core/firestore.js');
      const s = await getDoc(doc(db, 'users', auth.currentUser.uid, 'macros', 'profiles'));
      tdee = s.exists() ? (s.data().tdeeForm || {}) : {};
    } catch { /* ok */ }
    const [n, ...c] = (auth.currentUser?.displayName || '').split(' ');
    p = { nome: n || '', cognome: c.join(' '), email: auth.currentUser?.email || '',
      sesso: tdee.sesso, nascita: tdee.nascita, nazione: tdee.nazione, altezza: tdee.altezza, lavoro: tdee.lavoro };
  }
  $('#mp-intro').hidden = !(primaVolta || !profiloCompleto(p0));
  foto = p.foto || ''; drawFoto();
  setSesso(p.sesso || '');
  $('#mp-nome').value = p.nome || ''; $('#mp-cognome').value = p.cognome || '';
  $('#mp-nasc').value = p.nascita || ''; $('#mp-naz').value = p.nazione || 'IT';
  $('#mp-alt').value = p.altezza || ''; $('#mp-act').value = p.lavoro || '1.375';
  pesoPrima = peso; $('#mp-peso').value = peso || '';
  $('#mp-sangue').value = p.sangue || ''; $('#mp-allergie').value = p.allergie || '';
  $('#mp-email').value = p.email || ''; $('#mp-tel').value = p.telefono || '';
  $('#mp-ind').value = p.indirizzo || ''; $('#mp-cap').value = p.cap || ''; $('#mp-citta').value = p.citta || '';
  $('#mp-fuso').value = p.fuso || fusoLocale();
  $('#mp-ice-nome').value = p.ice?.nome || ''; $('#mp-ice-rel').value = p.ice?.relazione || ''; $('#mp-ice-tel').value = p.ice?.telefono || '';
  drawCorpo();
  sheet.open();
}
