'use strict';

// ── STATE ──────────────────────────────────────────────────────────────
let DB = null;
let ALL_DATA = [];
let mode = 'ar'; // 'ar' | 'id'
let kbdOpen = false;
let currentPage = 'search';
let bookmarks = [];

const ARABIC_LETTERS = [
  'ا','ب','ت','ث','ج','ح','خ','د','ذ','ر',
  'ز','س','ش','ص','ض','ط','ظ','ع','غ','ف',
  'ق','ك','ل','م','ن','ه','و','ي',
  'أ','إ','آ','ء','ة','ى','ئ','ؤ',
  'َ','ُ','ِ','ً','ٌ','ٍ','ّ','ْ',
];

// ── INDEXEDDB ──────────────────────────────────────────────────────────
function openDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open('kamus-munawwir', 2);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('words')) {
        const store = db.createObjectStore('words', { keyPath: 'id', autoIncrement: true });
        store.createIndex('ar', 'ar', { unique: false });
        store.createIndex('ar_norm', 'ar_norm', { unique: false });
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        db.createObjectStore('bookmarks', { keyPath: 'ar' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => res(e.target.result);
    req.onerror = e => rej(e.target.error);
  });
}

function dbCount(db, store) {
  return new Promise(res => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).count();
    req.onsuccess = () => res(req.result);
    req.onerror = () => res(0);
  });
}

function dbGetAll(db, store) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => res(req.result);
    req.onerror = e => rej(e);
  });
}

function dbPutAll(db, store, items) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    items.forEach(item => os.put(item));
    tx.oncomplete = res;
    tx.onerror = rej;
  });
}

function dbClear(db, store) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = res;
    tx.onerror = rej;
  });
}

// ── NORMALIZATION ──────────────────────────────────────────────────────
function normAr(s) {
  // Remove all diacritics/harakat
  return s.replace(/[\u064B-\u065F\u0670\u0671]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/ى/g, 'ي')
          .trim();
}

function normId(s) {
  return s.toLowerCase().trim();
}

// ── LOAD DATA ──────────────────────────────────────────────────────────
async function loadData() {
  DB = await openDB();
  const count = await dbCount(DB, 'words');

  if (count === 0) {
    // First time: fetch kamus.json and populate IndexedDB
    try {
      const resp = await fetch('./kamus.json');
      const raw = await resp.json();
      const items = raw.map((d, i) => ({
        id: i + 1,
        ar: d.ar,
        ar_norm: normAr(d.ar),
        latin: d.latin || '',
        pos: d.pos || '',
        id_meanings: Array.isArray(d.id) ? d.id : [d.id],
        source: 'base'
      }));
      await dbPutAll(DB, 'words', items);
      ALL_DATA = items;
    } catch(e) {
      console.error('Failed to load kamus.json', e);
    }
  } else {
    ALL_DATA = await dbGetAll(DB, 'words');
  }

  // Load bookmarks
  bookmarks = await dbGetAll(DB, 'bookmarks');

  updateHeaderCount();
  updateStats();
}

function updateHeaderCount() {
  const el = document.getElementById('header-count');
  if (el) el.textContent = `${ALL_DATA.length.toLocaleString()} kosakata tersedia · offline ✓`;
}

// ── SEARCH ─────────────────────────────────────────────────────────────
function search(q) {
  if (!q) return [];
  const MAX = 50;

  if (mode === 'ar') {
    const qn = normAr(q);
    const exact = [], starts = [], contains = [];
    for (const w of ALL_DATA) {
      const wn = w.ar_norm;
      if (wn === qn) exact.push(w);
      else if (wn.startsWith(qn)) starts.push(w);
      else if (wn.includes(qn)) contains.push(w);
      if (exact.length + starts.length + contains.length >= MAX * 2) break;
    }
    return [...exact, ...starts, ...contains].slice(0, MAX);
  } else {
    const ql = normId(q);
    const exact = [], starts = [], contains = [];
    for (const w of ALL_DATA) {
      for (const m of w.id_meanings) {
        const ml = normId(m);
        if (ml === ql) { exact.push(w); break; }
        else if (ml.startsWith(ql)) { starts.push(w); break; }
        else if (ml.includes(ql)) { contains.push(w); break; }
      }
      if (exact.length + starts.length + contains.length >= MAX * 2) break;
    }
    return [...exact, ...starts, ...contains].slice(0, MAX);
  }
}

