/**
 * dieta.js — scheda "Diet": in alto la dieta attiva e i sette giorni; le schede dei giorni scorrono col dito
 * (kcal e macro per pasto, Modifica, Registra nel diario); in fondo l'unico grafico, consumo e kcal ingerite
 * (energia.js). Il + in basso registra oggi; dal menu ⋯ il download in PDF o CSV.
 */
import { escapeHtml as esc } from '../../core/dom.js';
import { createSheet, toast } from '../../ui/dialog.js';
import {
  state, onChange, DAY_NAMES, DAY_SHORT, MC, slotLabel, slotOrder, totals, itemsTotals, daySupplements,
  fromDietMeal, toDietMeal, fromDiaryMeal, toDiaryMeal, planFor, weekdayIdx, dateKey, parseKey,
  saveDietDays, saveDiary, activateDiet, createDiet, renameDiet, deleteDiet, hasProfile, tdeeFor, workoutOn, addDays,
} from './state.js';
import { openDayEditor } from './dayeditor.js';
import { registerDay } from './diario.js';
import { renderEnergy, wireEnergy } from './energia.js';
import { deliver, csvFile } from '../../ui/files.js';
import { buildDietPDF } from './pdf.js';

const root = document.getElementById('dieta-piano');
const panel = document.getElementById('tab-dieta');
let selected = weekdayIdx(new Date());

const kc = n => Math.round(n).toLocaleString('it-IT');
const sgn = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.round(Math.abs(n)).toLocaleString('it-IT');
const g1 = n => (Math.round(n * 10) / 10).toLocaleString('it-IT');
const dots = t => `<span class="mc"><span style="--c:${MC.prot}">P ${g1(t.prot)}</span><span style="--c:${MC.carb}">C ${g1(t.carb)}</span><span style="--c:${MC.fat}">G ${g1(t.fat)}</span></span>`;

/** Data (AAAA-MM-GG) del giorno `i` della settimana in corso (0 = lunedì). */
const weekDate = i => addDays(dateKey(), i - weekdayIdx(new Date()));

const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

/** Scheda di un giorno della dieta (una per giorno, in fila: si scorrono col dito). */
function dayCard(day, i) {
  const meals = (day.meals || []).map(fromDietMeal).map(m => ({ ...m, t: itemsTotals(m.items) })).sort((a, b) => slotOrder(a.slot) - slotOrder(b.slot));
  const dt = totals(day.meals || []);
  const supp = daySupplements(day);
  const k = weekDate(i), d = parseKey(k), inDiary = state.diary[k]?.length;
  let tdeeLine = '';
  if (meals.length && hasProfile()) {
    const T = tdeeFor(k, day.type), w = workoutOn(k, day.type);
    tdeeLine = `<div class="dz-tdee">Consumo ${kc(T)} kcal · piano <span class="dl ${dt.kcal > T ? 'up' : 'dn'}">${sgn(dt.kcal - T)}</span>
      <span class="s">· ${w.source === 'registro' ? `allenamento +${kc(w.kcal)} kcal` : w.source === 'piano' ? 'allenamento previsto' : 'nessun allenamento registrato'}</span></div>`;
  }
  return `<article class="dz-card" data-i="${i}" aria-label="${esc(day.name || DAY_NAMES[i])}">
    <div class="dz-ch">
      <div><div class="dz-name">${esc(day.name || DAY_NAMES[i])}</div><div class="s">${d.getDate()} ${MESI[d.getMonth()]}${day.type ? ` · ${esc(day.type)}` : ''}</div></div>
      <div class="dz-kcal"><b>${meals.length ? kc(dt.kcal) : '–'}</b><span>kcal</span></div>
    </div>
    ${meals.length ? dots(dt) : ''}
    ${tdeeLine}
    <div class="dz-acts">
      <button type="button" class="dz-btn" data-edit="${i}">Modifica</button>
      <button type="button" class="dz-btn main${inDiary ? ' done' : ''}" data-reg="${i}">${inDiary ? 'Nel diario ✓' : 'Registra nel diario'}</button>
    </div>
    ${meals.length ? `<div class="dz-meals">${meals.map(m => `<div class="dz-meal">
        <div class="row"><span class="dz-slot">${esc(slotLabel(m.slot))}</span>${m.items.length ? `<span class="dz-mk">${kc(m.t.kcal)} kcal</span>` : ''}</div>
        ${m.items.length ? `<div class="dz-desc">${esc(m.items.map(it => (it.g ? `${it.name} ${it.g} g` : it.name)).join(' · '))}</div>${dots(m.t)}` : ''}
        ${m.supp ? `<div class="dz-int"><span>Integratori</span>${esc(m.supp)}</div>` : ''}
      </div>`).join('')}</div>`
    : '<p class="empty-line">Nessun pasto per questo giorno. Tocca Modifica per comporlo.</p>'}
    ${supp.length ? `<p class="dz-supp">Integratori: ${esc(supp.join(', '))}</p>` : ''}
  </article>`;
}

