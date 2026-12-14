/**
 * avvia.js — il pulsante ▶ Avvia della barra in basso: chiede allenamento e scheda, poi parte la guida (guida.js).
 * Propone da solo la scheda successiva a quella fatta per ultima. Se c'è un allenamento aperto, lo riprende.
 */
import { escapeHtml as esc } from '../../core/dom.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { state, onChange, planById, parseKey, exSummary, num, DEFAULT_WARMUP, DEFAULT_STRETCH } from './state.js';
import { startSession, activeInfo, resume } from './guida.js';

let sel = null;            // { plan, sc } scelti in questa apertura

/** Cosa proporre: l'allenamento dell'ultima sessione e la scheda che viene dopo. */
function suggestion() {
  const last = state.log.find(r => planById(r.allenamentoId));
  if (!last) { const p = state.plans[0]; return p ? { plan: p._docId, sc: 0 } : null; }
  const p = planById(last.allenamentoId), i = p.schede.findIndex(s => s.nome === last.schedaNome);
  return { plan: p._docId, sc: p.schede.length ? (i + 1) % p.schede.length : 0 };
}
const lastDone = (p, s) => state.log.find(r => r.allenamentoId === p._docId && r.schedaNome === s.nome)?.data;
const niceDay = k => parseKey(k).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const sheet = createSheet({ title: 'Avvia', className: 'av-sheet', body: '<div id="av-body"></div>' });
const body = sheet.$('#av-body');

function render() {
  if (!state.plans.length) {
    body.innerHTML = `<p class="empty-line">${state.ready.plans ? 'Non hai ancora nessun allenamento. Crealo nella scheda Workout.' : 'Carico…'}</p>`;
    return;
  }
  const sg = suggestion();
  if (!sel || !planById(sel.plan)) sel = sg;
  const p = planById(sel.plan);
  if (sel.sc >= p.schede.length) sel.sc = 0;
  const sc = p.schede[sel.sc];
  body.innerHTML = `
    <div class="av-lbl">Allenamento</div>
    <div class="av-chips">${state.plans.map(x => `<button type="button" class="pill" data-plan="${esc(x._docId)}" aria-pressed="${x._docId === p._docId}">${esc(x.nome)}</button>`).join('')}</div>
    <div class="av-lbl">Scheda</div>
    ${p.schede.length ? `<div class="av-list">${p.schede.map((s, i) => {
      const d = lastDone(p, s), sug = sg && sg.plan === p._docId && sg.sc === i;
      return `<button type="button" class="av-opt" data-sc="${i}" aria-pressed="${i === sel.sc}"><span class="radio${i === sel.sc ? ' on' : ''}" aria-hidden="true"></span>
        <span class="grow"><b>${esc(s.nome)}</b><small>${plural(s.esercizi.length, 'esercizio', 'esercizi')}${d ? ` · ultima volta ${niceDay(d)}` : ' · mai fatta'}</small></span>
        ${sug ? '<span class="av-tag">Consigliata</span>' : ''}</button>`;
    }).join('')}</div>` : '<p class="empty-line">Questo allenamento non ha ancora schede.</p>'}
    ${sc?.esercizi.length ? `<details class="av-prev"><summary>Esercizi della scheda</summary>
        <div>${sc.esercizi.map(e => `<div><span>${esc(e.nome)}</span><span class="s">${esc(exSummary(e))}</span></div>`).join('')}</div></details>
      <p class="av-note">${num(p.riscaldamento ?? DEFAULT_WARMUP)} min di riscaldamento prima e ${num(p.stretching ?? DEFAULT_STRETCH)} min di stretching dopo. Ti ricordo di avviare e fermare lo smartwatch e di bere.</p>
      <button type="button" class="av-go" data-go>Inizia ${esc(sc.nome)}</button>` : ''}`;
}

body.addEventListener('click', e => {
  const pl = e.target.closest('[data-plan]');
  if (pl) { sel = { plan: pl.dataset.plan, sc: 0 }; return render(); }
  const sc = e.target.closest('[data-sc]');
  if (sc) { sel.sc = +sc.dataset.sc; return render(); }
  if (e.target.closest('[data-go]')) {
    const go = { ...sel };
    sheet.close();
    setTimeout(() => startSession(go.plan, go.sc), 220);
  }
});

/** ▶ Avvia nella barra in basso. */
export function openAvvia() {
  if (activeInfo()) return resume();
  if (!state.ready.plans) return toast('Carico i tuoi allenamenti…');
  sel = null;
  render();
  sheet.open();
}

onChange(what => { if ((what === 'plans' || what === 'log') && sheet.isOpen?.()) render(); });
