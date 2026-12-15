/**
 * skincare.js — Personal brand → Skin care: routine create dall'utente (nome, descrizione, frequenza, ora),
 * con flag per l'avviso via mail e collegamento a Todoist (task ricorrente con la stessa frequenza).
 * Dati: users/{uid}/direction/skincare → { routine: [ … ] }. Token Todoist: direction/todoist e in locale, mai nel repo.
 */
import { escapeHtml as esc } from '../../core/dom.js';
import { db, auth } from '../../core/db.js';
import { doc, getDoc, setDoc, onSnapshot } from '../../core/firestore.js';
import { icon } from '../../ui/icons.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { armed } from '../comune.js';

const $ = id => document.getElementById(id);
const DAYS = [['mon', 'Lun'], ['tue', 'Mar'], ['wed', 'Mer'], ['thu', 'Gio'], ['fri', 'Ven'], ['sat', 'Sab'], ['sun', 'Dom']];
const FREQ = [['giorno', 'Ogni giorno'], ['ngiorni', 'Ogni tot giorni'], ['settimana', 'In certi giorni della settimana'], ['mese', 'Ogni mese']];
const LS_TOKEN = 'zen_todoist_token';

let routine = [], unsub = null;
const ref = () => doc(db, 'users', auth.currentUser.uid, 'direction', 'skincare');
const tokenRef = () => doc(db, 'users', auth.currentUser.uid, 'direction', 'todoist');
const mailRef = () => doc(db, 'users', auth.currentUser.uid, 'direction', 'mail_gmail');
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
let mailUser = '';
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ─── Frequenza ──────────────────────────────────────────────────────────────
/** Frequenza leggibile: "Ogni giorno · 22:30", "Ogni 3 giorni", "Lun, Gio · 07:00", "Ogni mese". */
export function freqLabel(f = {}) {
  const ora = f.ora ? ` · ${f.ora}` : '';
  if (f.tipo === 'ngiorni') return `Ogni ${f.ogni || 2} giorni${ora}`;
  if (f.tipo === 'settimana') return (DAYS.filter(([k]) => (f.giorni || []).includes(k)).map(([, l]) => l).join(', ') || 'Ogni settimana') + ora;
  if (f.tipo === 'mese') return `Ogni mese${ora}`;
  return `Ogni giorno${ora}`;
}
/** La stessa frequenza nella lingua di Todoist (inglese, la più affidabile): "every day at 22:30", "every mon, thu". */
export function todoistDue(f = {}) {
  const at = f.ora ? ` at ${f.ora}` : '';
  if (f.tipo === 'ngiorni') return `every ${Math.max(2, +f.ogni || 2)} days${at}`;
  if (f.tipo === 'settimana' && (f.giorni || []).length) return `every ${DAYS.filter(([k]) => f.giorni.includes(k)).map(([k]) => k).join(', ')}${at}`;
  if (f.tipo === 'settimana') return `every week${at}`;
  if (f.tipo === 'mese') return `every month${at}`;
  return `every day${at}`;
}

// ─── Todoist ────────────────────────────────────────────────────────────────
let token = '';
try { token = localStorage.getItem(LS_TOKEN) || ''; } catch { /* ok */ }
async function loadToken() {
  try { const t = (await getDoc(tokenRef())).data()?.token; if (t) { token = t; localStorage.setItem(LS_TOKEN, t); } } catch { /* resta quello locale */ }
}
async function saveToken(t) {
  token = t.trim();
  try { token ? localStorage.setItem(LS_TOKEN, token) : localStorage.removeItem(LS_TOKEN); } catch { /* ok */ }
  await setDoc(tokenRef(), { token, updatedAt: Date.now() });
}
/** Crea in Todoist la task ricorrente della routine; restituisce { id, url }. */
async function createTodoistTask(r) {
  const res = await fetch('https://api.todoist.com/api/v1/tasks', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: r.nome, description: r.descrizione || '', due_string: todoistDue(r.freq), due_lang: 'en' }),
  });
  if (res.status === 401 || res.status === 403) throw new Error('Token Todoist non valido');
  if (!res.ok) throw new Error('Todoist non risponde (' + res.status + ')');
  const t = await res.json();
  return { id: t.id, url: `https://app.todoist.com/app/task/${t.id}` };
}
/** Aggiorna nome, descrizione e frequenza della task già collegata. */
async function updateTodoistTask(r) {
  const res = await fetch(`https://api.todoist.com/api/v1/tasks/${encodeURIComponent(r.todoist.id)}`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: r.nome, description: r.descrizione || '', due_string: todoistDue(r.freq), due_lang: 'en' }),
  });
  if (!res.ok) throw new Error('Todoist non risponde (' + res.status + ')');
}

