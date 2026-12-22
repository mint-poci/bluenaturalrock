// ============================================================
// ALAT PETA (Import / Hapus Peta) — section SPA #pageImportMaps
// Dipanggil dari js/app.js & js/desktop.js setelah login (lazy).
// ============================================================

import { db, SUPER_ADMIN } from './firebase-config.js';
import { ref, get, update, remove, push } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { TIPE1_LABELS, buildActivityEntry } from './core.js';
import { showToast } from './ui.js';
import { simpanCacheKoordinat } from './territory-coords.js';

export function createImportMapsPage({ profile = null, user = null } = {}) {
  const email = String(user?.email || profile?.email || '').toLowerCase();
  const isSuper = email === SUPER_ADMIN;
  const roleDaerah = profile?.role_daerah || '';
  const roleKdl = profile?.role_kdl || '';
  const canImport = isSuper || Object.prototype.hasOwnProperty.call(TIPE1_LABELS, roleDaerah);
  const canDelete = isSuper || roleDaerah === 'hamba_daerah' || roleDaerah === 'asisten_hamba_daerah';

// === ELEMEN ===
const tabImport = document.getElementById('tabImport');
const tabDelete = document.getElementById('tabDelete');
const panelImport = document.getElementById('panelImport');
const panelDelete = document.getElementById('panelDelete');

const inputKdl = document.getElementById('inputKdl');
const inputKategori = document.getElementById('inputKategori');
const startNomorInput = document.getElementById('startNomor');
const linksInput = document.getElementById('linksInput');
const dropzone = document.getElementById('dropzone');
const kmlFilesInput = document.getElementById('kmlFilesInput');
const btnFetch = document.getElementById('btnFetch');
const btnClear = document.getElementById('btnClear');

const previewCard = document.getElementById('previewCard');
const previewBody = document.getElementById('previewBody');
const previewCount = document.getElementById('previewCount');
const btnUpload = document.getElementById('btnUpload');

const deleteSearch = document.getElementById('deleteSearch');
const deleteCount = document.getElementById('deleteCount');
const deleteList = document.getElementById('deleteList');

const deleteModal = document.getElementById('deleteModal');
const deleteTargetNum = document.getElementById('deleteTargetNum');
const deleteTargetName = document.getElementById('deleteTargetName');
const deleteTargetMeta = document.getElementById('deleteTargetMeta');
const deleteCancel = document.getElementById('deleteCancel');
const deleteConfirm = document.getElementById('deleteConfirm');

const logBox = document.getElementById('logBox');

const migrateCard = document.getElementById('migrateCard');
const migrateText = document.getElementById('migrateText');
const btnMigrate = document.getElementById('btnMigrate');
if (!panelImport || !deleteList) {
  return { refresh() {}, destroy() {} };
}

// === STATE ===
const session = {
  email,
  name: profile?.name || (email ? email.split('@')[0] : 'Pengguna'),
  roleDaerah,
  roleKdl,
  kdl: profile?.kdl || '',
  isSuper,
  canImport,
  canDelete
};
let eventsBound = false;
let territories = {};
let maxNomor = 0;
let parsedItems = [];
let activeTab = 'import';
let deleteQuery = '';
let pendingDelete = null;
let startNomorTouched = false;

// === UTIL ===
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function log(msg) {
  const time = new Date().toLocaleTimeString('id-ID');
  const prev = logBox.textContent;
  const sep = prev && !prev.endsWith('\n') ? '\n' : '';
  logBox.textContent = prev + sep + `[${time}] ${msg}\n`;
  logBox.scrollTop = logBox.scrollHeight;
}

function toast(msg, type = '') {
  showToast(msg, type || 'info');
}

function start() {
  tabDelete.classList.toggle('hidden', !session.canDelete);
  if (!session.canDelete && activeTab === 'delete') activeTab = 'import';
  bindEvents();
  setTab(activeTab);
  loadTerritories();
}

// === TAB ===
function setTab(name) {
  if (name === 'delete' && !session?.canDelete) name = 'import';
  activeTab = name;

  tabImport.classList.toggle('active', name === 'import');
  tabDelete.classList.toggle('active', name === 'delete');
  tabImport.setAttribute('aria-selected', String(name === 'import'));
  tabDelete.setAttribute('aria-selected', String(name === 'delete'));

  panelImport.classList.toggle('hidden', name !== 'import');
  panelDelete.classList.toggle('hidden', name !== 'delete');

  if (name === 'delete') renderDeleteList();
}

// === DATABASE ===
async function loadTerritories() {
  try {
    const snap = await get(ref(db, 'territories'));
    territories = snap.exists() ? (snap.val() || {}) : {};

    let max = 0;
    for (const t of Object.values(territories)) {
      const n = parseInt(t?.nomor, 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    maxNomor = max;

    if (!startNomorTouched) startNomorInput.value = String(max + 1);
    log(`Database terbaca: ${Object.keys(territories).length} peta. Nomor berikutnya otomatis diset ke #${max + 1}.`);
    renderDeleteList();
    refreshMigrateCard();
  } catch (err) {
    log(`ERROR baca Firebase: ${err?.message || err}`);
    toast('Gagal membaca database: ' + (err?.message || 'error'), 'error');
  }
}

// === PINDAH KOORDINAT LAMA ===
function legacyKoordinatIds() {
  return Object.entries(territories)
    .filter(([, t]) => t && Array.isArray(t.koordinat) && t.koordinat.length > 0)
    .map(([id]) => id);
}

function refreshMigrateCard() {
  if (!migrateCard) return;
  const ids = legacyKoordinatIds();
  const show = session.isSuper && ids.length > 0;
  migrateCard.classList.toggle('hidden', !show);
  if (show && migrateText) {
    migrateText.textContent = `${ids.length} peta masih menyimpan koordinat di data lama.`;
  }
}

async function handleMigrate() {
  const ids = legacyKoordinatIds();
  if (ids.length === 0) return;
  if (!window.confirm(`Pindahkan koordinat ${ids.length} peta ke tempat baru?`)) return;

  btnMigrate.disabled = true;
  const updates = {};
  const versi = `migrasi_${Date.now()}`;
  const seeded = [];
  ids.forEach((id) => {
    const koordinat = territories[id].koordinat;
    updates[`territory_koordinat/${id}`] = koordinat;
    updates[`territories/${id}/koordinat`] = null;
    updates[`territories/${id}/koordinat_versi`] = versi;
    seeded.push([id, koordinat]);
  });

  try {
    await update(ref(db), updates);
    seeded.forEach(([id, koordinat]) => simpanCacheKoordinat(id, versi, koordinat));
    log(`BERHASIL! Koordinat ${ids.length} peta sudah dipindahkan.`);
    toast(`${ids.length} koordinat peta berhasil dipindahkan.`, 'success');
    await loadTerritories();
  } catch (err) {
    log(`ERROR pindah koordinat: ${err?.message || err}`);
    toast(`Gagal memindahkan koordinat: ${err?.message || 'error'}`, 'error');
  } finally {
    btnMigrate.disabled = false;
  }
}

// === HAPUS PETA ===
function renderDeleteList() {
  if (!session?.canDelete) return;

  const entries = Object.entries(territories).map(([key, t]) => ({ key, ...(t || {}) }));
  const q = deleteQuery.trim().toLowerCase();

  const filtered = entries
    .filter((t) => {
      if (!q) return true;
      return [t.nomor, t.nama, t.kdl, t.pemegang]
        .some((v) => String(v || '').toLowerCase().includes(q));
    })
    .sort((a, b) => (parseInt(a.nomor, 10) || 0) - (parseInt(b.nomor, 10) || 0));

  deleteCount.textContent = q
    ? `${filtered.length} dari ${entries.length} peta`
    : `${entries.length} peta`;

  if (filtered.length === 0) {
    deleteList.innerHTML = `<li class="t-empty">${q ? 'Tidak ada peta yang cocok dengan pencarian.' : 'Belum ada peta di database.'}</li>`;
    return;
  }

  const LIMIT = 60;
  const shown = filtered.slice(0, LIMIT);

  const rows = shown.map((t) => {
    const lines = t.progress_lines ? Object.keys(t.progress_lines).length : 0;
    const meta = [t.kdl || 'Tanpa KDL'];
    meta.push(t.pemegang ? `Pemegang: ${t.pemegang}` : 'Kosong');
    if (lines > 0) meta.push(`${lines} garis`);

    return `
      <li class="t-row">
        <span class="t-num">#${esc(t.nomor || '-')}</span>
        <span class="t-info">
          <span class="t-name">${esc(t.nama || '(tanpa nama)')}</span>
          <span class="t-sub">${esc(meta.join(' · '))}</span>
        </span>
        <button class="btn btn-danger-ghost btn-sm" type="button" data-del="${esc(t.key)}">Hapus</button>
      </li>`;
  }).join('');

  deleteList.innerHTML = rows + (filtered.length > LIMIT
    ? `<li class="t-more">Menampilkan ${LIMIT} dari ${filtered.length} peta. Persempit pencarian untuk melihat sisanya.</li>`
    : '');
}

function openDeleteModal(key) {
  const t = territories[key];
  if (!t) return;

  pendingDelete = { key, ...t };
  deleteTargetNum.textContent = `#${t.nomor || '-'}`;
  deleteTargetName.textContent = t.nama || '(tanpa nama)';
  deleteTargetMeta.textContent = [t.kdl || 'Tanpa KDL', t.pemegang ? `Pemegang: ${t.pemegang}` : 'Kosong'].join(' · ');
  deleteConfirm.disabled = false;
  deleteConfirm.textContent = 'Hapus permanen';
  deleteModal.classList.remove('hidden');
  deleteCancel.focus();
}

function closeDeleteModal() {
  if (deleteConfirm.disabled) return; // sedang menghapus, jangan ditutup
  deleteModal.classList.add('hidden');
  pendingDelete = null;
}

function recordDelete(rec) {
  try {
    const entry = buildActivityEntry({
      actorName: session?.name || 'Pengguna',
      actorEmail: session?.email || '',
      action: 'Hapus Peta',
      territory: { id: rec.key, nomor: rec.nomor || '', nama: rec.nama || '' },
      detail: [rec.kdl || 'Tanpa KDL', rec.pemegang ? `Pemegang: ${rec.pemegang}` : '']
        .filter(Boolean)
        .join(' · ')
    });
    return push(ref(db, 'audit_logs'), entry).catch(() => {});
  } catch (_) {
    return Promise.resolve();
  }
}

async function confirmDelete() {
  if (!pendingDelete) return;

  const rec = pendingDelete;
  deleteConfirm.disabled = true;
  deleteConfirm.textContent = 'Menghapus…';

  try {
    await remove(ref(db, `territories/${rec.key}`));
    delete territories[rec.key];
    pendingDelete = null;
    deleteModal.classList.add('hidden');

    refreshStatusBadge();
    renderDeleteList();
    log(`Peta #${rec.nomor || '-'} ${rec.nama || ''} dihapus.`);
    toast(`Peta #${rec.nomor || '-'} dihapus.`, 'success');
    recordDelete(rec);
  } catch (err) {
    deleteConfirm.disabled = false;
    deleteConfirm.textContent = 'Hapus permanen';
    log(`ERROR hapus peta #${rec.nomor || '-'}: ${err?.message || err}`);
    toast(`Gagal menghapus: ${err?.message || 'coba lagi'}`, 'error');
  }
}

// === IMPORT: PARSER & UPLOAD ===
// Link apa pun yang punya parameter mid= disimpan sebagai link viewer yang bisa dibuka semua orang.
function toViewerUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const match = s.match(/mid=([^&\s]+)/);
  if (match) return `https://www.google.com/maps/d/viewer?mid=${match[1]}`;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function parseKmlText(xmlText, sourceUrl = '', fallbackName = 'Daerah Baru') {
  const parser = new DOMParser();
  const xml = parser.parseFromString(xmlText, 'text/xml');
  const placemarks = xml.getElementsByTagName('Placemark');
  const results = [];

  for (let i = 0; i < placemarks.length; i++) {
    const pm = placemarks[i];
    const nameNode = pm.getElementsByTagName('name')[0];
    const coordsNode = pm.getElementsByTagName('coordinates')[0];
    if (!coordsNode || !coordsNode.textContent.trim()) continue;

    const pairs = coordsNode.textContent.trim().split(/\s+/);
    const koordinat = [];
    for (const pair of pairs) {
      const parts = pair.split(',');
      if (parts.length >= 2) {
        const lng = parseFloat(parts[0]);
        const lat = parseFloat(parts[1]);
        if (!isNaN(lat) && !isNaN(lng)) koordinat.push([lat, lng]);
      }
    }
    if (koordinat.length === 0) continue;

    results.push({
      nama: (nameNode?.textContent || fallbackName).trim(),
      koordinat,
      mymaps_url: sourceUrl,
      kdl: inputKdl.value,
      kategori: inputKategori.value,
      valid: true
    });
  }
  return results;
}

async function fetchKmlByMid(mid) {
  const directUrl = `https://www.google.com/maps/d/kml?forcekml=1&mid=${mid}`;
  // Google sudah mengizinkan CORS (Access-Control-Allow-Origin: *), jadi coba langsung dulu.
  // Proxy hanya dipakai sebagai cadangan kalau koneksi langsung diblokir.
  const candidates = [
    directUrl,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`
  ];
  let lastErr = null;

  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      if (text.includes('<kml')) return text;
      lastErr = new Error('Isi bukan KML (mungkin akses link belum publik)');
    } catch (err) {
      lastErr = new Error('Gagal terhubung ke Google (periksa koneksi internet)');
    }
  }
  throw lastErr || new Error('Gagal mengambil KML');
}

function assignNumbersAndRender() {
  const startNum = parseInt(startNomorInput.value, 10) || 1;
  previewBody.innerHTML = '';
  let validCount = 0;

  parsedItems.forEach((item, idx) => {
    if (!item.nomor) item.nomor = String(startNum + idx);
    if (item.valid) validCount++;

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="No"><span class="row-index">${idx + 1}</span></td>
      <td data-label="Nomor"><input class="cell-input cell-nomor" type="text" data-idx="${idx}" data-field="nomor" value="${esc(item.nomor)}"></td>
      <td data-label="Nama"><input class="cell-input" type="text" data-idx="${idx}" data-field="nama" value="${esc(item.nama)}"></td>
      <td data-label="KDL">
        <select class="cell-input" data-idx="${idx}" data-field="kdl">
          <option value="Pemalang" ${item.kdl === 'Pemalang' ? 'selected' : ''}>Pemalang</option>
          <option value="Tegal Timur" ${item.kdl === 'Tegal Timur' ? 'selected' : ''}>Tegal Timur</option>
          <option value="Tegal Barat" ${item.kdl === 'Tegal Barat' ? 'selected' : ''}>Tegal Barat</option>
        </select>
      </td>
      <td data-label="Link My Maps"><input class="cell-input cell-url" type="url" data-idx="${idx}" data-field="mymaps_url" value="${esc(item.mymaps_url || '')}" placeholder="https://www.google.com/maps/d/viewer?mid=…" title="${esc(item.mymaps_url || '')}"></td>
      <td data-label="Titik">${item.koordinat.length} titik</td>
      <td data-label="Status"><span class="pill ${item.valid ? 'pill-ok' : 'pill-err'}">${item.valid ? 'Siap' : 'Invalid'}</span></td>
      <td data-label="Aksi"><button class="btn btn-outline btn-sm" type="button" data-remove="${idx}">Hapus</button></td>
    `;
    previewBody.appendChild(tr);
  });

  previewCount.textContent = `${validCount} siap`;
  previewCard.classList.toggle('hidden', parsedItems.length === 0);

  previewBody.querySelectorAll('input, select').forEach((el) => {
    el.addEventListener('change', (e) => {
      const idx = e.target.dataset.idx;
      const field = e.target.dataset.field;
      parsedItems[idx][field] = e.target.value;
    });
  });

  previewBody.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.target.dataset.remove, 10);
      parsedItems.splice(idx, 1);
      assignNumbersAndRender();
    });
  });
}

