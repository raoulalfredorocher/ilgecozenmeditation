/**
 * main.js — Musica: Brani (con accordi sopra le parole, trasposizione e capo), libreria Accordi
 * (chitarra · ukulele · piano), Ascolta (video YouTube per aree con Storico; podcast e playlist in fondo) e Strumenti (metronomo, note di riferimento).
 *
 * Dati (compatibili): users/{uid}/musica_accordi  { title, author, link, // nuovi: key, capo, body, status, plays, last }
 *                     users/{uid}/musica_media    { kind:'area', title, order } · { kind:'video', area, title, link, topic, duration, n, seen, seenAt } · podcast/playlist
 */
import { escapeHtml as esc, safeUrl } from '../../core/dom.js';
import { subscribeAccordi, addAccordoDoc, updateAccordoDoc, deleteAccordoDoc, subscribeMedia, addMediaDoc, updateMediaDoc, deleteMediaDoc } from '../../core/db.js';
import { waitForUser } from '../../core/auth-guard.js';
import { icon } from '../../ui/icons.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { armed, debounce } from '../comune.js';
import { NOTES, TYPES, parseChord, isChord, transposeChord, notesOf, guitarShape, ukeShape, chordSvg, pianoSvg, rootIdx, noteName } from './chords.js';
import { REPERTORIO, searchUrl } from './repertorio.js';
import { convertPasted } from './convert.js';
import { findChords, chordsToBody, isQuotaError, hasGroq, setGroqKey } from './chords-ai.js';

const $ = id => document.getElementById(id);
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ok */ } };
const hash = s => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const tint = i => ['', 'c2', 'c3', 'c4'][i % 4];
const STATUS = [['da', 'Da imparare'], ['imparo', 'Lo sto imparando'], ['so', 'Lo so']];
const INSTR = [['chitarra', 'Chitarra'], ['ukulele', 'Ukulele'], ['piano', 'Piano']];
/** Id (11 caratteri) di un video YouTube dal link, oppure null. */
const ytId = url => { const m = String(url || '').match(/(?:youtu\.be\/|v\/|embed\/|watch\?v=|&v=)([A-Za-z0-9_-]{11})/); return m ? m[1] : null; };

let songs = [], media = [], tab = 'brani', q = '', fStatus = '';
let groupBy = lsGet('zen_mu_group', 'none');          // none | artista | genere
let instr = lsGet('zen_mu_instr', 'chitarra');
const setInstr = v => { instr = v; lsSet('zen_mu_instr', v); };

