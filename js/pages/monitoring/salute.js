/**
 * salute.js — pressione, glicemia ed esami del sangue, con l'andamento nel tempo.
 *
 * Tutto vive in un solo documento: users/{uid}/direction/misure_salute
 *   { pressione: { id: { d, ora, sys, dia, fc } }, glicemia: { id: { d, ora, v, ctx } },
 *     esami: { id: { d, nome, v, u, min, max, lab } } }
 * (si usa la collezione "direction", già prevista dalle regole di Firestore.)
 * Gli esami si inseriscono a mano o li inserisce l'assistente leggendo il PDF del referto.
 */
import { waitForUser } from '../../core/auth-guard.js';
import { db, auth } from '../../core/db.js';
import { doc, onSnapshot, setDoc, updateDoc, deleteField } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { escapeHtml as esc } from '../../core/dom.js';
import { seriesChart, bindChartReadouts, dkey, it } from '../../core/salute-charts.js';
import { csvFile, deliver } from '../../ui/files.js';
import { INFO } from './esami-info.js';
import { watch as watchPdf, storicoHtml, bindStorico } from './esami-pdf.js';
import { watch as watchFare, fareHtml, bindFare } from './esami-fare.js';

const root = document.getElementById('sl-root');
let data = { pressione: {}, glicemia: {}, esami: {} };
let ref = null;

const dec = n => (Math.round(n * 100) / 100).toLocaleString('it-IT');
const val = x => `${x.lt ? '<' : ''}${dec(x.v)}`;
const fdate = d => { const [y, m, dd] = d.split('-'); return `${+dd}/${+m}/${y.slice(2)}`; };
const list = k => Object.entries(data[k] || {}).map(([id, v]) => ({ id, ...v })).sort((a, b) => (b.d + (b.ora || '')).localeCompare(a.d + (a.ora || '')));
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ─── Classificazioni (indicative, adulti) ───────────────────────────────
/** Pressione: categorie delle linee guida europee (ESC/ESH 2018). */
function bpCategory(sys, dia) {
  if (sys >= 140 || dia >= 90) return ['Alta (ipertensione)', 'out'];
  if (sys >= 130 || dia >= 85) return ['Normale-alta', 'out'];
  if (sys >= 120 || dia >= 80) return ['Normale', 'in'];
  return ['Ottimale', 'in'];
}
/** Glicemia in mg/dL, secondo quando è stata misurata. */
function glCategory(v, ctx) {
  if (ctx === 'post') return v < 140 ? ['Nella norma (2 ore dopo il pasto)', 'in'] : v < 200 ? ['Sopra la norma dopo il pasto', 'out'] : ['Molto alta', 'out'];
  if (ctx === 'digiuno') return v < 70 ? ['Bassa', 'out'] : v < 100 ? ['Nella norma (a digiuno)', 'in'] : v < 126 ? ['Alterata a digiuno (100–125)', 'out'] : ['Alta a digiuno (da 126)', 'out'];
  return v < 70 ? ['Bassa', 'out'] : v < 140 ? ['Nella norma', 'in'] : ['Alta', 'out'];
}
const CTX = { digiuno: 'a digiuno', post: '2 ore dopo il pasto', altro: 'altro momento' };

// ─── Disegno ────────────────────────────────────────────────────────────
const tag = (txt, kind) => `<span class="${kind === 'in' ? 'gz-in' : 'gz-out'}">${esc(txt)}</span>`;
const row = (k, id, main, sub) => `<div class="gz-row"><span><b>${main}</b><br><span class="s">${sub}</span></span><button type="button" class="del" data-del="${k}:${id}" aria-label="Elimina">×</button></div>`;

