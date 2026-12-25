// ============================================================
// PREVIEW LOKAL FITUR BAGIAN LUAR KOTA (tanpa login / tanpa Firebase)
// Memakai komponen asli createLuarKotaPage dengan dataSource mock
// yang tersimpan di localStorage browser. Tidak dipakai produksi.
// ============================================================

import { createLuarKotaPage } from "./luar-kota-view.js";
import { createKelolaBagianPanel } from "./luar-kota-kelola-bagian.js";
import { normalizeEvents } from "./luar-kota-core.js";
import { canManageBagianShape } from "./luar-kota-bagian-core.js";
import { FEATURE_FLAG, todayKey } from "./luar-kota-core.js";
import { pickNextBagianColor, isBagianFeatureEnabled, BAGIAN_OFF_STORAGE_KEY } from "./luar-kota-bagian-core.js";
import { showToast } from "./ui.js";

const STORAGE_KEY = "terita_preview_lk_bagian_v2";
const params = new URLSearchParams(window.location.search);

function resolveVariant() {
  const v = params.get("variant") || params.get("mode");
  if (v === "desktop" || v === "mobile") return v;
  return (window.innerWidth || 0) >= 1024 ? "desktop" : "mobile";
}

const variant = resolveVariant();
document.body.dataset.previewVariant = variant;

// ---------- tema ----------
const savedTheme = localStorage.getItem("theme") === "dark" ? "dark" : "light";
document.documentElement.setAttribute("data-theme", savedTheme);

const ROLES = [
  {
    key: "hamba_daerah",
    role_daerah: "hamba_daerah",
    label: "Hamba Daerah",
    desc: "Bisa gambar/import/salin/hapus bagian dan mengubah petugas.",
    email: "hamba.daerah@contoh.local",
    name: "Hamba Daerah (Preview)"
  },
  {
    key: "asisten_hamba_daerah",
    role_daerah: "asisten_hamba_daerah",
    label: "Asisten Hamba Daerah",
    desc: "Bisa gambar/import/salin/hapus bagian dan mengubah petugas.",
    email: "asisten@contoh.local",
    name: "Asisten Hamba Daerah (Preview)"
  },
  {
    key: "pengawas_dinas",
    role_daerah: "pengawas_dinas",
    label: "Pengawas Dinas",
    desc: "Bisa klik bagian & mengubah petugas, tanpa tombol gambar/import/salin/hapus.",
    email: "pengawas.dinas@contoh.local",
    name: "Pengawas Dinas (Preview)"
  },
  {
    key: "koordinator_badan_penatua",
    role_daerah: "koordinator_badan_penatua",
    label: "Koordinator BP (KBP)",
    desc: "Bisa klik bagian & mengubah petugas, tanpa tombol gambar/import/salin/hapus.",
    email: "kbp@contoh.local",
    name: "Koordinator BP (Preview)"
  }
];

const roleKey = ROLES.some((r) => r.key === params.get("role")) ? params.get("role") : "hamba_daerah";
const roleInfo = ROLES.find((r) => r.key === roleKey) || ROLES[0];

// ---------- geometri contoh ----------
function rectRing(latMin, latMax, lngMin, lngLngMax) {
  return [
    [latMin, lngMin],
    [latMax, lngMin],
    [latMax, lngLngMax],
    [latMin, lngLngMax]
  ];
}

function makeDaerah(id, nama, latMin, latMax, lngMin, lngMax, parkir = []) {
  const pMap = {};
  parkir.forEach((p, i) => {
    pMap[`pk_${id}_${i + 1}`] = { nama: p[0], lat: p[1], lng: p[2] };
  });
  return {
    nama,
    mymaps_url: "https://www.google.com/maps/d/viewer?mid=1W6VujVZzB1Y1D1tktLVhO99ZabyOZABr",
    koordinat: rectRing(latMin, latMax, lngMin, lngMax),
    parkir: pMap,
    dibuat_oleh: "preview",
    dibuat_pada: "2026-12-20T08:00:00.000Z"
  };
}