// ═══ Schede ═════════════════════════════════════════════════════════════
/** Mostra una scheda (brani, accordi, ascolta, strumenti) e la ridisegna. */
function showTab(t) {
  tab = t;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tab === t)));
  for (const k of ['brani', 'accordi', 'ascolta', 'strumenti']) $('p-' + k).hidden = k !== t;
  render(); scrollTo({ top: 0 });
}
document.querySelector('.page-tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
function render() { ({ brani: renderBrani, accordi: renderAccordi, ascolta: renderAscolta, strumenti: renderStrumenti })[tab](); }

// ═══ BRANI ══════════════════════════════════════════════════════════════
/** Testo del brano → righe. Le righe di soli accordi ("Am F C G") diventano righe di accordi. */
function parseBody(body) {
  return String(body || '').split(/\r?\n/).map(raw => {
    const line = raw.replace(/\s+$/, '');
    if (/^#/.test(line)) return { sec: line.replace(/^#+\s*/, '') };
    if (!line.trim()) return { gap: true };
    const toks = line.trim().split(/\s+/).filter(t => t !== '|' && t !== '-');
    if (toks.length && !line.includes('[') && toks.every(isChord)) return { only: toks };
    const segs = []; const re = /\[([^\]]+)\]/g; let last = 0, m;
    while ((m = re.exec(line))) { if (m.index > last || segs.length === 0 && m.index === 0) { const tx = line.slice(last, m.index); if (tx) segs.push({ ch: '', tx }); } segs.push({ ch: m[1], tx: '' }); last = re.lastIndex; }
    if (last < line.length) { if (segs.length && segs[segs.length - 1].ch && !segs[segs.length - 1].tx) segs[segs.length - 1].tx = line.slice(last); else segs.push({ ch: '', tx: line.slice(last) }); }
    // il testo che segue un accordo va con quell'accordo
    const out = []; segs.forEach(s => { if (!s.ch && out.length && out[out.length - 1].ch && !out[out.length - 1].tx) out[out.length - 1].tx = s.tx; else out.push({ ...s }); });
    return { segs: out.length ? out : [{ ch: '', tx: line }] };
  });
}
/** Accordi distinti di un brano, nell'ordine in cui compaiono. */
const chordsIn = body => { const set = []; parseBody(body).forEach(r => { (r.only || []).forEach(c => set.push(c)); (r.segs || []).forEach(s => s.ch && set.push(s.ch)); }); return [...new Set(set)]; };
/** HTML del brano trasposto di `shift` semitoni: sezioni, righe di accordi e accordi sopra le sillabe. */
function songHtml(body, shift, flats) {
  const T = c => transposeChord(c, shift, flats);
  return parseBody(body).map(r => {
    if (r.sec) return `<div class="sec">${esc(r.sec)}</div>`;
    if (r.gap) return '<div style="height:8px"></div>';
    if (r.only) return `<div class="ln only">${r.only.map(c => `<button type="button" class="ch" data-ch="${esc(T(c))}">${esc(T(c))}</button>`).join('')}</div>`;
    return `<div class="ln">${r.segs.map(s => `<span class="sg">${s.ch ? `<button type="button" class="ch" data-ch="${esc(T(s.ch))}">${esc(T(s.ch))}</button>` : '<span class="ch">&nbsp;</span>'}<span class="tx">${esc(s.tx)}</span></span>`).join('')}</div>`;
  }).join('');
}
const statusLabel = k => (STATUS.find(s => s[0] === k) || STATUS[0])[1];

/** Elenco dei brani con ricerca, filtro per stato e raggruppamento per artista o genere. */
function renderBrani() {
  const base = songs;
  const list = base.filter(s => (!fStatus || (s.status || 'da') === fStatus) && (!q || `${s.title} ${s.author} ${s.genre || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => String(a.title).localeCompare(String(b.title), 'it'));
  const cnt = k => base.filter(s => (s.status || 'da') === k).length;
  const row = s => { const ch = chordsIn(s.body).slice(0, 6); return `
      <button type="button" class="gz rw ${tint(hash(s.title))}" data-song="${esc(s._docId)}"><span class="th">${s.img && safeUrl(s.img) ? `<img src="${esc(safeUrl(s.img))}" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover;border-radius:inherit"/>` : `<b>${esc((s.title || '?')[0].toUpperCase())}</b>`}</span>
        <span class="grow"><span class="nm">${esc(s.title || 'Senza titolo')}</span><span class="gmt">${esc([groupBy === 'artista' ? '' : s.author, groupBy === 'genere' ? '' : s.genre, s.key && 'in ' + s.key, s.capo ? 'capo ' + s.capo : ''].filter(Boolean).join(' · '))}</span>
          ${ch.length ? `<span class="gpills" style="margin-top:4px">${ch.map(c => `<span class="gpill">${esc(c)}</span>`).join('')}</span>` : `<span class="s">${s.link ? 'Solo link agli accordi' : 'Accordi da trovare'}</span>`}</span>
        <span class="gpill c3" style="align-self:flex-start">${s.status === 'so' ? 'So' : s.status === 'imparo' ? 'Imparo' : 'Da fare'}</span></button>`; };
  let body;
  if (!list.length) body = `<div class="emptyx">${base.length ? 'Nessun brano con questi filtri.' : 'Il repertorio è vuoto.<br/>Tocca + per aggiungere un brano: scrivi il titolo e ti propongo artista, genere e accordi.'}</div>`;
  else if (groupBy === 'none') body = `<div class="rows">${list.map(row).join('')}</div>`;
  else {
    const groups = {};
    list.forEach(s => { const k = (groupBy === 'artista' ? s.author : s.genre) || (groupBy === 'artista' ? 'Senza artista' : 'Senza genere'); (groups[k] ||= []).push(s); });
    body = Object.entries(groups).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'it')).map(([k, l]) => `<div class="d-sec" style="margin:var(--space-3) 0 var(--space-2)">${esc(k)} <small>${l.length}</small></div><div class="rows">${l.map(row).join('')}</div>`).join('');
  }
  $('p-brani').innerHTML = `
    <section class="gz head"><div><span class="big">${base.length}</span><span class="lbl">brani nel tuo repertorio</span></div>
      <button type="button" class="pbtn soft sm" id="mu-rep">${icon('sparkles', 'sm')} Repertorio</button></section>
    <div class="search"><svg class="icon" aria-hidden="true"><use href="#i-search"/></svg><input class="input" type="search" id="mu-q" value="${esc(q)}" placeholder="Cerca un brano, un artista o un genere" autocomplete="off" aria-label="Cerca"/></div>
    <div class="gchips"><button type="button" class="gchip" data-fs="" aria-pressed="${!fStatus}">Tutti</button>${STATUS.map(([k, l]) => `<button type="button" class="gchip" data-fs="${k}" aria-pressed="${fStatus === k}">${l} <small>${cnt(k)}</small></button>`).join('')}</div>
    <div class="gchips">${[['none', 'Elenco'], ['artista', 'Per artista'], ['genere', 'Per genere']].map(([k, l]) => `<button type="button" class="gchip" data-grp="${k}" aria-pressed="${groupBy === k}">${l}</button>`).join('')}</div>
    ${body}`;
}
document.addEventListener('click', e => { const g = e.target.closest('[data-grp]'); if (g) { groupBy = g.dataset.grp; lsSet('zen_mu_group', groupBy); renderBrani(); } });
// la ricerca ridisegna l'elenco solo quando si smette di scrivere (200 ms)
const redrawBrani = debounce(() => {
  const typing = document.activeElement?.id === 'mu-q';   // il campo viene ricreato: se ci stavi scrivendo, il cursore torna lì
  renderBrani();
  const i = $('mu-q'); if (!typing || !i) return; i.focus(); i.setSelectionRange(i.value.length, i.value.length);
});
document.addEventListener('input', e => { if (e.target.id === 'mu-q') { q = e.target.value.trim().toLowerCase(); redrawBrani(); } });

// ─ lettore del brano
const view = createSheet({ body: '', onClose: () => stopScroll() });   // lo scorrimento si ferma a ogni chiusura (anche con lo swipe)
let vId = null, vShift = 0, vCapo = 0, vFlats = false, vSize = lsGet('zen_mu_size', 17), vScroll = 0, vTimer = 0, vChord = '';
/** Apre il lettore del brano (capo dal brano, bemolle se la tonalità li usa). */
function openSong(id) {
  vId = id; const s = songs.find(x => x._docId === id); if (!s) return;
  vCapo = +s.capo || 0; vShift = 0; vChord = ''; vFlats = /b$|^F$/.test(s.key || '') || (s.key || '').includes('b');
  drawSong(); view.open();
}
/** Diagramma dell'accordo per lo strumento scelto (manico o tastiera) con le sue note. */
const instrDiag = sym => {
  const c = parseChord(sym); if (!c) return '';
  const notes = notesOf(c).join(' · ');
  if (instr === 'piano') return `<div class="gz diag piano"><div><span class="dn">${esc(sym)}</span><span class="nt">${esc(notes)}</span></div>${pianoSvg(c)}</div>`;
  const sh = instr === 'ukulele' ? ukeShape(c) : guitarShape(c);
  return `<div class="gz diag">${sh ? chordSvg(sh, instr === 'ukulele' ? 4 : 6) : '<div class="serif-i" style="width:132px">Forma non disponibile: guarda il piano</div>'}<div><span class="dn">${esc(sym)}</span><span class="nt">${esc(notes)}</span>${sh?.k ? `<span class="s">Barré alla casella ${sh.k}</span>` : ''}</div></div>`;
};
/** Suggerimenti per un brano senza accordi: link salvato oppure ricerca sul web/Chordify. */
const emptyHelp = s => (s.link
  ? `<a href="${esc(safeUrl(s.link) || '#')}" target="_blank" rel="noopener">Apri gli accordi online</a>, poi usa “Modifica” → “Incolla da un sito”.`
  : `<a href="${esc(searchUrl(s.title, s.author))}" target="_blank" rel="noopener">Cercali sul web</a> o prova <a href="https://chordify.net/search/${encodeURIComponent(s.title + ' ' + (s.author || ''))}" target="_blank" rel="noopener">Chordify</a>, poi usa “Modifica” → “Incolla da un sito”.`);
/** Lettore del brano: trasposizione, capo, strumento, dimensione, scorrimento automatico e azioni. */
function drawSong() {
  const s = songs.find(x => x._docId === vId); if (!s) return view.close();
  const shift = vShift - vCapo;                               // con il capo suoni forme più basse
  const used = chordsIn(s.body).map(c => transposeChord(c, shift, vFlats));
  view.setTitle('');
  view.setBody(`
    <h3 class="d-title" style="margin-top:0">${esc(s.title)}</h3>
    <p class="serif-i" style="margin:2px 0 var(--space-3)">${esc([s.author, s.key && 'tonalità ' + (shift ? transposeChord(s.key, vShift, vFlats) : s.key), s.tempo && s.tempo + ' bpm'].filter(Boolean).join(' · '))}</p>
    <div class="ctrl"><span class="lbl">Trasponi</span><button type="button" class="mini" data-vs="-1">−</button><span class="val">${vShift > 0 ? '+' : ''}${vShift}</span><button type="button" class="mini" data-vs="1">+</button>
      <span class="lbl" style="margin-left:8px">Capo</span><button type="button" class="mini" data-vc="-1">−</button><span class="val">${vCapo || '—'}</span><button type="button" class="mini" data-vc="1">+</button></div>
    <div class="ctrl" style="margin-top:var(--space-2)">${INSTR.map(([k, l]) => `<button type="button" class="mini" data-vi="${k}" aria-pressed="${instr === k}">${l}</button>`).join('')}
      <button type="button" class="mini" data-vf aria-pressed="${vFlats}" title="Mostra i bemolle">♭</button>
      <button type="button" class="mini" data-vz="-1">A−</button><button type="button" class="mini" data-vz="1">A+</button><button type="button" class="mini" data-vscroll aria-pressed="${!!vScroll}">${vScroll ? '⏸ Scorri' : '▶ Scorri'}</button></div>
    ${used.length ? `<div class="d-sec">Accordi del brano</div><div class="chordstrip">${used.map(c => `<button type="button" class="gchip" data-ch="${esc(c)}" aria-pressed="${vChord === c}">${esc(c)}</button>`).join('')}</div>` : ''}
    <div id="v-diag" style="margin-top:var(--space-3)">${vChord ? instrDiag(vChord) : ''}</div>
    ${s.body ? `<div class="song" style="font-size:${vSize}px;margin-top:var(--space-4)">${songHtml(s.body, shift, vFlats)}</div>`
      : `<div class="emptyx">Questo brano non ha ancora gli accordi scritti.<br/>${emptyHelp(s)}</div>`}
    <div class="stack" style="display:flex;flex-direction:column;gap:var(--space-2);margin-top:var(--space-5)" id="v-acts"></div>`);
  const acts = view.$('#v-acts');
  const btn = (l, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pbtn ' + cls + ' block'; b.textContent = l; b.addEventListener('click', fn); acts.append(b); };
  btn(`Suonato oggi${s.plays ? ` · ${s.plays} volte` : ''}`, '', async () => { await updateAccordoDoc(vId, { plays: (s.plays || 0) + 1, last: new Date().toISOString().slice(0, 10), status: s.status === 'da' || !s.status ? 'imparo' : s.status }); toast('Segnato!'); });
  btn('Modifica', 'soft', () => { stopScroll(); view.close(); openEdit(vId); });
  acts.append(armed('Elimina brano', async () => { const id = vId; stopScroll(); view.close(); await deleteAccordoDoc(id); toast('Eliminato'); }));
}
const stopScroll = () => { vScroll = 0; clearInterval(vTimer); };
view.el.addEventListener('click', e => {
  const t = e.target;
  const ch = t.closest('[data-ch]'); if (ch) { vChord = vChord === ch.dataset.ch ? '' : ch.dataset.ch; view.$('#v-diag').innerHTML = vChord ? instrDiag(vChord) : ''; view.$$('.chordstrip .gchip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ch === vChord))); return; }
  const vs = t.closest('[data-vs]'); if (vs) { vShift = Math.max(-11, Math.min(11, vShift + +vs.dataset.vs)); vChord = ''; return drawSong(); }
  const vc = t.closest('[data-vc]'); if (vc) { vCapo = Math.max(0, Math.min(9, vCapo + +vc.dataset.vc)); vChord = ''; return drawSong(); }
  const vi = t.closest('[data-vi]'); if (vi) { setInstr(vi.dataset.vi); return drawSong(); }
  if (t.closest('[data-vf]')) { vFlats = !vFlats; return drawSong(); }
  const vz = t.closest('[data-vz]'); if (vz) { vSize = Math.max(13, Math.min(30, vSize + 2 * +vz.dataset.vz)); lsSet('zen_mu_size', vSize); return drawSong(); }
  if (t.closest('[data-vscroll]')) {
    if (vScroll) stopScroll(); else { vScroll = 1; vTimer = setInterval(() => { view.sheet.scrollTop += 1; }, 55); }
    t.closest('[data-vscroll]').setAttribute('aria-pressed', String(!!vScroll)); t.closest('[data-vscroll]').textContent = vScroll ? '⏸ Scorri' : '▶ Scorri';
  }
});

// ─ modulo del brano
const edit = createSheet({ body: '' });
let eId = null, eStatus = 'da';
/** Modulo del brano, nuovo (id = null, `pre` = valori iniziali) o esistente. */
function openEdit(id, pre = {}) {
  eId = id; const s = id ? songs.find(x => x._docId === id) : pre; eStatus = s.status || 'da';
  edit.setTitle(id ? 'Modifica brano' : 'Nuovo brano');
  edit.setBody(`<form class="stack" id="s-form" novalidate style="display:flex;flex-direction:column;gap:var(--space-4)">
    <div class="field"><label class="field-lbl" for="s-title">Titolo</label><input class="input" id="s-title" value="${esc(s.title || '')}" placeholder="Scrivi il titolo: ti suggerisco artista e genere" autocomplete="off"/>
      <div id="s-hits" style="margin-top:var(--space-2)"></div></div>
    <div class="fgrid"><div class="field"><label class="field-lbl" for="s-author">Artista</label><input class="input" id="s-author" value="${esc(s.author || '')}" autocomplete="off"/></div>
      <div class="field"><label class="field-lbl" for="s-genre">Genere</label><input class="input" id="s-genre" value="${esc(s.genre || '')}" list="s-genres" autocomplete="off"/><datalist id="s-genres">${[...new Set(songs.map(x => x.genre).filter(Boolean))].map(g => `<option value="${esc(g)}">`).join('')}</datalist></div></div>
    <input type="hidden" id="s-img" value="${esc(s.img || '')}"/>
    <div class="fgrid"><div class="field"><label class="field-lbl" for="s-key">Tonalità</label><select id="s-key"><option value="">—</option>${NOTES.flatMap(n => [n, n + 'm']).map(n => `<option${s.key === n ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field"><label class="field-lbl" for="s-capo">Capo</label><select id="s-capo">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<option value="${n}"${(+s.capo || 0) === n ? ' selected' : ''}>${n || 'nessuno'}</option>`).join('')}</select></div></div>
    <div class="field"><span class="field-lbl">A che punto sei</span><div class="gchips wrap" id="s-status"></div></div>
    <div class="field"><label class="field-lbl" for="s-body">Accordi</label>
      <textarea class="song-in" id="s-body" placeholder="# Strofa&#10;Am F C G&#10;[Am]parole [F]parole [C]parole" autocapitalize="off" spellcheck="false">${esc(s.body || '')}</textarea>
      <p class="s" style="line-height:1.5;margin:6px 0 0">Una riga con solo accordi: <b>Am F C G</b>. Accordi dentro il testo: <b>[Am]parole [F]parole</b>. Una riga che inizia con <b>#</b> è un titolo di sezione (Strofa, Ritornello…). Scrivi solo ciò che ti serve per suonare.</p></div>
    <button type="button" class="pbtn block" id="s-ai">${icon('sparkles', 'sm')} Trova gli accordi con l'IA</button>
    <p class="s" id="s-ai-msg" style="margin:0;line-height:1.5">Non esiste un servizio gratuito con gli accordi di ogni canzone: l'IA propone la progressione in forme semplici. È un aiuto da controllare con le orecchie.</p>
    <div id="s-groq" hidden style="display:none;flex-direction:column;gap:var(--space-2)">
      <p class="s" style="margin:0;line-height:1.5">Le richieste gratuite dell'IA di oggi sono finite. Con una chiave gratuita di <b>Groq</b> (console.groq.com → API Keys → Create) ne hai circa 1000 al giorno: incollala qui.</p>
      <div style="display:flex;gap:var(--space-2)"><input class="input" id="s-groq-key" placeholder="gsk_…" autocomplete="off" autocapitalize="off" style="flex:1"/><button type="button" class="pbtn soft sm" id="s-groq-save">Salva</button></div></div>
    <button type="button" class="pbtn soft block" id="s-paste">Incolla da un sito di accordi</button>
    <div class="field"><label class="field-lbl" for="s-link">Link agli accordi (facoltativo)</label><input class="input" id="s-link" type="url" value="${esc(s.link || '')}" placeholder="https://" autocomplete="off"/></div>
    <button class="pbtn block" type="submit">Salva</button></form>`);
  drawEdit(); edit.open();
}
function drawEdit() { edit.$('#s-status').innerHTML = STATUS.map(([k, l]) => `<button type="button" class="gchip" data-st="${k}" aria-pressed="${eStatus === k}">${l}</button>`).join(''); }
edit.el.addEventListener('click', e => {
  const b = e.target.closest('[data-st]'); if (b) { eStatus = b.dataset.st; drawEdit(); }
  if (e.target.closest('#s-paste')) { paste.$('#pa-text').value = ''; paste.open(); }
  const h = e.target.closest('[data-sh]');
  if (h) {
    const x = sHits[+h.dataset.sh];
    edit.$('#s-title').value = x.trackName.replace(/\s*[\(\[].*?[\)\]]\s*$/, '').trim();
    edit.$('#s-author').value = x.artistName; edit.$('#s-genre').value = x.primaryGenreName || ''; edit.$('#s-img').value = (x.artworkUrl100 || '').replace('100x100', '300x300');
    sHits = []; edit.$('#s-hits').innerHTML = '';
  }
  if (e.target.closest('#s-ai')) runAi();
  if (e.target.closest('#s-groq-save')) { const v = edit.$('#s-groq-key').value.trim(); if (v) setGroqKey(v).then(() => { edit.$('#s-groq').style.display = 'none'; toast('Chiave salvata: riprova'); }); }
});
// Suggerimenti del brano mentre scrivi (Apple Music: gratuito, senza registrazioni)
let sHits = [], sTimer = 0, sSeq = 0;
edit.el.addEventListener('input', e => {
  if (e.target.id !== 's-title') return;
  clearTimeout(sTimer);
  const t = e.target.value.trim();
  if (t.length < 3) { sHits = []; edit.$('#s-hits').innerHTML = ''; return; }
  sTimer = setTimeout(async () => {
    const seq = ++sSeq;
    try {
      const a = edit.$('#s-author').value.trim();
      const r = await (await fetch(`https://itunes.apple.com/search?media=music&entity=song&country=IT&limit=8&term=${encodeURIComponent((t + ' ' + a).trim())}`)).json();
      if (seq !== sSeq) return;
      const seen = new Set(); sHits = (r.results || []).filter(x => { const k = (x.trackName + '|' + x.artistName).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      edit.$('#s-hits').innerHTML = sHits.length ? `<div class="hits">${sHits.map((x, i) => `<button type="button" class="hit" data-sh="${i}"><span class="th"><img src="${esc(x.artworkUrl60 || x.artworkUrl100 || '')}" alt=""/></span><span><span class="nm">${esc(x.trackName)}</span><span class="mt">${esc([x.artistName, x.primaryGenreName, (x.releaseDate || '').slice(0, 4)].filter(Boolean).join(' · '))}</span></span></button>`).join('')}</div>` : '';
    } catch { /* si scrive a mano */ }
  }, 450);
});
/** Chiede gli accordi all'IA e li scrive nel modulo; se la quota è finita mostra il campo per la chiave Groq. */
async function runAi() {
  const t = edit.$('#s-title').value.trim(), a = edit.$('#s-author').value.trim();
  if (t.length < 2) return toast('Scrivi prima il titolo');
  const btn = edit.$('#s-ai'), msg = edit.$('#s-ai-msg'), ta = edit.$('#s-body');
  if (ta.value.trim() && !confirm('Ci sono già degli accordi scritti: li sostituisco con quelli proposti?')) return;
  btn.disabled = true; msg.textContent = 'Cerco gli accordi… (qualche secondo)';
  try {
    const r = await findChords(t, a);
    if (!r.sections.length) { msg.textContent = 'Non riconosco questo brano con sicurezza: prova con l\'artista giusto, oppure incolla gli accordi da un sito.'; return; }
    ta.value = chordsToBody(r.sections);
    if (r.key) edit.$('#s-key').value = r.key;
    edit.$('#s-capo').value = String(r.capo || 0);
    msg.textContent = `${r.from === 'cache' ? 'Già cercata: ' : 'Proposta dall\'IA'}${r.capo ? ` (capotasto ${r.capo})` : ''}: controllala con le orecchie e correggi quello che serve, poi salva.`;
  } catch (err) {
    console.error(err);
    if (isQuotaError(err) && !hasGroq()) { msg.textContent = 'Richieste gratuite finite per oggi.'; const g = edit.$('#s-groq'); g.style.display = 'flex'; g.hidden = false; }
    else msg.textContent = 'Non sono riuscito a trovarli: ' + (err.message || err);
  }
  finally { btn.disabled = false; }
}
const paste = createSheet({ title: 'Incolla da un sito', body: `<div class="stack" style="display:flex;flex-direction:column;gap:var(--space-3)">
  <p class="s" style="line-height:1.55;margin:0">Copia da un sito di accordi il brano com’è (accordi sopra le parole) e incollalo qui: lo converto in accordi trasponibili, con i diagrammi. Resta nel tuo repertorio, per tuo uso personale.</p>
  <textarea class="song-in" id="pa-text" placeholder="Am       F&#10;Parole della canzone&#10;..." spellcheck="false"></textarea>
  <button type="button" class="pbtn block" id="pa-go">Converti</button></div>` });
paste.$('#pa-go').addEventListener('click', () => {
  const out = convertPasted(paste.$('#pa-text').value); if (!out) return toast('Incolla prima il testo');
  const ta = edit.$('#s-body'); ta.value = ta.value.trim() ? ta.value.trimEnd() + '\n\n' + out : out;
  paste.close(); toast('Convertito: controlla e salva');
});
edit.el.addEventListener('submit', async e => {
  e.preventDefault();
  const v = id => edit.$('#' + id).value.trim();
  if (!v('s-title')) return toast('Serve il titolo');
  let link = v('s-link'); if (link && !/^https?:\/\//.test(link)) link = 'https://' + link;
  const data = { title: v('s-title'), author: v('s-author'), genre: v('s-genre'), img: edit.$('#s-img').value || null, key: v('s-key'), capo: +v('s-capo') || 0, status: eStatus, body: edit.$('#s-body').value.replace(/\s+$/, ''), link };
  edit.close();
  try { eId ? await updateAccordoDoc(eId, data) : await addAccordoDoc({ ...data, plays: 0 }); toast('Salvato'); } catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); }
});