function pressureCard() {
  const L = list('pressione');
  const last = L[0];
  const chart = seriesChart([
    { name: 'Massima', color: 'var(--danger)', points: L.map(x => ({ d: x.d, y: x.sys, t: `${fdate(x.d)}${x.ora ? ' ' + x.ora : ''} · massima ${x.sys} mmHg (minima ${x.dia})` })) },
    { name: 'Minima', color: 'var(--primary)', points: L.map(x => ({ d: x.d, y: x.dia, t: `${fdate(x.d)}${x.ora ? ' ' + x.ora : ''} · minima ${x.dia} mmHg (massima ${x.sys})` })) },
  ], { band: null, label: 'Pressione arteriosa nel tempo', fmt: it });
  return `<div class="gz-sec"><div class="cap">Pressione arteriosa</div><div class="card gz-card">
    ${last ? `<div class="gz-big">${last.sys}/${last.dia} <small>mmHg</small>${last.fc ? ` <small>· ${last.fc} bpm</small>` : ''}</div>
      <div class="s">${fdate(last.d)} · ${tag(...bpCategory(last.sys, last.dia))}</div>${chart}
      <div class="gz-legend"><span><i style="background:var(--danger)"></i>massima</span><span><i style="background:var(--primary)"></i>minima</span></div>` : '<p class="s">Nessuna misura ancora.</p>'}
    <p class="gz-rif">Riferimento: sotto 120/80 è ottimale; 120–129 / 80–84 normale; 130–139 / 85–89 normale-alta; da 140/90 in su è ipertensione (si conferma con più misure). Misura da seduto, dopo 5 minuti di riposo, alla stessa ora.</p>
    ${L.slice(0, 5).map(x => row('pressione', x.id, `${x.sys}/${x.dia} mmHg`, `${fdate(x.d)}${x.ora ? ' ' + esc(x.ora) : ''}${x.fc ? ` · ${x.fc} bpm` : ''}`)).join('')}
    </div></div>`;
}

/** Glicemia: un'unica curva con le misure col dito e quella a digiuno degli esami del sangue, distinguibili dal simbolo. */
function glucoseCard() {
  const fingers = list('glicemia');
  const labs = list('esami').filter(x => x.nome === 'Glicemia');
  const all = [...fingers.map(x => ({ ...x, src: 'dito' })), ...labs.map(x => ({ d: x.d, ora: '', v: x.v, ctx: 'digiuno', src: 'esame', lab: x.lab }))]
    .sort((a, b) => (b.d + (b.ora || '')).localeCompare(a.d + (a.ora || '')));
  const last = all[0];
  const chart = seriesChart([
    { name: 'Esami del sangue', color: 'var(--primary)', hollow: true, points: labs.map(x => ({ d: x.d, y: x.v, t: `${fdate(x.d)} · ${it(x.v)} mg/dL · esame del sangue${x.lab ? ' · ' + x.lab : ''}${x.min != null || x.max != null ? ` · rif. ${refText(x)}` : ''}` })) },
    { name: 'Misure col dito', color: 'var(--warning)', points: fingers.map(x => ({ d: x.d, y: x.v, t: `${fdate(x.d)}${x.ora ? ' ' + x.ora : ''} · ${it(x.v)} mg/dL · col dito · ${CTX[x.ctx] || ''}` })) },
  ].filter(s => s.points.length), { band: { min: 70, max: 99 }, label: 'Glicemia nel tempo', fmt: it });
  const info = INFO['Glicemia'];
  return `<div class="gz-sec" id="gl-card"><div class="cap">Glicemia</div><div class="card gz-card">
    ${last ? `<div class="gz-big">${it(last.v)} <small>mg/dL</small></div><div class="s">${fdate(last.d)} · ${last.src === 'esame' ? 'esame del sangue' : 'misura col dito'} · ${CTX[last.ctx] || ''} · ${tag(...glCategory(last.v, last.ctx))}</div>${chart}
      <div class="gz-legend"><span><i style="background:var(--card);border:2px solid var(--primary)"></i>esami del sangue</span><span><i style="background:var(--warning)"></i>misure col dito</span></div>
      <p class="gz-rif">La fascia verde è 70–99 mg/dL, valida per la misura a digiuno.</p>` : '<p class="s">Nessuna misura ancora.</p>'}
    <p class="gz-rif">Riferimento: a digiuno 70–99 mg/dL è normale, 100–125 è alterata, da 126 in su è alta. Due ore dopo il pasto è normale sotto 140. Il glucometro dal dito può differire di circa il 10–15% dall'esame in laboratorio: confronta tra loro misure fatte nelle stesse condizioni (meglio sempre a digiuno).</p>
    ${info ? `<details class="gz-info"><summary>Cos'è, valori e cosa comporta</summary><dl class="gz-dl"><dt>Cos'è</dt><dd>${esc(info.cos)}</dd><dt>Valori di riferimento</dt><dd>${esc(info.rif)}</dd><dt>Se è alta</dt><dd>${esc(info.alto)}</dd><dt>Se è bassa</dt><dd>${esc(info.basso)}</dd></dl></details>` : ''}
    ${labs.slice(0, 3).map(x => row('esami', x.id, `${val(x)} ${esc(x.u || 'mg/dL')}`, `${fdate(x.d)} · esame del sangue${x.lab ? ' · ' + esc(x.lab) : ''}`)).join('')}
    ${fingers.slice(0, 5).map(x => row('glicemia', x.id, `${it(x.v)} mg/dL`, `${fdate(x.d)}${x.ora ? ' ' + esc(x.ora) : ''} · ${CTX[x.ctx] || ''}`)).join('')}
    </div></div>`;
}

