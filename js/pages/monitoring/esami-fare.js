/**
 * esami-fare.js — Esami da fare: la lista dell'anno, scritta da te (nessun esame precompilato).
 *
 *   users/{uid}/direction/esami_da_fare   { items: { id: { anno, nome, quando?: 'AAAA-MM', nota?, fatto?: 'AAAA-MM-GG', added } } }
 */
import { db, auth } from '../../core/db.js';
import { doc, onSnapshot, setDoc, updateDoc, deleteField } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { escapeHtml as esc } from '../../core/dom.js';
import { icon } from '../../ui/icons.js';

const MESI = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const yearNow = new Date().getFullYear();
let items = {}, anno = yearNow, ref = null;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fdate = d => { const [y, m, dd] = d.split('-'); return `${+dd}/${+m}/${y.slice(2)}`; };
const ofYear = y => Object.entries(items).map(([id, v]) => ({ id, ...v })).filter(x => x.anno === y)
  .sort((a, b) => (!!a.fatto - !!b.fatto) || (a.quando || '9999').localeCompare(b.quando || '9999') || (a.added || 0) - (b.added || 0));

export function watch(onChange) {
  ref = doc(db, 'users', auth.currentUser.uid, 'direction', 'esami_da_fare');
  return onSnapshot(ref, s => { items = s.exists() ? (s.data().items || {}) : {}; onChange?.(); }, e => console.warn('esami da fare', e));
}

export function fareHtml() {
  const L = ofYear(anno), done = L.filter(x => x.fatto).length;
  const prev = ofYear(anno - 1);
  const row = x => `<div class="ef-row${x.fatto ? ' done' : ''}">
    <button type="button" class="ef-check" data-ef-done="${x.id}" aria-pressed="${!!x.fatto}" aria-label="${x.fatto ? 'Segna da fare' : 'Segna come fatto'}: ${esc(x.nome)}">${x.fatto ? icon('check') : ''}</button>
    <span class="st-txt"><b>${esc(x.nome)}</b><span class="s">${x.fatto ? `fatto il ${fdate(x.fatto)}` : x.quando ? `entro ${MESI[+x.quando.slice(5) - 1]}` : 'quando vuoi'}${x.nota ? ` · ${esc(x.nota)}` : ''}</span></span>
    <button type="button" class="icon-btn" data-ef-ed="${x.id}" aria-label="Modifica ${esc(x.nome)}">${icon('more')}</button></div>`;
  return `<div class="gz-sec"><div class="cap">Esami da fare</div>
    <div class="ef-year"><button type="button" class="icon-btn" data-ef-y="-1" aria-label="Anno precedente">${icon('back')}</button><b>${anno}</b>
      <button type="button" class="icon-btn" data-ef-y="1" aria-label="Anno successivo" style="transform:scaleX(-1)">${icon('back')}</button></div>
    ${L.length ? `<div class="card gz-card"><div class="ef-count">${done} di ${L.length} fatti</div>${L.map(row).join('')}</div>`
      : `<div class="card flat gz-empty">Nessun esame in lista per il ${anno}.${prev.length ? `<br/><button type="button" class="text-btn" data-ef-copy style="margin-top:var(--space-2)">Riprendi la lista del ${anno - 1} (${prev.length})</button>` : ''}</div>`}
    <div class="gz-add" style="justify-content:center"><button type="button" class="pri" data-ef-add>＋ Aggiungi un esame</button></div></div>`;
}