// ─ repertorio consigliato
const rep = createSheet({ title: 'Repertorio consigliato', body: '' });
/** Foglio del repertorio consigliato: segna i brani già presenti, gli altri si aggiungono con un tocco. */
function drawRep() {
  const mine = new Set(songs.map(s => `${s.title}|${s.author}`.toLowerCase()));
  rep.setBody(`<p class="serif-i" style="margin:0 0 var(--space-3);line-height:1.5">Titoli del cantautorato italiano da imparare. Aggiungili al repertorio e scrivi gli accordi che trovi: da qui “Cerca” apre la ricerca sul web.</p>
    ${REPERTORIO.map((r, i) => `<details class="rep" ${i === 0 ? 'open' : ''}><summary>${esc(r.a)} <small>${r.t.length}</small></summary>
      ${r.t.map(t => `<div class="rep-row"><span>${esc(t)}</span><span class="rep-act">
        <a href="${esc(searchUrl(t, r.a))}" target="_blank" rel="noopener" aria-label="Cerca gli accordi di ${esc(t)}">Cerca</a>
        ${mine.has(`${t}|${r.a}`.toLowerCase()) ? '<em>nel repertorio</em>' : `<button type="button" data-add-rep="${esc(r.a)}|${esc(t)}">+ Aggiungi</button>`}</span></div>`).join('')}</details>`).join('')}`);
}
rep.el.addEventListener('click', async e => {
  const b = e.target.closest('[data-add-rep]'); if (!b) return;
  const [a, t] = b.dataset.addRep.split('|');
  b.disabled = true; await addAccordoDoc({ title: t, author: a, link: '', body: '', key: '', capo: 0, status: 'da', plays: 0 }); toast(`${t} aggiunto`);
});
document.head.insertAdjacentHTML('beforeend', `<style>
.rep { border-top: .5px solid var(--border); padding: var(--space-2) 0; } .rep summary { cursor: pointer; font: 500 var(--fs-lg) var(--font-serif); padding: 6px 0; } .rep summary small { color: var(--muted); font: 400 .75rem var(--font); margin-left: 4px; }
.rep-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 0; font-size: var(--fs-sm); } .rep-act { display: flex; gap: 10px; align-items: center; flex-shrink: 0; }
.rep-act a, .rep-act button { color: var(--tn1); background: none; border: 0; font: 600 .75rem var(--font); cursor: pointer; text-decoration: none; padding: 4px; } .rep-act em { color: var(--muted); font-size: .7rem; }
</style>`);

