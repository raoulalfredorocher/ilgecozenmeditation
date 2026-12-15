/**
 * mail-sheet.js — casella Gmail da cui l'app manda le mail (routine Skin care, Resoconto Settimanale).
 * Si apre da Profilo → Mail. Dati: users/{uid}/direction/mail_gmail { user, pass, updatedAt }; la password resta nel tuo account, mai nel codice.
 */
import { escapeHtml as esc } from '../core/dom.js';
import { db, auth } from '../core/db.js';
import { doc, getDoc, setDoc } from '../core/firestore.js';
import { createSheet, toast } from './dialog.js';

const mailRef = () => doc(db, 'users', auth.currentUser.uid, 'direction', 'mail_gmail');
let mailUser = null;      // null = non ancora letto
let resolve = null;

/** Indirizzo Gmail salvato ('' se nessuno). */
export async function loadMailUser() {
  if (mailUser === null) mailUser = await getDoc(mailRef()).then(s => s.data()?.user || '').catch(() => '');
  return mailUser;
}

const sheet = createSheet({ title: 'Mail', body: '', onClose: () => { resolve?.(false); resolve = null; } });

/** Apre la scheda della casella; restituisce true se è stata salvata. */
export async function askMail() {
  const u = await loadMailUser();
  sheet.setBody(`<form class="stack" id="ml-form" novalidate>
    <p class="s" style="margin:0;line-height:1.5">L'app manda le mail (routine di Skin care, Resoconto Settimanale) dalla tua casella Gmail. Serve una <b>password per app</b>: <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">creala qui</a> (16 lettere) e incollala sotto. Resta nel tuo account, mai nel codice.</p>
    <div class="field"><label class="field-lbl" for="ml-user">Indirizzo Gmail</label><input class="input" id="ml-user" type="email" value="${esc(u)}" autocomplete="email" spellcheck="false"/></div>
    <div class="field"><label class="field-lbl" for="ml-pass">Password per app</label><input class="input" id="ml-pass" type="password" placeholder="${u ? '•••• già salvata: lascia vuoto per tenerla' : 'xxxx xxxx xxxx xxxx'}" autocomplete="off"/></div>
    <button class="pbtn block" type="submit">Salva</button></form>`);
  sheet.open();
  return new Promise(res => { resolve = res; });
}

sheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const user = sheet.$('#ml-user').value.trim(), pass = sheet.$('#ml-pass').value.replace(/\s+/g, '');
  if (!/^[^@\s]+@[^@\s]+$/.test(user)) { sheet.$('#ml-user').focus(); return; }
  if (!pass && !mailUser) { sheet.$('#ml-pass').focus(); return; }
  try { await setDoc(mailRef(), pass ? { user, pass, updatedAt: Date.now() } : { user, updatedAt: Date.now() }, { merge: true }); }
  catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); return; }
  mailUser = user; resolve?.(true); resolve = null; sheet.close(); toast('Casella salvata');
});