async function handleFetchLinks() {
  const raw = linksInput.value.trim();
  if (!raw) {
    toast('Masukkan minimal satu link Google My Maps.', 'error');
    return;
  }

  const tokens = raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  btnFetch.disabled = true;
  log(`Memproses ${tokens.length} link…`);

  for (let i = 0; i < tokens.length; i++) {
    const url = tokens[i];
    const match = url.match(/mid=([^&\s]+)/);
    if (!match) {
      log(`[${i + 1}/${tokens.length}] Dilewati (tidak ada parameter mid=): ${url}`);
      continue;
    }
    const mid = match[1];
    try {
      const xmlText = await fetchKmlByMid(mid);
      const items = parseKmlText(xmlText, toViewerUrl(url), `Peta ${mid.slice(0, 6)}`);
      parsedItems.push(...items);
      log(`[${i + 1}/${tokens.length}] OK (${mid}) -> ${items.length} poligon ditemukan.`);
    } catch (err) {
      log(`[${i + 1}/${tokens.length}] GAGAL (${mid}): ${err.message}`);
    }
  }

  btnFetch.disabled = false;
  assignNumbersAndRender();
}

async function handleKmlFiles(files) {
  const list = Array.from(files || []);
  for (const file of list) {
    if (!file.name.toLowerCase().endsWith('.kml')) continue;
    const text = await file.text();
    const items = parseKmlText(text, '', file.name.replace(/\.kml$/i, ''));
    parsedItems.push(...items);
    log(`File lokal "${file.name}" -> ${items.length} poligon ditambahkan. Link My Maps belum terdeteksi, bisa ditempel di kolom Link.`);
  }
  assignNumbersAndRender();
}