// ─── Dati ───────────────────────────────────────────────────────────────────
async function save(list) {
  routine = list; render();
  await setDoc(ref(), { routine: list, updatedAt: Date.now() });
}

// ─── Vista ──────────────────────────────────────────────────────────────────
export function render() {
  const root = $('tab-skincare'); if (!root) return;
  root.innerHTML = `
    ${routine.length ? `<div class="sc-list">${routine.map(r => `
      <button type="button" class="sc-card" data-r="${esc(r.id)}">
        <span class="sc-nm">${esc(r.nome)}</span>
        ${r.descrizione ? `<span class="sc-ds">${esc(r.descrizione)}</span>` : ''}
        <span class="sc-tags"><span class="pill">${esc(freqLabel(r.freq))}</span>${r.mail ? `<span class="pill">Mail</span>` : ''}${r.todoist?.id ? `<span class="pill">Todoist</span>` : ''}</span>
      </button>`).join('')}</div>`
      : `<div class="emptyx">Nessuna routine ancora.<br/>Creane una: pre nanna, post nanna, pulizia viso…</div>`}
    <button type="button" class="pbtn block" id="sc-new">${icon('plus', 'sm')} Nuova routine</button>`;
}

// ─── Modulo routine ─────────────────────────────────────────────────────────
const sheet = createSheet({ body: '' });
let editId = null, draft = null;
export function openEditor(id = null) {
  editId = id;
  const r = id ? routine.find(x => x.id === id) : null;
  draft = r ? structuredClone(r) : { id: newId(), nome: '', descrizione: '', freq: { tipo: 'giorno', ogni: 2, giorni: [], ora: '' }, mail: false, todoist: null, dal: todayIso() };
  sheet.setTitle(id ? 'Modifica routine' : 'Nuova routine');
  drawEditor();
  sheet.open();
}
function drawEditor() {
  const d = draft, f = d.freq;
  sheet.setBody(`<form class="stack" id="sc-form" novalidate>
    <div class="field"><label class="field-lbl" for="sc-nome">Nome</label><input class="input" id="sc-nome" value="${esc(d.nome)}" placeholder="es. Pre nanna" autocomplete="off"/></div>
    <div class="field"><label class="field-lbl" for="sc-desc">Descrizione</label><textarea id="sc-desc" rows="4" placeholder="Passaggi e prodotti">${esc(d.descrizione)}</textarea></div>
    <div class="field"><label class="field-lbl" for="sc-tipo">Ogni quanto</label><select id="sc-tipo">${FREQ.map(([k, l]) => `<option value="${k}"${f.tipo === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    ${f.tipo === 'ngiorni' ? `<div class="field"><label class="field-lbl" for="sc-ogni">Ogni quanti giorni</label><input class="input" id="sc-ogni" type="number" inputmode="numeric" min="2" max="365" value="${esc(f.ogni || 2)}"/></div>` : ''}
    ${f.tipo === 'settimana' ? `<div class="field"><span class="field-lbl">Giorni</span><div class="chips wrap" id="sc-days">${DAYS.map(([k, l]) => `<button type="button" class="chip" data-day="${k}" aria-pressed="${(f.giorni || []).includes(k)}">${l}</button>`).join('')}</div></div>` : ''}
    <div class="field"><label class="field-lbl" for="sc-ora">Ora (facoltativa)</label><input class="input" id="sc-ora" type="time" value="${esc(f.ora || '')}" style="max-width:160px"/></div>
    <label class="sc-flag"><input type="checkbox" id="sc-mail"${d.mail ? ' checked' : ''}/><span><b>Avvisami via mail</b><small>${mailUser ? `Arriva a ${esc(mailUser)} all'ora scelta (senza ora: alle 8), entro un quarto d'ora.` : 'Serve la tua casella Gmail: te la chiedo al salvataggio.'}</small></span></label>
    <label class="sc-flag"><input type="checkbox" id="sc-todo"${d.todoist?.id ? ' checked disabled' : ''}/><span><b>Crea la task in Todoist</b>
      <small>${d.todoist?.id ? `Collegata: le modifiche aggiornano la task. <a href="${esc(d.todoist.url)}" target="_blank" rel="noopener">Apri in Todoist</a>` : token ? 'Task ricorrente con la stessa frequenza.' : 'Serve il token di Todoist: te lo chiedo al salvataggio.'}</small></span></label>
    <button class="pbtn block" type="submit">Salva</button>
    ${editId ? '<div id="sc-del"></div>' : ''}</form>`);
  if (editId) sheet.$('#sc-del').append(armed('Elimina routine', async () => {
    sheet.close(); await save(routine.filter(x => x.id !== editId));
    toast(draft.todoist?.id ? 'Routine eliminata (la task in Todoist resta)' : 'Routine eliminata');
  }));
}
/** Copia nel draft i campi scritti, prima di ridisegnare il modulo. */
function readForm() {
  const v = id => sheet.$('#' + id)?.value ?? '';
  draft.nome = v('sc-nome').trim(); draft.descrizione = v('sc-desc').trim();
  draft.freq.tipo = v('sc-tipo') || 'giorno';
  if (sheet.$('#sc-ogni')) draft.freq.ogni = Math.max(2, Math.min(365, parseInt(v('sc-ogni'), 10) || 2));
  draft.freq.ora = v('sc-ora');
  draft.mail = !!sheet.$('#sc-mail')?.checked;
}
sheet.el.addEventListener('change', e => { if (e.target.id === 'sc-tipo') { readForm(); drawEditor(); } });
sheet.el.addEventListener('click', e => {
  const d = e.target.closest('[data-day]'); if (!d) return;
  const g = new Set(draft.freq.giorni || []); g.has(d.dataset.day) ? g.delete(d.dataset.day) : g.add(d.dataset.day);
  draft.freq.giorni = DAYS.map(([k]) => k).filter(k => g.has(k));
  d.setAttribute('aria-pressed', String(g.has(d.dataset.day)));
});
sheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const wantTodo = !!sheet.$('#sc-todo')?.checked && !draft.todoist?.id;
  readForm();
  if (!draft.nome) { sheet.$('#sc-nome').focus(); return; }
  if (draft.freq.tipo === 'settimana' && !draft.freq.giorni.length) { toast('Scegli almeno un giorno'); return; }
  if (draft.mail && !mailUser) { const ok = await askMail(); if (!ok) return; }
  if (wantTodo && !token) { const ok = await askToken(); if (!ok) return; }
  const r = draft, wasLinked = !!r.todoist?.id;
  sheet.close();
  const list = editId ? routine.map(x => (x.id === editId ? r : x)) : [...routine, r];
  try { await save(list); } catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); return; }
  if (wantTodo) {
    try { r.todoist = await createTodoistTask(r); await save(routine.map(x => (x.id === r.id ? r : x))); toast('Routine salvata e task creata in Todoist'); }
    catch (err) { console.error(err); toast(`Routine salvata, ma Todoist: ${err.message === 'Failed to fetch' ? 'non raggiungibile' : err.message}`); }
  } else if (wasLinked && token) {
    try { await updateTodoistTask(r); toast('Routine e task Todoist aggiornate'); }
    catch (err) { console.error(err); toast('Routine salvata, ma la task Todoist non si è aggiornata'); }
  } else toast(editId ? 'Routine aggiornata' : 'Routine creata');
});

// ─── Token Todoist ──────────────────────────────────────────────────────────
const tokSheet = createSheet({ title: 'Collega Todoist', body: '', onClose: () => { tokResolve?.(false); tokResolve = null; } });
let tokResolve = null;
export function askToken() {
  tokSheet.setBody(`<form class="stack" id="tk-form" novalidate>
    <p class="s" style="margin:0;line-height:1.5">In Todoist: Impostazioni → Integrazioni → Sviluppatore → copia il <b>token API</b> e incollalo qui. Resta nel tuo account, mai nel codice.</p>
    <div class="field"><label class="field-lbl" for="tk-in">Token API</label><input class="input" id="tk-in" value="${esc(token)}" autocomplete="off" spellcheck="false"/></div>
    <button class="pbtn block" type="submit">Salva token</button>
    ${token ? '<button class="pbtn soft block" type="button" id="tk-off">Scollega Todoist</button>' : ''}</form>`);
  tokSheet.open();
  return new Promise(res => { tokResolve = res; });
}
tokSheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const t = tokSheet.$('#tk-in').value.trim(); if (!t) return;
  await saveToken(t); tokResolve?.(true); tokResolve = null; tokSheet.close(); toast('Todoist collegato');
});
tokSheet.el.addEventListener('click', async e => {
  if (e.target.id !== 'tk-off') return;
  await saveToken(''); tokSheet.close(); toast('Todoist scollegato');
  tokResolve?.(false); tokResolve = null;
});

// ─── Casella Gmail per le mail (la usa il workflow "Mail Skin care") ─────────
const mailSheet = createSheet({ title: 'Mail delle routine', body: '', onClose: () => { mailResolve?.(false); mailResolve = null; } });
let mailResolve = null;
export function askMail() {
  mailSheet.setBody(`<form class="stack" id="ml-form" novalidate>
    <p class="s" style="margin:0;line-height:1.5">Le mail partono dalla tua casella Gmail verso te stesso. Serve una <b>password per app</b>: <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">creala qui</a> (16 lettere) e incollala sotto. Resta nel tuo account, mai nel codice.</p>
    <div class="field"><label class="field-lbl" for="ml-user">Indirizzo Gmail</label><input class="input" id="ml-user" type="email" value="${esc(mailUser)}" autocomplete="email" spellcheck="false"/></div>
    <div class="field"><label class="field-lbl" for="ml-pass">Password per app</label><input class="input" id="ml-pass" type="password" placeholder="${mailUser ? '•••• già salvata: lascia vuoto per tenerla' : 'xxxx xxxx xxxx xxxx'}" autocomplete="off"/></div>
    <button class="pbtn block" type="submit">Salva</button></form>`);
  mailSheet.open();
  return new Promise(res => { mailResolve = res; });
}
mailSheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const user = mailSheet.$('#ml-user').value.trim(), pass = mailSheet.$('#ml-pass').value.replace(/\s+/g, '');
  if (!/^[^@\s]+@[^@\s]+$/.test(user)) { mailSheet.$('#ml-user').focus(); return; }
  if (!pass && !mailUser) { mailSheet.$('#ml-pass').focus(); return; }
  try { await setDoc(mailRef(), pass ? { user, pass, updatedAt: Date.now() } : { user, updatedAt: Date.now() }, { merge: true }); }
  catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); return; }
  mailUser = user; mailResolve?.(true); mailResolve = null; mailSheet.close(); toast('Casella salvata');
});

// ─── Avvio ──────────────────────────────────────────────────────────────────
export function initSkincare() {
  $('tab-skincare').addEventListener('click', e => {
    if (e.target.closest('#sc-new')) return openEditor(null);
    const c = e.target.closest('[data-r]'); if (c) openEditor(c.dataset.r);
  });
  render();
  loadToken();
  getDoc(mailRef()).then(s => { mailUser = s.data()?.user || ''; }).catch(() => {});
  unsub?.();
  unsub = onSnapshot(ref(), s => { routine = s.data()?.routine || []; render(); }, err => console.warn('skincare', err));
}