// 4 daerah bersebelahan di sekitar Pemalang (-6.89, 109.376)
const DAERAH_TEMPLATES = [
  ["utara_barat", "Daerah Utara Barat", -6.89, -6.878, 109.36, 109.376, [
    ["Parkir Balai Kelurahan", -6.8795, 109.362],
    ["Parkir Masjid Alun-alun", -6.8875, 109.365]
  ]],
  ["utara_timur", "Daerah Utara Timur", -6.89, -6.878, 109.376, 109.392, [
    ["Parkir Terminal Lama", -6.8805, 109.388]
  ]],
  ["selatan_barat", "Daerah Selatan Barat", -6.902, -6.89, 109.36, 109.376, [
    ["Parkir Pasar Induk", -6.895, 109.363]
  ]],
  ["selatan_timur", "Daerah Selatan Timur", -6.902, -6.89, 109.376, 109.392, []]
];

function buildDaerahMap(prefix) {
  const out = {};
  DAERAH_TEMPLATES.forEach(([key, nama, a, b, c, d, pk]) => {
    out[`${prefix}_${key}`] = makeDaerah(`${prefix}_${key}`, nama, a, b, c, d, pk);
  });
  return out;
}

function addSeedBagian(mapObj, prefix, bagianDefs, stampBase) {
  bagianDefs.forEach((b, i) => {
    const id = `${prefix}_b${i + 1}`;
    const iso = new Date(Date.parse(stampBase) + i * 60000).toISOString();
    mapObj[id] = {
      daerah_id: b.daerahId,
      petugas: b.petugas || "",
      koordinat: b.koordinat,
      warna: b.warna || pickNextBagianColor(Object.keys(mapObj).length ? Object.values(mapObj).slice(0, i) : []),
      mymaps_url: b.mymapsUrl || "",
      dibuat_oleh: "preview",
      dibuat_pada: iso,
      diperbarui_oleh: "preview",
      diperbarui_pada: iso
    };
  });
}

function seedEvents() {
  const today = todayKey();
  const d2 = new Date();
  d2.setDate(d2.getDate() + 7);
  const nextWeek = todayKey(d2);

  const ev1Daerah = buildDaerahMap("d1");
  const bag1 = {};
  addSeedBagian(bag1, "d1", [
    // Utara Barat (2x2)
    { daerahId: "d1_utara_barat", petugas: "Budi Santoso", mymapsUrl: "https://www.google.com/maps/d/viewer?mid=1W6VujVZzB1Y1D1tktLVhO99ZabyOZABr", koordinat: rectRing(-6.89, -6.884, 109.36, 109.368) },
    { daerahId: "d1_utara_barat", petugas: "Wawan", koordinat: rectRing(-6.89, -6.884, 109.368, 109.376) },
    { daerahId: "d1_utara_barat", petugas: "Sari Purnama", koordinat: rectRing(-6.884, -6.878, 109.36, 109.368) },
    { daerahId: "d1_utara_barat", petugas: "", koordinat: rectRing(-6.884, -6.878, 109.368, 109.376) },
    // Utara Timur (2 bagian)
    { daerahId: "d1_utara_timur", petugas: "Agus Prasetyo", koordinat: rectRing(-6.89, -6.878, 109.376, 109.384) },
    { daerahId: "d1_utara_timur", petugas: "Dewi Lestari", koordinat: rectRing(-6.89, -6.878, 109.384, 109.392) },
    // Selatan Barat (3 bagian: 2 kiri kanan bawah + 1 atas penuh? Gunakan 2 strip)
    { daerahId: "d1_selatan_barat", petugas: "Eko Wibowo", koordinat: rectRing(-6.902, -6.896, 109.36, 109.376) },
    { daerahId: "d1_selatan_barat", petugas: "Rina Marlina", koordinat: rectRing(-6.896, -6.89, 109.36, 109.368) },
    { daerahId: "d1_selatan_barat", petugas: "", koordinat: rectRing(-6.896, -6.89, 109.368, 109.376) }
  ], "2026-12-20T08:00:00.000Z");

  const ev2Daerah = buildDaerahMap("d2");
  const bag2 = {};
  addSeedBagian(bag2, "d2", [
    { daerahId: "d2_selatan_timur", petugas: "Yusuf Maulana", koordinat: rectRing(-6.902, -6.89, 109.384, 109.392) }
  ], "2026-12-22T09:00:00.000Z");

  return {
    [today]: {
      dibuat_oleh: "preview",
      dibuat_pada: "2026-12-20T07:00:00.000Z",
      pdl: { nama: "PDL Kota Pemalang", lat: -6.888, lng: 109.373 },
      daerah: ev1Daerah,
      bagian: bag1
    },
    [nextWeek]: {
      dibuat_oleh: "preview",
      dibuat_pada: "2026-12-22T07:00:00.000Z",
      pdl: { nama: "PDL Kota Pemalang", lat: -6.888, lng: 109.373 },
      daerah: ev2Daerah,
      bagian: bag2
    }
  };
}

