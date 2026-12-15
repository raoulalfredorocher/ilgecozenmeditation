/**
 * esami-pdf.js — Storico esami: i referti (PDF o foto) al sicuro nel tuo account.
 *
 * I file NON stanno su GitHub né sul sito: sono nel database Firebase, leggibili solo da te dopo il login (regole di Firestore).
 *   users/{uid}/direction/esami_pdf              { files: { id: { year, name, size, n, added, tipo?, mime? } } }
 *   users/{uid}/direction/esamipdf_{id}_{k}      { d: pezzo del file in base64 }   (un documento Firestore arriva a 1 MB: si divide a pezzi)
 * Aprire e scaricare chiedono il PIN (vedi core/pin.js). Lo zip (più file, un anno, tutto) si crea nel telefono.
 */
import { db, auth } from '../../core/db.js';
import { doc, getDoc, setDoc, deleteDoc, updateDoc, deleteField, onSnapshot } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { escapeHtml as esc } from '../../core/dom.js';
import { icon } from '../../ui/icons.js';
import { requirePin } from '../../core/pin.js';
import { GoogleAuthProvider, reauthenticateWithPopup } from 'https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js';

const CHUNK = 700000;                        // caratteri base64 per documento (< 1 MiB)
const MAX = 9 * 1024 * 1024;                 // 9 MB per file
let files = {}, driveFolder = '';
const col = () => ['users', auth.currentUser.uid, 'direction'];
const idxRef = () => doc(db, ...col(), 'esami_pdf');
const chunkRef = (id, k) => doc(db, ...col(), `esamipdf_${id}_${k}`);
const kb = n => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const yearNow = new Date().getFullYear();
const YEARS = Array.from({ length: yearNow - 2004 }, (_, k) => yearNow - k);
const fday = t => { const d = new Date(t); return `${d.getDate()}/${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}`; };

/** Tipi di referto, con la loro icona. */
export const TIPI = {
  sangue: ['Esami del sangue', 'droplet'],
  cardiologo: ['Cardiologo', 'heart'],
  fisioterapista: ['Fisioterapista', 'dumbbell'],
  visita: ['Visita medica', 'user'],
  immagini: ['Ecografia / radiografia', 'image'],
  altro: ['Altro', 'folder'],
};
const tipoOf = f => (TIPI[f.tipo] ? f.tipo : 'altro');
const isImg = f => /^image\//.test(f.mime || '');
const ext = f => (isImg(f) ? '.' + ((f.mime.split('/')[1] || 'jpg').replace('jpeg', 'jpg')) : '.pdf');
const fileName = f => { const n = String(f.name).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'referto'; return /\.(pdf|jpe?g|png|heic|webp)$/i.test(n) ? n : n + ext(f); };

/** Anno dal nome del file (es. «Luglio 2021»); ignora i numeri lunghi come 20261007150403. */
const guessYear = name => { const m = String(name).match(/(?<!\d)(20[0-3]\d)(?!\d)/); return m ? +m[1] : yearNow; };

/** Quanti referti ci sono nell'indice già letto da watch(). */
export const count = () => Object.keys(files).length;
/** Ascolta l'indice dei referti (solo i metadati, non i pezzi dei file); restituisce la funzione per smettere. */
export function watch(onChange) {
  return onSnapshot(idxRef(), s => { files = s.exists() ? (s.data().files || {}) : {}; driveFolder = s.exists() ? (s.data().driveFolder || '') : ''; for (const id of [...sel]) if (!files[id]) sel.delete(id); onChange?.(); }, e => console.warn('referti', e));
}

// ─── Pannello "Storico esami" ────────────────────────────────────────────
let selecting = false;
const sel = new Set();
/** I referti in ordine di caricamento, dal più recente. */
const ordered = () => Object.entries(files).sort((a, b) => (b[1].added || 0) - (a[1].added || 0));