// ─── Foglio: nuovo / modifica ────────────────────────────────────────────
const sheet = createSheet({ title: '', body: '<div id="ef-form"></div>' });
let edId = null, armed = false;
function openForm(id) {
  const x = id ? items[id] : { nome: '', quando: '', nota: '' };
  edId = id; armed = false;
  sheet.setTitle(id ? 'Esame da fare' : `Nuovo esame per il ${anno}`);
  const q = x.quando ? +x.quando.slice(5) : 0;
  sheet.$('#ef-form').innerHTML = `<div class="stack">
    <div class="field"><label class="field-lbl" for="ef-n">Esame</label><input class="input" id="ef-n" value="${esc(x.nome)}" placeholder="es. Mappatura dei nei"/></div>
    <div class="field"><label class="field-lbl" for="ef-q">Entro (facoltativo)</label><select class="input" id="ef-q"><option value="0">Quando vuoi</option>${MESI.map((m, i) => `<option value="${i + 1}"${q === i + 1 ? ' selected' : ''}>${m}</option>`).join('')}</select></div>
    <div class="field"><label class="field-lbl" for="ef-t">Nota (facoltativa)</label><input class="input" id="ef-t" value="${esc(x.nota || '')}" placeholder="es. dermatologo, a digiuno, prenotare"/></div>
    ${id && x.fatto ? `<div class="field"><label class="field-lbl" for="ef-f">Fatto il</label><input class="input" id="ef-f" type="date" value="${x.fatto}"/></div>` : ''}
    <button type="button" class="btn accent block" id="ef-save">Salva</button>
    ${id ? '<button type="button" class="btn ghost block text-danger" id="ef-del">Elimina</button>' : ''}</div>`;
  sheet.open();
  if (!id) setTimeout(() => sheet.$('#ef-n').focus(), 300);
}
sheet.el.addEventListener('click', async e => {
  if (e.target.closest('#ef-save')) {
    const nome = sheet.$('#ef-n').value.trim();
    if (!nome) return toast('Scrivi il nome dell’esame');
    const m = +sheet.$('#ef-q').value, nota = sheet.$('#ef-t').value.trim(), f = sheet.$('#ef-f')?.value;
    const y = edId ? items[edId].anno : anno;
    const o = { nome, quando: m ? `${y}-${String(m).padStart(2, '0')}` : deleteField(), nota: nota || deleteField(), ...(f ? { fatto: f } : {}) };
    const id = edId; sheet.close();
    try {
      if (id) await updateDoc(ref, Object.fromEntries(Object.entries(o).map(([k, v]) => [`items.${id}.${k}`, v])));
      else await setDoc(ref, { items: { [newId()]: { anno: y, nome, ...(m ? { quando: o.quando } : {}), ...(nota ? { nota } : {}), added: Date.now() } } }, { merge: true });
      toast('Salvato');
    } catch (err) { console.error(err); toast('Non riesco a salvare'); }
  }
  const del = e.target.closest('#ef-del');
  if (del) {
    if (!armed) { armed = true; del.textContent = 'Tocca di nuovo per eliminare'; return; }
    const id = edId; sheet.close();
    try { await updateDoc(ref, { [`items.${id}`]: deleteField() }); toast('Eliminato'); } catch { toast('Non riesco a eliminare'); }
  }
});

/** Collega i comandi del pannello (una volta). */
export function bindFare(root, redraw) {
  root.addEventListener('click', async e => {
    const y = e.target.closest('[data-ef-y]'); if (y) { anno += +y.dataset.efY; return redraw(); }
    if (e.target.closest('[data-ef-add]')) return openForm(null);
    const ed = e.target.closest('[data-ef-ed]'); if (ed) return openForm(ed.dataset.efEd);
    const dn = e.target.closest('[data-ef-done]');
    if (dn) {
      const id = dn.dataset.efDone, x = items[id];
      try { await updateDoc(ref, { [`items.${id}.fatto`]: x.fatto ? deleteField() : today() }); } catch { toast('Non riesco a salvare'); }
      return;
    }
    if (e.target.closest('[data-ef-copy]')) {
      const src = ofYear(anno - 1), add = {};
      src.forEach((x, i) => { add[newId() + i] = { anno, nome: x.nome, ...(x.quando ? { quando: `${anno}${x.quando.slice(4)}` } : {}), ...(x.nota ? { nota: x.nota } : {}), added: Date.now() + i }; });
      try { await setDoc(ref, { items: add }, { merge: true }); toast(`${src.length} esami ripresi dal ${anno - 1}`); } catch { toast('Non riesco a salvare'); }
    }
  });
}