function handleClear() {
  linksInput.value = '';
  parsedItems = [];
  assignNumbersAndRender();
  log('Daftar input & pratinjau dibersihkan.');
}

async function handleUpload() {
  const validItems = parsedItems.filter((it) => it.valid && it.koordinat.length > 0);
  if (validItems.length === 0) {
    toast('Tidak ada data valid untuk di-upload.', 'error');
    return;
  }
  if (!window.confirm(`Tambahkan ${validItems.length} peta baru ke database Terita? Data lama tidak akan tertimpa.`)) return;

  btnUpload.disabled = true;
  const updates = {};
  const timestamp = Date.now();

  const seeded = [];
  validItems.forEach((item, idx) => {
    const key = `peta_${timestamp}_${idx + 1}`;
    const versi = String(timestamp + idx);
    updates[`territories/${key}`] = {
      id: key,
      nomor: String(item.nomor).trim(),
      nama: String(item.nama).trim(),
      kdl: item.kdl,
      kategori: item.kategori,
      koordinat_versi: versi,
      mymaps_url: toViewerUrl(item.mymaps_url),
      status: 'Kosong',
      sudah_dicetak: false,
      pemegang: '',
      tanggal_mulai: '',
      catatan: '',
      daerah_kelompok: item.kategori === 'Daerah Kelompok',
      kunjungan_pw: item.kategori === 'Kunjungan PW'
    };
    updates[`territory_koordinat/${key}`] = item.koordinat;
    seeded.push([key, versi, item.koordinat]);
  });

  try {
    await update(ref(db), updates);
    seeded.forEach(([key, versi, koordinat]) => simpanCacheKoordinat(key, versi, koordinat));
    log(`BERHASIL! ${validItems.length} peta baru sudah masuk ke Terita (lengkap dengan id, nomor, kdl, dan koordinat).`);
    toast(`${validItems.length} peta berhasil ditambahkan.`, 'success');
    parsedItems = [];
    startNomorTouched = false;
    assignNumbersAndRender();
    await loadTerritories();
  } catch (err) {
    log(`ERROR Upload Firebase: ${err.message}`);
    toast(`Gagal upload: ${err.message}`, 'error');
  } finally {
    btnUpload.disabled = false;
  }
}