// ─── Disegno ─────────────────────────────────────────────────────────────
// In alto la dieta attiva e i sette giorni; sotto le schede dei giorni, una accanto all'altra (scorrimento nativo con aggancio);
// in fondo l'unico grafico: consumo e kcal ingerite (energia.js).
function render() {
  const days = state.diet.days;
  const today = weekdayIdx(new Date());
  root.innerHTML = `
    <div class="dz-top">
      <div><span class="dz-lbl">Dieta attiva</span>
        <button type="button" class="dz-diet" id="dt-diet" aria-label="Cambia dieta">${esc(state.diet.name)}<svg class="icon" aria-hidden="true"><use href="#i-down"/></svg></button></div>
    </div>
    <div class="dz-days" role="tablist" aria-label="Giorni della settimana">${days.map((d, i) => `
      <button type="button" role="tab" class="dz-chip${i === today ? ' today' : ''}" data-day="${i}" aria-selected="${i === selected}">
        <span>${DAY_SHORT[i]}</span><b>${parseKey(weekDate(i)).getDate()}</b></button>`).join('')}
      <i class="dz-ind" aria-hidden="true"></i></div>
    <div class="dz-track" id="dz-track">${days.map(dayCard).join('')}</div>
    <div id="dz-energia"></div>`;
  renderEnergy(root.querySelector('#dz-energia'));
  const tr = root.querySelector('#dz-track');
  tr.scrollLeft = selected * tr.clientWidth;
  syncDay(false);
}

/** Allinea chip, indicatore e altezza della fila alla scheda visibile. */
function syncDay(anim = true) {
  const tr = root.querySelector('#dz-track');
  if (!tr) return;
  root.querySelectorAll('.dz-chip').forEach((c, i) => c.setAttribute('aria-selected', String(i === selected)));
  const chip = root.querySelectorAll('.dz-chip')[selected], ind = root.querySelector('.dz-ind');
  if (chip && ind) { ind.style.transition = anim ? '' : 'none'; ind.style.transform = `translateX(${chip.offsetLeft}px)`; ind.style.width = chip.offsetWidth + 'px'; }
  const card = tr.children[selected];
  if (card) { tr.style.transition = anim ? '' : 'none'; tr.style.height = card.offsetHeight + 'px'; }
}

// Scorrimento dei giorni: segue il dito (scroll-snap); a fine corsa si aggiornano chip e altezza
let scrollT = 0;
root.addEventListener('scroll', e => {
  if (e.target.id !== 'dz-track') return;
  const tr = e.target, i = Math.round(tr.scrollLeft / tr.clientWidth);
  if (i !== selected && i >= 0 && i < state.diet.days.length) { selected = i; syncDay(); }
  clearTimeout(scrollT);
  scrollT = setTimeout(syncDay, 120);
}, { capture: true, passive: true });
addEventListener('resize', () => { const tr = root.querySelector('#dz-track'); if (tr && !panel.hidden) { tr.scrollLeft = selected * tr.clientWidth; syncDay(false); } });