export function storicoHtml() {
  const L = ordered();
  const anni = [...new Set(L.map(([, f]) => f.year))].sort((a, b) => b - a);
  const tot = L.reduce((s, [, f]) => s + (f.size || 0), 0);
  const rows = L.map(([id, f]) => {
    const [tl, ic] = TIPI[tipoOf(f)];
    return `<div class="st-row${sel.has(id) ? ' on' : ''}" data-open="${id}" role="button" tabindex="0">
      ${selecting ? `<span class="st-check" aria-hidden="true">${sel.has(id) ? icon('check') : ''}</span>` : ''}
      <span class="st-ic t-${tipoOf(f)}">${icon(ic)}</span>
      <span class="st-txt"><b>${esc(f.name)}</b><span class="s">${esc(tl)} · ${f.year} · ${kb(f.size || 0)}${f.added ? ` · caricato il ${fday(f.added)}` : ''}</span></span>
      ${selecting ? '' : `<button type="button" class="icon-btn" data-dl="${id}" aria-label="Scarica ${esc(f.name)}">${icon('download')}</button>
      <button type="button" class="icon-btn" data-ed="${id}" aria-label="Modifica ${esc(f.name)}">${icon('more')}</button>`}</div>`;
  }).join('');
  return `<div class="gz-sec"><div class="cap">Storico esami</div>
    <div class="gz-add"><button type="button" class="pri" id="st-add">＋ Carica</button><button type="button" id="st-drive">Da Google Drive</button>${L.length ? `<button type="button" id="st-sel">${selecting ? 'Annulla selezione' : 'Seleziona'}</button>` : ''}</div>
    <input type="file" id="st-file" accept="application/pdf,.pdf,image/*" multiple hidden/>
    ${selecting ? `<div class="card gz-card st-bar"><span>${sel.size ? `${sel.size} ${sel.size === 1 ? 'selezionato' : 'selezionati'}` : 'Tocca i referti da scaricare'}</span>
      <div class="gz-add"><button type="button" id="st-selall">${sel.size === L.length ? 'Nessuno' : 'Tutti'}</button><button type="button" class="pri" id="st-zipsel"${sel.size ? '' : ' disabled'}>Scarica</button></div></div>` : ''}
    ${L.length ? `<div class="card gz-card st-list">${rows}</div>
      <div class="card gz-card st-dlbox"><div class="section-title" style="margin:0">Scarica in blocco</div>
        <div class="st-dlrow"><select class="input" id="st-year" aria-label="Anno da scaricare">${anni.map(y => `<option value="${y}">${y} (${L.filter(([, f]) => f.year === y).length})</option>`).join('')}</select><button type="button" class="btn sm" id="st-zipyear">Scarica l'anno</button></div>
        <button type="button" class="btn block" id="st-zipall">Scarica tutto lo storico (${L.length} file · ${kb(tot)})</button>
        <p class="gz-rif" style="margin:0">Più file insieme arrivano in un file zip, diviso per anno.</p></div>`
      : '<div class="card flat gz-empty">Nessun referto ancora. Carica i PDF dei tuoi esami, del cardiologo, del fisioterapista: restano nel tuo account, protetti dal login e dal PIN.</div>'}
    <p class="gz-rif" style="text-align:center">I file sono salvati solo nel tuo account (non su GitHub né sul sito). Per aprirli o scaricarli serve il PIN.</p></div>`;
}