/** I quattro valori chiave per cuore e metabolismo: HDL, glicemia, proteina C reattiva, lipoproteina(a). */
function heartCard() {
  const E = list('esami');
  const lastOf = names => E.find(x => names.includes(x.nome));
  const hdl = lastOf(['Colesterolo HDL']), glu = lastOf(['Glicemia']);
  const crpHs = lastOf(['Proteina C reattiva ad alta sensibilità', 'PCR ad alta sensibilità']), crp = crpHs || lastOf(['Proteina C reattiva']);
  const lpa = lastOf(['Lipoproteina (a)']);
  const tile = (title, x, status, why, go) => `<div class="card gz-card gz-heart${x ? ' gz-link" data-goex="' + esc(go) + '" role="button" tabindex="0"' : '"'}><div class="section-title" style="margin:0">${title}</div>
    <div class="gz-big ${status && status[1] === 'out' ? 'gz-out' : ''}">${x ? `${val(x)} <small>${esc(x.u || '')}</small>` : '—'}</div>
    <div class="s">${x ? fdate(x.d) : 'mai misurata'}${status ? ` · ${tag(...status)}` : ''}</div><p class="gz-rif">${why}</p>${x ? '<div class="s gz-go">Vedi tutti i valori ›</div>' : ''}</div>`;
  const hdlSt = hdl && (hdl.v < 40 ? ['Basso', 'out'] : hdl.v < 60 ? ['Accettabile', 'in'] : ['Ottimo', 'in']);
  const gluSt = glu && (glu.v < 70 ? ['Bassa', 'out'] : glu.v < 100 ? ['Nella norma', 'in'] : ['Alterata', 'out']);
  let crpSt = null;
  if (crp) crpSt = crpHs ? (crp.v < 1 ? ['Rischio basso', 'in'] : crp.v <= 3 ? ['Rischio medio', 'out'] : ['Rischio alto', 'out']) : ['Non valutabile: non è ad alta sensibilità', 'out'];
  let lpaSt = null;
  if (lpa) { const hi = /nmol/i.test(lpa.u || '') ? 125 : 50; lpaSt = lpa.v > hi ? ['Alta', 'out'] : ['Nella norma', 'in']; }
  return `<div class="gz-sec"><div class="cap">In evidenza: cuore e metabolismo</div>
    <div class="gz-heart-grid">
    ${tile('Colesterolo HDL', hdl, hdlSt, 'È il colesterolo "buono". Per un uomo conta stare sopra 40 mg/dL; più alto è meglio e oltre 60 è protettivo. Si alza con attività aerobica, calo del grasso addominale e meno zuccheri raffinati.', 'Colesterolo HDL')}
    ${tile('Glicemia a digiuno', glu, gluSt, 'Normale tra 70 e 99 mg/dL; da 100 a 125 è alterata. Per il quadro metabolico completo servono anche emoglobina glicata (HbA1c) e insulina.', 'Glicemia')}
    ${tile('Proteina C reattiva', crp, crpSt, 'Per il cuore serve quella ad alta sensibilità (hs-CRP): sotto 1 mg/L rischio basso, 1–3 medio, sopra 3 alto. Se il referto dice solo "&lt;4" non permette di distinguere. Va misurata a distanza da infezioni o infiammazioni.', 'Proteina C reattiva')}
    ${tile('Lipoproteina(a)', lpa, lpaSt, 'Dipende dai geni e non cambia con dieta e sport. Basta misurarla una volta nella vita (lo raccomandano le linee guida europee). Sopra 50 mg/dL (circa 125 nmol/L) il rischio cardiovascolare è più alto.', 'Lipoproteina (a)')}
    </div></div>`;
}