// === EVENT ===
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;


  tabImport.addEventListener('click', () => setTab('import'));
  tabDelete.addEventListener('click', () => setTab('delete'));

  startNomorInput.addEventListener('input', () => { startNomorTouched = true; });

  btnFetch.addEventListener('click', handleFetchLinks);
  btnClear.addEventListener('click', handleClear);

  dropzone.addEventListener('click', (e) => {
    if (e.target === kmlFilesInput) return;
    kmlFilesInput.click();
  });
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      kmlFilesInput.click();
    }
  });
  kmlFilesInput.addEventListener('click', (e) => e.stopPropagation());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    handleKmlFiles(e.dataTransfer.files);
  });
  kmlFilesInput.addEventListener('change', (e) => {
    handleKmlFiles(e.target.files);
    e.target.value = '';
  });

  btnUpload.addEventListener('click', handleUpload);
  btnMigrate?.addEventListener('click', handleMigrate);

  deleteSearch.addEventListener('input', () => {
    deleteQuery = deleteSearch.value;
    renderDeleteList();
  });
  deleteList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del]');
    if (btn) openDeleteModal(btn.dataset.del);
  });
  deleteCancel.addEventListener('click', closeDeleteModal);
  deleteModal.addEventListener('click', (e) => {
    if (e.target === deleteModal) closeDeleteModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !deleteModal.classList.contains('hidden')) closeDeleteModal();
  });
  deleteConfirm.addEventListener('click', confirmDelete);
}

  start();
  return {
    // Data dimuat sekali saat halaman pertama dibuka; jangan get ulang tiap pindah.
    refresh() {},
    destroy() {}
  };
}
