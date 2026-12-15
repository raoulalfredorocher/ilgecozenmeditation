/**
 * flash.js — flashcard sui film e le serie che hai visto.
 *
 * Le domande si creano ogni volta da TMDB (gratuito, la chiave è già nell'app) sui titoli segnati come visti:
 *   - episodi: "Come si intitola questo episodio?" e "Di quale serie è questo episodio?" (stagione scelta a caso)
 *   - personaggi: chi interpreta chi, quale personaggio compare in un titolo
 *   - trama e slogan: di quale titolo si parla
 * In più le tue domande (domanda + risposta) in users/{uid}/direction/film_flash_deck: { mine: [{ bt, q, r }] }.
 * Le domande sbagliate tornano più spesso. Risultati: localStorage + users/{uid}/direction/film_flash.
 */
import { icon } from '../../ui/icons.js';
import { escapeHtml as esc } from '../../core/dom.js';
import { db, auth } from '../../core/db.js';
import { doc, getDoc, setDoc } from '../../core/firestore.js';
import { createSheet, toast } from '../../ui/dialog.js';
import { tmdbGet, hasTmdb } from './online.js';

const LS = 'zen_film_flash';
const CACHE = 'zen_film_q_';             // dati TMDB ridotti, per titolo e stagione (7 giorni)
const N = 10;
const rnd = n => Math.floor(Math.random() * n);
const shuffle = a => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = rnd(i + 1); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const pickOne = a => a[rnd(a.length)];
const uniq = a => [...new Set(a.filter(Boolean))];
const clip = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
const dayKey = () => new Date().toISOString().slice(0, 10);
const norm = t => String(t || '').trim().toLowerCase();

const TYPE_LABEL = { ep: 'Episodi', epshow: 'Episodi', role: 'Personaggi', who: 'Personaggi', plot: 'Trama', tag: 'Slogan', mine: 'La tua domanda' };

/** Nasconde il titolo (e la parte prima dei due punti) dentro un testo. */
function mask(text, title) {
  let t = String(text || '');
  const parts = uniq([title, String(title).split(':')[0].trim()]).filter(p => p.length > 2);
  parts.forEach(p => { t = t.replace(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '…'); });
  return t;
}
/** Personaggio "vero" (non "Se stesso", non vuoto, senza voci tra parentesi). */
const realChar = c => {
  const s = String(c || '').replace(/\s*\(.*?\)\s*/g, ' ').split('/')[0].trim();
  return s && !/^(self|himself|herself|se stess[oa]|narrat|voice|voce|\(voice\))/i.test(s) && s.length <= 40 ? s : '';
};

// ─── Dati TMDB con cache ──────────────────────────────────────────────
async function cached(key, load) {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE + key) || 'null');
    if (c && Date.now() - c.t < 7 * 864e5) return c.v;
  } catch { /* ok */ }
  const v = await load();
  try { localStorage.setItem(CACHE + key, JSON.stringify({ t: Date.now(), v })); } catch { /* spazio pieno: pazienza */ }
  return v;
}
/** Scheda ridotta di un titolo: trama, slogan, personaggi e stagioni. */
const titleData = it => cached(`${it.tmdbKind}${it.tmdbId}`, async () => {
  const tv = it.tmdbKind === 'tv';
  const d = await tmdbGet(`/${it.tmdbKind}/${it.tmdbId}`, { append_to_response: tv ? 'aggregate_credits' : 'credits' });
  const cast = tv ? (d.aggregate_credits?.cast || []).map(c => ({ n: c.name, c: realChar(c.roles?.[0]?.character) }))
                  : (d.credits?.cast || []).map(c => ({ n: c.name, c: realChar(c.character) }));
  return {
    overview: d.overview || '', tagline: d.tagline || '',
    cast: cast.filter(c => c.c).slice(0, 12),
    seasons: tv ? (d.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0).map(s => s.season_number) : [],
  };
});
/** Episodi di una stagione: { n: titolo, o: trama, e: numero }. */
const seasonData = (it, s) => cached(`${it.tmdbKind}${it.tmdbId}s${s}`, async () => {
  const d = await tmdbGet(`/tv/${it.tmdbId}/season/${s}`);
  return (d.episodes || []).map(e => ({ n: e.name || '', o: e.overview || '', e: e.episode_number }))
    .filter(e => e.n && e.o && !/^episodio \d+$/i.test(e.n));
});

/**
 * Flashcard sui titoli visti. ctx = { items(), askConfirm() }. Restituisce { render(el) }.
 * Ogni domanda tiene in data.cards[chiave] = [giuste, tentativi, ultima data ISO].
 */