// Altri nomi con cui si cerca un esame (es. "glucosio" trova Glicemia)
const ALIAS = { 'Glicemia': 'glucosio zucchero', 'Proteina C reattiva': 'pcr crp infiammazione', 'Colesterolo HDL': 'hdl buono', 'Colesterolo LDL': 'ldl cattivo', 'Colesterolo totale': 'colesterolemia',
  'Trigliceridi': 'grassi', 'AST (GOT)': 'transaminasi fegato', 'ALT (GPT)': 'transaminasi fegato', 'GGT': 'fegato gamma', 'Emoglobina': 'hb globuli rossi anemia', 'Leucociti': 'globuli bianchi wbc',
  'Piastrine': 'plt', 'Creatinina': 'reni rene', 'eGFR': 'reni filtrato glomerulare', 'Acido urico': 'uricemia', 'Ferro': 'sideremia', 'TSH': 'tiroide', 'FT3': 'tiroide', 'FT4': 'tiroide',
  'Vitamina D': '25 oh', 'Vitamina B12': 'cobalamina', 'HbA1c': 'emoglobina glicata', 'HOMA': 'insulino resistenza', 'Insulina': 'insulino resistenza', 'Omocisteina': '', 'Cortisolo': 'stress surrene' };
const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
let q = '', luceF = 'tutti', annoF = '';

// ─── Semaforo ───────────────────────────────────────────────────────────
// Per ogni misura: dentro il riferimento del laboratorio (ok), appena fuori entro il 10% (near) o fuori di oltre il 10% (far).
// Verde: dentro il riferimento in almeno 2 esami consecutivi. Giallo: appena fuori, oppure rientrato dopo un valore fuori o appena fuori (da monitorare).
// Rosso: fuori di oltre il 10%. Grigio: un solo esame, nel riferimento (serve il secondo per il verde).
const scostamento = x => {
  if (x.min == null && x.max == null) return null;
  if (x.lt) return x.max != null && x.v <= x.max ? 0 : null;
  if (x.min != null && x.v < x.min) return (x.min - x.v) / (Math.abs(x.min) || 1) * 100;
  if (x.max != null && x.v > x.max) return (x.v - x.max) / (Math.abs(x.max) || 1) * 100;
  return 0;
};
const classe = x => { const d = scostamento(x); return d == null ? null : d === 0 ? 'ok' : d < 10 ? 'near' : 'far'; };
/** `asc` = le misure di un esame dalla più vecchia. */
function semaforo(asc) {
  const cs = asc.map(classe).filter(Boolean);
  if (!cs.length) return null;
  const c = cs[cs.length - 1], p = cs[cs.length - 2];
  if (c === 'far') return { luce: 'rosso', why: 'Fuori dal riferimento di oltre il 10%.' };
  if (c === 'near') return { luce: 'giallo', why: 'Appena fuori dal riferimento (entro il 10%): da monitorare.' };
  if (cs.length === 1) return { luce: 'grigio', why: 'Nel riferimento. Serve un secondo esame per il verde.' };
  if (p === 'ok') return { luce: 'verde', why: 'Nel riferimento in almeno 2 esami consecutivi.' };
  return { luce: 'giallo', why: p === 'far' ? 'Rientrato dopo un valore fuori: da monitorare.' : 'Rientrato dopo un valore appena fuori: da monitorare.' };
}
const LUCI = { tutti: 'Tutti', verde: 'Verdi', giallo: 'Gialli', rosso: 'Rossi' };
const dot = luce => `<span class="gz-luce l-${luce}" aria-hidden="true"></span>`;

/** Il riferimento del laboratorio, a parole. */
const refText = x => (x.min != null && x.max != null ? `${dec(x.min)} – ${dec(x.max)}` : x.max != null ? `fino a ${dec(x.max)}` : x.min != null ? `oltre ${dec(x.min)}` : '');
/** Dove sta il valore rispetto al riferimento del laboratorio. */
function labStatus(x) {
  if (x.min == null && x.max == null) return null;
  if (x.lt) return x.max != null && x.v <= x.max ? ['Sotto il limite', 'in'] : null;
  if (x.min != null && x.v < x.min) return ['Sotto il riferimento', 'out'];
  if (x.max != null && x.v > x.max) return ['Sopra il riferimento', 'out'];
  return ['Nel riferimento', 'in'];
}

