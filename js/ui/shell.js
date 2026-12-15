/**
 * shell.js — cornice comune delle pagine: barra in alto con titolo al
 * centro, barra in basso stile Instagram, tema chiaro/scuro/automatico,
 * pannelli "Sezioni" e "Profilo".
 *
 * Uso in una pagina:
 *   <body class="zen" data-title="Bucket List" data-add="#btn-add">
 *   <template id="zen-header-actions"> …pulsanti a destra… </template>
 *   <script type="module" src="js/core/auth-guard.js"></script>
 *   <script type="module" src="js/ui/shell.js"></script>
 *
 * Attributi del <body>:
 *   data-title   titolo al centro (sulla Home viene mostrato il logo)
 *   data-subtitle riga piccola sotto il titolo (facoltativa)
 *   data-back    pagina a cui torna la freccia (default index.html; "none" = nessuna)
 *   data-add     selettore del pulsante "aggiungi" della pagina: il + della
 *                barra in basso lo preme. Senza, il + non compare.
 *   data-add-icon / data-add-label  icona ed etichetta del pulsante centrale
 *                (default: plus / Aggiungi; es. play / Avvia meditazione)
 *   data-tab     scheda attiva: home (default dal nome file)
 */
import { injectIcons, icon } from './icons.js';
import { SECTION_GROUPS } from './sections.js';
import { waitForUser, confirmAndSignOut } from '../core/auth-guard.js';
import { escapeHtml, safeUrl } from '../core/dom.js';
import { openAssistant } from './assistant-sheet.js';
import './dl-gate.js';
import { waitForPendingWrites } from '../core/firestore.js';
import { db } from '../core/firebase.js';
import { loadProfilo, profiloCompleto, nomeCompleto } from '../core/profilo.js';
// Tiene la barra in basso attaccata al fondo dello schermo (vedi footer-guard.js)
import { report as screenReport } from './footer-guard.js';
// Temi delle feste: palette, suono e decori all'attivazione
import { FESTE, playFesta, rainFesta, showFesta, decorFesta } from './feste.js';
// Focus mode: interruttore in Home, schermata del timer su qualunque pagina (vedi focus.js)
import { mountFocusSwitch, resumeFocus } from './focus.js';

const body = document.body;
const page = location.pathname.split('/').pop() || 'index.html';
const isHome = page === 'index.html';

// ─── Tema ────────────────────────────────────────────────────────────────
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

function themePref() {
  try { return localStorage.getItem('zen_theme') || 'auto'; } catch { return 'auto'; }
}

/** Applica il tema: 'light' | 'dark' | 'auto' (segue il telefono) | una festa di FESTE (fissa finché non si cambia). */
export function setTheme(pref) {
  try { localStorage.setItem('zen_theme', pref); } catch { /* storage non disponibile */ }
  applyTheme();
}

