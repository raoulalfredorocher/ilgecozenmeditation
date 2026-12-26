/**
 * misure.js — scheda "Misure" di Workout: BMI e plicometria a 7 pliche (formule e dati in core/corpo.js).
 * Si può fare una prova senza salvare, anche per un'altra persona. "Salva sul mio profilo" usa sesso, età e altezza del profilo;
 * se c'è già una misura dello stesso tipo si sceglie se sovrascriverla o tenerla nello storico.
 * Sul proprio profilo il BMI aggiorna il peso e la plicometria entra nel TDEE (Katch-McArdle, core/bilancio.js).
 */
import { escapeHtml as esc } from '../../core/dom.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { ageFromBirth } from '../../core/vita.js';
import { calcTdee, profileOn } from '../../core/bilancio.js';
import { loadProfilo, pesoAttuale, registraPeso, moduloTdee, conPliche, registraPliche } from '../../core/profilo.js';
import { SITI, FASCIA_ETA, calcBmi, fasciaBmi, mediaPlica, calcPlico, subscribeCorpo, cambiaCorpo, ultima } from '../../core/corpo.js';
import { num, dateKey, parseKey } from './state.js';

/** Come si prende ogni plica: nome, dove e come (il petto cambia tra uomo e donna). */
const INFO = {
  petto: ['Petto', s => `Plica diagonale, tra la piega davanti all'ascella e il capezzolo: ${s === 'F' ? 'a un terzo della distanza, partendo dall\'ascella' : 'a metà della distanza'}.`],
  ascella: ['Sotto l\'ascella', () => 'Plica verticale sul lato del torace, lungo la linea che scende dal centro dell\'ascella. L\'altezza giusta è quella della punta inferiore dello sterno.'],
  tricipite: ['Tricipite', () => 'Plica verticale sul retro del braccio, a metà tra la punta della spalla e il gomito. Il braccio resta rilassato lungo il fianco.'],
  scapola: ['Sotto la scapola', () => 'Plica diagonale, inclinata di 45°, da 1 a 2 cm sotto l\'angolo inferiore della scapola.'],
  addome: ['Addome', () => 'Plica verticale, 2 cm a destra dell\'ombelico.'],
  fianco: ['Fianco', () => 'Plica diagonale appena sopra la cresta dell\'osso del bacino, sulla linea che scende dalla piega davanti all\'ascella. Segui l\'inclinazione naturale dell\'osso.'],
  coscia: ['Coscia', () => 'Plica verticale al centro della parte anteriore della coscia, a metà tra l\'inguine e il bordo superiore della rotula.'],
};
const TOLLERANZA = 2;                    // mm: oltre, la plica va rimisurata
const LS = 'zen_plico_bozza';

const root = document.getElementById('tab-misure');
const $ = s => root.querySelector(s);
const it = (n, d = 1) => n.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d });
const giorno = k => parseKey(k).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
const anni = p => Math.floor(ageFromBirth(p?.nascita)) || 0;
const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

let vista = 'bmi', io = null;             // io = direction/profilo
let dati = { misure: [] };
let f = { sesso: 'M', eta: '', peso: '', altezza: '', pliche: {} };   // ciò che è scritto nei campi
const valori = () => Object.fromEntries(SITI.map(s => [s, [0, 1, 2].map(i => num(f.pliche[s]?.[i]))]));
const iniziata = () => SITI.some(s => f.pliche[s]?.some(Boolean));

// ─── Schermata ───────────────────────────────────────────────────────────
const campo = (k, label, extra = '') => `<div class="field"><label class="field-lbl" for="ms-${k}">${label}</label>
  <input class="input" id="ms-${k}" data-k="${k}" inputmode="decimal" autocomplete="off" value="${esc(f[k])}" ${extra}/></div>`;

const bmiHtml = () => `
  <section class="ms-card">
    <div class="grid-2">${campo('peso', 'Peso (kg)')}${campo('altezza', 'Altezza (cm)')}</div>
    <div id="ms-ris"></div>
  </section>`;