/** Collega i comandi del pannello al contenitore della pagina (una volta). `redraw` ridisegna la pagina. */
export function bindStorico(root, redraw) {
  root.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('#st-add')) return root.querySelector('#st-file').click();
    if (t.closest('#st-drive')) return openDrive();
    if (t.closest('#st-sel')) { selecting = !selecting; sel.clear(); return redraw(); }
    if (t.closest('#st-selall')) { const all = sel.size === count(); sel.clear(); if (!all) Object.keys(files).forEach(id => sel.add(id)); return redraw(); }
    if (t.closest('#st-zipsel')) return zipDownload([...sel].filter(id => files[id]), `referti-selezionati-${stamp()}.zip`).then(ok => { if (ok) { selecting = false; sel.clear(); redraw(); } });
    if (t.closest('#st-zipyear')) { const y = +root.querySelector('#st-year').value; return zipDownload(ordered().filter(([, f]) => f.year === y).map(([id]) => id), `referti-${y}.zip`); }
    if (t.closest('#st-zipall')) return zipDownload(ordered().map(([id]) => id), `storico-clinico-${stamp()}.zip`);
    const dl = t.closest('[data-dl]'); if (dl) return downloadOne(dl.dataset.dl);
    const ed = t.closest('[data-ed]'); if (ed) return openEdit(ed.dataset.ed);
    const op = t.closest('[data-open]');
    if (op) {
      if (selecting) { const id = op.dataset.open; sel.has(id) ? sel.delete(id) : sel.add(id); return redraw(); }
      return view(op.dataset.open);
    }
  });
  root.addEventListener('keydown', e => { const op = e.target.closest?.('[data-open]'); if (op && e.target === op && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); op.click(); } });
  root.addEventListener('change', e => {
    if (e.target.id !== 'st-file') return;
    const chosen = [...e.target.files], big = chosen.filter(f => f.size > MAX);
    if (big.length) toast(`${big.length === 1 ? 'Un file supera' : big.length + ' file superano'} i 9 MB e ${big.length === 1 ? 'è stato saltato' : 'sono stati saltati'}`);
    const ok = chosen.filter(f => f.size <= MAX && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name) || /^image\//.test(f.type)));
    e.target.value = '';
    if (!ok.length) return;
    pending = ok.map(file => ({ file, label: file.name.replace(/\.(pdf|jpe?g|png|heic|webp)$/i, ''), year: guessYear(file.name), tipo: 'sangue' }));
    drawUpload(); upSheet.open();
  });
}
const stamp = () => new Date().toISOString().slice(0, 10);

// ─── Caricamento ─────────────────────────────────────────────────────────
const upSheet = createSheet({ title: 'Carica referti', body: '<div id="st-up"></div>' });
let pending = null;
const yearOpts = y => YEARS.map(v => `<option${v === y ? ' selected' : ''}>${v}</option>`).join('');
const tipoOpts = t => Object.entries(TIPI).map(([k, [l]]) => `<option value="${k}"${k === t ? ' selected' : ''}>${l}</option>`).join('');