let state = loadState();
const listeners = new Set();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.events && Object.keys(parsed.events).length) return parsed;
    }
  } catch (_) {}
  return { events: seedEvents() };
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) {}
}

function notify() {
  const snapshot = JSON.parse(JSON.stringify(state.events));
  listeners.forEach((cb) => {
    try { cb(snapshot); } catch (e) { console.error(e); }
  });
}

let keyCounter = 0;
function nextKey() {
  keyCounter += 1;
  return `b_${Date.now().toString(36)}_${keyCounter}_${Math.random().toString(36).slice(2, 6)}`;
}

const MEMBER_NAMES = [
  "Agus Prasetyo", "Bambang Riyanto", "Budi Santoso", "Citra Kirana", "Dewi Lestari",
  "Dimas Saputra", "Eko Wibowo", "Fitri Handayani", "Hendra Gunawan", "Indra Maulana",
  "Nia Kusuma", "Putri Ayu", "Rina Marlina", "Rizky Ramadhan", "Sari Purnama",
  "Slamet Riyadi", "Taufik Hidayat", "Wahyu Hidayat", "Wawan", "Yusuf Maulana"
];

const dataSource = {
  isFirebase: false,
  subscribeFlags(cb) {
    const flags = { [FEATURE_FLAG]: true };
    queueMicrotask(() => cb(flags));
    return () => {};
  },
  subscribeEvents(cb) {
    const handler = (raw) => cb(raw);
    listeners.add(handler);
    const initial = JSON.parse(JSON.stringify(state.events));
    queueMicrotask(() => cb(initial));
    return () => listeners.delete(handler);
  },
  async fetchMemberNames() {
    return MEMBER_NAMES;
  },
  async setBagianPetugas(date, bagianId, petugas) {
    const rec = state.events?.[date]?.bagian?.[bagianId];
    if (!rec) throw new Error("Bagian tidak ditemukan");
    rec.petugas = String(petugas || "").trim();
    rec.diperbarui_oleh = roleInfo.email;
    rec.diperbarui_pada = new Date().toISOString();
    saveState();
    notify();
  },
  async createBagian(date, item, existingCount = 0) {
    if (!session.isEditor) throw Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" });
    const bag = state.events[date].bagian || (state.events[date].bagian = {});
    const key = nextKey();
    const nowIso = new Date().toISOString();
    bag[key] = {
      daerah_id: item.daerah_id || "",
      petugas: item.petugas || "",
      koordinat: item.koordinat.map((p) => [p[0], p[1]]),
      warna: item.warna || pickNextBagianColor(new Array(existingCount)),
      mymaps_url: item.mymaps_url || "",
      dibuat_oleh: session.email,
      dibuat_pada: nowIso,
      diperbarui_oleh: session.email,
      diperbarui_pada: nowIso
    };
    saveState();
    notify();
    return key;
  },
  async setBagianMymapsUrl(date, bagianId, mymapsUrl) {
    if (!session.isEditor) throw Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" });
    const rec = state.events?.[date]?.bagian?.[bagianId];
    if (!rec) throw new Error("Bagian tidak ditemukan");
    rec.mymaps_url = String(mymapsUrl || "").trim();
    rec.diperbarui_oleh = roleInfo.email;
    rec.diperbarui_pada = new Date().toISOString();
    saveState();
    notify();
  },
  async deleteBagian(date, bagianId) {
    if (!session.isEditor) throw Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" });
    if (state.events?.[date]?.bagian) delete state.events[date].bagian[bagianId];
    saveState();
    notify();
  },
  async importBagianBatch(date, items = [], { existingCount = 0 } = {}) {
    if (!session.isEditor) throw Object.assign(new Error("permission_denied"), { code: "PERMISSION_DENIED" });
    const bag = state.events[date].bagian || (state.events[date].bagian = {});
    const nowIso = new Date().toISOString();
    items.forEach((item, i) => {
      bag[nextKey()] = {
        daerah_id: item.daerah_id || "",
        petugas: item.petugas || "",
        koordinat: item.koordinat.map((p) => [p[0], p[1]]),
        warna: item.warna || pickNextBagianColor(new Array(existingCount + i)),
        mymaps_url: item.mymaps_url || "",
        dibuat_oleh: session.email,
        dibuat_pada: new Date(Date.parse(nowIso) + i).toISOString(),
        diperbarui_oleh: session.email,
        diperbarui_pada: nowIso
      };
    });
    saveState();
    notify();
    return items.length;
  }
};