// ── RENDER ─────────────────────────────────────────────────────────────
function isSaved(ar) {
  return bookmarks.some(b => b.ar === ar);
}

function renderEntry(w) {
  const saved = isSaved(w.ar);
  const meanings = w.id_meanings.join(' · ');
  const posLabel = {
    isim: 'ISIM', fi_il: "FI'IL", fi:'FI\'IL', sifat: 'SIFAT',
    harf: 'HARF', zharaf: 'ZHARAF', dhamir: 'DHAMIR', adad: 'ADAD'
  }[w.pos] || (w.pos || '').toUpperCase();

  return `<div class="entry" data-ar="${esc(w.ar)}">
    <div class="entry-top">
      <div class="entry-ar">${w.ar}</div>
      <button class="bm-btn ${saved ? 'saved' : ''}" onclick="toggleBm('${esc(w.ar)}')" title="Simpan">
        ${saved ? '⭐' : '☆'}
      </button>
    </div>
    <div class="entry-latin">${w.latin || ''}</div>
    ${posLabel ? `<span class="entry-pos">${posLabel}</span>` : ''}
    <div class="entry-meaning">${meanings}</div>
  </div>`;
}

function renderResults(results, q) {
  const area = document.getElementById('results-area');
  if (!q) {
    area.innerHTML = `<div id="welcome">
      <div class="bismillah">بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمِ</div>
      <p class="welcome-sub">Ketik kata Arab atau Indonesia<br>di kolom pencarian</p>
      <div class="feat-grid">
        <div class="feat"><span class="fi">🔤</span>Arab → Indonesia</div>
        <div class="feat"><span class="fi">🔁</span>Indonesia → Arab</div>
        <div class="feat"><span class="fi">⭐</span>Bookmark kata</div>
        <div class="feat"><span class="fi">📥</span>Import CSV</div>
      </div>
    </div>`;
    return;
  }
  if (!results.length) {
    area.innerHTML = `<div class="empty">
      <span class="empty-icon">؟</span>
      <p>Kata "<b>${esc(q)}</b>" tidak ditemukan</p>
    </div>`;
    return;
  }
  let html = `<div class="res-count">Ditemukan ${results.length} entri</div>`;
  html += results.map(renderEntry).join('');
  area.innerHTML = html;
}

// ── BOOKMARKS ──────────────────────────────────────────────────────────
async function toggleBm(ar) {
  const idx = bookmarks.findIndex(b => b.ar === ar);
  if (idx >= 0) {
    // Remove
    bookmarks.splice(idx, 1);
    const tx = DB.transaction('bookmarks', 'readwrite');
    tx.objectStore('bookmarks').delete(ar);
  } else {
    // Add
    const word = ALL_DATA.find(w => w.ar === ar);
    if (!word) return;
    const bm = { ar: word.ar, latin: word.latin, pos: word.pos, id_meanings: word.id_meanings };
    bookmarks.push(bm);
    const tx = DB.transaction('bookmarks', 'readwrite');
    tx.objectStore('bookmarks').put(bm);
  }
  // Re-render current view
  const q = document.getElementById('search-input').value.trim();
  if (currentPage === 'search') {
    renderResults(search(q), q);
  } else if (currentPage === 'bookmarks') {
    renderBookmarks();
  }
  const nav = document.getElementById('nav-bm');
  if (nav) nav.querySelector('.nav-icon').textContent = bookmarks.length > 0 ? `⭐(${bookmarks.length})` : '⭐';
}