export function initFlash(ctx) {
  let data = { sessions: [], cards: {} };
  try { data = { ...data, ...JSON.parse(localStorage.getItem(LS) || '{}') }; } catch { /* ok */ }
  const ref = () => doc(db, 'users', auth.currentUser.uid, 'direction', 'film_flash');
  const persist = async () => {
    data.sessions = data.sessions.slice(-60);
    const keys = Object.keys(data.cards);
    if (keys.length > 1500) keys.sort((a, b) => (data.cards[a][2] || '').localeCompare(data.cards[b][2] || '')).slice(0, keys.length - 1500).forEach(k => delete data.cards[k]);
    try { localStorage.setItem(LS, JSON.stringify(data)); } catch { /* ok */ }
    try { await setDoc(ref(), data); } catch (e) { console.warn('flashcard', e); }
  };
  /** Unisce i risultati salvati nell'account con quelli locali (per domanda vince il più recente). */
  const sync = async () => {
    try {
      const s = await getDoc(ref());
      if (!s.exists()) return;
      const r = s.data();
      const cards = { ...(r.cards || {}) };
      for (const [k, v] of Object.entries(data.cards)) if (!cards[k] || (v[2] || '') > (cards[k][2] || '')) cards[k] = v;
      const seen = new Set((r.sessions || []).map(x => x.t));
      data = { sessions: [...(r.sessions || []), ...data.sessions.filter(x => !seen.has(x.t))].sort((a, b) => a.t - b.t), cards };
      try { localStorage.setItem(LS, JSON.stringify(data)); } catch { /* ok */ }
    } catch { /* offline */ }
  };

  // ─── Le tue domande ────────────────────────────────────────────────
  let deck = { mine: [] };
  const deckRef = () => doc(db, 'users', auth.currentUser.uid, 'direction', 'film_flash_deck');
  const loadDeck = async () => { try { const s = await getDoc(deckRef()); if (s.exists()) deck = { mine: [], ...s.data() }; } catch { /* offline */ } };
  const seenItems = () => ctx.items().filter(i => i.done || (i.feedbacks || []).length);
  const seenByTitle = t => seenItems().find(i => norm(i.title) === norm(t));

  /** Tutte le domande possibili di questa partita (le stagioni sono scelte a caso: ogni volta sono diverse). */
  async function buildCards() {
    await loadDeck();
    const seen = seenItems();
    const cards = [];
    deck.mine.forEach((c, n) => { const b = seenByTitle(c.bt); if (b) cards.push({ key: `m:${norm(c.bt)}:${n}:${c.q.slice(0, 20)}`, type: 'mine', item: b, q: c.q, reveal: c.r }); });
    if (!hasTmdb()) return cards;

    const online = seen.filter(i => i.tmdbId && i.tmdbKind);
    const info = new Map();
    await Promise.all(online.map(async it => { try { info.set(it, await titleData(it)); } catch { /* titolo saltato */ } }));
    const withInfo = online.filter(it => info.has(it));
    const titles = withInfo.map(it => it.title);
    const others = (it, list) => shuffle(list.filter(x => norm(x) !== norm(it.title)));
    // personaggi di tutti i titoli, per le risposte sbagliate
    const charsOf = it => (it.type === 'Documentario' ? [] : uniq((info.get(it)?.cast || []).map(c => c.c)));   // nei documentari i "personaggi" sono persone vere: niente domande

    // Episodi: una stagione a caso per serie (due se ne ha molte)
    const eps = new Map();
    await Promise.all(withInfo.filter(it => info.get(it).seasons.length).map(async it => {
      const ss = shuffle(info.get(it).seasons).slice(0, info.get(it).seasons.length > 3 ? 2 : 1);
      const list = [];
      for (const s of ss) { try { (await seasonData(it, s)).forEach(e => list.push({ ...e, s })); } catch { /* ok */ } }
      if (list.length) eps.set(it, list);
    }));

    for (const it of withInfo) {
      const d = info.get(it);
      // Come si intitola questo episodio?
      const list = eps.get(it) || [];
      shuffle(list).slice(0, 3).forEach(e => {
        const same = uniq(list.filter(x => x.s === e.s && x.n !== e.n).map(x => x.n));
        if (same.length >= 3) cards.push({ key: `ep:${it.tmdbId}:${e.s}:${e.e}`, type: 'ep', item: it,
          q: `Come si intitola questo episodio di “${it.title}” (stagione ${e.s})?`, quote: clip(e.o, 340),
          options: shuffle([e.n, ...shuffle(same).slice(0, 3)]), answer: e.n, why: `È l’episodio ${e.e} della stagione ${e.s}.` });
      });
      // Di quale serie è questo episodio?
      if (list.length && titles.length >= 4) {
        const e = pickOne(list);
        cards.push({ key: `es:${it.tmdbId}:${e.s}:${e.e}`, type: 'epshow', item: it, q: 'Di quale titolo è questo episodio?',
          quote: clip(mask(e.o, it.title), 340), options: shuffle([it.title, ...others(it, titles).slice(0, 3)]), answer: it.title,
          why: `È “${e.n}”, stagione ${e.s}.` });
      }
      // Chi interpreta chi
      const cast = it.type === 'Documentario' ? [] : d.cast;
      if (cast.length >= 4) {
        shuffle(cast).slice(0, 2).forEach(c => {
          const wrong = shuffle(uniq(cast.filter(x => x.c !== c.c).map(x => x.c))).slice(0, 3);
          if (wrong.length === 3) cards.push({ key: `ro:${it.tmdbId}:${c.n}`, type: 'role', item: it,
            q: `In “${it.title}”, che personaggio interpreta ${c.n}?`, options: shuffle([c.c, ...wrong]), answer: c.c, why: `${c.n} è ${c.c}.` });
        });
      }
      // Quale personaggio compare in questo titolo?
      const mine = charsOf(it);
      const foreign = shuffle(uniq(withInfo.filter(x => x !== it).flatMap(charsOf))).filter(c => !mine.includes(c));
      if (mine.length && foreign.length >= 3) {
        const c = pickOne(mine.slice(0, 8));
        cards.push({ key: `wh:${it.tmdbId}:${c}`, type: 'who', item: it, q: `Quale di questi personaggi compare in “${it.title}”?`,
          options: shuffle([c, ...foreign.slice(0, 3)]), answer: c, why: `${c} è un personaggio di “${it.title}”.` });
      }
      // Di quale titolo è questa trama / questo slogan?
      if (d.overview && titles.length >= 4) cards.push({ key: `pl:${it.tmdbId}`, type: 'plot', item: it, q: 'Di quale titolo è questa trama?',
        quote: clip(mask(d.overview, it.title), 340), options: shuffle([it.title, ...others(it, titles).slice(0, 3)]), answer: it.title, why: `È la trama di “${it.title}”.` });
      if (d.tagline && titles.length >= 4) cards.push({ key: `tg:${it.tmdbId}`, type: 'tag', item: it, q: 'Di quale titolo è questo slogan?',
        quote: mask(d.tagline, it.title), options: shuffle([it.title, ...others(it, titles).slice(0, 3)]), answer: it.title, why: `È lo slogan di “${it.title}”.` });
    }
    return cards;
  }

  /** Sceglie N domande: pesa quelle nuove e sbagliate; al massimo 2 per titolo e 4 per tipo. */
  function pickDeck(cards) {
    const now = Date.now();
    const weight = c => {
      const s = data.cards[c.key];
      if (!s) return 3;
      const [ok, n, last] = s, age = (now - Date.parse(last || 0)) / 864e5;
      if (ok < n) return 4;
      return age < 7 ? 0.2 : age < 30 ? 1 : 2;
    };
    const pool = [...cards], out = [], perType = {}, perItem = {};
    const fam = t => (t === 'epshow' ? 'ep' : t === 'who' ? 'role' : t);
    while (out.length < N && pool.length) {
      const total = pool.reduce((t, c) => t + weight(c), 0);
      let r = Math.random() * total, i = 0;
      for (; i < pool.length - 1; i++) { r -= weight(pool[i]); if (r <= 0) break; }
      const c = pool.splice(i, 1)[0];
      const id = c.item?.id;
      const relax = pool.length < N - out.length;                  // poche domande: niente limiti
      if (!relax && ((perType[fam(c.type)] || 0) >= 4 || (perItem[id] || 0) >= 2)) continue;
      perType[fam(c.type)] = (perType[fam(c.type)] || 0) + 1;
      perItem[id] = (perItem[id] || 0) + 1;
      out.push(c);
    }
    // due domande dello stesso titolo non di fila
    for (let k = 1; k < out.length; k++) if (out[k].item?.id === out[k - 1].item?.id) {
      const j = out.findIndex((x, n) => n > k && x.item?.id !== out[k].item?.id);
      if (j > 0) [out[k], out[j]] = [out[j], out[k]];
    }
    return out;
  }

  // ─── Schermate ─────────────────────────────────────────────────────
  /** Schermata iniziale: pulsanti e risultati delle sessioni passate. */
  function landing(el) {
    const seen = seenItems();
    const ss = data.sessions, last = ss[ss.length - 1];
    const avg = ss.length ? Math.round(ss.reduce((s, x) => s + x.ok / x.n, 0) / ss.length * 100) : null;
    el.innerHTML = `
      <div class="card fc-hero">
        <span class="dot-icon sakura" style="width:48px;height:48px">${icon('sparkles')}</span>
        <h3>Flashcard</h3>
        <p>${N} domande sui titoli che hai visto: episodi, personaggi, trame. Ogni partita è diversa.</p>
        ${!seen.length ? `<p class="fa-hint">Segna qualche titolo come visto e potrai metterti alla prova.</p>`
          : `<button type="button" class="btn accent block" id="fc-start">${icon('play', 'sm')} Inizia le ${N} domande</button>
             <button type="button" class="btn block" id="fc-add">${icon('plus', 'sm')} Aggiungi una tua domanda</button>`}
        ${seen.length && !hasTmdb() ? `<p class="fa-hint">Senza TMDB ci sono solo le tue domande: collegalo dalla rotella in alto.</p>` : ''}
      </div>
      ${ss.length ? `<div class="fa-stats">
        <div class="fa-stat"><b>${ss.length}</b><span>${ss.length === 1 ? 'partita' : 'partite'}</span></div>
        <div class="fa-stat"><b>${last.ok}/${last.n}</b><span>ultima volta</span></div>
        <div class="fa-stat"><b>${avg}%</b><span>media</span></div></div>` : ''}`;
    el.querySelector('#fc-start')?.addEventListener('click', () => start(el));
    el.querySelector('#fc-add')?.addEventListener('click', () => openAdd());
  }

  const addSheet = createSheet({ title: 'Una tua domanda', body: `<form class="stack" id="fq-form">
    <div class="field"><label for="fq-book">Titolo</label><select id="fq-book"></select></div>
    <div class="field"><label for="fq-q">Domanda</label><textarea id="fq-q" rows="2" maxlength="240" placeholder="Es. Chi tradisce il protagonista alla fine?"></textarea></div>
    <div class="field"><label for="fq-r">Risposta</label><textarea id="fq-r" rows="3" maxlength="500" placeholder="La risposta giusta"></textarea></div>
    <div class="zen-sheet-actions"><button class="btn primary block" type="submit">Salva</button></div></form>` });
  function openAdd() {
    addSheet.$('#fq-book').innerHTML = seenItems().map(b => `<option>${esc(b.title)}</option>`).join('');
    addSheet.$('#fq-q').value = ''; addSheet.$('#fq-r').value = '';
    addSheet.open();
  }
  addSheet.$('#fq-form').addEventListener('submit', async e => {
    e.preventDefault();
    const bt = addSheet.$('#fq-book').value, q = addSheet.$('#fq-q').value.trim(), r = addSheet.$('#fq-r').value.trim();
    if (!q || !r) return toast('Scrivi domanda e risposta');
    addSheet.close();
    try { await loadDeck(); deck.mine = [...(deck.mine || []), { bt, q, r }]; await setDoc(deckRef(), deck); toast('Domanda salvata'); } catch (err) { toast('Non riesco a salvare: ' + (err.message || err)); }
  });

  /** Prepara una partita di N domande; se sono meno di 3 lo dice. */
  async function start(el) {
    el.innerHTML = `<div class="fa-hint" style="text-align:center;padding:var(--space-8)">Preparo le domande…</div>`;
    await sync();
    let list;
    try { list = pickDeck(await buildCards()); } catch (e) { console.warn(e); list = []; }
    if (list.length < 3) {
      el.innerHTML = `<div class="empty">Per ora non riesco a fare abbastanza domande.<br/>${hasTmdb() ? 'Servono più titoli visti, oppure aggiungi qualche tua domanda.' : 'Collega TMDB o aggiungi qualche tua domanda.'}</div><button type="button" class="btn block" id="fc-back">Indietro</button>`;
      el.querySelector('#fc-back').addEventListener('click', () => landing(el));
      return;
    }
    run(el, list);
  }

  /** Gioca la partita una domanda alla volta, poi mostra il punteggio e quelle da rivedere. */
  function run(el, list) {
    let i = 0;
    const results = [];
    const finish = () => {
      const ok = results.filter(r => r.ok).length;
      data.sessions.push({ t: Date.now(), d: dayKey(), ok, n: list.length });
      persist();
      const missed = results.filter(r => !r.ok);
      el.innerHTML = `<div class="card fc-hero">
        <div class="fa-bigpage" style="font-size:3.2rem">${ok}<small>/${list.length}</small></div>
        <p>${ok === list.length ? 'Perfetto! Ricordi tutto.' : ok >= list.length * 0.7 ? 'Ottimo lavoro.' : ok >= list.length * 0.4 ? 'Buon inizio: le domande sbagliate torneranno.' : 'Si impara ripetendo: ci riprovi?'}</p>
        <div class="zen-sheet-actions" style="width:100%"><button type="button" class="btn accent block" id="fc-again">${icon('refresh', 'sm')} Altre ${N} domande</button>
        <button type="button" class="btn ghost block" id="fc-end">Chiudi</button></div></div>
        ${missed.length ? `<div class="zen-eyebrow">Da rivedere</div><div class="list">${missed.map(r => `<div class="list-row" style="min-height:56px"><span class="grow"><span class="small" style="display:block;font-weight:600">${esc(r.c.q)}</span><span class="xsmall zen-muted">${esc(r.c.reveal || r.c.answer)}</span></span></div>`).join('')}</div>` : ''}`;
      el.querySelector('#fc-again').addEventListener('click', () => start(el));
      el.querySelector('#fc-end').addEventListener('click', () => landing(el));
    };
    const record = (c, ok) => {
      const s = data.cards[c.key] || [0, 0, ''];
      data.cards[c.key] = [s[0] + (ok ? 1 : 0), s[1] + 1, new Date().toISOString()];
      results.push({ c, ok });
    };
    const show = () => {
      const c = list[i];
      const hideTitle = c.type === 'epshow' || c.type === 'plot' || c.type === 'tag';
      el.innerHTML = `<div class="fc">
        <div class="fc-top"><span>${i + 1} / ${list.length}</span><div class="meter-track"><div class="meter-fill" style="width:${i / list.length * 100}%"></div></div><button type="button" class="icon-btn" id="fc-x" aria-label="Esci">${icon('close')}</button></div>
        <div class="card fc-card">
          <span class="chip">${esc(TYPE_LABEL[c.type])}${c.item && !hideTitle ? ' · ' + esc(c.item.title) : ''}</span>
          <p class="fc-q">${esc(c.q)}</p>
          ${c.quote ? `<blockquote class="fc-quote">${esc(c.quote)}</blockquote>` : ''}
          ${c.options ? `<div class="fc-opts">${c.options.map((o, k) => `<button type="button" class="fc-opt" data-k="${k}">${esc(o)}</button>`).join('')}</div>`
                      : `<button type="button" class="btn block" id="fc-reveal">Mostra la risposta</button><div id="fc-ans"></div>`}
          <div id="fc-fb"></div>
        </div></div>`;
      el.querySelector('#fc-x').addEventListener('click', async () => {
        if (results.length && !await ctx.askConfirm('Uscire?', 'Le risposte date finora vengono salvate.', 'Esci')) return;
        if (results.length) persist();
        landing(el);
      });
      const next = () => { i++; i < list.length ? show() : finish(); };
      const nextBtn = html => { el.querySelector('#fc-fb').innerHTML = html + `<button type="button" class="btn primary block" id="fc-next" style="margin-top:var(--space-3)">${i + 1 < list.length ? 'Avanti' : 'Vedi il risultato'}</button>`; el.querySelector('#fc-next').addEventListener('click', next); };

      if (c.options) {
        el.querySelectorAll('.fc-opt').forEach(b => b.addEventListener('click', () => {
          const ok = c.options[Number(b.dataset.k)] === c.answer;
          el.querySelectorAll('.fc-opt').forEach(x => { x.disabled = true; if (c.options[Number(x.dataset.k)] === c.answer) x.classList.add('right'); });
          if (!ok) b.classList.add('wrong');
          if (navigator.vibrate) navigator.vibrate(ok ? 15 : [30, 40, 30]);
          record(c, ok);
          nextBtn(`<p class="fc-why ${ok ? 'ok' : 'ko'}">${ok ? 'Esatto! ' : 'Non proprio. '}${esc(c.why || '')}</p>`);
        }));
      } else {
        el.querySelector('#fc-reveal').addEventListener('click', e => {
          e.currentTarget.hidden = true;
          el.querySelector('#fc-ans').innerHTML = `<blockquote class="fc-quote">${esc(c.reveal)}</blockquote>
            <div class="grid-2"><button type="button" class="btn" id="fc-no">Non ancora</button><button type="button" class="btn accent" id="fc-yes">Lo ricordavo</button></div>`;
          el.querySelector('#fc-no').addEventListener('click', () => { record(c, false); next(); });
          el.querySelector('#fc-yes').addEventListener('click', () => { record(c, true); next(); });
        });
      }
    };
    show();
  }

  return { render: landing };
}