function drawUpload() {
  const box = upSheet.$('#st-up');
  if (!pending) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="stack"><p class="zen-muted" style="margin:0">Controlla nome, anno e tipo di ogni referto (l'anno l'ho letto dal nome del file; se non c'è, ho messo quello di quest'anno).</p>
    ${pending.length > 1 ? `<div class="grid-2"><select class="input" id="up-ally" aria-label="Stesso anno per tutti"><option value="">Anno per tutti…</option>${YEARS.map(y => `<option>${y}</option>`).join('')}</select>
      <select class="input" id="up-allt" aria-label="Stesso tipo per tutti"><option value="">Tipo per tutti…</option>${tipoOpts('')}</select></div>` : ''}
    ${pending.map((p, i) => `<div class="card" style="padding:var(--space-3);display:grid;gap:8px">
      <input class="input" data-pn="${i}" value="${esc(p.label)}" aria-label="Nome"/>
      <div class="grid-2"><select class="input" data-py="${i}" aria-label="Anno">${yearOpts(p.year)}</select><select class="input" data-pt="${i}" aria-label="Tipo">${tipoOpts(p.tipo)}</select></div>
      <span class="s">${kb(p.file.size)}</span></div>`).join('')}
    <p id="up-msg" class="s" style="min-height:1.3em;margin:0"></p>
    <button type="button" class="btn accent block" id="up-go">Carica ${pending.length} file</button>
    <button type="button" class="btn ghost block" id="up-cancel">Annulla</button></div>`;
}
const toBase64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = rej; r.readAsDataURL(file); });

async function upload() {
  const btn = upSheet.$('#up-go'), msg = upSheet.$('#up-msg');
  btn.disabled = true;
  const list = pending;
  try {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      msg.textContent = `Carico ${i + 1} di ${list.length}: ${p.label}…`;
      const b64 = await toBase64(p.file), id = newId(), n = Math.ceil(b64.length / CHUNK);
      for (let k = 0; k < n; k++) await setDoc(chunkRef(id, k), { d: b64.slice(k * CHUNK, (k + 1) * CHUNK) });
      const mime = p.file.type || 'application/pdf';
      await setDoc(idxRef(), { files: { [id]: { year: p.year, name: p.label, size: p.file.size, n, added: Date.now(), tipo: p.tipo, mime, ...(p.drive ? { drive: p.drive } : {}) } } }, { merge: true });
    }
    pending = null; upSheet.close(); toast(`${list.length} ${list.length === 1 ? 'referto salvato' : 'referti salvati'}`);
  } catch (e) { console.error(e); msg.textContent = 'Errore: ' + (e.message || e); btn.disabled = false; }
}
upSheet.el.addEventListener('click', e => {
  if (e.target.closest('#up-cancel')) { pending = null; return upSheet.close(); }
  if (e.target.closest('#up-go')) return upload();
});
upSheet.el.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'up-ally' && t.value) { pending.forEach(p => { p.year = +t.value; }); return drawUpload(); }
  if (t.id === 'up-allt' && t.value) { pending.forEach(p => { p.tipo = t.value; }); return drawUpload(); }
  if (t.dataset.py != null) pending[+t.dataset.py].year = +t.value;
  if (t.dataset.pt != null) pending[+t.dataset.pt].tipo = t.value;
});
upSheet.el.addEventListener('input', e => { if (e.target.dataset.pn != null) pending[+e.target.dataset.pn].label = e.target.value.trim() || pending[+e.target.dataset.pn].label; });

// ─── Modifica ed eliminazione ────────────────────────────────────────────
const edSheet = createSheet({ title: 'Referto', body: '<div id="st-ed"></div>' });
let edId = null, armed = false;
function openEdit(id) {
  const f = files[id]; if (!f) return;
  edId = id; armed = false;
  edSheet.$('#st-ed').innerHTML = `<div class="stack">
    <div class="field"><label class="field-lbl" for="ed-n">Nome</label><input class="input" id="ed-n" value="${esc(f.name)}"/></div>
    <div class="grid-2"><div class="field"><label class="field-lbl" for="ed-y">Anno</label><select class="input" id="ed-y">${yearOpts(f.year)}</select></div>
    <div class="field"><label class="field-lbl" for="ed-t">Tipo</label><select class="input" id="ed-t">${tipoOpts(tipoOf(f))}</select></div></div>
    <button type="button" class="btn accent block" id="ed-save">Salva</button>
    <button type="button" class="btn ghost block text-danger" id="ed-del">Elimina il referto</button></div>`;
  edSheet.open();
}
edSheet.el.addEventListener('click', async e => {
  const f = files[edId]; if (!f) return;
  if (e.target.closest('#ed-save')) {
    const name = edSheet.$('#ed-n').value.trim() || f.name, year = +edSheet.$('#ed-y').value, tipo = edSheet.$('#ed-t').value;
    edSheet.close();
    try { await updateDoc(idxRef(), { [`files.${edId}.name`]: name, [`files.${edId}.year`]: year, [`files.${edId}.tipo`]: tipo }); toast('Salvato'); } catch { toast('Non riesco a salvare'); }
  }
  const del = e.target.closest('#ed-del');
  if (del) {
    if (!armed) { armed = true; del.textContent = 'Tocca di nuovo per eliminare'; return; }
    const id = edId; edSheet.close();
    try { await Promise.all(Array.from({ length: f.n }, (_, k) => deleteDoc(chunkRef(id, k)))); await updateDoc(idxRef(), { [`files.${id}`]: deleteField() }); toast('Referto eliminato'); } catch { toast('Non riesco a eliminare'); }
  }
});

// ─── Lettura, apertura, download ─────────────────────────────────────────
/** I byte del file, ricomposti dai pezzi. */
async function bytesOf(id) {
  const f = files[id];
  const parts = await Promise.all(Array.from({ length: f.n }, (_, k) => getDoc(chunkRef(id, k))));
  if (parts.some(p => !p.exists())) throw new Error(`«${f.name}» è incompleto`);
  const bin = atob(parts.map(p => p.data().d).join(''));
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  a.dataset.pinOk = '1'; a.hidden = true;                       // il PIN è già stato chiesto qui
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

async function downloadOne(id) {
  const f = files[id]; if (!f) return;
  if (!(await requirePin())) return;
  toast('Preparo il file…');
  try { save(new Blob([await bytesOf(id)], { type: f.mime || 'application/pdf' }), fileName(f)); } catch (e) { console.error(e); toast('Non riesco a scaricare: ' + (e.message || e)); }
}

async function zipDownload(ids, name) {
  if (!ids.length) { toast('Nessun referto da scaricare'); return false; }
  if (ids.length === 1) { await downloadOne(ids[0]); return true; }
  if (!(await requirePin())) return false;
  try {
    const used = new Set(), entries = [];
    for (let i = 0; i < ids.length; i++) {
      const f = files[ids[i]];
      toast(`Preparo lo zip: ${i + 1} di ${ids.length}…`);
      let n = `${f.year}/${fileName(f)}`;
      for (let k = 2; used.has(n); k++) n = `${f.year}/${fileName(f).replace(/(\.[a-z]+)$/i, ` (${k})$1`)}`;
      used.add(n);
      entries.push({ name: n, bytes: await bytesOf(ids[i]) });
    }
    save(zip(entries), name);
    toast(`Zip pronto: ${ids.length} file`);
    return true;
  } catch (e) { console.error(e); toast('Non riesco a creare lo zip: ' + (e.message || e)); return false; }
}

// Zip senza compressione (i PDF sono già compressi): formato standard, si apre ovunque.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(entries) {
  const enc = new TextEncoder(), parts = [], central = [];
  const now = new Date();
  const tm = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dt = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let off = 0;
  for (const e of entries) {
    const name = enc.encode(e.name), crc = crc32(e.bytes), size = e.bytes.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, tm, true); h.setUint16(12, dt, true); h.setUint32(14, crc, true); h.setUint32(18, size, true); h.setUint32(22, size, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, e.bytes);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, tm, true); c.setUint16(14, dt, true); c.setUint32(16, crc, true); c.setUint32(20, size, true); c.setUint32(24, size, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    central.push(c, name);
    off += 30 + name.length + size;
  }
  const cSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

// Visualizzatore: le pagine del PDF disegnate con pdf.js (caricato solo alla prima apertura), così funziona uguale su iPhone, Android e computer.
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/';
let pdfjsP = null;
function loadPdfjs() {
  return (pdfjsP ||= (async () => {
    const lib = await import(PDFJS + 'pdf.min.mjs');
    const src = await (await fetch(PDFJS + 'pdf.worker.min.mjs')).text();
    lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    return lib;
  })().catch(e => { pdfjsP = null; throw e; }));
}
let viewUrl = null, viewDoc = null;
const vwSheet = createSheet({ title: '', className: 'st-viewer', body: '<div id="st-vw"></div>', onClose: () => { viewDoc?.destroy?.(); viewDoc = null; if (viewUrl) URL.revokeObjectURL(viewUrl); viewUrl = null; } });
async function view(id) {
  const f = files[id]; if (!f) return;
  if (!(await requirePin())) return;
  const box = vwSheet.$('#st-vw');
  vwSheet.setTitle(f.name);
  box.innerHTML = `<div class="gz-add" style="justify-content:center;margin-bottom:var(--space-3)"><button type="button" data-vdl="${id}">${icon('download')} Scarica</button></div><div id="st-pages" class="st-pages"><p class="s" style="text-align:center">Apro il referto…</p></div>`;
  vwSheet.open();
  try {
    const bytes = await bytesOf(id), pages = box.querySelector('#st-pages');
    if (isImg(f)) {
      viewUrl = URL.createObjectURL(new Blob([bytes], { type: f.mime }));
      pages.innerHTML = `<img src="${viewUrl}" alt="${esc(f.name)}"/>`;
      return;
    }
    const lib = await loadPdfjs();
    viewDoc = await lib.getDocument({ data: bytes }).promise;
    pages.innerHTML = '';
    const w = Math.min(pages.clientWidth || 340, 900), dpr = Math.min(window.devicePixelRatio || 1, 3);
    for (let p = 1; p <= viewDoc.numPages; p++) {
      if (!viewDoc) return;                                       // chiuso nel frattempo
      const page = await viewDoc.getPage(p);
      const vp0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: (w / vp0.width) * dpr });
      const cv = document.createElement('canvas');
      cv.width = vp.width; cv.height = vp.height; cv.style.width = '100%';
      cv.setAttribute('aria-label', `Pagina ${p} di ${viewDoc.numPages}`);
      pages.append(cv);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }
  } catch (e) {
    console.error(e);
    box.querySelector('#st-pages').innerHTML = `<p class="s" style="text-align:center">Non riesco a mostrarlo qui (${esc(e.message || String(e))}). Puoi scaricarlo.</p>`;
  }
}
vwSheet.el.addEventListener('click', e => {
  const b = e.target.closest('[data-vdl]'); if (!b) return;
  const f = files[b.dataset.vdl]; if (!f) return;
  // Il PIN è appena stato dato per aprirlo: si scarica subito.
  bytesOf(b.dataset.vdl).then(bytes => save(new Blob([bytes], { type: f.mime || 'application/pdf' }), fileName(f))).catch(err => toast('Non riesco a scaricare: ' + (err.message || err)));
});

// ─── Importa da Google Drive ─────────────────────────────────────────────
// Chiede a Google il permesso di sola lettura su Drive (una finestra di Google), legge la cartella indicata e le sue sottocartelle,
// poi mostra i file nella stessa schermata del caricamento normale. I file già importati (stesso id di Drive) vengono saltati.
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const drSheet = createSheet({ title: 'Importa da Google Drive', body: '<div id="st-dr"></div>' });
function openDrive() {
  drSheet.$('#st-dr').innerHTML = `<div class="stack">
    <p class="zen-muted" style="margin:0">Incolla il link della cartella di Drive con i referti. Prendo tutti i PDF e le foto, anche nelle sottocartelle (se una sottocartella si chiama come un anno, uso quell'anno).</p>
    <input class="input" id="dr-url" value="${esc(driveFolder ? 'https://drive.google.com/drive/folders/' + driveFolder : '')}" placeholder="https://drive.google.com/drive/folders/…" autocomplete="off"/>
    <p id="dr-msg" class="s" style="min-height:1.3em;margin:0"></p>
    <button type="button" class="btn accent block" id="dr-go">Collega Google e cerca i file</button>
    <p class="s" style="margin:0">Google ti chiederà di consentire la sola lettura di Drive. I file finiscono nel tuo account dell'app, come quelli caricati a mano.</p></div>`;
  drSheet.open();
}
async function driveList(token, folder, year, path, out) {
  let page = '';
  do {
    const q = encodeURIComponent(`'${folder}' in parents and trashed = false`);
    const r = await fetch(`${DRIVE}?q=${q}&fields=nextPageToken,files(id,name,mimeType,size,createdTime)&pageSize=200${page ? '&pageToken=' + page : ''}`, { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error(`Drive ${r.status}: ${(await r.json().catch(() => ({})))?.error?.message || ''}`);
    const j = await r.json();
    for (const f of j.files || []) {
      if (f.mimeType === 'application/vnd.google-apps.folder') { await driveList(token, f.id, /^(19|20)\d\d$/.test(f.name.trim()) ? +f.name.trim() : year, [...path, f.name], out); continue; }
      if (f.mimeType !== 'application/pdf' && !/^image\//.test(f.mimeType)) continue;
      out.push({ ...f, year: year || guessYear(f.name) || +String(f.createdTime).slice(0, 4), path });
    }
    page = j.nextPageToken || '';
  } while (page);
  return out;
}
/** Nome leggibile: i file "Documento_sanitario_<codice fiscale>_<data>" diventano "Esami del sangue <anno>". */
const niceName = (f, n) => (/^Documento_sanitario_/i.test(f.name) ? `Esami del sangue ${f.year}${n > 1 ? ` (${n})` : ''}` : f.name.replace(/\.(pdf|jpe?g|png|heic|webp)$/i, ''));
const guessTipo = (f) => { const t = (f.name + ' ' + f.path.join(' ')).toLowerCase(); return /cardio/.test(t) ? 'cardiologo' : /fisio/.test(t) ? 'fisioterapista' : /gastro|visita|endocrin|dermat/.test(t) ? 'visita' : /eco|rx|radio|risonanza|tac/.test(t) ? 'immagini' : /screenshot|^img/.test(f.name.toLowerCase()) ? 'altro' : 'sangue'; };
drSheet.el.addEventListener('click', async e => {
  if (!e.target.closest('#dr-go')) return;
  const msg = t => { drSheet.$('#dr-msg').textContent = t; };
  const m = drSheet.$('#dr-url').value.match(/folders\/([\w-]{10,})|[?&]id=([\w-]{10,})|^([\w-]{20,})$/);
  const folder = m && (m[1] || m[2] || m[3]);
  if (!folder) return msg('Incolla il link di una cartella di Drive.');
  let token;
  try {
    const prov = new GoogleAuthProvider(); prov.addScope('https://www.googleapis.com/auth/drive.readonly');
    prov.setCustomParameters({ login_hint: auth.currentUser.email || '' });
    token = GoogleAuthProvider.credentialFromResult(await reauthenticateWithPopup(auth.currentUser, prov))?.accessToken;
  } catch (err) { console.error(err); return msg('Google non ha dato il permesso: ' + (err.code || err.message)); }
  if (!token) return msg('Google non ha restituito il permesso di lettura.');
  try {
    msg('Cerco i file nella cartella…');
    const have = new Set(Object.values(files).map(f => f.drive).filter(Boolean));
    const found = (await driveList(token, folder, 0, [], [])).filter(f => !have.has(f.id));
    if (!found.length) return msg('Nessun file nuovo da importare in questa cartella.');
    found.sort((a, b) => a.year - b.year || a.name.localeCompare(b.name));
    const per = {};
    const list = [];
    for (let i = 0; i < found.length; i++) {
      const f = found[i];
      msg(`Scarico da Drive ${i + 1} di ${found.length}…`);
      const r = await fetch(`${DRIVE}/${f.id}?alt=media`, { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) throw new Error(`«${f.name}»: Drive ${r.status}`);
      const blob = await r.blob();
      if (blob.size > MAX) { toast(`«${f.name}» supera i 9 MB: saltato`); continue; }
      const k = /^Documento_sanitario_/i.test(f.name) ? (per[f.year] = (per[f.year] || 0) + 1) : 1;
      list.push({ file: new File([blob], f.name, { type: f.mimeType }), label: niceName(f, k), year: f.year, tipo: guessTipo(f), drive: f.id });
    }
    // Numera solo dove serve: se in un anno c'è un solo "Esami del sangue", niente (1).
    list.forEach(p => { if (/ \(1\)$/.test(p.label) && per[p.year] === 1) p.label = p.label.replace(/ \(1\)$/, ''); });
    await setDoc(idxRef(), { driveFolder: folder }, { merge: true });
    drSheet.close();
    pending = list; drawUpload(); setTimeout(() => upSheet.open(), 250);
  } catch (err) { console.error(err); msg('Errore: ' + (err.message || err)); }
});