/** Applica il tema salvato, il colore della barra di stato e lo stato dei pulsanti del Profilo. */
function applyTheme() {
  const pref = themePref();
  const festa = FESTE[pref];
  const dark = festa ? festa.base === 'dark' : pref === 'dark' || (pref === 'auto' && darkQuery.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  if (festa) document.documentElement.setAttribute('data-festa', pref);
  else document.documentElement.removeAttribute('data-festa');
  decorFesta(festa ? pref : null);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || (dark ? '#0E1A22' : '#FAF7F2');
  document.querySelectorAll('[data-theme-choice]').forEach(b =>
    b.setAttribute('aria-pressed', String(b.dataset.themeChoice === pref)));
}
darkQuery.addEventListener('change', applyTheme);

// ─── Barra in alto ──────────────────────────────────────────────────────
function buildHeader() {
  const back = body.dataset.back ?? (isHome ? 'none' : 'index.html');
  const title = escapeHtml(body.dataset.title || document.title.replace(/^Il Geco Zen\s*—\s*/, ''));
  const header = document.createElement('header');
  header.className = 'zen-header';
  header.innerHTML = `
    <div class="zen-header-side">
      ${back !== 'none' ? `<a class="icon-btn" href="${escapeHtml(back)}" aria-label="Indietro">${icon('back')}</a>` : ''}
    </div>
    <h1 class="zen-header-title">
      ${isHome ? '<img src="assets/img/geco.webp" alt="" width="34" height="24"/><span>Il Geco Zen</span>' : `<span>${title}</span>`}
      ${body.dataset.subtitle ? `<small class="zen-header-sub">${escapeHtml(body.dataset.subtitle)}</small>` : ''}
    </h1>
    <div class="zen-header-side end"></div>`;
  const actions = document.getElementById('zen-header-actions');
  if (actions) header.querySelector('.end').append(actions.content.cloneNode(true));
  body.prepend(header);
  if (isHome) mountFocusSwitch(header.querySelector('.zen-header-side'));

  const onScroll = () => header.classList.toggle('scrolled', scrollY > 4);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

// ─── Barra in basso ─────────────────────────────────────────────────────
function buildTabbar() {
  const tab = body.dataset.tab || (isHome ? 'home' : '');
  const addSel = body.dataset.add;
  const current = name => (tab === name ? ' aria-current="page"' : '');
  const nav = document.createElement('nav');
  nav.className = 'zen-tabbar';
  nav.setAttribute('aria-label', 'Navigazione principale');
  nav.innerHTML = `
    <button class="zen-tab" type="button" id="zen-tab-assistant" aria-label="Assistente">${icon('chat')}</button>
    ${addSel ? `<button class="zen-tab add" type="button" aria-label="${escapeHtml(body.dataset.addLabel || 'Aggiungi')}">${icon(body.dataset.addIcon || 'plus')}</button>` : ''}
    ${addSel ? '' : `<a class="zen-tab" href="index.html" aria-label="Home"${current('home')}>${icon('home')}</a>`}
    <button class="zen-tab" type="button" data-open-sheet="zen-profile" aria-label="Profilo" id="zen-tab-profile">${icon('user')}</button>`;
  body.append(nav);

  nav.querySelector('#zen-tab-assistant').addEventListener('click', openAssistant);

  // Scorciatoia nascosta: tenendo premuto "Home" per un secondo e mezzo compaiono le misure dello schermo
  const gridBtn = nav.querySelector('a[href="index.html"]') || nav.querySelector('#zen-tab-profile');
  let pressTimer;
  gridBtn.addEventListener('touchstart', () => {
    pressTimer = setTimeout(() => { gridBtn.dataset.long = '1'; openScreenReport(); }, 1500);
  }, { passive: true });
  ['touchend', 'touchcancel', 'touchmove'].forEach(ev => gridBtn.addEventListener(ev, () => clearTimeout(pressTimer), { passive: true }));
  gridBtn.addEventListener('click', e => {           // la pressione lunga non deve aprire anche la Home
    if (gridBtn.dataset.long) { e.stopPropagation(); e.preventDefault(); delete gridBtn.dataset.long; }
  });
  nav.querySelector('.add')?.addEventListener('click', () => {
    const target = document.querySelector(addSel);
    // Se la pagina ha nascosto il suo "aggiungi" (es. scheda senza aggiunta), non fare nulla
    if (target && target.style.display !== 'none') target.click();
  });
}

// ─── Pannelli ───────────────────────────────────────────────────────────
/** Crea un pannello della cornice (overlay con id, chiuso); si apre con openSheet(id). */
function sheet(id, title, content) {
  const overlay = document.createElement('div');
  overlay.className = 'zen-sheet-overlay';
  overlay.id = id;
  overlay.innerHTML = `
    <div class="zen-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="zen-sheet-handle"></div>
      <div class="zen-sheet-title">${escapeHtml(title)}</div>
      ${content}
    </div>`;
  overlay.addEventListener('click', e => { if (e.target === overlay) closeSheet(overlay); });
  body.append(overlay);
  return overlay;
}

/** Apre un pannello per id. */
export function openSheet(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('open');
  document.documentElement.style.overflow = 'hidden';
}

/** Chiude un pannello (elemento o id). La pagina torna a scorrere solo se non resta aperto nessun altro pannello (anche di dialog.js). */
export function closeSheet(el) {
  (typeof el === 'string' ? document.getElementById(el) : el)?.classList.remove('open');
  if (!document.querySelector('.zen-sheet-overlay.open')) document.documentElement.style.overflow = '';
}

// Esc: i pannelli di dialog.js (data-dialog) si chiudono da soli, con il loro onClose
addEventListener('keydown', e => {
  if (e.key === 'Escape') document.querySelectorAll('.zen-sheet-overlay.open:not([data-dialog])').forEach(closeSheet);
});
document.addEventListener('click', e => {
  const opener = e.target.closest('[data-open-sheet]');
  if (opener) openSheet(opener.dataset.openSheet);
});

function openScreenReport() {
  let el = document.getElementById('zen-diag');
  if (!el) {
    el = sheet('zen-diag', 'Misure dello schermo', '<pre id="zen-diag-text" style="white-space:pre-wrap;font:12px/1.6 ui-monospace,Menlo,monospace;margin:0 0 var(--space-4)"></pre><p class="zen-muted" style="font-size:var(--fs-xs);line-height:1.5">Se la barra in basso è sollevata, fai uno screenshot di questa schermata.</p>');
  }
  document.getElementById('zen-diag-text').textContent = screenReport();
  openSheet('zen-diag');
}

function buildSectionsSheet() {
  const groups = SECTION_GROUPS.map(g => `
    <div class="zen-section" style="margin-bottom:var(--space-5)">
      <div class="zen-eyebrow">${escapeHtml(g.title)}</div>
      <div class="list">
        ${g.items.map(s => `
          <a class="list-row" href="${s.href}"${s.href === page ? ' aria-current="page"' : ''}>
            <span class="dot-icon ${s.tone}">${icon(s.icon)}</span>
            <span class="grow">${escapeHtml(s.title)}</span>
            ${icon('back', 'sm chev')}
          </a>`).join('')}
      </div>
    </div>`).join('');
  sheet('zen-sections', 'Sezioni', groups);
}

/**
 * Aggiorna l'app: spegne il service worker, cancella tutte le copie salvate
 * (pagine, script, immagini, librerie) e ricarica. Dati e login non si toccano:
 * vivono su Firestore e nello spazio locale, che qui non viene svuotato.
 */
async function refreshApp() {
  const btn = document.getElementById('zen-refresh');
  btn.disabled = true;
  btn.textContent = 'Aggiorno…';
  try {
    if ('serviceWorker' in navigator) (await navigator.serviceWorker.getRegistrations()).forEach(r => r.unregister());
    if ('caches' in window) await Promise.all((await caches.keys()).map(k => caches.delete(k)));
    try { localStorage.removeItem('zen_warm'); } catch { /* ok */ }
  } catch { /* si ricarica comunque */ }
  location.reload();
}

function buildProfileSheet() {
  sheet('zen-profile', 'Profilo', `
    <div style="text-align:right;min-height:1.2em;margin:calc(var(--space-2) * -1) 0 var(--space-2)"><span id="zen-watch-note" class="zen-muted" style="font-size:var(--fs-xs)"></span></div>
    <div style="display:flex;flex-direction:column;align-items:center;gap:var(--space-2);margin-bottom:var(--space-6)">
      <div id="zen-profile-avatar"></div>
      <div id="zen-profile-name" class="zen-h2"></div>
      <div id="zen-profile-email" class="zen-muted" style="font-size:var(--fs-sm)"></div>
    </div>
    <div class="zen-section" style="margin-bottom:var(--space-6)">
      <div class="list"><button type="button" class="list-row" id="zen-dati-open">
        <span class="dot-icon leaf">${icon('user')}</span>
        <span class="grow">I miei dati<span class="zen-muted" id="zen-dati-sub" style="display:block;font-size:var(--fs-xs)">Nome, corpo, contatti, residenza, emergenza</span></span>
        ${icon('back', 'sm chev')}</button></div>
    </div>
    <div class="zen-section" id="zen-notif-sec" style="margin-bottom:var(--space-6)">
      <div class="zen-eyebrow">Notifiche</div>
      <div class="list" id="zen-notif-list"></div>
      <button type="button" class="notif-arch-btn" id="zen-notif-archbtn" hidden></button>
      <div class="list" id="zen-notif-arch" hidden></div>
      <p class="zen-muted" id="zen-notif-hint" style="font-size:var(--fs-xs);margin:var(--space-2) 0 0">Scorri a destra per archiviare, a sinistra per eliminare.</p>
    </div>
    <div class="zen-section" style="margin-bottom:var(--space-6)">
      <div class="zen-eyebrow">Aspetto</div>
      <div class="segmented" role="group" aria-label="Tema">
        <button type="button" data-theme-choice="light">Chiaro</button>
        <button type="button" data-theme-choice="dark">Scuro</button>
        <button type="button" data-theme-choice="auto">Automatico</button>
      </div>
      <div class="festa-grid" role="group" aria-label="Temi delle feste">
        ${Object.entries(FESTE).map(([id, f]) => `<button type="button" class="festa-tile" data-theme-choice="${id}"><span class="festa-sw"></span>${f.label}</button>`).join('')}
      </div>
    </div>
    <div class="zen-section" style="margin-bottom:var(--space-6)">
      <div class="zen-eyebrow">Sicurezza</div>
      <div class="list"><button type="button" class="list-row" id="zen-pin-open">
        <span class="dot-icon sakura">${icon('lock')}</span>
        <span class="grow">PIN di download<span class="zen-muted" id="zen-pin-sub" style="display:block;font-size:var(--fs-xs)">Chiesto a ogni scarico di file</span></span>
        ${icon('back', 'sm chev')}</button>
        <button type="button" class="list-row" id="zen-mail-open">
        <span class="dot-icon sky">${icon('mail')}</span>
        <span class="grow">Mail<span class="zen-muted" style="display:block;font-size:var(--fs-xs)">Casella Gmail e password per app</span></span>
        ${icon('back', 'sm chev')}</button></div>
    </div>
    <div class="zen-section" style="margin-bottom:var(--space-6)">
      <div class="zen-eyebrow">Dati</div>
      <div class="list"><button type="button" class="list-row" id="zen-backup-open">
        <span class="dot-icon sky">${icon('download')}</span>
        <span class="grow">Backup e dati<span class="zen-muted" id="zen-backup-sub" style="display:block;font-size:var(--fs-xs)"></span></span>
        ${icon('back', 'sm chev')}</button></div>
    </div>
    <div class="zen-section" style="margin-bottom:var(--space-6)">
      <div class="zen-eyebrow">App</div>
      <button type="button" class="btn block" id="zen-refresh">${icon('refresh', 'sm')} Aggiorna app</button>
      <p class="zen-muted" style="font-size:var(--fs-xs);text-align:center;line-height:1.5">Svuota la memoria del sito e ricarica l’ultima versione. Non tocca i tuoi dati né l’accesso.</p>
    </div>
    <button type="button" class="btn block danger" id="zen-logout">${icon('logout', 'sm')} Esci</button>`);
  document.querySelectorAll('[data-theme-choice]').forEach(b =>
    b.addEventListener('click', () => {
      const pref = b.dataset.themeChoice;
      setTheme(pref);
      // Dentro il tocco: su iPhone l'audio parte solo così
      if (FESTE[pref]) { playFesta(pref); rainFesta(pref); showFesta(pref); }
    }));
  document.getElementById('zen-logout').addEventListener('click', confirmAndSignOut);
  document.getElementById('zen-refresh').addEventListener('click', refreshApp);
  document.getElementById('zen-pin-open').addEventListener('click', async () => {
    closeSheet('zen-profile');
    (await import('../core/pin.js')).openPinManager();
  });
  document.querySelector('[data-open-sheet="zen-profile"]')?.addEventListener('click', async () => {
    try { const P = await import('../core/pin.js'); await P.pinIsSet(); document.getElementById('zen-pin-sub').textContent = P.pinState().set ? 'Impostato · chiesto a ogni scarico' : 'Non impostato · lo creerai al primo scarico'; } catch { /* ok */ }
  });
  document.getElementById('zen-mail-open').addEventListener('click', async () => {
    closeSheet('zen-profile');
    (await import('./mail-sheet.js')).askMail();
  });
  document.getElementById('zen-dati-open').addEventListener('click', async () => {
    closeSheet('zen-profile');
    (await import('./profilo-sheet.js')).openProfiloForm();
  });
  document.getElementById('zen-backup-open').addEventListener('click', async () => {
    closeSheet('zen-profile');
    (await import('./backup-sheet.js')).openBackupSheet();
  });
  // Quando ha sincronizzato l'orologio l'ultima volta (e se è fermo da troppo).
  // sync.ts sta nello stesso documento di tutti i giorni dell'orologio (l'SDK non legge un campo solo):
  // lo si legge una volta per sessione e si tiene in memoria / sessionStorage.
  document.querySelector('[data-open-sheet="zen-profile"]')?.addEventListener('click', async () => {
    const el = document.getElementById('zen-watch-note');
    try {
      const { auth } = await import('../core/firebase.js');
      const ts = await watchSyncTs(auth.currentUser.uid);
      if (!ts) { el.textContent = 'Orologio: nessuna sincronizzazione'; return; }
      const m = Math.round((Date.now() - ts) / 60000), h = Math.round(m / 60), d = Math.round(h / 24);
      const ago = m < 2 ? 'adesso' : m < 60 ? `${m} minuti fa` : h < 24 ? `${h} ${h === 1 ? 'ora' : 'ore'} fa` : `${d} ${d === 1 ? 'giorno' : 'giorni'} fa`;
      el.textContent = `Orologio sincronizzato ${ago}`;
      el.style.color = Date.now() - ts > 13 * 3600e3 ? 'var(--warning)' : '';
    } catch { el.textContent = ''; }
  });
  // Quando fu l'ultimo backup (senza caricare il modulo del backup)
  document.querySelector('[data-open-sheet="zen-profile"]')?.addEventListener('click', () => {
    let iso = null; try { iso = localStorage.getItem('zen_last_backup'); } catch { /* ok */ }
    const days = iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 864e5) : null;
    document.getElementById('zen-backup-sub').textContent = days === null ? 'Non hai ancora fatto un backup'
      : days <= 0 ? 'Ultimo backup: oggi' : days === 1 ? 'Ultimo backup: ieri' : `Ultimo backup: ${days} giorni fa`;
  });
}

let watchSync = null;   // { uid, ts, at } — ultima sincronizzazione dell'orologio e quando l'abbiamo letta
const WATCH_SYNC_TTL = 30 * 60e3;   // la sincronizzazione gira ogni ora: rileggere ogni 30 minuti basta
/** Ora (ms) dell'ultima sincronizzazione dell'orologio, o null: legge direction/salute_giorni (documento grande) al massimo ogni 30 minuti. */
async function watchSyncTs(uid) {
  const KEY = 'zen_watch_sync';
  const fresh = c => c?.uid === uid && Date.now() - (c.at || 0) < WATCH_SYNC_TTL;
  if (!fresh(watchSync)) {
    try { const c = JSON.parse(sessionStorage.getItem(KEY)); if (fresh(c)) watchSync = c; } catch { /* ok */ }
  }
  if (fresh(watchSync)) return watchSync.ts;
  const { doc, getDoc } = await import('../core/firestore.js');
  const snap = await getDoc(doc(db, 'users', uid, 'direction', 'salute_giorni'));
  watchSync = { uid, ts: (snap.exists() ? snap.data().sync?.ts : null) ?? null, at: Date.now() };
  try { sessionStorage.setItem(KEY, JSON.stringify(watchSync)); } catch { /* ok */ }
  return watchSync.ts;
}

function fillProfile(user, profilo = null) {
  const photo = profilo?.foto?.startsWith('data:image/') ? profilo.foto : safeUrl(user.photoURL);
  const avatar = photo
    ? `<img class="avatar" src="${escapeHtml(photo)}" alt="" width="72" height="72" referrerpolicy="no-referrer"/>`
    : `<span class="dot-icon" style="width:72px;height:72px;border-radius:50%">${icon('user', 'lg')}</span>`;
  document.getElementById('zen-profile-avatar').innerHTML = avatar;
  document.getElementById('zen-profile-name').textContent = nomeCompleto(profilo, user);
  document.getElementById('zen-profile-email').textContent = profilo?.email || user.email || '';
  const sub = document.getElementById('zen-dati-sub');
  if (sub) {
    sub.textContent = profiloCompleto(profilo) ? 'Nome, corpo, contatti, residenza, emergenza' : 'Da completare';
    sub.style.color = profiloCompleto(profilo) ? '' : 'var(--warning)';
  }
  if (photo) {
    document.getElementById('zen-tab-profile').innerHTML =
      `<img class="avatar" src="${escapeHtml(photo)}" alt="" width="26" height="26" referrerpolicy="no-referrer"/>`;
  }
}

// ─── Pagine con la vecchia grafica ──────────────────────────────────────
/**
 * Adatta le pagine non ancora ridisegnate senza toccarne la logica:
 *  - la vecchia barra in alto resta nel DOM ma nascosta (gli script della
 *    pagina continuano a trovarne gli elementi); i suoi pulsanti speciali
 *    (CSV, lista della spesa, ...) diventano voci del menu ⋯;
 *  - la vecchia barra in basso delle schede (.tab-bar) diventa un selettore
 *    in alto; il suo pulsante "aggiungi" viene premuto dal + della barra.
 */
function adoptLegacyPage() {
  const legacyHeader = document.querySelector('body > header:not(.zen-header)');
  const actions = [];
  if (legacyHeader) {
    legacyHeader.classList.add('zen-legacy-hidden');
    legacyHeader.querySelectorAll('button, a').forEach(el => {
      if (el.id === 'theme-toggle' || el.closest('#theme-toggle')) return;
      const href = el.getAttribute('href');
      if (href && /(index|passioni)\.html$/.test(href)) return; // "indietro": già nella nuova barra
      const label = el.getAttribute('aria-label') || el.title || el.textContent.trim();
      if (label) actions.push({ el, label });
    });
  }
  if (actions.length) {
    const more = document.createElement('button');
    more.className = 'icon-btn';
    more.type = 'button';
    more.setAttribute('aria-label', 'Altre azioni');
    more.dataset.openSheet = 'zen-actions';
    more.innerHTML = icon('more');
    document.querySelector('.zen-header .end').append(more);
    const overlay = sheet('zen-actions', 'Azioni', `<div class="list">${actions.map((a, i) =>
      `<button type="button" class="list-row" data-action="${i}"><span class="grow">${escapeHtml(a.label)}</span></button>`).join('')}</div>`);
    overlay.querySelectorAll('[data-action]').forEach(btn => btn.addEventListener('click', () => {
      closeSheet(overlay);
      actions[Number(btn.dataset.action)].el.click();
    }));
  }

  const tabbar = document.querySelector('.tab-bar');
  if (tabbar) {
    tabbar.classList.add('zen-page-tabs');
    const addSel = body.dataset.add;
    const addEl = addSel && document.querySelector(addSel);
    if (addEl && tabbar.contains(addEl)) addEl.classList.add('zen-legacy-hidden');
  }
  // Pulsante flottante "+" delle pagine: sostituito dal + della barra
  const addSel = body.dataset.add;
  const fab = addSel && document.querySelector(addSel);
  if (fab && fab.matches('.fab-add, [class*="fab"]')) fab.classList.add('zen-legacy-hidden');
}

/** Invito a tenere il telefono in verticale (visibile solo da CSS in orizzontale). */
function buildRotateHint() {
  const el = document.createElement('div');
  el.className = 'zen-rotate';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<img src="assets/img/geco.webp" alt=""/><strong>Gira il telefono</strong><p>Il Geco Zen si usa in verticale</p>`;
  body.append(el);
}

/**
 * Service worker per l'apertura istantanea e l'uso senza rete (non in sviluppo locale).
 * Dopo il primo avvio chiede al service worker di scaricare in silenzio tutte le pagine e i file
 * che usano ("warm"), una volta per versione.
 */
const WARM_VERSION = 'v10';
function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.hostname === 'localhost') return;
  navigator.serviceWorker.register('/sw.js').catch(() => { /* facoltativo */ });
  // Aggiornamento del service worker appena aperta la pagina: ricarica una volta per avere file tutti della stessa versione
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && performance.now() < 20000 && !sessionStorage.getItem('zen_cc')) { sessionStorage.setItem('zen_cc', '1'); location.reload(); }
  });
  // Nuova versione pubblicata: ricarica una volta se la pagina è appena stata aperta
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data?.type === 'zen-warm-done') { try { localStorage.setItem('zen_warm', WARM_VERSION); } catch { /* ok */ } return; }
    if (e.data?.type !== 'zen-updated') return;
    if (performance.now() < 20000 && !sessionStorage.getItem('zen_reloaded')) {
      sessionStorage.setItem('zen_reloaded', '1');
      location.reload();
    }
  });
  addEventListener('pageshow', () => setTimeout(() => { sessionStorage.removeItem('zen_reloaded'); sessionStorage.removeItem('zen_cc'); }, 8000));

  let warmed = null; try { warmed = localStorage.getItem('zen_warm'); } catch { /* ok */ }
  if (warmed !== WARM_VERSION) {
    navigator.serviceWorker.ready.then(reg => setTimeout(() => {
      if (!navigator.onLine) return;
      const pages = SECTION_GROUPS.flatMap(g => g.items.map(s => '/' + s.href));
      reg.active?.postMessage({ type: 'warm', urls: ['/index.html', '/login.html', '/manifest.json', '/calendario.html', '/diagnostica.html', '/foresta.html',
        '/assets/icons/icon-192.png', '/assets/icons/icon-512.png', '/assets/icons/icon-maskable-512.png', ...pages] });
    }, 5000));
  }
}

/** Avviso "sei offline": le modifiche restano sul telefono e partono da sole quando torna la rete. */
function buildOfflineBanner() {
  const el = document.createElement('div');
  el.className = 'zen-offline';
  el.setAttribute('role', 'status');
  el.hidden = true;
  body.append(el);
  let timer;
  const show = (text, ok = false) => { clearTimeout(timer); el.className = 'zen-offline' + (ok ? ' ok' : ''); el.innerHTML = `${icon(ok ? 'check' : 'cloud', 'sm')}<span>${text}</span>`; el.hidden = false; };
  addEventListener('offline', () => show('Sei offline · le modifiche restano sul telefono'));
  addEventListener('online', async () => {
    if (el.hidden) return;
    show('Di nuovo online · sincronizzo…');
    try { await Promise.race([waitForPendingWrites(db), new Promise(r => setTimeout(r, 20000))]); } catch { /* ok */ }
    show('Tutto sincronizzato', true);
    timer = setTimeout(() => { el.hidden = true; }, 2200);
  });
  if (navigator.onLine === false) show('Sei offline · le modifiche restano sul telefono');
}

// ─── Avvio ──────────────────────────────────────────────────────────────
injectIcons();
registerServiceWorker();
buildRotateHint();
buildOfflineBanner();
buildHeader();
if (!body.classList.contains('zen-native')) adoptLegacyPage();
buildTabbar();
buildSectionsSheet();
buildProfileSheet();
applyTheme();
if (page !== 'login.html') resumeFocus();
waitForUser().then(async user => {
  fillProfile(user);
  const p = await loadProfilo();
  fillProfile(user, p);
  addEventListener('zen:profilo', e => fillProfile(user, e.detail));
  // Prima volta (o profilo incompleto): chiede di compilarlo, al massimo una volta al giorno
  if (profiloCompleto(p) || page === 'login.html') return;
  const oggi = new Date().toDateString();
  try { if (localStorage.getItem('zen_profilo_chiesto') === oggi) return; localStorage.setItem('zen_profilo_chiesto', oggi); } catch { /* ok */ }
  setTimeout(async () => (await import('./profilo-sheet.js')).openProfiloForm({ primaVolta: true }), 1200);
});
waitForUser().then(() => setTimeout(refreshNotifiche, 1500));

// ─── Notifiche nel profilo ───────────────────────────────────────────────
let archOpen = false;
const notifRow = (n, arch) => `<div class="notif-wrap"><div class="notif-bg"><span>${arch ? 'Ripristina' : 'Archivia'}</span><span>Elimina</span></div>
  <div class="list-row notif-row" data-nid="${escapeHtml(n.id)}"><a class="grow" href="${escapeHtml(n.href)}" style="color:inherit"><span style="display:block">${escapeHtml(n.testo)}</span><span class="zen-muted" style="display:block;font-size:var(--fs-xs)">${escapeHtml(n.sub)}</span></a></div></div>`;

/** Ridisegna le notifiche del Profilo e il puntino sull'icona; force = ricalcola senza la copia di 30 minuti. */
async function refreshNotifiche(force = false) {
  const tab = document.getElementById('zen-tab-profile'), list = document.getElementById('zen-notif-list');
  if (!tab || !list) return;
  try {
    const N = await import('./notifiche.js');
    const { attive, archiviate } = await N.caricaNotifiche(force);
    tab.classList.toggle('has-notif', attive.length > 0);
    list.innerHTML = attive.length ? attive.map(n => notifRow(n, false)).join('')
      : '<div class="zen-muted" style="font-size:var(--fs-sm);padding:var(--space-2) 0">Nessuna notifica. Tutto in ordine.</div>';
    const ab = document.getElementById('zen-notif-archbtn'), al = document.getElementById('zen-notif-arch');
    ab.hidden = !archiviate.length;
    if (!archiviate.length) archOpen = false;
    ab.textContent = `${archOpen ? 'Nascondi' : 'Archiviate'} (${archiviate.length})`;
    al.hidden = !archOpen || !archiviate.length;
    al.innerHTML = archiviate.map(n => notifRow(n, true)).join('');
    document.getElementById('zen-notif-hint').hidden = !attive.length && !archiviate.length;
    const find = (id, arch) => (arch ? archiviate : attive).find(n => n.id === id);
    bindSwipe(list, id => ({ right: () => { N.archivia(find(id, false)); refreshNotifiche(); }, left: () => confirmDelete(id, N) }));
    bindSwipe(al, id => ({ right: () => { N.ripristina(id); refreshNotifiche(); }, left: () => confirmDelete(id, N) }));
  } catch (e) { console.warn('notifiche', e); }
}

async function confirmDelete(id, N) {
  const { createSheet } = await import('./dialog.js');
  const sh = createSheet({ title: 'Eliminare la notifica?', body: `<div class="stack"><p class="zen-muted" style="margin:0">Sparisce per sempre. Se vuoi tenerla, archiviala.</p>
    <button type="button" class="btn block danger" id="nd-yes">Elimina</button><button type="button" class="btn block" id="nd-no">Annulla</button></div>`, removeOnClose: true });
  sh.$('#nd-yes').addEventListener('click', () => { N.elimina(id); sh.close(); refreshNotifiche(); });
  sh.$('#nd-no').addEventListener('click', () => { sh.close(); refreshNotifiche(); });
  sh.open();
}

/** Scorrimento di una riga: destra = azione 1, sinistra = azione 2. Un tocco senza trascinare apre il link. */
function bindSwipe(host, actions) {
  host.querySelectorAll('.notif-row').forEach(row => {
    let x0 = 0, y0 = 0, dx = 0, on = false, locked = false;
    const bg = row.parentElement.querySelector('.notif-bg');
    row.addEventListener('pointerdown', e => { x0 = e.clientX; y0 = e.clientY; dx = 0; on = true; locked = false; row.style.transition = 'none'; });
    row.addEventListener('pointermove', e => {
      if (!on) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!locked && Math.abs(my) > Math.abs(mx) && Math.abs(my) > 8) { on = false; row.style.transform = ''; return; }
      if (Math.abs(mx) > 8) { locked = true; try { row.setPointerCapture(e.pointerId); } catch { /* ok */ } }
      if (!locked) return;
      dx = mx; row.style.transform = `translateX(${dx}px)`;
      bg.dataset.side = dx > 0 ? 'r' : 'l'; bg.style.opacity = Math.min(1, Math.abs(dx) / 80);
    });
    const end = () => {
      if (!on) return; on = false;
      row.style.transition = 'transform .2s'; row.style.transform = ''; bg.style.opacity = 0;
      if (Math.abs(dx) > 80) { const a = actions(row.dataset.nid); (dx > 0 ? a.right : a.left)(); }
    };
    row.addEventListener('pointerup', end); row.addEventListener('pointercancel', end);
    row.addEventListener('click', e => { if (locked) { e.preventDefault(); e.stopPropagation(); } }, true);
  });
}
document.getElementById('zen-notif-archbtn')?.addEventListener('click', () => { archOpen = !archOpen; refreshNotifiche(); });
document.querySelector('[data-open-sheet="zen-profile"]')?.addEventListener('click', () => refreshNotifiche());