function renderBookmarks() {
  const el = document.getElementById('page-bookmarks');
  if (!bookmarks.length) {
    el.innerHTML = '<div class="bm-empty">Belum ada kata yang disimpan.<br>Tap ☆ pada entri untuk menyimpan.</div>';
    return;
  }
  let html = `<div class="bm-header">
    <span>${bookmarks.length} kata tersimpan</span>
    <button class="bm-clear" onclick="clearBookmarks()">Hapus semua</button>
  </div>`;
  html += bookmarks.map(w => renderEntry(w)).join('');
  el.innerHTML = html;
}

async function clearBookmarks() {
  if (!confirm('Hapus semua bookmark?')) return;
  bookmarks = [];
  await dbClear(DB, 'bookmarks');
  renderBookmarks();
}

// ── IMPORT CSV ─────────────────────────────────────────────────────────
async function importCSV(input) {
  const file = input.files[0];
  if (!file) return;
  const statusEl = document.getElementById('import-status');
  statusEl.style.color = 'var(--ink-soft)';
  statusEl.textContent = 'Membaca file...';

  try {
    const text = await file.text();
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) throw new Error('File kosong');

    // Skip header if it contains 'arab' or 'ar'
    const start = lines[0].toLowerCase().includes('arab') || lines[0].toLowerCase().startsWith('ar') ? 1 : 0;
    const added = [];
    let skipped = 0;

    for (let i = start; i < lines.length; i++) {
      const cols = lines[i].split(',');
      if (cols.length < 2) { skipped++; continue; }
      const ar = (cols[0] || '').trim();
      const latin = (cols[1] || '').trim();
      const pos = (cols[2] || '').trim();
      const artiRaw = (cols[3] || cols[1] || '').trim();
      const id_meanings = artiRaw.split(';').map(s => s.trim()).filter(Boolean);

      if (!ar || !id_meanings.length) { skipped++; continue; }

      // Check if already exists (by ar)
      const exists = ALL_DATA.some(w => normAr(w.ar) === normAr(ar));
      if (!exists) {
        const newId = (ALL_DATA.length > 0 ? Math.max(...ALL_DATA.map(w => w.id || 0)) : 0) + added.length + 1;
        const item = { id: newId + 100000, ar, ar_norm: normAr(ar), latin, pos, id_meanings, source: 'import' };
        added.push(item);
      } else skipped++;
    }

    if (added.length > 0) {
      await dbPutAll(DB, 'words', added);
      ALL_DATA = await dbGetAll(DB, 'words');
      updateHeaderCount();
      updateStats();
    }

    statusEl.style.color = 'var(--green)';
    statusEl.textContent = `✓ Berhasil: +${added.length} kata baru (${skipped} dilewati)`;
  } catch(e) {
    statusEl.style.color = 'var(--red-ar)';
    statusEl.textContent = '✗ Gagal: ' + e.message;
  }
  input.value = '';
}

function updateStats() {
  const el = document.getElementById('stats-box');
  if (!el) return;
  const byPos = {};
  ALL_DATA.forEach(w => { byPos[w.pos] = (byPos[w.pos] || 0) + 1; });
  const base = ALL_DATA.filter(w => w.source !== 'import').length;
  const imp = ALL_DATA.filter(w => w.source === 'import').length;
  el.innerHTML = `
    Total kosakata: <span>${ALL_DATA.length}</span><br>
    Data bawaan: <span>${base}</span><br>
    Data import: <span>${imp}</span><br>
    Isim: <span>${byPos.isim||0}</span> ·
    Fi'il: <span>${(byPos.fi_il||0)+(byPos.fi||0)+(byPos["fi'il"]||0)}</span> ·
    Sifat: <span>${byPos.sifat||0}</span>
  `;
}