// ═══ ACCORDI ════════════════════════════════════════════════════════════
let aRoot = lsGet('zen_mu_root', 0), aType = lsGet('zen_mu_type', '');
/** Libreria accordi: radice, tipo e diagramma del solo accordo scelto. */
function renderAccordi() {
  const sym = noteName(aRoot, false) + aType;
  $('p-accordi').innerHTML = `
    <div class="segmented" role="group" aria-label="Strumento">${INSTR.map(([k, l]) => `<button type="button" data-ai="${k}" aria-pressed="${instr === k}">${l}</button>`).join('')}</div>
    <div class="notes12">${NOTES.map((n, i) => `<button type="button" data-ar="${i}" aria-pressed="${aRoot === i}">${n}</button>`).join('')}</div>
    <div class="gchips">${Object.entries(TYPES).map(([k, t]) => `<button type="button" class="gchip" data-at="${k}" aria-pressed="${aType === k}">${t.label}</button>`).join('')}</div>
    ${instrDiag(sym)}`;
}
$('p-accordi').addEventListener('click', e => {
  const t = e.target;
  const ai = t.closest('[data-ai]'); if (ai) { setInstr(ai.dataset.ai); return renderAccordi(); }
  const ar = t.closest('[data-ar]'); if (ar) { aRoot = +ar.dataset.ar; lsSet('zen_mu_root', aRoot); return renderAccordi(); }
  const at = t.closest('[data-at]'); if (at) { aType = at.dataset.at; lsSet('zen_mu_type', aType); return renderAccordi(); }
});

// ═══ ASCOLTA ════════════════════════════════════════════════════════════
// Libreria di video YouTube divisa per aree (come la pagina Studio di Notion).
//   area  → musica_media { kind:'area', title, order }
//   video → musica_media { kind:'video', area:<id dell'area>, title, link, topic, duration, n, seen, seenAt }
// Il video si apre su YouTube; "visto" si segna a mano e il video passa nello Storico.
const DEFAULT_PL = [{ title: 'Playlist Rock', sub: 'Summer Rock 26', id: '450jCqgY0RmUDztCyO1EwZ' }, { title: 'Playlist Natale', sub: 'Spotify', id: '6MnZOtcOrMg5jgwL54lInX' }];
const kindOf = m => m.kind || (ytId(m.link) ? 'video' : 'link');
let vidArea = lsGet('zen_mu_area', ''), vidQ = '';
let vidSeen = 'todo';                                   // todo | seen (Storico) | all
const areasOf = () => media.filter(m => m.kind === 'area').sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.title).localeCompare(String(b.title), 'it'));
const videosOf = () => media.filter(m => m.kind === 'video');
const areaName = id => media.find(m => m._docId === id && m.kind === 'area')?.title || 'Senza area';
const byOrder = (a, b) => (a.n ?? 1e9) - (b.n ?? 1e9) || (a.createdAt || 0) - (b.createdAt || 0);
const fmtDay = t => new Date(t).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