const goDay = n => {
  const tr = root.querySelector('#dz-track');
  selected = n; syncDay();
  tr.scrollTo({ left: n * tr.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};

root.addEventListener('click', e => {
  const d = e.target.closest('[data-day]');
  if (d) return goDay(+d.dataset.day);
  const ed = e.target.closest('[data-edit]');
  if (ed) return editDay(+ed.dataset.edit);
  const rg = e.target.closest('[data-reg]');
  if (rg) return registerToday(weekDate(+rg.dataset.reg));
  if (e.target.closest('#dt-diet')) return openDiets();
});

// ─── Modifica di un giorno della dieta ───────────────────────────────────
function editDay(i) {
  const day = state.diet.days[i];
  openDayEditor({
    title: day.name || DAY_NAMES[i], saveLabel: 'Salva',
    meals: (day.meals || []).map(fromDietMeal), supplements: daySupplements(day), dayType: day.type || 'Workout',
    onSave: async ({ meals, supplements, dayType }) => {
      const days = JSON.parse(JSON.stringify(state.diet.days));
      days[i] = { ...days[i], type: dayType, meals: meals.map(toDietMeal), supplements };
      await saveDietDays(days);
      toast('Dieta aggiornata');
    },
  });
}

// ─── Registra oggi: parte dal piano, si modifica, poi si invia al diario ──
export const registerToday = (date = dateKey()) => registerDay(date, d => { location.href = `calendario.html?d=${d}`; });

// ─── Scelta della dieta ──────────────────────────────────────────────────
const dietsSheet = createSheet({ title: 'Le tue diete', body: `
  <div class="list" id="ds-list"></div>
  <button type="button" class="text-btn" id="ds-new" style="margin-top:var(--space-3)">+ Nuova dieta</button>` });
function openDiets() {
  dietsSheet.$('#ds-list').innerHTML = state.diets.map(d => `
    <div class="list-row" data-diet="${esc(d._docId)}" style="cursor:pointer">
      <span class="radio${d._docId === state.diet.dietId ? ' on' : ''}" aria-hidden="true"></span>
      <span class="grow">${esc(d.name)}</span>
      <button type="button" class="text-btn" data-diet-edit="${esc(d._docId)}" style="color:var(--muted);font-weight:400">Modifica</button>
    </div>`).join('') || '<div class="empty">Nessuna dieta.</div>';
  dietsSheet.open();
}
dietsSheet.$('#ds-list').addEventListener('click', async e => {
  const edit = e.target.closest('[data-diet-edit]');
  if (edit) return editDiet(edit.dataset.dietEdit);
  const row = e.target.closest('[data-diet]');
  if (row) { dietsSheet.close(); await activateDiet(row.dataset.diet); }
});
dietsSheet.$('#ds-new').addEventListener('click', () => { dietsSheet.close(); newDiet(); });

const newSheet = createSheet({ title: 'Nuova dieta', body: `
  <div class="stack">
    <input class="input" id="nd-name" placeholder="Nome (es. Cut estate)" autocomplete="off" aria-label="Nome della dieta"/>
    <div class="segmented" role="group" aria-label="Da dove partire"><button type="button" data-from="empty" aria-pressed="true">Vuota</button><button type="button" data-from="copy" aria-pressed="false">Copia dell'attuale</button></div>
    <button type="button" class="btn accent block" id="nd-ok">Crea</button>
  </div>` });
let ndFrom = 'empty';
newSheet.el.addEventListener('click', e => {
  const f = e.target.closest('[data-from]');
  if (!f) return;
  ndFrom = f.dataset.from;
  newSheet.$$('[data-from]').forEach(b => b.setAttribute('aria-pressed', String(b === f)));
});
function newDiet() { ndFrom = 'empty'; newSheet.$$('[data-from]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.from === 'empty'))); newSheet.$('#nd-name').value = ''; newSheet.open(); setTimeout(() => newSheet.$('#nd-name').focus(), 300); }
newSheet.$('#nd-ok').addEventListener('click', async () => {
  const name = newSheet.$('#nd-name').value.trim();
  if (!name) return newSheet.$('#nd-name').focus();
  newSheet.close();
  await createDiet(name, ndFrom === 'copy');
  selected = weekdayIdx(new Date());
  toast('Dieta creata');
});

const editSheet = createSheet({ title: 'Dieta', body: `
  <div class="stack">
    <input class="input" id="ed-name" autocomplete="off" aria-label="Nome della dieta"/>
    <button type="button" class="btn accent block" id="ed-ok">Salva il nome</button>
    <button type="button" class="btn block text-danger" id="ed-del">Elimina dieta</button>
  </div>` });
let editingDiet = null, delArmed = false;
function editDiet(id) {
  const d = state.diets.find(x => x._docId === id);
  if (!d) return;
  editingDiet = d; delArmed = false;
  dietsSheet.close();
  editSheet.$('#ed-name').value = d.name;
  editSheet.$('#ed-del').textContent = 'Elimina dieta';
  editSheet.open();
}
editSheet.$('#ed-ok').addEventListener('click', async () => {
  const name = editSheet.$('#ed-name').value.trim();
  if (!name) return;
  editSheet.close();
  await renameDiet(editingDiet._docId, name);
});
editSheet.$('#ed-del').addEventListener('click', async e => {
  if (!delArmed) { delArmed = true; e.currentTarget.textContent = 'Tocca ancora per confermare'; return; }
  editSheet.close();
  await deleteDiet(editingDiet._docId);
  toast('Dieta eliminata');
});

// ─── Download ────────────────────────────────────────────────────────────
const fileBase = () => `dieta-${state.diet.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'dieta'}`;

/** Scarica la dieta attiva in PDF (vedi pdf.js). */
export async function downloadPDF() {
  try {
    toast('Preparo il PDF…');
    const blob = await buildDietPDF(state.diet);
    await deliver(new File([blob], `${fileBase()}.pdf`, { type: 'application/pdf' }));
  } catch (e) { console.error(e); toast(e.message || 'Non sono riuscito a creare il PDF'); }
}

/** Scarica la dieta attiva in CSV: una riga per alimento di ogni pasto. */
export async function downloadCSV() {
  const rows = [['Dieta', 'Giorno', 'Tipo', 'Pasto', 'Alimento', 'Quantità (g)', 'kcal', 'Proteine (g)', 'Carboidrati (g)', 'Grassi (g)']];
  state.diet.days.forEach(d => (d.meals || []).map(fromDietMeal).sort((a, b) => slotOrder(a.slot) - slotOrder(b.slot)).forEach(m =>
    m.items.forEach(it => rows.push([state.diet.name, d.name, d.type || '', slotLabel(m.slot), it.name, it.g ?? '', it.kcal, it.prot, it.carb, it.fat]))));
  if (rows.length === 1) return toast('La dieta è ancora vuota');
  await deliver(csvFile(rows, `${fileBase()}.csv`));
}

/** Azioni per main.js: il + registra oggi nel diario; "Nuova dieta" dal menu ⋯. */
export const addAction = () => registerToday();
export const newDietAction = newDiet;

// Con la scheda nascosta non si ridisegna: si segna e si ridisegna quando torna visibile (onShow, da main.js).
let stale = false;
/** Chiamata da main.js quando la scheda diventa visibile: ridisegna se i dati sono cambiati nel frattempo. */
export function onShow() { if (stale) { stale = false; render(); } }
onChange(what => {
  if (!['diet', 'diets', 'diary', 'profile', 'workouts', 'health'].includes(what)) return;
  if (panel.hidden) stale = true; else render();
});
wireEnergy(root);
render();
