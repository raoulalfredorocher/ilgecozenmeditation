/**
 * profile.js — le misure per il TDEE: peso, % di grasso facoltativa, passi abituali, con il loro storico.
 * Sesso, data di nascita, nazionalità, altezza e attività stanno nel profilo (Profilo → I miei dati, core/profilo.js):
 * qui si mostrano soltanto, con il link per cambiarli. Da tutto questo si ricava il TDEE usato nei Risultati.
 * Se c'è la bilancia smart (Zepp Life), peso e % di grasso arrivano da lì: in cima l'ultima pesata e i grafici.
 */
import { createSheet, toast } from '../../ui/dialog.js';
import { ageFromBirth, countryName } from '../../core/vita.js';
import { escapeHtml as esc } from '../../core/dom.js';
import { state, ACTIVITY, calcTdee, stepsKcal, saveProfile, dateKey, profileAt } from './state.js';
import { bilanciaHtml } from './bilancia.js';
import { bindChartReadouts } from '../../core/salute-charts.js';

const sheet = createSheet({ title: 'Il mio profilo', body: `
  <div class="stack">
    <div id="pf-bil"></div>
    <div class="list"><button type="button" class="list-row" id="pf-dati">
      <span class="grow">Dal tuo profilo<span class="zen-muted" id="pf-dati-sub" style="display:block;font-size:var(--fs-xs)"></span></span>
      <span class="zen-muted" style="font-size:var(--fs-sm)">Modifica</span></button></div>
    <div class="grid-2">
      <div class="field"><label class="field-lbl" for="pf-peso">Peso (kg)</label><input class="input" id="pf-peso" type="number" inputmode="decimal" min="30" max="250" step="0.1"/></div>
      <div class="field"><label class="field-lbl" for="pf-bf">Grasso (%)</label><input class="input" id="pf-bf" type="number" inputmode="decimal" min="3" max="60" step="0.1" placeholder="facoltativo"/></div>
      <div class="field"><label class="field-lbl" for="pf-date">Data misura</label><input class="input" id="pf-date" type="date"/></div>
      <div class="field"><label class="field-lbl" for="pf-passi">Passi al giorno</label><input class="input" id="pf-passi" type="number" inputmode="numeric" min="0" step="500"/></div>
    </div>
    <p class="note">Passi e allenamento si contano a parte: nel profilo l'attività è quella del lavoro e della giornata, non dello sport.</p>
    <div class="de-sum" id="pf-sum"></div>
    <div id="pf-hist"></div>
    <button type="button" class="btn accent block" id="pf-ok">Salva</button>
  </div>` });
let periodo = '30';
const drawBilancia = () => { sheet.$('#pf-bil').innerHTML = bilanciaHtml(state.bilancia, periodo); };
bindChartReadouts(sheet.$('#pf-bil'));
/** Il modulo salvato in macros/profiles: le misure di qui + gli altri campi (dal profilo; nel documento restano solo se il profilo non li ha). */
const form = () => ({
  ...state.tdeeRaw, ...state.profile,
  peso: sheet.$('#pf-peso').value, bf: sheet.$('#pf-bf').value, passi: sheet.$('#pf-passi').value,
});
const ACT = Object.fromEntries(ACTIVITY);
/** Riga riassuntiva dei dati che arrivano dal profilo. */
function drawDati() {
  const p = state.profile || {}, age = ageFromBirth(p.nascita) || parseFloat(p.eta);
  const parti = [p.sesso === 'F' ? 'Donna' : p.sesso === 'M' ? 'Uomo' : '', age ? `${Math.floor(age)} anni` : '',
    p.altezza ? `${p.altezza} cm` : '', p.nazione ? countryName(p.nazione) : '', ACT[p.lavoro] || ''].filter(Boolean);
  sheet.$('#pf-dati-sub').innerHTML = parti.length ? esc(parti.join(' · ')) : '<span style="color:var(--warning)">Compila il profilo</span>';
}
sheet.$('#pf-dati').addEventListener('click', async () => {
  sheet.close();
  (await import('../../ui/profilo-sheet.js')).openProfiloForm();
});
let history = [];
const fmtD = k => new Date(k + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
function drawHistory() {
  const h = [...history].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  sheet.$('#pf-hist').innerHTML = h.length ? `<div class="field-lbl" style="margin-top:var(--space-3)">Storico delle misure</div>
    <div class="list">${h.map(x => `<div class="list-row" style="min-height:44px"><span class="grow">${fmtD(x.date)}</span><span class="s">${x.peso} kg${x.bf ? ` · ${x.bf}% grasso` : ''}</span></div>`).join('')}</div>` : '';
}
function preview() {
  const f = form();
  const base = calcTdee(f) + stepsKcal(f.passi, f.peso, f.lavoro);
  const k = n => n.toLocaleString('it-IT');
  sheet.$('#pf-sum').innerHTML = base ? `<span class="de-kcal">${k(base)}</span><span class="s"> kcal al giorno senza allenamento (TDEE)</span><div class="s">Le kcal dell'allenamento si aggiungono dai dati veri dell'orologio.</div>` : '<span class="s">Servono il peso e, nel profilo, sesso, data di nascita e altezza.</span>';
}
sheet.el.addEventListener('input', preview);
sheet.el.addEventListener('click', e => {
  const bp = e.target.closest('[data-bper]');
  if (bp) { periodo = bp.dataset.bper; drawBilancia(); }
});
sheet.$('#pf-ok').addEventListener('click', async () => {
  const f = form();
  if (!calcTdee(f)) return toast(f.peso ? 'Completa il profilo: sesso, data di nascita e altezza' : 'Scrivi il peso');
  const date = sheet.$('#pf-date').value || dateKey();
  const hist = history.filter(x => x.date !== date);
  // se la % di grasso è ancora quella della plicometria, la voce resta segnata come tale (core/profilo.js)
  const plico = history.some(x => x.plico && parseFloat(x.bf) === parseFloat(f.bf) && x.date === date);
  hist.push({ date, peso: f.peso, bf: f.bf, ...(plico && { plico }) });
  sheet.close();
  await saveProfile({ ...f, history: hist });
  toast('Profilo salvato');
});

/** Apre il foglio del profilo con i dati salvati; la data della misura parte da oggi. */
export function openProfile() {
  const p = state.profile || {};
  drawDati();
  // peso e grasso di oggi: dall'ultima pesata della bilancia, se c'è (altrimenti l'ultima misura a mano)
  const oggi = profileAt(dateKey());
  sheet.$('#pf-peso').value = oggi.peso || '';
  sheet.$('#pf-bf').value = oggi.bf || '';
  sheet.$('#pf-passi').value = p.passi || '';
  sheet.$('#pf-date').value = dateKey();
  history = (p.history || []).map(x => ({ ...x }));
  drawHistory();
  drawBilancia();
  preview();
  sheet.open();
}