// ── KEYBOARD ───────────────────────────────────────────────────────────
function buildKbd() {
  const el = document.getElementById('arabic-kbd');
  ARABIC_LETTERS.forEach(c => {
    const btn = document.createElement('button');
    btn.className = 'k';
    btn.textContent = c;
    btn.onclick = () => insertChar(c);
    el.appendChild(btn);
  });
  // Backspace
  const bs = document.createElement('button');
  bs.className = 'k sp';
  bs.textContent = '⌫';
  bs.onclick = () => {
    const inp = document.getElementById('search-input');
    inp.value = inp.value.slice(0, -1);
    onInput();
  };
  el.appendChild(bs);
}

function insertChar(c) {
  const inp = document.getElementById('search-input');
  const pos = inp.selectionStart;
  inp.value = inp.value.slice(0, pos) + c + inp.value.slice(pos);
  inp.setSelectionRange(pos + 1, pos + 1);
  onInput();
}

function toggleKbd() {
  kbdOpen = !kbdOpen;
  document.getElementById('arabic-kbd').classList.toggle('show', kbdOpen);
  document.getElementById('kbd-toggle').textContent = kbdOpen ? '⌨ Sembunyikan' : '⌨ Papan Arab';
}

// ── MODE SWITCH ─────────────────────────────────────────────────────────
function setMode(m) {
  mode = m;
  document.getElementById('tab-ar').classList.toggle('active', m === 'ar');
  document.getElementById('tab-id').classList.toggle('active', m === 'id');
  const inp = document.getElementById('search-input');
  const kbdRow = document.getElementById('kbd-row');
  const hint = document.getElementById('search-hint');
  inp.value = '';
  if (m === 'ar') {
    inp.classList.add('ar-mode');
    inp.placeholder = 'Ketik kata Arab…';
    inp.setAttribute('inputmode', 'text');
    kbdRow.classList.add('show');
    hint.textContent = 'Masukkan kata Arab';
  } else {
    inp.classList.remove('ar-mode');
    inp.placeholder = 'Ketik kata Indonesia…';
    kbdRow.classList.remove('show');
    if (kbdOpen) toggleKbd();
    hint.textContent = 'Masukkan kata Indonesia';
  }
  renderResults([], '');
  document.getElementById('clear-btn').style.display = 'none';
  inp.focus();
}

// ── EVENTS ──────────────────────────────────────────────────────────────
function onInput() {
  const q = document.getElementById('search-input').value;
  document.getElementById('clear-btn').style.display = q ? 'block' : 'none';
  renderResults(search(q), q);
}

function onKey(e) {
  if (e.key === 'Enter') {
    const q = document.getElementById('search-input').value.trim();
    renderResults(search(q), q);
  }
}

function clearSearch() {
  const inp = document.getElementById('search-input');
  inp.value = '';
  document.getElementById('clear-btn').style.display = 'none';
  renderResults([], '');
  inp.focus();
}

// ── PAGE NAV ────────────────────────────────────────────────────────────
function showPage(page) {
  currentPage = page;
  ['search', 'bookmarks', 'import'].forEach(p => {
    document.getElementById(`nav-${p === 'search' ? 'search' : p === 'bookmarks' ? 'bm' : 'import'}`).classList.toggle('active', p === page);
  });

  const ra = document.getElementById('results-area');
  const pb = document.getElementById('page-bookmarks');
  const pi = document.getElementById('page-import');
  const tabs = document.getElementById('tabs');
  const sa = document.getElementById('search-area');

  ra.classList.toggle('hide', page !== 'search');
  pb.classList.toggle('show', page === 'bookmarks');
  pi.classList.toggle('show', page === 'import');
  tabs.style.display = page === 'search' ? 'flex' : 'none';
  sa.style.display = page === 'search' ? 'block' : 'none';

  if (page === 'bookmarks') renderBookmarks();
  if (page === 'import') updateStats();
}

// ── UTILS ───────────────────────────────────────────────────────────────
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// ── INIT ─────────────────────────────────────────────────────────────────
async function init() {
  buildKbd();
  await loadData();

  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Set initial mode UI
  setMode('ar');

  // Focus search
  setTimeout(() => document.getElementById('search-input').focus(), 300);
}

document.addEventListener('DOMContentLoaded', init);