/** Gli esami con le loro misure (dalla più recente) e il semaforo, tenendo conto del filtro per anno. */
function labsData() {
  const by = {};
  list('esami').forEach(x => { if (x.nome !== 'Glicemia') (by[x.nome] ||= []).push(x); });   // la glicemia sta nella sua scheda, con le misure col dito
  return Object.entries(by).map(([n, desc]) => {
    const asc = [...desc].reverse();
    const L = annoF ? desc.filter(x => x.d.startsWith(annoF)) : desc;
    if (!L.length) return null;
    return { n, L, sem: semaforo(annoF ? asc.filter(x => x.d <= `${annoF}-12-31`) : asc) };
  }).filter(Boolean);
}

function labsList() {
  const all = labsData();
  const f = norm(q).trim();
  const items = all.filter(e => (!f || norm(e.n + ' ' + (ALIAS[e.n] || '')).includes(f)) && (luceF === 'tutti' || e.sem?.luce === luceF)).sort((a, b) => a.n.localeCompare(b.n, 'it'));
  if (!items.length) return `<div class="card flat gz-empty">${f && norm('Glicemia ' + ALIAS.Glicemia).includes(f) ? 'La glicemia è nella sua scheda, più in basso, con le misure col dito.' : f ? `Nessun esame trovato per "${esc(q)}".` : (luceF !== 'tutti' || annoF) ? 'Nessun esame con questi filtri.' : 'Nessun esame ancora. Mandami il PDF del referto in chat e inserisco io i valori, oppure aggiungili a mano.'}</div>`;
  return items.map(({ n, L, sem }) => {
    const last = L[0], prev = L[1];
    const out = (last.min != null && last.v < last.min) || (last.max != null && last.v > last.max);
    const band = last.min != null && last.max != null ? { min: last.min, max: last.max } : null;
    const delta = prev ? last.v - prev.v : null;
    const info = INFO[n], st = labStatus(last);
    return `<div class="card gz-card" id="ex-${esc(n)}"><div class="gz-top"><div><div class="section-title" style="margin:0">${sem ? dot(sem.luce) : ''}${esc(n)}</div>
      <div class="gz-big ${out ? 'gz-out' : ''}">${val(last)} <small>${esc(last.u || '')}</small></div></div>
      <div class="gz-avg">${fdate(last.d)}${last.lab ? `<br><span>${esc(last.lab)}</span>` : ''}</div></div>
      ${sem ? `<div class="gz-semline">${dot(sem.luce)}<span>${esc(sem.why)}</span></div>` : ''}
      <div class="gz-refline"><b>Riferimento del laboratorio:</b> ${refText(last) ? `${refText(last)} ${esc(last.u || '')}` : 'non indicato nel referto'}${st ? ` · ${tag(...st)}` : ''}${delta != null ? `<br><span class="s">${delta > 0 ? '+' : delta < 0 ? '−' : ''}${dec(Math.abs(delta))} rispetto al precedente (${fdate(prev.d)})</span>` : ''}</div>
      ${info ? `<details class="gz-info"><summary>Cos'è, valori e cosa comporta</summary><dl class="gz-dl"><dt>Cos'è</dt><dd>${esc(info.cos)}</dd><dt>Valori di riferimento</dt><dd>${esc(info.rif)}</dd><dt>Se è alto</dt><dd>${esc(info.alto)}</dd><dt>Se è basso</dt><dd>${esc(info.basso)}</dd></dl></details>` : ''}
      ${L.length > 1 ? seriesChart([{ name: n, color: 'var(--primary)', points: L.map(x => ({ d: x.d, y: x.v, t: `${fdate(x.d)} · ${val(x)} ${x.u || ''}${x.lab ? ' · ' + x.lab : ''}${refText(x) ? ` · rif. ${refText(x)}` : ''}` })) }], { band, label: n, fmt: v => dec(v) }) : ''}
      ${L.slice(0, 4).map(x => row('esami', x.id, `${val(x)} ${esc(x.u || '')}`, `${fdate(x.d)}${x.lab ? ' · ' + esc(x.lab) : ''}${refText(x) ? ` · rif. ${refText(x)}` : ''}`)).join('')}</div>`;
  }).join('');
}