// Sinkron antar-tab preview bila dibuka dua tab sekaligus
window.addEventListener("storage", (e) => {
  if (e.key !== STORAGE_KEY) return;
  state = loadState();
  notify();
});

const session = { email: roleInfo.email, isEditor: roleInfo.key === "hamba_daerah" || roleInfo.key === "asisten_hamba_daerah" };

// ---------- markup shell (navbar & bottom-nav mirip Terita) ----------
const ICONS = {
  home: `<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>`,
  map: `<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>`,
  pin: `<circle cx="12" cy="10" r="3"/><path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 1 0-16 0c0 3 2.7 6.9 8 11.7z"/>`,
  flag: `<path d="M5 22V4"/><polygon points="5 4 16 4 14 8 16 12 5 12"/>`,
  moon: `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`,
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>`
};

function mountPreviewNavbar() {
  const mount = document.getElementById("appNavbar");
  const isMobile = variant === "mobile";
  const themeSvg = savedTheme === "dark" ? ICONS.sun : ICONS.moon;
  const top = `
    <nav class="top-nav" id="appTopNav">
      <div class="brand"><svg class="ico" viewBox="0 0 24 24">${ICONS.map}</svg><span id="headerTitle">Luar Kota</span></div>
      <div class="nav-actions">
        <button class="btn-icon" id="pvThemeToggle" type="button" aria-label="Ganti Tema" title="Ganti tema terang/gelap">
          <svg class="ico ico-sm" viewBox="0 0 24 24">${themeSvg}</svg>
        </button>
      </div>
    </nav>`;
  const bottom = isMobile
    ? `<nav class="bottom-nav" id="appBottomNav">
        <button type="button" class="bnav-btn" data-pv-nav="Beranda"><svg class="ico" viewBox="0 0 24 24">${ICONS.home}</svg><span>Beranda</span></button>
        <button type="button" class="bnav-btn" data-pv-nav="Daftar"><svg class="ico" viewBox="0 0 24 24">${ICONS.map}</svg><span>Daftar</span></button>
        <button type="button" class="bnav-btn" data-pv-nav="Sebaran"><svg class="ico" viewBox="0 0 24 24">${ICONS.pin}</svg><span>Sebaran</span></button>
        <button type="button" class="bnav-btn active" data-pv-nav="Luar Kota"><svg class="ico" viewBox="0 0 24 24">${ICONS.flag}</svg><span>Luar Kota</span></button>
      </nav>`
    : "";
  mount.innerHTML = top + bottom;

  document.getElementById("pvThemeToggle")?.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("theme", next);
    window.dispatchEvent(new Event("terita:themechange"));
    const svg = document.querySelector("#pvThemeToggle svg");
    if (svg) svg.innerHTML = next === "dark" ? ICONS.sun : ICONS.moon;
  });
  mount.querySelectorAll("[data-pv-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.pvNav === "Luar Kota") return;
      showToast(`Di preview ini hanya halaman Luar Kota yang ditampilkan.`, "info");
    });
  });
}

function mountPreviewToolbar() {
  const bar = document.getElementById("pvBar");
  if (!bar) return;
  const withParams = (patch) => {
    const p = new URLSearchParams({ variant, role: roleInfo.key, ...patch });
    return `preview-luar-kota.html?${p.toString()}`;
  };
  bar.innerHTML = `
    <span class="pv-badge" title="Mode preview tanpa login — semua data contoh tersimpan di browser">Preview</span>
    <label class="pv-label" for="pvRoleSelect">Coba sebagai</label>
    <select id="pvRoleSelect" class="pv-select">
      ${ROLES.map((r) => `<option value="${r.key}"${r.key === roleInfo.key ? " selected" : ""}>${r.label}</option>`).join("")}
    </select>
    <span class="pv-desc" title="${roleInfo.desc}">${roleInfo.desc}</span>
    <div class="pv-links">
      <a class="pv-btn${variant === "mobile" ? " is-active" : ""}" href="${withParams({ variant: "mobile" })}">HP</a>
      <a class="pv-btn${variant === "desktop" ? " is-active" : ""}" href="${withParams({ variant: "desktop" })}">Desktop</a>
      ${canManageBagianShape({ role_daerah: roleInfo.role_daerah }, roleInfo.email) ? `<button type="button" class="pv-btn" id="pvKelolaBtn" title="Buka panel pengelolaan bagian (versi Kelola Luar Kota)" style="font-weight:700;">${previewTab === "kelola" ? "Kembali ke Luar Kota" : "Kelola Bagian"}</button>` : ""}
      <button type="button" class="pv-btn" id="pvSampleKmlBtn" title="Unduh file .kml berisi 2 poligon baru di Daerah Selatan Timur untuk dicoba di tombol Import">Contoh .kml</button>
      <button type="button" class="pv-btn" id="pvBagianModeBtn" title="Saklar kembali ke tampilan Luar Kota lama (data bagian tidak dihapus)" style="font-weight:700;">${isBagianFeatureEnabled() ? "Revert Tampilan Lama" : "Aktifkan Bagian Lagi"}</button>
      <button type="button" class="pv-btn" id="pvResetBtn" title="Hapus semua perubahan di browser dan kembalikan data contoh awal">Reset</button>
    </div>
  `;
  if (!isBagianFeatureEnabled()) {
    const badge = bar.querySelector(".pv-badge");
    if (badge) { badge.textContent = "Preview · Mode Lama"; badge.style.background = "rgba(245, 158, 11, 0.18)"; badge.style.color = "#b45309"; }
  }
  bar.querySelector("#pvBagianModeBtn")?.addEventListener("click", () => {
    const nextOn = !isBagianFeatureEnabled();
    if (nextOn) localStorage.removeItem(BAGIAN_OFF_STORAGE_KEY);
    else localStorage.setItem(BAGIAN_OFF_STORAGE_KEY, "1");
    window.location.href = withParams({});
  });
  bar.querySelector("#pvRoleSelect")?.addEventListener("change", (e) => {
    window.location.href = withParams({ role: e.target.value });
  });
  bar.querySelector("#pvResetBtn")?.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    window.location.reload();
  });
  bar.querySelector("#pvSampleKmlBtn")?.addEventListener("click", () => {
    downloadSampleKml();
  });
  bar.querySelector("#pvKelolaBtn")?.addEventListener("click", () => {
    setPreviewTab(previewTab === "kelola" ? "luar" : "kelola");
  });
}

function ringToKmlCoords(ring) {
  const closed = [...ring, ring[0]];
  return closed.map((p) => `${Number(p[1]).toFixed(6)},${Number(p[0]).toFixed(6)},0`).join(" ");
}

function downloadSampleKml() {
  const r1 = rectRing(-6.902, -6.89, 109.376, 109.381);
  const r2 = rectRing(-6.902, -6.89, 109.381, 109.384);
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Contoh Lapisan Bagian Selatan Timur</name>
    <Folder>
      <name>Bagian</name>
      <Placemark><name>Wahyu Hidayat</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${ringToKmlCoords(r1)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
      <Placemark><name>Fitri Handayani</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${ringToKmlCoords(r2)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
      <Placemark><name>Titik diabaikan</name><Point><coordinates>109.377, -6.895,0</coordinates></Point></Placemark>
    </Folder>
  </Document>
</kml>`;
  const blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "contoh-bagian-luar-kota.kml";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast("File contoh-bagian-luar-kota.kml diunduh. Pilih file itu di modal Import Bagian.", "success", 5000);
}