/** Riga di un video: miniatura, titolo, argomento · durata (o data in cui l'hai visto), ✓ visto e ⋯ modifica. */
function vidRow(v) {
  const id = ytId(v.link);
  const meta = vidSeen !== 'todo' && v.seen ? [v.topic, v.seenAt && 'visto il ' + fmtDay(v.seenAt)] : [v.topic, v.duration];
  return `<div class="vrow${v.seen ? ' seen' : ''}">
    <a class="vr-main" href="${esc(safeUrl(v.link) || '#')}" target="_blank" rel="noopener"><span class="vr-th">${id ? `<img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy"/>` : '▶'}${v.duration ? `<em>${esc(v.duration)}</em>` : ''}</span>
      <span class="vr-tx"><span class="vr-t">${esc(v.title || 'Video')}</span>${meta.filter(Boolean).length ? `<span class="vr-m">${esc(meta.filter(Boolean).join(' · '))}</span>` : ''}</span></a>
    <span class="vr-act"><button type="button" class="seenbtn" data-seen="${esc(v._docId)}" aria-pressed="${!!v.seen}" aria-label="${v.seen ? 'Rimetti tra quelli da vedere' : 'Segna come visto'}">✓</button>
      <button type="button" class="vr-more" data-vedit="${esc(v._docId)}" aria-label="Modifica">⋯</button></span></div>`;
}

/** Ascolta: filtri (da vedere / storico / tutti, area), video divisi per area; sotto podcast e playlist. */
function renderAscolta() {
  const areas = areasOf(), vids = videosOf();
  if (vidArea && !areas.some(a => a._docId === vidArea)) vidArea = '';
  const ql = vidQ.toLowerCase();
  const inView = v => vidSeen === 'all' || (vidSeen === 'seen' ? !!v.seen : !v.seen);
  const nTodo = vids.filter(v => !v.seen).length, nSeen = vids.length - nTodo;
  const shown = vids.filter(v => inView(v) && (!vidArea || v.area === vidArea) && (!ql || `${v.title} ${v.topic || ''}`.toLowerCase().includes(ql)));
  const perArea = id => vids.filter(v => inView(v) && v.area === id).length;
  let body;
  if (!areas.length && !vids.length) body = '<div class="emptyx">Crea la tua prima area (es. Allenamento, Podcast, Salute) e aggiungi i video da YouTube.</div>';
  else if (!shown.length) body = `<div class="emptyx">${vidSeen === 'seen' ? 'Nello Storico non c\'è ancora niente: segna un video con ✓ quando l\'hai visto.' : 'Nessun video con questi filtri.'}</div>`;
  else if (vidSeen === 'seen') body = `<div class="vlist">${shown.sort((a, b) => (b.seenAt || 0) - (a.seenAt || 0)).map(v => vidRow(v).replace('<span class="vr-m">', `<span class="vr-m"><b>${esc(areaName(v.area))}</b> · `)).join('')}</div>`;
  else {
    const groups = [...areas.map(a => [a._docId, a.title]), ['', 'Senza area']].filter(([id]) => !vidArea || id === vidArea)
      .map(([id, t]) => [t, shown.filter(v => (v.area || '') === id || (!id && !areas.some(a => a._docId === v.area))).sort(byOrder)]).filter(([, l]) => l.length);
    body = groups.map(([t, l]) => `<div class="va-sec"><span>${esc(t)}</span><small>${l.length}</small></div><div class="vlist">${l.map(vidRow).join('')}</div>`).join('');
  }
  const pods = media.filter(m => kindOf(m) === 'podcast'), pls = media.filter(m => kindOf(m) === 'playlist');
  $('p-ascolta').innerHTML = `
    <section class="gz head c2"><div><span class="big">${nTodo}</span><span class="lbl">video da vedere · ${areas.length} aree</span></div>
      <span style="display:flex;gap:6px"><button type="button" class="pbtn soft sm" id="mu-areas">Aree</button><button type="button" class="pbtn sm" id="mu-addvid">${icon('plus', 'sm')} Video</button></span></section>
    <div class="segmented va-seen" role="group" aria-label="Vista">${[['todo', 'Da vedere', nTodo], ['seen', 'Storico', nSeen], ['all', 'Tutti', vids.length]].map(([k, l, n]) => `<button type="button" data-vseen="${k}" aria-pressed="${vidSeen === k}">${l} <small>${n}</small></button>`).join('')}</div>
    ${areas.length ? `<div class="gchips va-areas"><button type="button" class="gchip" data-va="" aria-pressed="${!vidArea}">Tutte</button>${areas.map(a => `<button type="button" class="gchip" data-va="${esc(a._docId)}" aria-pressed="${vidArea === a._docId}">${esc(a.title)} <small>${perArea(a._docId)}</small></button>`).join('')}</div>` : ''}
    ${vids.length > 8 ? `<div class="search"><svg class="icon" aria-hidden="true"><use href="#i-search"/></svg><input class="input" type="search" id="mu-vq" value="${esc(vidQ)}" placeholder="Cerca tra i video" autocomplete="off" aria-label="Cerca tra i video"/></div>` : ''}
    ${body}
    <details class="va-more"><summary>Podcast e playlist <small>${pods.length + pls.length + DEFAULT_PL.length}</small></summary>
      ${pods.length ? `<div class="pgrid">${pods.map(p => `<button type="button" class="pod" data-pod="${esc(p._docId)}"><span class="art">${p.img && safeUrl(p.img) ? `<img src="${esc(safeUrl(p.img))}" alt="" loading="lazy"/>` : `<b>${esc((p.title || '?')[0])}</b>`}</span><span class="nm">${esc(p.title)}</span></button>`).join('')}</div>` : ''}
      <div class="rows" style="margin-top:var(--space-3)">${[...DEFAULT_PL.map(p => ({ ...p, link: `https://open.spotify.com/playlist/${p.id}` })), ...pls.map(p => ({ title: p.title, sub: p.category || 'Playlist', link: p.link }))].map((p, i) => `
        <a class="gz rw ${tint(i + 1)}" href="${esc(safeUrl(p.link) || '#')}" target="_blank" rel="noopener" style="text-decoration:none;color:inherit"><span class="th"><b>♪</b></span><span class="grow"><span class="nm">${esc(p.title)}</span><span class="gmt">${esc(p.sub || '')}</span></span><span class="gpill">Apri</span></a>`).join('')}</div>
      <div style="display:flex;gap:var(--space-2);margin-top:var(--space-3)"><button type="button" class="pbtn soft sm" id="mu-addpod">${icon('plus', 'sm')} Podcast</button><button type="button" class="pbtn soft sm" id="mu-addpl">${icon('plus', 'sm')} Playlist</button></div></details>`;
}
document.addEventListener('input', e => { if (e.target.id === 'mu-vq') { vidQ = e.target.value.trim(); renderAscolta(); const i = $('mu-vq'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } });
$('p-ascolta').addEventListener('click', e => {
  const t = e.target;
  const va = t.closest('[data-va]'); if (va) { vidArea = va.dataset.va; lsSet('zen_mu_area', vidArea); return renderAscolta(); }
  const vsn = t.closest('[data-vseen]'); if (vsn) { vidSeen = vsn.dataset.vseen; return renderAscolta(); }
  const sb = t.closest('[data-seen]'); if (sb) { const m = media.find(x => x._docId === sb.dataset.seen); if (m) { updateMediaDoc(m._docId, { seen: !m.seen, seenAt: m.seen ? null : Date.now() }); toast(m.seen ? 'Rimesso tra quelli da vedere' : 'Spostato nello Storico'); } return; }
  const ve = t.closest('[data-vedit]'); if (ve) return openVideo(ve.dataset.vedit);
  const pod = t.closest('[data-pod]'); if (pod) return openPod(pod.dataset.pod);
  if (t.closest('#mu-areas')) return openAreas();
  if (t.closest('#mu-addvid')) return openVideo(null);
  if (t.closest('#mu-addpod')) return openAddPod();
  if (t.closest('#mu-addpl')) return openPlaylist();
});

// ─ aree: aggiungi, rinomina, sposta, elimina
const areasSheet = createSheet({ title: 'Aree', body: '' });
function openAreas() { drawAreas(); areasSheet.open(); }
function drawAreas() {
  const areas = areasOf(), vids = videosOf();
  areasSheet.setBody(`<form id="ar-new" style="display:flex;gap:var(--space-2)"><input class="input" id="ar-name" placeholder="Nuova area (es. Salute)" autocomplete="off" style="flex:1"/><button class="pbtn sm" type="submit">Aggiungi</button></form>
    <div class="ar-list">${areas.map((a, i) => `<div class="ar-row" data-arid="${esc(a._docId)}">
      <input class="input" value="${esc(a.title)}" data-arname aria-label="Nome dell'area"/>
      <small>${vids.filter(v => v.area === a._docId).length} video</small>
      <button type="button" class="mini" data-arup ${i ? '' : 'disabled'} aria-label="Sposta su">↑</button><span data-ardel></span></div>`).join('') || '<p class="serif-i">Nessuna area.</p>'}</div>
    <p class="s" style="line-height:1.5;margin-top:var(--space-3)">Il nome si salva quando esci dal campo. Eliminando un'area elimini anche i suoi video.</p>`);
  areasSheet.$$('[data-ardel]').forEach(box => {
    const id = box.closest('[data-arid]').dataset.arid, n = vids.filter(v => v.area === id).length;
    box.append(armed(n ? `Elimina (${n})` : 'Elimina', async () => { for (const v of vids.filter(x => x.area === id)) await deleteMediaDoc(v._docId); await deleteMediaDoc(id); toast('Area eliminata'); }));
  });
}
areasSheet.el.addEventListener('submit', async e => {
  e.preventDefault(); const n = areasSheet.$('#ar-name').value.trim(); if (!n) return;
  if (areasOf().some(a => a.title.toLowerCase() === n.toLowerCase())) return toast('Quest\'area c\'è già');
  await addMediaDoc({ kind: 'area', title: n, order: areasOf().length }); toast(`${n} aggiunta`);
});
areasSheet.el.addEventListener('change', e => {
  const inp = e.target.closest('[data-arname]'); if (!inp) return;
  const v = inp.value.trim(), id = inp.closest('[data-arid]').dataset.arid;
  if (v) updateMediaDoc(id, { title: v }).then(() => toast('Nome salvato'));
});
areasSheet.el.addEventListener('click', async e => {
  const up = e.target.closest('[data-arup]'); if (!up) return;
  const list = areasOf(), i = list.findIndex(a => a._docId === up.closest('[data-arid]').dataset.arid); if (i < 1) return;
  [list[i - 1], list[i]] = [list[i], list[i - 1]];
  await Promise.all(list.map((a, k) => a.order === k ? null : updateMediaDoc(a._docId, { order: k })));
});