function labsCard() {
  return `<div class="gz-sec" id="labs-sec"><div class="cap">Esami del sangue</div>
    <details class="gz-info" style="margin:0"><summary>Come funziona il semaforo</summary>
      <p><span class="gz-luce l-verde"></span>Verde: nel riferimento in almeno 2 esami consecutivi.</p>
      <p><span class="gz-luce l-giallo"></span>Giallo: appena fuori dal riferimento (entro il 10%), oppure rientrato dopo un valore fuori: da monitorare. Dopo un giallo, anche un valore corretto resta giallo; torna verde alla misura giusta successiva.</p>
      <p><span class="gz-luce l-rosso"></span>Rosso: fuori dal riferimento di oltre il 10%.</p>
      <p><span class="gz-luce l-grigio"></span>Grigio: un solo esame nel riferimento: serve il secondo.</p></details>
    <div class="gz-sec" id="sl-labs">${labsList()}</div></div>`;
}

// Valori ematici: un'unica scheda con, in alto, i pulsanti per aggiungere e i filtri (quelli delle vecchie schede + ricerca, semaforo, anno).
const VISTE = [['tutti', 'Tutti'], ['chiave', 'In evidenza'], ['esami', 'Esami'], ['pressione', 'Pressione'], ['glicemia', 'Glicemia']];
let vista = 'tutti';
function valoriPanel() {
  const all = labsData(), cnt = l => all.filter(e => e.sem?.luce === l).length;
  const anni = [...new Set(list('esami').map(x => x.d.slice(0, 4)))].sort().reverse();
  const conEsami = vista === 'tutti' || vista === 'esami';
  const top = `<div class="gz-add sl-addbar"><button type="button" class="pri" data-add="esami">＋ Esame</button><button type="button" data-add="pressione">＋ Pressione</button><button type="button" data-add="glicemia">＋ Glicemia</button></div>
    <div class="chips sl-viste" role="group" aria-label="Mostra">${VISTE.map(([k, l]) => `<button type="button" data-vista="${k}" aria-pressed="${vista === k}">${l}</button>`).join('')}</div>
    ${conEsami ? `<input class="input" id="sl-q" type="search" placeholder="Cerca un esame" value="${esc(q)}" autocomplete="off" aria-label="Cerca un esame"/>
    <div class="gz-filters"><div class="segmented gz-luci" role="group" aria-label="Semaforo">${Object.entries(LUCI).map(([k, l]) => `<button type="button" data-luce="${k}" aria-pressed="${luceF === k}">${k === 'tutti' ? l : `${dot(k)}${l} <small>${cnt(k)}</small>`}</button>`).join('')}</div>
      <select class="input" id="sl-anno" aria-label="Anno"><option value="">Tutti gli anni</option>${anni.map(y => `<option value="${y}"${annoF === y ? ' selected' : ''}>${y}</option>`).join('')}</select></div>` : ''}`;
  const filtri = q || luceF !== 'tutti' || annoF;
  const body = vista === 'chiave' ? heartCard() : vista === 'esami' ? labsCard() : vista === 'pressione' ? pressureCard() : vista === 'glicemia' ? glucoseCard()
    : filtri ? labsCard() : heartCard() + pressureCard() + glucoseCard() + labsCard();
  return top + body;
}

const TABS = [['valori', 'Valori ematici'], ['storico', 'Storico esami'], ['fare', 'Esami da fare']];
let tab = TABS.some(t => t[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'valori';
const PANELS = { valori: () => valoriPanel(), storico: () => storicoHtml(), fare: () => fareHtml() };
const tabBar = document.getElementById('sl-tabs');
tabBar.innerHTML = TABS.map(([k, l]) => `<button type="button" data-tab="${k}">${l}</button>`).join('');
tabBar.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) goTab(b.dataset.tab); });
function render() {
  tabBar.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  root.innerHTML = PANELS[tab]();
}

