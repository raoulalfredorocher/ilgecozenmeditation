/**
 * main.js — Personal brand: Skin care (routine, in skincare.js), Guardaroba e Ispirazione.
 * Dati: users/{uid}/guardaroba, users/{uid}/ispirazione (e le vecchie azioni di igiene restano nel backup).
 */
import { escapeHtml as esc, safeUrl } from '../../core/dom.js';
import {
  subscribeGuardaroba, addGuardarobaItem, updateGuardarobaItem, deleteGuardarobaItem,
  subscribeIspirazione, addIspirazioneItem, updateIspirazioneItem, deleteIspirazioneItem,
} from '../../core/db.js';
import { waitForUser } from '../../core/auth-guard.js';
import { icon } from '../../ui/icons.js';
import { createSheet, toast, compressImage, downloadCSV } from '../../ui/dialog.js';
import { armed, debounce } from '../comune.js';
import { initSkincare, openEditor as openRoutine, askToken, askMail } from './skincare.js';

const $ = id => document.getElementById(id);
const CATS = ['Magliette', 'Polo', 'Camicie', 'Maglie Eleganti', 'Maglioni', 'Felpe', 'Giacche', 'Pantaloni', 'Pantaloncini corti', 'Scarpe', 'Accessori', 'Abbigliamento Tecnico', 'Intimo'];
const COLORS = { Bianco: '#F4F1EA', Nero: '#1F1F22', Grigio: '#9A9DA3', Blu: '#2F5F98', Verde: '#4F8A5B', Rosso: '#C8453F', Giallo: '#E4BE45', Arancione: '#E08A3C', Rosa: '#E89CB2', Viola: '#7C5BA6', Marrone: '#7A5638', Beige: '#D8C3A0', Multicolore: 'conic-gradient(#E4574E,#E8B94A,#6DB36F,#4A90C8,#A06CC4,#E4574E)' };
const STYLES = ['Minimal', 'Sportivo', 'Americano', 'Giapponese', 'Streetwear', 'Elegante', 'Casual', 'Outdoor'];
const FIT = ['Slim', 'Regular', 'Oversize', 'Loose'];
const SECTIONS = [
  ['Capelli', 'tagli e colori che mi piacciono'], ['Barba', 'forme e cura'], ['Vestiti & Accessori', 'look e dettagli da ricordare'],
  ['Tatuaggio', 'idee e simboli'], ['Igiene', 'routine, prodotti e rituali'],
];
const TINTS = ['', 'c2', 'c3', 'c4'];
const tint = i => TINTS[i % 4];
const optList = (list, sel, blank = '—') => `<option value="">${blank}</option>` + list.map(o => `<option${o === sel ? ' selected' : ''}>${esc(o)}</option>`).join('');
const stars = n => '★'.repeat(n || 0) + '☆'.repeat(5 - (n || 0));

let capi = [], insp = [], tab = 'guardaroba';


/** Foto del capo, o l'iniziale del nome se manca. */
const photoBlock = (c, cls = '') => c.foto && safeUrl(c.foto)
  ? `<img src="${esc(safeUrl(c.foto))}" alt="" loading="lazy"/>` : `<b>${esc((c.nome || '?')[0].toUpperCase())}</b>`;
const colorHex = c => (COLORS[c] && !COLORS[c].startsWith('conic')) ? COLORS[c] : null;
/** Tinta stabile (c1…c4) per la scheda di un capo, ricavata dall'id. */
const pieceTint = c => ['c1', 'c2', 'c3', 'c4'][Math.abs([...String(c._docId || c.nome)].reduce((h, ch) => h + ch.charCodeAt(0), 0)) % 4];