// ---------- mode uji Kelola Bagian (mock) ----------
let previewTab = params.get("tab") === "kelola" ? "kelola" : "luar";
const kelolaHost = document.createElement("section");
kelolaHost.id = "pvKelolaHost";
kelolaHost.className = "lk-page";
kelolaHost.style.cssText = "display:none;padding:14px 12px calc(6rem + 24px);";
kelolaHost.innerHTML = `
  <div style="max-width:860px;margin:0 auto;">
    <div class="card" id="pvKelolaHeaderCard">
      <h2 style="margin:0;">Kelola Luar Kota (Mock)</h2>
      <p style="margin:6px 0 0;font-size:0.8rem;color:var(--text-muted);">Simulasi halaman Kelola Luar Kota. Panel "Atur Bagian Daerah" di bawah ini persis modul yang muncul di aplikasi utama setelah daftar daerah.</p>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <label for="pvKelolaEventSelect" style="margin:0;font-size:0.78rem;font-weight:700;">Event:</label>
        <select id="pvKelolaEventSelect" style="width:auto;min-width:200px;flex:0 1 auto;"></select>
      </div>
    </div>
    <section class="card" id="pvKelolaListCard"><h2 style="margin:0;">Daerah Terdaftar</h2><p style="margin:6px 0 0;font-size:0.8rem;color:var(--text-muted);">(Kartu daftar daerah disederhanakan di preview — panel bagian dipasang tepat di bawahnya)</p></section>
  </div>
`;
document.querySelector("main")?.appendChild(kelolaHost);