// ─── Inserimento ────────────────────────────────────────────────────────
const nowTime = () => new Date().toTimeString().slice(0, 5);
const forms = {
  pressione: { title: 'Pressione arteriosa', html: () => `
    <div class="grid-2"><div class="field"><label class="field-lbl" for="f-sys">Massima (sistolica)</label><input class="input" id="f-sys" type="number" inputmode="numeric" min="60" max="260"/></div>
    <div class="field"><label class="field-lbl" for="f-dia">Minima (diastolica)</label><input class="input" id="f-dia" type="number" inputmode="numeric" min="30" max="160"/></div></div>
    <div class="field"><label class="field-lbl" for="f-fc">Battiti (facoltativo)</label><input class="input" id="f-fc" type="number" inputmode="numeric"/></div>`,
    read: g => { const sys = +g('f-sys'), dia = +g('f-dia'); if (!(sys > 60 && dia > 30 && sys > dia)) return null; return { sys, dia, ...(+g('f-fc') ? { fc: +g('f-fc') } : {}) }; } },
  glicemia: { title: 'Glicemia', html: () => `
    <div class="field"><label class="field-lbl" for="f-v">Valore (mg/dL)</label><input class="input" id="f-v" type="number" inputmode="numeric" min="20" max="600"/></div>
    <div class="field"><label class="field-lbl" for="f-ctx">Quando hai misurato</label><select id="f-ctx" class="input"><option value="digiuno">A digiuno</option><option value="post">2 ore dopo il pasto</option><option value="altro">Altro momento</option></select></div>`,
    read: g => { const v = +g('f-v'); if (!(v >= 20 && v <= 600)) return null; return { v, ctx: g('f-ctx') }; } },
  esami: { title: 'Valore di un esame', html: () => `
    <div class="field"><label class="field-lbl" for="f-nome">Esame</label><input class="input" id="f-nome" list="f-names" placeholder="es. Colesterolo LDL"/><datalist id="f-names">${[...new Set(list('esami').map(x => x.nome))].map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
    <div class="grid-2"><div class="field"><label class="field-lbl" for="f-v">Valore</label><input class="input" id="f-v" type="number" inputmode="decimal" step="any"/></div>
    <div class="field"><label class="field-lbl" for="f-u">Unità</label><input class="input" id="f-u" placeholder="mg/dL"/></div></div>
    <div class="grid-2"><div class="field"><label class="field-lbl" for="f-min">Riferimento minimo</label><input class="input" id="f-min" type="number" inputmode="decimal" step="any"/></div>
    <div class="field"><label class="field-lbl" for="f-max">Riferimento massimo</label><input class="input" id="f-max" type="number" inputmode="decimal" step="any"/></div></div>`,
    read: g => { const nome = g('f-nome').trim(), v = parseFloat(g('f-v')); if (!nome || !Number.isFinite(v)) return null;
      const o = { nome, v, u: g('f-u').trim() }; if (g('f-min') !== '') o.min = parseFloat(g('f-min')); if (g('f-max') !== '') o.max = parseFloat(g('f-max')); return o; } },
};
const sheet = createSheet({ title: '', body: '<div class="stack" id="sl-form"></div>' });
let formKind = null;
function openForm(kind) {
  formKind = kind;
  sheet.setTitle(forms[kind].title);
  sheet.$('#sl-form').innerHTML = `<div class="grid-2"><div class="field"><label class="field-lbl" for="f-d">Data</label><input class="input" id="f-d" type="date" value="${dkey(new Date())}" max="${dkey(new Date())}"/></div>
    ${kind === 'esami' ? '' : `<div class="field"><label class="field-lbl" for="f-ora">Ora</label><input class="input" id="f-ora" type="time" value="${nowTime()}"/></div>`}</div>
    ${forms[kind].html()}<button type="button" class="btn accent block" id="f-ok">Salva</button>`;
  sheet.open();
}
const g = id => sheet.$('#' + id)?.value ?? '';
sheet.$('#sl-form').addEventListener('click', async e => {
  if (!e.target.closest('#f-ok')) return;
  const vals = forms[formKind].read(g);
  if (!vals) return toast('Controlla i valori');
  const entry = { d: g('f-d') || dkey(new Date()), ...(formKind !== 'esami' ? { ora: g('f-ora') } : {}), ...vals };
  sheet.close();
  try { await setDoc(ref, { [formKind]: { [newId()]: entry } }, { merge: true }); toast('Salvato'); } catch (err) { console.error(err); toast('Non sono riuscito a salvare'); }
});

root.addEventListener('keydown', e => { const gt = e.target.closest?.('[data-goex]'); if (gt && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); gt.click(); } });
root.addEventListener('change', e => { if (e.target.id === 'sl-anno') { annoF = e.target.value; render(); } });
root.addEventListener('input', e => {
  if (e.target.id !== 'sl-q') return;
  const before = !!q; q = e.target.value;
  if (vista === 'tutti' && before !== !!q) { const pos = e.target.selectionStart; render(); const i = root.querySelector('#sl-q'); i.focus(); i.setSelectionRange(pos, pos); return; }
  root.querySelector('#sl-labs').innerHTML = labsList();
});