// ─ video: aggiungi (uno o più link) o modifica
const vSheet = createSheet({ body: '' });
let vEditId = null;
/** Titolo del video da YouTube (oEmbed, gratuito e senza chiave); null se non risponde. */
async function ytTitle(url) {
  for (const u of [`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, `https://noembed.com/embed?url=${encodeURIComponent(url)}`]) {
    try { const r = await fetch(u); if (r.ok) { const j = await r.json(); if (j.title) return j.title; } } catch { /* prova il prossimo */ }
  }
  return null;
}
const cleanLink = l => { const id = ytId(l); return id ? `https://www.youtube.com/watch?v=${id}` : (/^https?:\/\//.test(l) ? l : 'https://' + l); };
function openVideo(id) {
  vEditId = id; const v = id ? media.find(x => x._docId === id) : { area: vidArea };
  const areas = areasOf();
  vSheet.setTitle(id ? 'Modifica video' : 'Aggiungi video');
  vSheet.setBody(`<form id="v-form" novalidate style="display:flex;flex-direction:column;gap:var(--space-4)">
    <div class="field"><label class="field-lbl" for="v-area">Area</label><select id="v-area">${areas.map(a => `<option value="${esc(a._docId)}"${v.area === a._docId ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}<option value="__new">+ Nuova area…</option></select>
      <input class="input" id="v-newarea" placeholder="Nome della nuova area" autocomplete="off" style="margin-top:6px;${areas.length ? 'display:none' : ''}"/></div>
    <div class="field"><label class="field-lbl" for="v-link">${id ? 'Link YouTube' : 'Link YouTube (uno per riga per aggiungerne più di uno)'}</label>
      ${id ? `<input class="input" id="v-link" type="url" value="${esc(v.link || '')}" autocomplete="off"/>` : '<textarea class="input" id="v-link" rows="3" placeholder="https://www.youtube.com/watch?v=…" autocapitalize="off" spellcheck="false" style="min-height:84px"></textarea>'}</div>
    <div class="field" id="v-title-f"><label class="field-lbl" for="v-title">Titolo <small>(se lo lasci vuoto lo prendo da YouTube)</small></label><input class="input" id="v-title" value="${esc(v.title || '')}" autocomplete="off"/></div>
    <div class="fgrid"><div class="field"><label class="field-lbl" for="v-topic">Argomento</label><input class="input" id="v-topic" value="${esc(v.topic || '')}" placeholder="es. Vitamina B12" autocomplete="off"/></div>
      <div class="field"><label class="field-lbl" for="v-dur">Durata</label><input class="input" id="v-dur" value="${esc(v.duration || '')}" placeholder="es. 18 min" autocomplete="off"/></div></div>
    ${id ? `<label class="s" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="v-seen" ${v.seen ? 'checked' : ''}/> Visto (nello Storico)</label>` : ''}
    <button class="pbtn block" type="submit" id="v-save">Salva</button><div id="v-del"></div></form>`);
  if (id) vSheet.$('#v-del').append(armed('Elimina video', async () => { vSheet.close(); await deleteMediaDoc(id); toast('Eliminato'); }));
  vSheet.open();
}
vSheet.el.addEventListener('change', e => { if (e.target.id === 'v-area') vSheet.$('#v-newarea').style.display = e.target.value === '__new' ? '' : 'none'; });
vSheet.el.addEventListener('input', e => { if (e.target.id === 'v-link' && !vEditId) vSheet.$('#v-title-f').style.display = e.target.value.trim().split(/\s+/).filter(Boolean).length > 1 ? 'none' : ''; });
vSheet.el.addEventListener('submit', async e => {
  e.preventDefault();
  const val = id => vSheet.$('#' + id)?.value.trim() || '';
  const links = val('v-link').split(/\s+/).filter(Boolean);
  if (!links.length) return toast('Incolla il link del video');
  let area = val('v-area');
  if (area === '__new' || !area) {
    const n = val('v-newarea'); if (!n) return toast('Scrivi il nome della nuova area');
    area = areasOf().find(a => a.title.toLowerCase() === n.toLowerCase())?._docId || await addMediaDoc({ kind: 'area', title: n, order: areasOf().length });
  }
  const btn = vSheet.$('#v-save'); btn.disabled = true; btn.textContent = 'Salvo…';
  const topic = val('v-topic'), duration = val('v-dur');
  try {
    if (vEditId) {
      const old = media.find(x => x._docId === vEditId) || {}, seen = vSheet.$('#v-seen').checked;
      await updateMediaDoc(vEditId, { kind: 'video', area, link: cleanLink(links[0]), title: val('v-title') || old.title || await ytTitle(links[0]) || 'Video', topic, duration, seen, seenAt: seen ? (old.seenAt || Date.now()) : null });
    } else {
      const have = new Set(videosOf().map(v => ytId(v.link)).filter(Boolean));
      const n0 = Math.max(0, ...videosOf().filter(v => v.area === area).map(v => v.n || 0)) + 1;
      let k = 0, dup = 0;
      for (const l of links) {
        if (ytId(l) && have.has(ytId(l))) { dup++; continue; }
        const title = (links.length === 1 && val('v-title')) || await ytTitle(l) || 'Video';
        await addMediaDoc({ kind: 'video', area, link: cleanLink(l), title, topic, duration: links.length === 1 ? duration : '', n: n0 + k++, seen: false });
      }
      toast(`${k} video aggiunt${k === 1 ? 'o' : 'i'}${dup ? ` · ${dup} c'erano già` : ''}`);
    }
    vSheet.close();
  } catch (err) { console.error(err); toast('Errore nel salvataggio. Riprova.'); btn.disabled = false; btn.textContent = 'Salva'; }
});

// ─ playlist
const plSheet = createSheet({ title: 'Nuova playlist', body: `<form id="pl-form" novalidate style="display:flex;flex-direction:column;gap:var(--space-4)">
  <div class="field"><label class="field-lbl" for="pl-title">Titolo</label><input class="input" id="pl-title" autocomplete="off"/></div>
  <div class="field"><label class="field-lbl" for="pl-link">Link (Spotify, Apple Music, YouTube…)</label><input class="input" id="pl-link" type="url" placeholder="https://" autocomplete="off"/></div>
  <button class="pbtn block" type="submit">Salva</button></form>` });
function openPlaylist() { plSheet.$('#pl-title').value = ''; plSheet.$('#pl-link').value = ''; plSheet.open(); }
plSheet.el.addEventListener('submit', async e => {
  e.preventDefault(); const title = plSheet.$('#pl-title').value.trim(); let l = plSheet.$('#pl-link').value.trim();
  if (!title || !l) return toast('Servono titolo e link');
  if (!/^https?:\/\//.test(l)) l = 'https://' + l;
  plSheet.close(); await addMediaDoc({ kind: 'playlist', title, link: l, category: 'Playlist' }); toast('Salvata');
});

// ─ aggiungi un podcast (ricerca su Apple Podcasts: gratuita, senza registrazioni)
const addPod = createSheet({ title: 'Aggiungi un podcast', body: '' });
let podHits = [];
function openAddPod() {
  podHits = [];
  addPod.setBody(`<form id="pod-form" style="display:flex;gap:var(--space-2)"><input class="input" id="pod-q" placeholder="Nome del podcast" autocomplete="off" style="flex:1"/><button class="pbtn sm" type="submit">Cerca</button></form>
    <div id="pod-hits" style="margin-top:var(--space-3)"></div><p class="s" style="margin-top:var(--space-3);line-height:1.5">Puoi aggiungerne più di uno: il foglio resta aperto.</p>`);
  addPod.open(); setTimeout(() => addPod.$('#pod-q').focus(), 250);
}
addPod.el.addEventListener('submit', async e => {
  e.preventDefault();
  const term = addPod.$('#pod-q').value.trim(); if (term.length < 2) return;
  addPod.$('#pod-hits').innerHTML = '<p class="serif-i">Cerco…</p>';
  try {
    const r = await fetch(`https://itunes.apple.com/search?media=podcast&entity=podcast&country=IT&limit=8&term=${encodeURIComponent(term)}`);
    podHits = (await r.json()).results || [];
  } catch { podHits = []; toast('Ricerca non riuscita'); }
  const have = new Set(media.map(m => String(m.itunesId || '')));
  addPod.$('#pod-hits').innerHTML = podHits.length ? `<div class="hits">${podHits.map((p, i) => `<button type="button" class="hit" data-ph="${i}"${have.has(String(p.collectionId)) ? ' disabled style="opacity:.5"' : ''}><span class="th"><img src="${esc(p.artworkUrl100 || '')}" alt=""/></span><span><span class="nm">${esc(p.collectionName)}</span><span class="mt">${esc(p.artistName || '')}${have.has(String(p.collectionId)) ? ' · già nella lista' : ''}</span></span></button>`).join('')}</div>` : '<p class="serif-i">Nessun risultato.</p>';
});
addPod.el.addEventListener('click', async e => {
  const b = e.target.closest('[data-ph]'); if (!b) return;
  const p = podHits[+b.dataset.ph]; b.disabled = true; b.style.opacity = .5;
  await addMediaDoc({ kind: 'podcast', title: p.collectionName, author: p.artistName || '', img: p.artworkUrl600 || p.artworkUrl100 || '', itunesId: String(p.collectionId), feedUrl: p.feedUrl || '', link: p.collectionViewUrl || '', category: 'Podcast' });
  toast(`${p.collectionName} aggiunto`);
});

// ─ podcast: episodi e lettore
const pod = createSheet({ body: '' });
let podId = null, eps = [];
const done = lsGet('zen_pod_done', {}), pos = lsGet('zen_pod_pos', {});
const fmtDur = ms => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const fmtDate = s => new Date(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
/** Apre un podcast e scarica gli ultimi 25 episodi da Apple (iTunes lookup). */
async function openPod(id) {
  podId = id; const p = media.find(x => x._docId === id); if (!p) return; eps = [];
  pod.setTitle(''); drawPod(true); pod.open();
  try {
    const r = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(p.itunesId)}&entity=podcastEpisode&limit=25&country=IT`);
    eps = ((await r.json()).results || []).filter(x => x.wrapperType === 'podcastEpisode' && x.episodeUrl);
  } catch { eps = []; }
  if (podId === id) drawPod(false);
}
/** Corpo del foglio podcast: copertina, episodi (fatti e posizione salvata), link e "Togli dalla lista". */
function drawPod(loading) {
  const p = media.find(x => x._docId === podId); if (!p) return;
  pod.setBody(`<div style="display:flex;gap:var(--space-4);align-items:center"><span class="art" style="width:96px;height:96px;border-radius:var(--radius-md);overflow:hidden;flex-shrink:0;display:grid;place-items:center;background:var(--surface)">${p.img && safeUrl(p.img) ? `<img src="${esc(safeUrl(p.img))}" alt="" style="width:100%;height:100%;object-fit:cover"/>` : ''}</span>
      <div><h3 class="d-title" style="margin:0;font-size:1.4rem">${esc(p.title)}</h3><p class="serif-i" style="margin:2px 0">${esc(p.author || '')}</p></div></div>
    <div class="d-sec">Ultimi episodi</div>
    ${loading ? '<p class="serif-i">Carico gli episodi…</p>' : eps.length ? eps.map((x, i) => `<button type="button" class="ep${done[x.trackId] ? ' done' : ''}" data-ep="${i}"><span class="go">${icon('play', 'sm')}</span><span><span class="nm">${esc(x.trackName)}</span><span class="mt2">${esc(fmtDate(x.releaseDate))}${x.trackTimeMillis ? ' · ' + fmtDur(x.trackTimeMillis) : ''}${pos[x.trackId] && !done[x.trackId] ? ' · ripreso al ' + Math.floor(pos[x.trackId] / 60) + ' min' : ''}</span></span></button>`).join('') : '<p class="serif-i">Non riesco a leggere gli episodi.</p>'}
    <div class="stack" style="display:flex;flex-direction:column;gap:var(--space-2);margin-top:var(--space-4)">
      ${p.link ? `<a class="pbtn soft block" href="${esc(safeUrl(p.link) || '#')}" target="_blank" rel="noopener" style="text-decoration:none">Apri su Apple Podcasts</a>` : ''}
      <a class="pbtn soft block" href="https://open.spotify.com/search/${encodeURIComponent(p.title)}/podcasts" target="_blank" rel="noopener" style="text-decoration:none">Cercalo su Spotify</a><div id="p-del"></div></div>`);
  if (!loading) pod.$('#p-del').append(armed('Togli dalla lista', async () => { const id = podId; pod.close(); await deleteMediaDoc(id); toast('Tolto'); }));
}
pod.el.addEventListener('click', e => { const b = e.target.closest('[data-ep]'); if (b) play(eps[+b.dataset.ep], media.find(x => x._docId === podId)); });

const audio = $('mu-audio'), plr = $('mu-player');
let cur = null;
/** Riproduce un episodio nel lettore in basso, ripartendo dalla posizione salvata. */
function play(ep, p) {
  if (!ep) return;
  cur = ep; audio.src = ep.episodeUrl; plr.hidden = false; document.body.classList.add('has-player');
  $('pl-t').textContent = ep.trackName; $('pl-s').textContent = p?.title || '';
  audio.addEventListener('loadedmetadata', () => { if (pos[ep.trackId]) audio.currentTime = pos[ep.trackId]; audio.play().catch(() => toast('Tocca play per avviare')); }, { once: true });
  audio.load();
}
audio.addEventListener('timeupdate', () => {
  if (!cur || !audio.duration) return;
  $('pl-fill').style.width = (audio.currentTime / audio.duration * 100) + '%';
  if (Math.floor(audio.currentTime) % 5 === 0) { pos[cur.trackId] = Math.floor(audio.currentTime); lsSet('zen_pod_pos', pos); }
});
audio.addEventListener('ended', () => { if (cur) { done[cur.trackId] = 1; delete pos[cur.trackId]; lsSet('zen_pod_done', done); lsSet('zen_pod_pos', pos); } $('pl-play').textContent = '▶'; });
audio.addEventListener('play', () => { $('pl-play').textContent = '⏸'; }); audio.addEventListener('pause', () => { $('pl-play').textContent = '▶'; });
$('pl-play').addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
$('pl-back').addEventListener('click', () => { audio.currentTime = Math.max(0, audio.currentTime - 15); });
$('pl-fwd').addEventListener('click', () => { audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + 30); });
$('pl-close').addEventListener('click', () => { audio.pause(); plr.hidden = true; document.body.classList.remove('has-player'); });
if ('mediaSession' in navigator) { navigator.mediaSession.setActionHandler('play', () => audio.play()); navigator.mediaSession.setActionHandler('pause', () => audio.pause()); }

// ═══ STRUMENTI ══════════════════════════════════════════════════════════
const M = { bpm: lsGet('zen_mu_bpm', 100), beats: lsGet('zen_mu_beats', 4), run: false, n: 0, next: 0, id: 0, raf: 0, q: [] };
let ac = null;
/** AudioContext unico della pagina, creato al primo uso. */
const ctx = () => (ac ||= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }));
/** Peso del battito: 2 = primo della battuta, 1 = accento secondario (il 4° nel 6/4, che si conta 3+3), 0 = debole. */
const accentOf = b => b === 0 ? 2 : (M.beats === 6 && b === 3 ? 1 : 0);
function click(acc, t) {
  const o = ctx().createOscillator(), g = ctx().createGain();
  o.frequency.value = [1000, 1250, 1600][acc]; o.connect(g); g.connect(ctx().destination);
  g.gain.setValueAtTime([.3, .42, .55][acc], t); g.gain.exponentialRampToValueAtTime(.001, t + .05); o.start(t); o.stop(t + .06);
}
/**
 * Programma i clic in anticipo sull'orologio audio: intervallo esatto 60 / bpm secondi, indipendente dal timer JS.
 * Con la pagina in secondo piano il timer rallenta (1 volta al secondo), quindi l'anticipo sale a 1,5 s.
 * Se il timer è rimasto indietro, riparte dal presente invece di sparare di colpo i clic persi.
 */
function schedule() {
  const now = ctx().currentTime, ahead = document.hidden ? 1.5 : 0.12;
  if (M.next < now) M.next = now + 0.02;
  while (M.next < now + ahead) {
    const b = M.n % M.beats; click(accentOf(b), M.next); M.q.push([M.next, b]);
    M.next += 60 / M.bpm; M.n++;
  }
}
/** Accende il puntino del battito quando il clic suona davvero (stesso orologio audio, non setTimeout). */
function paint() {
  const now = ctx().currentTime; let b = -1;
  while (M.q.length && M.q[0][0] <= now) b = M.q.shift()[1];
  if (b >= 0) document.querySelectorAll('.beats i').forEach((d, i) => d.classList.toggle('on', i === b));
  M.raf = requestAnimationFrame(paint);
}
function metroStart() {
  M.run = true; M.n = 0; M.q = [];
  ctx().resume().then(() => {
    if (!M.run) return;
    M.next = ctx().currentTime + 0.06; schedule();
    clearInterval(M.id); M.id = setInterval(schedule, 25);
    cancelAnimationFrame(M.raf); M.raf = requestAnimationFrame(paint);
  });
}
function metroStop() {
  M.run = false; clearInterval(M.id); cancelAnimationFrame(M.raf); M.q = [];
  document.querySelectorAll('.beats i').forEach(d => d.classList.remove('on'));
}
function metroToggle() {
  if (M.run) metroStop(); else metroStart();
  const b = $('mt-go'); if (b) b.textContent = M.run ? 'Stop' : 'Avvia';
}
const TUNINGS = { chitarra: [['E', 82.41, '6ª'], ['A', 110, '5ª'], ['D', 146.83, '4ª'], ['G', 196, '3ª'], ['B', 246.94, '2ª'], ['E', 329.63, '1ª']], ukulele: [['G', 392, '4ª'], ['C', 261.63, '3ª'], ['E', 329.63, '2ª'], ['A', 440, '1ª']] };
/** Suona una nota di riferimento (onda triangolare, circa 3 s) e illumina il pulsante. */
function tone(f, btn) {
  const o = ctx().createOscillator(), g = ctx().createGain(), t = ctx().currentTime;
  o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(ctx().destination);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(.45, t + .03); g.gain.exponentialRampToValueAtTime(.0001, t + 3.2); o.start(t); o.stop(t + 3.3);
  btn.classList.add('on'); setTimeout(() => btn.classList.remove('on'), 1500);
}
/** Metronomo (cursore dei bpm, tempo 2/4–6/4, avvio) e note di riferimento per accordare. */
function renderStrumenti() {
  const tu = TUNINGS[instr === 'ukulele' ? 'ukulele' : 'chitarra'];
  $('p-strumenti').innerHTML = `
    <section class="gz head"><div><span class="lbl">Metronomo</span></div></section>
    <div class="bpm" id="mt-bpm">${M.bpm}</div><p class="serif-i" style="text-align:center;margin:-6px 0 0">battiti al minuto</p>
    <div class="beats${M.beats === 6 ? ' b6' : ''}">${Array.from({ length: M.beats }, (_, i) => `<i class="${accentOf(i) ? 'first' : ''}"></i>`).join('')}</div>
    <input type="range" id="mt-range" min="30" max="240" step="1" value="${M.bpm}" style="width:100%" aria-label="Battiti al minuto"/>
    <div class="ctrl" style="justify-content:center;margin:var(--space-2) 0">${[2, 3, 4, 6].map(n => `<button type="button" class="mini" data-mn="${n}" aria-pressed="${M.beats === n}">${n}/4</button>`).join('')}</div>
    <button type="button" class="pbtn block" id="mt-go">${M.run ? 'Stop' : 'Avvia'}</button>
    <section class="gz head c2" style="margin-top:var(--space-3)"><div><span class="lbl">Note di riferimento · ${instr === 'ukulele' ? 'ukulele' : 'chitarra'}</span></div></section>
    <div class="strings">${tu.map(([n, f, s]) => `<button type="button" data-f="${f}">${n}<small>${s}</small></button>`).join('')}</div>
    <p class="s" style="line-height:1.5">Tocca una corda per sentire la nota e accorda a orecchio. Cambia strumento dalla scheda Accordi.</p>`;
}
$('p-strumenti').addEventListener('click', e => {
  const t = e.target;
  const mn = t.closest('[data-mn]'); if (mn) { M.beats = +mn.dataset.mn; lsSet('zen_mu_beats', M.beats); renderStrumenti(); if (M.run) { metroStop(); metroStart(); } return; }
  if (t.closest('#mt-go')) return metroToggle();
  const f = t.closest('[data-f]'); if (f) { ctx().resume(); tone(+f.dataset.f, f); }
});
$('p-strumenti').addEventListener('input', e => { if (e.target.id === 'mt-range') { M.bpm = +e.target.value; lsSet('zen_mu_bpm', M.bpm); $('mt-bpm').textContent = M.bpm; } });

// ═══ Azioni e avvio ═════════════════════════════════════════════════════
$('mu-add').addEventListener('click', () => { if (tab === 'ascolta') return openVideo(null); openEdit(null); });
document.addEventListener('click', e => {
  const t = e.target;
  const fs = t.closest('[data-fs]'); if (fs) { fStatus = fs.dataset.fs; return renderBrani(); }
  const sg = t.closest('[data-song]'); if (sg) return openSong(sg.dataset.song);
  if (t.closest('#mu-rep')) { drawRep(); return rep.open(); }
});
render();
waitForUser().then(() => {
  subscribeAccordi(list => { songs = list; if (tab === 'brani') renderBrani(); if (rep.isOpen()) drawRep(); if (view.isOpen() && songs.some(s => s._docId === vId)) drawSong(); });
  subscribeMedia(list => { media = list; if (tab === 'ascolta') renderAscolta(); if (areasSheet.isOpen()) drawAreas(); if (pod.isOpen()) drawPod(false); });
});