let kelolaDate = todayKey();
let kelolaPanel = null;
let kelolaRawEvents = JSON.parse(JSON.stringify(state.events));

function mountKelolaPanel() {
  if (kelolaPanel) return;
  kelolaPanel = createKelolaBagianPanel({
    hostSection: kelolaHost,
    insertAfterEl: document.getElementById("pvKelolaListCard"),
    profile: { role_daerah: roleInfo.role_daerah, name: roleInfo.name, email: roleInfo.email },
    user: { email: roleInfo.email },
    dataSource,
    onDrawRequest: ({ date, daerahId }) => {
      setPreviewTab("luar");
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent("terita:lk-start-draw", { detail: { date, daerahId } }));
      }, 160);
    }
  });
  const sel = document.getElementById("pvKelolaEventSelect");
  sel?.addEventListener("change", () => { kelolaDate = sel.value; syncKelolaPanel(); });
  listeners.add((rawEv) => {
    kelolaRawEvents = rawEv || {};
    if (previewTab === "kelola") syncKelolaPanel();
  });
}

function syncKelolaPanel() {
  if (!kelolaPanel) return;
  const norm = normalizeEvents(kelolaRawEvents);
  const dates = norm.map((ev) => ev.date);
  if (!dates.includes(kelolaDate)) kelolaDate = dates[0] || "";
  const sel = document.getElementById("pvKelolaEventSelect");
  if (sel) {
    const prevHtml = sel.innerHTML;
    const nextHtml = norm.map((ev) => `<option value="${ev.date}"${ev.date === kelolaDate ? " selected" : ""}>${ev.date}</option>`).join("");
    if (prevHtml !== nextHtml) sel.innerHTML = nextHtml;
  }
  const dList = norm.find((ev) => ev.date === kelolaDate)?.daerah || [];
  kelolaPanel.update({
    visible: Boolean(previewTab === "kelola" && kelolaDate),
    date: kelolaDate,
    daerahList: dList,
    rawEventsMap: kelolaRawEvents,
    eventDates: dates,
    readOnly: false
  });
}

function setPreviewTab(next) {
  previewTab = next;
  const mainEl = document.querySelector("main");
  const lkSec = document.getElementById("pageLuarKota");
  if (previewTab === "kelola") {
    mountKelolaPanel();
    lkSec.style.display = "none";
    kelolaHost.style.display = "block";
    if (mainEl) { mainEl.style.display = "block"; mainEl.style.overflow = "visible"; }
    document.body.style.overflow = "auto";
    document.body.style.height = "auto";
    syncKelolaPanel();
  } else {
    kelolaHost.style.display = "none";
    kelolaPanel?.closeModals();
    lkSec.style.display = "block";
    document.body.style.overflow = "";
    document.body.style.height = "";
    if (mainEl) { mainEl.style.display = ""; mainEl.style.overflow = ""; }
  }
  mountPreviewToolbar();
}

// ---------- jalankan ----------
mountPreviewNavbar();
if (previewTab === "kelola") {
  mountPreviewToolbar();
  setPreviewTab("kelola");
} else {
  mountPreviewToolbar();
}

const section = document.getElementById("pageLuarKota");
if (section) section.style.display = "block";

const page = createLuarKotaPage({
  profile: { role_daerah: roleInfo.role_daerah, name: roleInfo.name, email: roleInfo.email },
  user: { email: roleInfo.email },
  dataSource
});

window.__previewLuarKota = { page, dataSource, variant, role: roleInfo, setPreviewTab, getPreviewTab: () => previewTab };