// Menu ⋯: esportazioni
const stamp = () => dkey(new Date());
const csvOf = (rows, name) => deliver(csvFile(rows, name));
const exporters = {
  esami: () => { const L = list('esami').sort((a, b) => a.d.localeCompare(b.d) || a.nome.localeCompare(b.nome)); if (!L.length) return toast('Nessun esame da esportare');
    return csvOf([['Data', 'Esame', 'Valore', 'Unità', 'Riferimento min', 'Riferimento max', 'Laboratorio'], ...L.map(x => [x.d, x.nome, `${x.lt ? '<' : ''}${x.v}`, x.u || '', x.min ?? '', x.max ?? '', x.lab || ''])], `esami-del-sangue-${stamp()}.csv`); },
  pressione: () => { const L = list('pressione').sort((a, b) => a.d.localeCompare(b.d)); if (!L.length) return toast('Nessuna misura di pressione');
    return csvOf([['Data', 'Ora', 'Massima', 'Minima', 'Battiti'], ...L.map(x => [x.d, x.ora || '', x.sys, x.dia, x.fc ?? ''])], `pressione-${stamp()}.csv`); },
  glicemia: () => { const L = list('glicemia').sort((a, b) => a.d.localeCompare(b.d)); if (!L.length) return toast('Nessuna misura di glicemia');
    return csvOf([['Data', 'Ora', 'mg/dL', 'Quando'], ...L.map(x => [x.d, x.ora || '', x.v, CTX[x.ctx] || ''])], `glicemia-${stamp()}.csv`); },
};
const moreSheet = createSheet({ title: 'Salute', body: `<div class="list">
  <button type="button" class="list-row" data-vault2><span class="grow">Storico esami (referti PDF)</span></button>
  <button type="button" class="list-row" data-exp="esami"><span class="grow">Esporta gli esami del sangue (CSV)</span></button>
  <button type="button" class="list-row" data-exp="pressione"><span class="grow">Esporta la pressione (CSV)</span></button>
  <button type="button" class="list-row" data-exp="glicemia"><span class="grow">Esporta la glicemia (CSV)</span></button></div>` });
document.getElementById('sl-more')?.addEventListener('click', () => moreSheet.open());
moreSheet.el.addEventListener('click', e => { if (e.target.closest('[data-vault2]')) { moreSheet.close(); return goTab('storico'); } const b = e.target.closest('[data-exp]'); if (b) { moreSheet.close(); setTimeout(exporters[b.dataset.exp], 220); } });

function goTab(t) { tab = t; history.replaceState(null, '', '#' + tab); render(); scrollTo({ top: 0 }); }
let armed = null;
root.addEventListener('click', async e => {
  const vs = e.target.closest('[data-vista]');
  if (vs) { vista = vs.dataset.vista; return render(); }
  const lc = e.target.closest('[data-luce]');
  if (lc) { luceF = lc.dataset.luce; return render(); }
  const gx = e.target.closest('[data-goex]');
  if (gx) {
    const n = gx.dataset.goex;
    q = ''; luceF = 'tutti'; annoF = ''; vista = n === 'Glicemia' ? 'glicemia' : 'esami'; render();
    return (n === 'Glicemia' ? root.querySelector('#gl-card') : document.getElementById('ex-' + n))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const tb = e.target.closest('[data-tab]');
  if (tb) return goTab(tb.dataset.tab);
  const add = e.target.closest('[data-add]');
  if (add) return openForm(add.dataset.add);
  const del = e.target.closest('[data-del]');
  if (del) {
    if (armed !== del) { armed = del; del.textContent = '?'; return; }
    armed = null;
    const [k, id] = del.dataset.del.split(':');
    try { await updateDoc(ref, { [`${k}.${id}`]: deleteField() }); toast('Eliminato'); } catch (err) { console.error(err); toast('Non sono riuscito a eliminare'); }
  }
});

bindChartReadouts(root);
bindStorico(root, render);
bindFare(root, render);
render();
waitForUser().then(() => {
  ref = doc(db, 'users', auth.currentUser.uid, 'direction', 'misure_salute');
  watchPdf(() => { if (tab === 'storico') render(); });
  watchFare(() => { if (tab === 'fare') render(); });
  onSnapshot(ref, snap => { const d = snap.exists() ? snap.data() : {}; data = { pressione: d.pressione || {}, glicemia: d.glicemia || {}, esami: d.esami || {} }; render(); }, err => console.warn('misure salute', err));
});