const plicaHtml = (s, i) => `
  <section class="ms-card ms-plica">
    <div class="ms-top"><h3>${i + 1}. ${INFO[s][0]}</h3><span class="ms-media" data-media="${s}"></span></div>
    <p class="ms-come" data-come="${s}"></p>
    <div class="ms-tre">${[0, 1, 2].map(n => `<label><span>${n + 1}ª misura</span>
      <input class="input" data-s="${s}" data-n="${n}" inputmode="decimal" autocomplete="off" placeholder="mm" value="${esc(f.pliche[s]?.[n] || '')}" aria-label="${INFO[s][0]}, ${n + 1}ª misura in millimetri"/></label>`).join('')}</div>
    <p class="ms-avviso" data-avviso="${s}" hidden></p>
  </section>`;

const plicoHtml = () => `
  <section class="ms-card">
    <div class="field"><span class="field-lbl">Sesso</span>
      <div class="segmented" role="group" aria-label="Sesso"><button type="button" data-sesso="M">Uomo</button><button type="button" data-sesso="F">Donna</button></div></div>
    <div class="grid-2">${campo('eta', 'Età (anni)')}${campo('peso', 'Peso (kg)')}</div>
  </section>
  <details class="ms-card ms-guida"><summary>Come usare il plicometro</summary>
    <ol>
      <li>Misura sempre il lato destro del corpo, in piedi e con i muscoli rilassati.</li>
      <li>Solleva la pelle e il grasso con pollice e indice, senza prendere il muscolo.</li>
      <li>Appoggia il plicometro a 1 cm dalle dita, perpendicolare alla plica e a metà della sua altezza.</li>
      <li>Continua a tenere la plica e leggi il valore dopo 1 o 2 secondi.</li>
      <li>Fai un giro completo delle sette pliche, poi ripetilo altre due volte. Così la pelle ha il tempo di tornare com'era.</li>
      <li>Se le tre misure di una plica differiscono di oltre ${TOLLERANZA} mm, ripetile.</li>
    </ol></details>
  ${SITI.map(plicaHtml).join('')}
  <section class="ms-card" id="ms-ris"></section>
  <details class="ms-card ms-guida"><summary>Come si calcola</summary>
    <p>S è la somma delle sette medie, in millimetri. DC è la densità corporea, in g/cm³.</p>
    <p><b>Uomo</b><br>DC = 1,112 − 0,00043499 × S + 0,00000055 × S² − 0,00028826 × età</p>
    <p><b>Donna</b><br>DC = 1,097 − 0,00046971 × S + 0,00000056 × S² − 0,00012828 × età</p>
    <p><b>Grasso corporeo</b> (Siri)<br>% = 495 ÷ DC − 450</p>
    <p>Fonti: <a href="https://doi.org/10.1079/bjn19780152" target="_blank" rel="noopener">Jackson e Pollock, 1978</a> per gli uomini, <a href="https://pubmed.ncbi.nlm.nih.gov/7402053/" target="_blank" rel="noopener">Jackson, Pollock e Ward, 1980</a> per le donne.</p></details>`;

function render() {
  root.innerHTML = `
    <div class="segmented" role="group" aria-label="Misura"><button type="button" data-vista="bmi" aria-pressed="${vista === 'bmi'}">BMI</button><button type="button" data-vista="plico" aria-pressed="${vista === 'plico'}">Plicometria</button></div>
    ${vista === 'bmi' ? bmiHtml() : plicoHtml()}
    <div id="ms-storico"></div>`;
  aggiorna();
  storico();
}

const azioni = `<div class="ms-az"><button type="button" class="btn accent" data-salva>Salva sul mio profilo</button><button type="button" class="btn" data-azzera>Azzera</button></div>
  <p class="note">Se è solo una prova, non salvare: il profilo resta com'è.</p>`;