// ═══ Tab ═════════════════════════════════════════════════════════════════
/** Mostra una scheda (skincare, guardaroba, ispirazione) e la ridisegna. */
function showTab(t) {
  tab = t;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === t)));
  for (const k of ['skincare', 'guardaroba', 'ispirazione']) $('tab-' + k).hidden = k !== t;
  if (t === 'guardaroba') renderGuardaroba();
  if (t === 'ispirazione') renderIspirazione();
  scrollTo({ top: 0 });
}
document.querySelector('.page-tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });

/** Mosaico a 8 colonne: righe da 4, da 8, da 2 e un blocco con un capo verticale + 6 quadrati, a ripetizione. */
function mosaic(items) {
  const out = [], rest = [...items];
  const take = n => rest.splice(0, n);
  const spread = (arr, rs) => { const n = arr.length, base = Math.floor(8 / n), extra = 8 - base * n; arr.forEach((c, i) => out.push({ c, cs: base + (i < extra ? 1 : 0), rs })); };
  const cycle = ['q4', 'q8', 'q2', 'v'];
  for (let i = 0; rest.length; i++) {
    const kind = cycle[i % 4];
    if (kind === 'q4') { const g = take(4); spread(g, 2); }
    else if (kind === 'q8') { const g = take(8); spread(g, g.length >= 8 ? 1 : 2); }
    else if (kind === 'q2') { const g = take(2); spread(g, 3); }
    else if (rest.length >= 7) { const g = take(7); out.push({ c: g[0], cs: 2, rs: 4 }); g.slice(1).forEach(c => out.push({ c, cs: 2, rs: 2 })); }
    else { const g = take(Math.min(4, rest.length)); spread(g, 2); }
  }
  return out;
}

// ═══ GUARDAROBA ══════════════════════════════════════════════════════════
const F = { q: '', cat: '', color: '', style: '' };
/** Guardaroba: contatori, ricerca, filtri per categoria e colore, poi gli scaffali per categoria a mosaico. */
function renderGuardaroba() {
  const root = $('tab-guardaroba');
  const cats = new Set(capi.map(c => c.categoria).filter(Boolean));
  const fav = capi.filter(c => (c.stelle || 0) >= 4).length;
  let list = capi.filter(c => (!F.q || (c.nome || '').toLowerCase().includes(F.q) || (c.marca || '').toLowerCase().includes(F.q)) && (!F.cat || c.categoria === F.cat) && (!F.color || c.colore === F.color) && (!F.style || c.stile === F.style));
  const counts = {}; capi.forEach(c => { counts[c.categoria] = (counts[c.categoria] || 0) + 1; });
  const usedColors = [...new Set(capi.map(c => c.colore).filter(Boolean))];
  root.innerHTML = `
    <div class="bento"><div class="bn"><b>${capi.length}</b><span>capi</span></div><div class="bn"><b>${cats.size}</b><span>categorie</span></div><div class="bn"><b>${fav}</b><span>preferiti</span></div></div>
    <div class="search">${icon('search', 'sm')}<input class="input" type="search" id="g-q" value="${esc(F.q)}" placeholder="Cerca un capo o una marca" aria-label="Cerca"/></div>
    <div class="chips"><button type="button" class="chip" data-cat="" aria-pressed="${!F.cat}">Tutti</button>${CATS.filter(c => counts[c]).map(c => `<button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${F.cat === c}">${esc(c)} <small>${counts[c]}</small></button>`).join('')}</div>
    ${usedColors.length > 1 ? `<div class="chips" style="align-items:center"><button type="button" class="sw all" data-color="" aria-pressed="${!F.color}" aria-label="Tutti i colori"></button>${usedColors.map(c => `<button type="button" class="sw" data-color="${esc(c)}" style="background:${COLORS[c] || '#ccc'}" aria-pressed="${F.color === c}" aria-label="${esc(c)}"></button>`).join('')}</div>` : ''}
    ${list.length ? CATS.filter(k => list.some(c => c.categoria === k)).concat(list.some(c => !CATS.includes(c.categoria)) ? [''] : []).map(k => {
        const items = list.filter(c => (k ? c.categoria === k : !CATS.includes(c.categoria)));
        return `<section class="shelf"><div class="shelf-h"><span>${esc(k || 'Altro')}</span><small>${items.length}</small></div>
          <div class="capi">${mosaic(items).map(({ c, cs, rs }) => `<button type="button" class="cp ${pieceTint(c)}${cs === 1 ? ' xs' : ''}" style="grid-column:span ${cs};grid-row:span ${rs}" data-capo="${esc(c._docId)}" aria-label="${esc(c.nome)}"><span class="ph">${photoBlock(c)}</span><span class="nm">${esc(c.nome)}</span></button>`).join('')}</div></section>`;
      }).join('')
      : `<div class="emptyx">${capi.length ? 'Nessun capo con questi filtri.' : 'Nessun capo ancora.<br/>Tocca + per aggiungere il primo.'}</div>`}`;
}
$('tab-guardaroba').addEventListener('click', e => {
  const c = e.target.closest('[data-capo]'); if (c) return openCapoDetail(c.dataset.capo);
  const cat = e.target.closest('[data-cat]'); if (cat) { F.cat = cat.dataset.cat; return renderGuardaroba(); }
  const col = e.target.closest('[data-color]'); if (col) { F.color = col.dataset.color; return renderGuardaroba(); }
});
// la ricerca ridisegna il guardaroba solo quando si smette di scrivere (200 ms)
const redrawGuardaroba = debounce(() => {
  const typing = document.activeElement?.id === 'g-q';   // il campo viene ricreato: se ci stavi scrivendo, il cursore torna lì
  renderGuardaroba();
  const i = $('g-q'); if (!typing || !i) return; i.focus(); i.setSelectionRange(i.value.length, i.value.length);
});
$('tab-guardaroba').addEventListener('input', e => {
  if (e.target.id !== 'g-q') return;
  F.q = e.target.value.trim().toLowerCase(); redrawGuardaroba();
});

// ─ scheda del capo
const detail = createSheet({ body: '' });
/** Scheda di un capo con i dettagli, Modifica ed Elimina (a due tocchi). */
function openCapoDetail(id) {
  const c = capi.find(x => x._docId === id); if (!c) return;
  const rows = [['Marca', c.marca], ['Taglia', c.taglia], ['Vestibilità', c.vestibilita], ['Stile', c.stile], ['Anno', c.anno]].filter(([, v]) => v);
  detail.setTitle('');
  detail.setBody(`
    <div class="d-photo">${photoBlock(c)}</div>
    <h3 class="d-title">${esc(c.nome)}</h3>
    <div class="pills" style="margin:var(--space-2) 0">${c.categoria ? `<span class="pill">${esc(c.categoria)}</span>` : ''}${c.colore ? `<span class="pill c2">${esc(c.colore)}</span>` : ''}</div>
    ${c.stelle ? `<div class="stars" style="color:var(--tn4);font-size:1.2rem">${stars(c.stelle)}</div>` : ''}
    ${rows.length ? `<div class="list" style="margin-top:var(--space-3)">${rows.map(([k, v]) => `<div class="list-row"><span class="grow zen-muted">${k}</span><span>${esc(v)}</span></div>`).join('')}</div>` : ''}
    <div class="stack" style="margin-top:var(--space-4)"><button type="button" class="pbtn block" id="d-edit">Modifica</button><div id="d-del"></div></div>`);
  detail.$('#d-edit').addEventListener('click', () => { detail.close(); openCapoEditor(id); });
  detail.$('#d-del').append(armed('Elimina capo', async () => { detail.close(); await deleteGuardarobaItem(id); toast('Capo eliminato'); }));
  detail.open();
}

// ─ modulo capo
const capoSheet = createSheet({ body: '' });
let capoId = null, capoPhoto = '', capoStars = 0;
/** Modulo capo, nuovo (id = null) o esistente. */
function openCapoEditor(id) {
  capoId = id; const c = id ? capi.find(x => x._docId === id) : {};
  capoPhoto = c.foto || ''; capoStars = c.stelle || 0;
  capoSheet.setTitle(id ? 'Modifica capo' : 'Nuovo capo');
  capoSheet.setBody(`<form class="stack" id="c-form" novalidate>
    <div class="field"><label class="field-lbl" for="c-nome">Nome</label><input class="input" id="c-nome" value="${esc(c.nome || '')}" placeholder="es. Camicia Oxford bianca" autocomplete="off"/></div>
    <div class="fgrid">
      <div class="field"><label class="field-lbl" for="c-cat">Categoria</label><select id="c-cat">${optList(CATS, c.categoria)}</select></div>
      <div class="field"><label class="field-lbl" for="c-marca">Marca</label><input class="input" id="c-marca" value="${esc(c.marca || '')}" autocomplete="off"/></div>
      <div class="field"><label class="field-lbl" for="c-colore">Colore</label><select id="c-colore">${optList(Object.keys(COLORS), c.colore)}</select></div>
      <div class="field"><label class="field-lbl" for="c-stile">Stile</label><select id="c-stile">${optList(STYLES, c.stile)}</select></div>
      <div class="field"><label class="field-lbl" for="c-taglia">Taglia / numero</label><input class="input" id="c-taglia" value="${esc(c.taglia || '')}" autocomplete="off"/></div>
      <div class="field"><label class="field-lbl" for="c-fit">Vestibilità</label><select id="c-fit">${optList(FIT, c.vestibilita)}</select></div>
      <div class="field"><label class="field-lbl" for="c-anno">Anno di acquisto</label><input class="input" id="c-anno" type="number" inputmode="numeric" min="2000" max="2099" value="${esc(c.anno || '')}"/></div>
      <div class="field"><span class="field-lbl">Voto</span><div class="star-pick" id="c-stars"></div></div>
    </div>
    <div class="field"><span class="field-lbl">Foto</span>
      <div class="photo-row"><label>${icon('camera', 'sm')} Scatta<input type="file" id="c-cam" accept="image/*" capture="environment" hidden/></label><label>${icon('image', 'sm')} Galleria<input type="file" id="c-gal" accept="image/*" hidden/></label></div>
      <div class="photo-prev" id="c-prev"></div></div>
    <button class="pbtn block" type="submit">Salva</button></form>`);
  drawStarPick(); drawPrev(capoPhoto, '#c-prev', capoSheet);
  capoSheet.open();
}
function drawStarPick() { capoSheet.$('#c-stars').innerHTML = [1, 2, 3, 4, 5].map(i => `<button type="button" data-s="${i}" aria-label="${i} stelle">${i <= capoStars ? '★' : '☆'}</button>`).join(''); }
/** Anteprima della foto scelta dentro il foglio `sheet`. */
function drawPrev(src, sel, sheet) { const el = sheet.$(sel); el.innerHTML = src && safeUrl(src) ? `<img src="${esc(safeUrl(src))}" alt=""/>` : ''; el.hidden = !src; }
capoSheet.el.addEventListener('click', e => { const s = e.target.closest('[data-s]'); if (s) { capoStars = capoStars === +s.dataset.s ? 0 : +s.dataset.s; drawStarPick(); } });
capoSheet.el.addEventListener('change', async e => {
  if (!['c-cam', 'c-gal'].includes(e.target.id)) return;
  const f = e.target.files[0]; if (!f) return;
  try { capoPhoto = await compressImage(f, 900, 0.78); drawPrev(capoPhoto, '#c-prev', capoSheet); } catch { toast('Non riesco a leggere la foto'); }
  e.target.value = '';
});
capoSheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const v = id => capoSheet.$('#' + id).value.trim();
  if (!v('c-nome')) { capoSheet.$('#c-nome').focus(); return; }
  const data = { nome: v('c-nome'), categoria: v('c-cat'), marca: v('c-marca'), colore: v('c-colore'), stile: v('c-stile'), taglia: v('c-taglia'), vestibilita: v('c-fit'), anno: v('c-anno'), stelle: capoStars, foto: capoPhoto };
  capoSheet.close();
  try { capoId ? await updateGuardarobaItem(capoId, data) : await addGuardarobaItem(data); toast(capoId ? 'Capo aggiornato' : 'Capo aggiunto'); }
  catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); }
});

// ═══ ISPIRAZIONE ═════════════════════════════════════════════════════════
/** Le sezioni di ispirazione (capelli, barba, …) con le loro immagini e il pulsante +. */
function renderIspirazione() {
  $('tab-ispirazione').innerHTML = SECTIONS.map(([name, sub], si) => {
    const items = insp.filter(i => i.section === name);
    return `<section class="gz isec ${tint(si)}"><span class="big-n" aria-hidden="true">${String(items.length).padStart(2, '0')}</span>
      <h3>${esc(name)}</h3><div class="sub">${esc(sub)}</div>
      <div class="irow">${items.map(i => `<button type="button" class="itile" data-insp="${esc(i._docId)}">${i.foto && safeUrl(i.foto) ? `<img src="${esc(safeUrl(i.foto))}" alt="" loading="lazy"/>` : ''}${i.title ? `<span>${esc(i.title)}</span>` : ''}</button>`).join('')}
        <button type="button" class="iadd" data-new="${esc(name)}" aria-label="Aggiungi a ${esc(name)}">+</button></div></section>`;
  }).join('');
}
$('tab-ispirazione').addEventListener('click', e => {
  const n = e.target.closest('[data-new]'); if (n) return openInspEditor(null, n.dataset.new);
  const i = e.target.closest('[data-insp]'); if (i) openInspView(i.dataset.insp);
});

const inspView = createSheet({ body: '' });
/** Scheda di una ispirazione con foto, note, Modifica ed Elimina. */
function openInspView(id) {
  const it = insp.find(x => x._docId === id); if (!it) return;
  inspView.setTitle('');
  inspView.setBody(`<span class="pill">${esc(it.section)}</span>
    <h3 class="d-title">${esc(it.title || 'Ispirazione')}</h3>
    ${it.foto && safeUrl(it.foto) ? `<img class="insp-img" style="margin-top:var(--space-3)" src="${esc(safeUrl(it.foto))}" alt="${esc(it.title || '')}"/>` : ''}
    ${it.desc ? `<p class="serif-i" style="white-space:pre-wrap;line-height:1.6;margin-top:var(--space-3)">${esc(it.desc)}</p>` : ''}
    <div class="stack" style="margin-top:var(--space-4)"><button type="button" class="pbtn block" id="iv-edit">Modifica</button><div id="iv-del"></div></div>`);
  inspView.$('#iv-edit').addEventListener('click', () => { inspView.close(); openInspEditor(id); });
  inspView.$('#iv-del').append(armed('Elimina', async () => { inspView.close(); await deleteIspirazioneItem(id); toast('Eliminata'); }));
  inspView.open();
}
const inspSheet = createSheet({ body: '' });
let inspId = null, inspSection = '', inspPhoto = '';
/** Modulo ispirazione, nuova (nella sezione indicata) o esistente. */
function openInspEditor(id, section) {
  inspId = id; const it = id ? insp.find(x => x._docId === id) : {};
  inspSection = it.section || section; inspPhoto = it.foto || '';
  inspSheet.setTitle(id ? `Modifica · ${inspSection}` : `Nuova · ${inspSection}`);
  inspSheet.setBody(`<form class="stack" id="i-form" novalidate>
    <div class="field"><label class="field-lbl" for="i-title">Titolo</label><input class="input" id="i-title" value="${esc(it.title || '')}" placeholder="es. Taglio corto con sfumatura" autocomplete="off"/></div>
    <div class="field"><label class="field-lbl" for="i-desc">Note</label><textarea id="i-desc" rows="3" placeholder="Cosa mi piace, prodotti, indirizzi…">${esc(it.desc || '')}</textarea></div>
    <div class="field"><span class="field-lbl">Foto</span>
      <div class="photo-row"><label>${icon('camera', 'sm')} Scatta<input type="file" id="i-cam" accept="image/*" capture="environment" hidden/></label><label>${icon('image', 'sm')} Galleria<input type="file" id="i-gal" accept="image/*" hidden/></label></div>
      <div class="photo-prev" id="i-prev"></div></div>
    <button class="pbtn block" type="submit">Salva</button></form>`);
  drawPrev(inspPhoto, '#i-prev', inspSheet);
  inspSheet.open();
}
inspSheet.el.addEventListener('change', async e => {
  if (!['i-cam', 'i-gal'].includes(e.target.id)) return;
  const f = e.target.files[0]; if (!f) return;
  try { inspPhoto = await compressImage(f, 900, 0.78); drawPrev(inspPhoto, '#i-prev', inspSheet); } catch { toast('Non riesco a leggere la foto'); }
  e.target.value = '';
});
inspSheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const data = { title: inspSheet.$('#i-title').value.trim(), desc: inspSheet.$('#i-desc').value.trim(), foto: inspPhoto, section: inspSection };
  if (!data.title && !data.desc && !data.foto) return;
  inspSheet.close();
  try { inspId ? await updateIspirazioneItem(inspId, data) : await addIspirazioneItem(data); toast('Salvata'); }
  catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); }
});

// ═══ Azioni ══════════════════════════════════════════════════════════════
$('pb-add').addEventListener('click', () => {
  if (tab === 'ispirazione') return openSectionPicker();
  if (tab === 'skincare') return openRoutine(null);
  openCapoEditor(null);
});
const picker = createSheet({ title: 'A quale sezione?', body: `<div class="list">${SECTIONS.map(([n]) => `<button type="button" class="list-row" data-sec="${esc(n)}"><span class="grow">${esc(n)}</span></button>`).join('')}</div>` });
picker.el.addEventListener('click', e => { const s = e.target.closest('[data-sec]'); if (s) { picker.close(); openInspEditor(null, s.dataset.sec); } });
const openSectionPicker = () => picker.open();

const more = createSheet({ title: 'Personal brand', body: `<div class="zen-section"><div class="zen-eyebrow">Skin care</div><div class="list">
  <button type="button" class="list-row" id="x-mail">${icon('mail', 'sm')}<span class="grow">Mail delle routine<span class="xsmall zen-muted" style="display:block">casella Gmail e password per app</span></span></button>
  <button type="button" class="list-row" id="x-todo">${icon('check', 'sm')}<span class="grow">Collega Todoist<span class="xsmall zen-muted" style="display:block">token API</span></span></button></div></div>
  <div class="zen-section"><div class="zen-eyebrow">Esporta</div><div class="list">
  <button type="button" class="list-row" id="x-capi">${icon('download', 'sm')}<span class="grow">Guardaroba<span class="xsmall zen-muted" style="display:block">.csv · tutti i capi</span></span></button>
  <button type="button" class="list-row" id="x-insp">${icon('download', 'sm')}<span class="grow">Ispirazione<span class="xsmall zen-muted" style="display:block">.csv · idee e note</span></span></button></div></div>` });
$('pb-more')?.addEventListener('click', () => more.open());
more.$('#x-mail').addEventListener('click', () => { more.close(); askMail(); });
more.$('#x-todo').addEventListener('click', () => { more.close(); askToken(); });
more.$('#x-capi').addEventListener('click', () => {
  downloadCSV([['Nome', 'Categoria', 'Marca', 'Taglia', 'Vestibilità', 'Colore', 'Stile', 'Anno', 'Stelle'], ...capi.map(c => [c.nome, c.categoria, c.marca, c.taglia, c.vestibilita, c.colore, c.stile, c.anno, c.stelle])], `guardaroba_${new Date().toISOString().slice(0, 10)}.csv`);
  more.close();
});
more.$('#x-insp').addEventListener('click', () => {
  downloadCSV([['Sezione', 'Titolo', 'Note'], ...insp.map(i => [i.section, i.title, i.desc])], `ispirazione_${new Date().toISOString().slice(0, 10)}.csv`);
  more.close();
});

// ═══ Avvio ═══════════════════════════════════════════════════════════════
waitForUser().then(() => {
  initSkincare();
  renderGuardaroba();
  subscribeGuardaroba(list => { capi = list; if (tab === 'guardaroba') renderGuardaroba(); });
  subscribeIspirazione(list => { insp = list; if (tab === 'ispirazione') renderIspirazione(); });
});