/** Ridisegna solo i risultati (i campi restano come sono, il cursore non si sposta). */
function aggiorna() {
  if (vista === 'bmi') {
    const b = calcBmi(num(f.peso), num(f.altezza));
    const pos = Math.max(0, Math.min(100, (b - 15) / 20 * 100));      // la barra va da 15 a 35
    $('#ms-ris').innerHTML = b ? `
      <div class="ms-num"><b>${it(b)}</b><span>${fasciaBmi(b)}</span></div>
      <div class="ms-barra" aria-hidden="true"><i></i><i></i><i></i><i></i><em style="left:${pos}%"></em></div>
      <div class="ms-tacche" aria-hidden="true"><span style="left:17.5%">18,5</span><span style="left:50%">25</span><span style="left:75%">30</span></div>
      <p class="note">BMI = peso ÷ altezza in metri al quadrato. Fasce dell'OMS per gli adulti.</p>${azioni}` : '<p class="empty-line">Scrivi peso e altezza.</p>';
    return;
  }
  root.querySelectorAll('[data-sesso]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sesso === f.sesso)));
  const v = valori();
  let fatte = 0;
  for (const s of SITI) {
    const m = mediaPlica(v[s]), scarto = m ? Math.max(...v[s]) - Math.min(...v[s]) : 0;
    if (m) fatte++;
    $(`[data-come="${s}"]`).textContent = INFO[s][1](f.sesso);
    $(`[data-media="${s}"]`).textContent = m ? `media ${it(m)} mm` : '';
    const a = $(`[data-avviso="${s}"]`);
    a.hidden = !(scarto > TOLLERANZA);
    a.textContent = a.hidden ? '' : `Le tre misure differiscono di ${it(scarto)} mm: ripetile.`;
  }
  const eta = num(f.eta), r = calcPlico(v, f.sesso, eta), peso = num(f.peso);
  const [da, al] = FASCIA_ETA[f.sesso];
  $('#ms-ris').innerHTML = r ? `
    <div class="ms-num"><b>${it(r.grasso)}%</b><span>grasso corporeo</span></div>
    <dl class="ms-dl"><div><dt>Somma delle medie</dt><dd>${it(r.somma)} mm</dd></div><div><dt>Densità corporea (DC)</dt><dd>${it(r.dc, 4)} g/cm³</dd></div>
      ${peso ? `<div><dt>Massa grassa</dt><dd>${it(peso * r.grasso / 100)} kg</dd></div><div><dt>Massa magra</dt><dd>${it(peso * (1 - r.grasso / 100))} kg</dd></div>` : ''}</dl>
    ${eta < da || eta > al ? `<p class="ms-avviso">La formula ${f.sesso === 'F' ? 'per le donne' : 'per gli uomini'} è stata verificata tra ${da} e ${al} anni: fuori da questa fascia il risultato è meno affidabile.</p>` : ''}${azioni}`
    : `<p class="empty-line">${fatte < SITI.length ? `Pliche complete: ${fatte} su ${SITI.length}.` : 'Scrivi l\'età per vedere il risultato.'}</p>
      ${iniziata() ? '<button type="button" class="text-btn" data-azzera>Azzera le misure</button>' : ''}`;
}

const valore = m => (m.tipo === 'bmi' ? it(m.bmi) : `${it(m.grasso)}%`);
function storico() {
  const el = $('#ms-storico');
  if (!el) return;
  const righe = dati.misure.filter(m => m.tipo === vista).sort((a, b) => b.ts - a.ts);
  if (!righe.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="cap">Misure salvate</div>
    ${righe.map(m => `<details class="ms-card ms-riga"><summary><span>${giorno(m.data)}</span><b>${valore(m)}</b></summary>
      <dl class="ms-dl">${m.tipo === 'bmi'
        ? `<div><dt>Peso</dt><dd>${it(m.peso)} kg</dd></div><div><dt>Altezza</dt><dd>${m.altezza} cm</dd></div><div><dt>Fascia</dt><dd>${fasciaBmi(m.bmi)}</dd></div>`
        : `${SITI.map(s => `<div><dt>${INFO[s][0]}</dt><dd>${it(mediaPlica(m.pliche[s]))} mm</dd></div>`).join('')}<div><dt>Somma delle medie</dt><dd>${it(m.somma)} mm</dd></div><div><dt>Densità corporea (DC)</dt><dd>${it(m.dc, 4)} g/cm³</dd></div>`}</dl>
      <button type="button" class="text-btn danger" data-via="${esc(m.id)}">Elimina questa misura</button></details>`).join('')}`;
}

// ─── Salvataggio ─────────────────────────────────────────────────────────
const foglio = createSheet({ title: 'Salva sul mio profilo', className: 'ms-foglio', body: '<div class="stack" id="ms-f"></div>' });
const corpo = foglio.$('#ms-f');
let pronta = null;       // la misura da salvare

/** La misura da salvare: sesso, età e altezza sono quelli del profilo, se ci sono. */
function miaMisura() {
  const base = { id: nuovoId(), tipo: vista, data: dateKey(new Date()), ts: Date.now() }, peso = num(f.peso);
  if (vista === 'bmi') {
    const altezza = num(io?.altezza) || num(f.altezza), bmi = calcBmi(peso, altezza);
    return bmi ? { ...base, peso, altezza, bmi } : null;
  }
  const sesso = io?.sesso || f.sesso, eta = anni(io) || num(f.eta), pliche = valori(), r = calcPlico(pliche, sesso, eta);
  return r ? { ...base, sesso, eta, ...(peso && { peso }), pliche, ...r } : null;
}

async function apriSalva() {
  const m = miaMisura(), prima = ultima(dati.misure, vista), peso = await pesoAttuale(), frasi = [];
  if (!m) return;
  if (vista === 'plico' && !m.peso) m.peso = peso;
  if (!m.peso) return toast('Scrivi il peso: serve per il TDEE');
  pronta = m;
  // campi cambiati per una prova: si avvisa che valgono i dati del profilo
  if (vista === 'bmi' ? m.altezza !== num(f.altezza) : m.sesso !== f.sesso || m.eta !== num(f.eta))
    frasi.push(`Calcolato con i dati del tuo profilo: ${vista === 'bmi' ? `altezza ${m.altezza} cm` : `${m.sesso === 'F' ? 'donna' : 'uomo'}, ${m.eta} anni`}.`);
  if (Math.abs(m.peso - peso) >= 0.05) frasi.push(`Il tuo peso di oggi diventa ${it(m.peso)} kg.`);
  if (vista === 'plico') {
    const t = await moduloTdee(), oggi = m.data, h0 = t.history || [];
    const h = [...h0.filter(x => x.date !== oggi), { ...h0.find(x => x.date === oggi), date: oggi, peso: m.peso }];
    const ora = calcTdee(profileOn(t, oggi)), dopo = calcTdee(profileOn({ ...t, history: conPliche(h, [m]) }, oggi));
    frasi.push(dopo ? `Il TDEE di base, senza passi e allenamento, ${ora ? `passa da ${it(ora, 0)} a` : 'diventa'} ${it(dopo, 0)} kcal: (370 + 21,6 × ${it(m.peso * (1 - m.grasso / 100))} kg di massa magra) × ${String(num(t.lavoro) || 1.2).replace('.', ',')} di attività.` : 'Per usarla nel TDEE completa il profilo.');
  }
  corpo.innerHTML = `<div class="ms-num"><b>${valore(m)}</b><span>${vista === 'bmi' ? fasciaBmi(m.bmi) : 'grasso corporeo'}</span></div>
    ${frasi.map(x => `<p class="note">${x}</p>`).join('')}
    ${prima ? `<p class="note">C'è già una misura del ${giorno(prima.data)}: ${valore(prima)}.</p>
      <button type="button" class="btn accent block" data-ok="storico">Tieni la vecchia nello storico</button>
      <button type="button" class="btn block" data-ok="sopra">Sovrascrivi la vecchia</button>`
      : '<button type="button" class="btn accent block" data-ok="storico">Salva</button>'}`;
  foglio.open();
}

/** Dopo ogni cambio alle proprie plicometrie, lo storico del TDEE si riallinea. */
const allinea = d => registraPliche(d.misure.filter(m => m.tipo === 'plico'));

async function salva(modo) {
  const m = pronta;
  try {
    if (Math.abs(m.peso - await pesoAttuale()) >= 0.05) await registraPeso(m.peso);
    const d = await cambiaCorpo(x => {
      const prima = modo === 'sopra' && ultima(x.misure, m.tipo);
      if (prima) x.misure = x.misure.filter(y => y.id !== prima.id);
      x.misure.push(m);
    });
    if (m.tipo === 'plico') await allinea(d);
    dati = d;
    foglio.close();
    storico();
    toast(`Salvato nel profilo: ${valore(m)}`);
  } catch (e) { console.error('misure', e); toast('Salvataggio non riuscito'); }
}

corpo.addEventListener('click', async e => {
  const b = e.target.closest('[data-ok]');
  if (!b) return;
  corpo.querySelectorAll('button').forEach(x => { x.disabled = true; });   // un doppio tocco non salva due volte
  await salva(b.dataset.ok);
  corpo.querySelectorAll('button').forEach(x => { x.disabled = false; });
});

// ─── Eventi della pagina ─────────────────────────────────────────────────
/** Le misure in corso restano sul dispositivo: se l'app si ricarica a metà plicometria non si perdono. */
const bozza = () => { try { if (iniziata()) localStorage.setItem(LS, JSON.stringify({ sesso: f.sesso, eta: f.eta, pliche: f.pliche })); else localStorage.removeItem(LS); } catch { /* ok */ } };

root.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.k) f[t.dataset.k] = t.value;
  else if (t.dataset.s) (f.pliche[t.dataset.s] ||= ['', '', ''])[+t.dataset.n] = t.value;
  else return;
  bozza();
  aggiorna();
});
root.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.vista) { vista = b.dataset.vista; return render(); }
  if (b.dataset.sesso) { f.sesso = b.dataset.sesso; bozza(); return aggiorna(); }
  if ('salva' in b.dataset) return apriSalva();
  if ('azzera' in b.dataset) {
    if (vista === 'plico') { if (!confirm('Cancellare le misure scritte?')) return; f.pliche = {}; bozza(); } else { f.peso = ''; f.altezza = ''; }
    render();
    return scrollTo({ top: 0 });
  }
  if (b.dataset.via) {
    const m = dati.misure.find(x => x.id === b.dataset.via);
    if (!m || !confirm(`Eliminare la misura del ${giorno(m.data)}?`)) return;
    try {
      dati = await cambiaCorpo(d => { d.misure = d.misure.filter(x => x.id !== m.id); });
      if (m.tipo === 'plico') await allinea(dati);
      storico();
    } catch (err) { console.error('misure', err); toast('Eliminazione non riuscita'); }
  }
});

render();
/** Dopo l'accesso: campi precompilati con il proprio profilo, misure salvate in ascolto. */
export async function start() {
  subscribeCorpo(d => { dati = d; storico(); });
  let b = null;
  try { b = JSON.parse(localStorage.getItem(LS)); } catch { /* ok */ }
  const [p, peso] = await Promise.all([loadProfilo(), pesoAttuale()]);
  io = p;
  const virgola = n => (n ? String(n).replace('.', ',') : '');
  f = { sesso: b?.sesso || p?.sesso || 'M', eta: b?.eta || f.eta || String(anni(p) || ''), peso: f.peso || virgola(peso), altezza: f.altezza || virgola(num(p?.altezza)), pliche: iniziata() ? f.pliche : b?.pliche || {} };
  render();
}
