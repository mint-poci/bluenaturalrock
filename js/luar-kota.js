// ============================================================
// HALAMAN LUAR KOTA (lihat peta + kirim WA)
// Akses: semua pengguna Tipe 1 (role_daerah) + super admin.
// Fitur hanya tampil kalau saklar settings/fitur/luar_kota = true.
// ============================================================

import { auth, db, SUPER_ADMIN } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { ref, onValue, get } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { emailToKey, TIPE1_LABELS, TIPE2_LABELS, escapeHtml } from "./core.js";
import { initNavbar } from "./navbar.js";
import {
  LUAR_KOTA_LABEL,
  FEATURE_FLAG,
  FEATURE_SETTINGS_PATH,
  ROOT_PATH,
  PDL_PATH,
  STATUS_AKTIF,
  STATUS_RIWAYAT,
  LUAR_KOTA_COLORS,
  isLuarKotaEditor,
  normalizeLuarKotaRecord,
  normalizeMymapsUrl,
  resolvePdlForRecord,
  googleMapsPointUrl,
  googleMapsDirectionsUrl,
  centroidOfPolygon,
  formatCoord,
  buildWhatsAppMessage,
  buildWhatsAppUrl
} from "./luar-kota-core.js";

const DEFAULT_CENTER = [-6.9, 109.2];
const DEFAULT_ZOOM = 10;

// === ELEMEN ===
const gateBoot = document.getElementById("gateBoot");
const gateLogin = document.getElementById("gateLogin");
const gateDenied = document.getElementById("gateDenied");
const appEl = document.getElementById("app");

const loginForm = document.getElementById("loginForm");
const loginEmail = document.getElementById("loginEmail");
const loginPassword = document.getElementById("loginPassword");
const loginBtn = document.getElementById("loginBtn");
const loginError = document.getElementById("loginError");
const loginFeatureName = document.getElementById("loginFeatureName");
const deniedTitle = document.getElementById("deniedTitle");
const deniedText = document.getElementById("deniedText");
const btnDeniedLogout = document.getElementById("btnDeniedLogout");

const lkTitle = document.getElementById("lkTitle");
const lkLoading = document.getElementById("lkLoading");
const lkError = document.getElementById("lkError");
const lkErrorText = document.getElementById("lkErrorText");
const lkRetryBtn = document.getElementById("lkRetryBtn");
const lkOff = document.getElementById("lkOff");
const lkOffTitle = document.getElementById("lkOffTitle");
const lkOffText = document.getElementById("lkOffText");
const lkOffManageBtn = document.getElementById("lkOffManageBtn");
const lkContent = document.getElementById("lkContent");
const lkShowRiwayat = document.getElementById("lkShowRiwayat");
const lkList = document.getElementById("lkList");
const lkMapEl = document.getElementById("lkMap");

const waModal = document.getElementById("waModal");
const waClose = document.getElementById("waClose");
const waDaerahList = document.getElementById("waDaerahList");
const waOptDaerah = document.getElementById("waOptDaerah");
const waOptPdl = document.getElementById("waOptPdl");
const waOptParkir = document.getElementById("waOptParkir");
const waPickerSection = document.getElementById("waPickerSection");
const waPickerHint = document.getElementById("waPickerHint");
const waPickerMapEl = document.getElementById("waPickerMap");
const waPreview = document.getElementById("waPreview");
const waCopyBtn = document.getElementById("waCopyBtn");
const waSendBtn = document.getElementById("waSendBtn");

const toastWrap = document.getElementById("toastWrap");

const navbar = initNavbar({ variant: "tool", mode: "tool", active: "pageLuarKota" });

// === STATE ===
let session = null;
let eventsBound = false;

let flagUnsub = null;
let recordsUnsub = null;
let pdlUnsub = null;

let flagsKnown = false;
let recordsKnown = false;
let pdlKnown = false;
let featureActive = false;
let flagReadError = false;
let recordsError = "";

let records = [];
let globalPdl = null;
let showRiwayat = false;
let selectedId = null;

let map = null;
let layerGroup = null;
const recordLayers = new Map(); // id -> { poly, parkir:[{id, layer}], pdlLayer }
let visibleKey = "";

// State modal Kirim WA
const wa = {
  daerahIds: new Set(),
  includeDaerah: true,
  includePdl: false,
  includeParkir: false,
  pdlSelected: false,
  parkirSelected: new Set(),
  message: ""
};
let waOpen = false;
let waMap = null;
let waLayer = null;

// === UTIL ===
function toast(msg, type = "") {
  const el = document.createElement("div");
  el.className = "toast" + (type ? ` toast-${type}` : "");
  el.textContent = msg;
  toastWrap.appendChild(el);
  setTimeout(() => el.classList.add("is-leaving"), 2600);
  setTimeout(() => el.remove(), 3050);
}

function showGate(name) {
  gateBoot.classList.toggle("hidden", name !== "boot");
  gateLogin.classList.toggle("hidden", name !== "login");
  gateDenied.classList.toggle("hidden", name !== "denied");
  appEl.classList.toggle("hidden", name !== "app");
}

async function copyText(text) {
  const value = String(text || "");
  if (!value) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (_) { /* fallback di bawah */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

function sortRecords(a, b) {
  return String(a.nama || "").localeCompare(String(b.nama || ""), "id", { sensitivity: "base" });
}

function activeRecords() {
  return records.filter((r) => r.status === STATUS_AKTIF).sort(sortRecords);
}

function riwayatRecords() {
  return records.filter((r) => r.status === STATUS_RIWAYAT).sort(sortRecords);
}

// === LOGIN / SESI ===
function pesanLoginError(err) {
  const code = err?.code || "";
  if ([
    "auth/invalid-credential",
    "auth/wrong-password",
    "auth/user-not-found",
    "auth/invalid-login-credentials"
  ].includes(code)) return "Email atau password salah.";
  if (code === "auth/invalid-email") return "Format email tidak valid.";
  if (code === "auth/too-many-requests") return "Terlalu banyak percobaan gagal. Tunggu beberapa saat lalu coba lagi.";
  if (code === "auth/network-request-failed") return "Tidak ada koneksi internet.";
  if (code === "auth/user-disabled") return "Akun ini dinonaktifkan.";
  return err?.message || "Gagal masuk. Coba lagi.";
}

function showLoginError(msg) {
  loginError.textContent = msg;
  loginError.classList.remove("hidden");
}

async function handleLogin(e) {
  e.preventDefault();
  loginError.classList.add("hidden");

  const email = loginEmail.value.trim();
  const password = loginPassword.value;
  if (!email || !password) {
    showLoginError("Email dan password wajib diisi.");
    return;
  }

  loginBtn.disabled = true;
  loginBtn.textContent = "Memeriksa…";

  try {
    await setPersistence(auth, browserLocalPersistence).catch(() => {});
    await signInWithEmailAndPassword(auth, email, password);
    loginPassword.value = "";
    // onAuthStateChanged yang akan membuka halaman
  } catch (err) {
    showLoginError(pesanLoginError(err));
    loginBtn.disabled = false;
    loginBtn.textContent = "Masuk";
  }
}

async function handleLogout() {
  try {
    await signOut(auth);
    toastWrap.innerHTML = "";
  } catch (err) {
    toast("Gagal keluar: " + (err?.message || "coba lagi"), "error");
  }
}

function resetSubscriptions() {
  if (flagUnsub) { flagUnsub(); flagUnsub = null; }
  if (recordsUnsub) { recordsUnsub(); recordsUnsub = null; }
  if (pdlUnsub) { pdlUnsub(); pdlUnsub = null; }
  flagsKnown = false;
  recordsKnown = false;
  pdlKnown = false;
  featureActive = false;
  flagReadError = false;
  recordsError = "";
  records = [];
  globalPdl = null;
  selectedId = null;
  visibleKey = "";
  closeWaModal();
  recordLayers.clear();
  if (layerGroup) layerGroup.clearLayers();
  if (waLayer) waLayer.clearLayers();
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    session = null;
    resetSubscriptions();
    navbar.setVisible(false);
    loginBtn.disabled = false;
    loginBtn.textContent = "Masuk";
    showGate("login");
    setTimeout(() => loginEmail.focus(), 60);
    return;
  }

  showGate("boot");

  const email = (user.email || "").toLowerCase();
  const isSuper = email === SUPER_ADMIN;

  let profile = null;
  try {
    const snap = await get(ref(db, `users/${emailToKey(email)}`));
    profile = snap.exists() ? (snap.val() || {}) : null;
  } catch (err) {
    deniedTitle.textContent = "Gagal memeriksa akses";
    deniedText.textContent = `Profil tidak bisa dibaca dari database (${err?.code || err?.message || "error"}). Periksa koneksi internet lalu muat ulang halaman ini.`;
    showGate("denied");
    return;
  }

  if (!profile && !isSuper) {
    deniedTitle.textContent = "Akun belum terdaftar";
    deniedText.textContent = `Email ${email} belum ada di data anggota Terita. Hubungi Hamba Daerah untuk mendaftarkannya, lalu masuk lagi.`;
    showGate("denied");
    return;
  }

  const roleDaerah = profile?.role_daerah || "";
  const roleKdl = profile?.role_kdl || "";
  const canAccess = isSuper || Object.prototype.hasOwnProperty.call(TIPE1_LABELS, roleDaerah);

  if (!canAccess) {
    const label = TIPE2_LABELS[roleKdl] || roleDaerah || "anggota";
    deniedTitle.textContent = "Tidak punya akses";
    deniedText.textContent = `Halaman ${LUAR_KOTA_LABEL} hanya untuk pengguna tingkat daerah. Akun ${email} tercatat sebagai ${label}.`;
    showGate("denied");
    return;
  }

  session = {
    email,
    name: profile?.name || email.split("@")[0],
    roleDaerah,
    roleKdl,
    isSuper,
    isEditor: isLuarKotaEditor(profile, email)
  };

  enterApp();
});

function enterApp() {
  lkTitle.textContent = LUAR_KOTA_LABEL;
  loginFeatureName.textContent = LUAR_KOTA_LABEL;
  lkOffManageBtn.textContent = `Buka Kelola ${LUAR_KOTA_LABEL}`;
  document.title = `${LUAR_KOTA_LABEL} — Terita`;

  navbar.setVisible(true);
  showGate("app");
  bindEvents();
  subscribeData();
}

// === DATA ===
function subscribeData() {
  resetSubscriptions();

  flagUnsub = onValue(
    ref(db, FEATURE_SETTINGS_PATH),
    (snap) => {
      const flags = snap.val() || {};
      featureActive = Boolean(flags[FEATURE_FLAG]);
      flagReadError = false;
      flagsKnown = true;
      onDataChanged();
    },
    () => {
      featureActive = false;
      flagReadError = true;
      flagsKnown = true;
      onDataChanged();
    }
  );

  recordsUnsub = onValue(
    ref(db, ROOT_PATH),
    (snap) => {
      const raw = snap.val() || {};
      records = Object.entries(raw).map(([key, val]) => normalizeLuarKotaRecord(key, val));
      recordsError = "";
      recordsKnown = true;
      onDataChanged();
    },
    (err) => {
      recordsError = err?.message || "Tidak bisa membaca data";
      recordsKnown = true;
      onDataChanged();
    }
  );

  pdlUnsub = onValue(
    ref(db, PDL_PATH),
    (snap) => {
      const raw = snap.val();
      const lat = Number(raw?.lat);
      const lng = Number(raw?.lng);
      globalPdl = raw && Number.isFinite(lat) && Number.isFinite(lng)
        ? { nama: String(raw.nama || "").trim() || "PDL", lat, lng }
        : null;
      pdlKnown = true;
      onDataChanged();
    },
    () => {
      globalPdl = null;
      pdlKnown = true;
      onDataChanged();
    }
  );
}

function showPanel(name) {
  lkLoading.classList.toggle("hidden", name !== "loading");
  lkError.classList.toggle("hidden", name !== "error");
  lkOff.classList.toggle("hidden", name !== "off");
  lkContent.classList.toggle("hidden", name !== "content");
}

function onDataChanged() {
  if (!flagsKnown || !recordsKnown || !pdlKnown) {
    showPanel("loading");
    return;
  }

  if (!featureActive) {
    closeWaModal();
    const editor = Boolean(session?.isEditor);
    lkOffTitle.textContent = flagReadError
      ? "Fitur tidak bisa diperiksa"
      : `Fitur ${LUAR_KOTA_LABEL} belum diaktifkan`;
    lkOffText.textContent = flagReadError
      ? "Saklar fitur di database belum bisa dibaca. Pastikan aturan database (database.rules.json) sudah dipublikasikan, lalu muat ulang halaman."
      : (editor
          ? `Fitur ${LUAR_KOTA_LABEL} sedang dimatikan. Aktifkan lewat halaman Kelola ${LUAR_KOTA_LABEL} supaya halaman ini bisa dibuka.`
          : `Fitur ${LUAR_KOTA_LABEL} sedang dimatikan oleh pengurus daerah. Hubungi Hamba Daerah untuk mengaktifkannya.`);
    lkOffManageBtn.classList.toggle("hidden", !editor);
    showPanel("off");
    return;
  }

  if (recordsError) {
    closeWaModal();
    lkErrorText.textContent = `Data ${LUAR_KOTA_LABEL} tidak bisa dibaca (${recordsError}). Periksa koneksi internet lalu coba lagi.`;
    showPanel("error");
    return;
  }

  showPanel("content");

  if (selectedId && !records.some((r) => r.id === selectedId)) selectedId = null;
  if (selectedId && !showRiwayat) {
    const sel = records.find((r) => r.id === selectedId);
    if (sel && sel.status === STATUS_RIWAYAT) selectedId = null;
  }

  renderList();
  renderMap();
  requestAnimationFrame(() => {
    if (map && !lkContent.classList.contains("hidden")) map.invalidateSize();
  });
  if (waOpen) refreshWaModal();
}

// === PETA UTAMA ===
function initMap() {
  if (map) return;
  map = L.map("lkMap", { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(map);
  map.createPane("lkPolyLabel");
  map.getPane("lkPolyLabel").style.zIndex = "450";
  map.getPane("lkPolyLabel").style.pointerEvents = "none";
  layerGroup = L.layerGroup().addTo(map);
}

function pointIcon(kind, opts = {}) {
  const cls = ["lk-marker", `lk-marker-${kind}`];
  if (opts.riwayat) cls.push("is-riwayat");
  if (opts.selectable) cls.push("is-selectable");
  if (opts.selected) cls.push("is-selected");
  const inner = kind === "pdl"
    ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 1 0-16 0c0 3 2.7 6.9 8 11.7z"/><circle cx="12" cy="10" r="2.6" fill="currentColor" stroke="none"/></svg>`
    : `<span aria-hidden="true">P</span>`;
  const check = opts.selected ? `<i class="lk-marker-check" aria-hidden="true">&#10003;</i>` : "";
  return L.divIcon({
    className: "lk-marker-wrap",
    html: `<div class="${cls.join(" ")}">${inner}${check}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -16]
  });
}

function pointPopupHtml({ kind, nama, lat, lng, riwayat = false }) {
  const label = kind === "pdl" ? "PDL" : "Parkir";
  const pointUrl = googleMapsPointUrl(lat, lng);
  const routeUrl = googleMapsDirectionsUrl(lat, lng);
  return `<div class="lk-pop">
    <div class="lk-pop-kind lk-pop-kind-${kind}">${label}${riwayat ? " &middot; Riwayat" : ""}</div>
    <div class="lk-pop-title">${escapeHtml(nama)}</div>
    <div class="lk-pop-coord">${escapeHtml(formatCoord(lat, lng))}</div>
    <div class="lk-pop-actions">
      <button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(pointUrl)}">Salin link</button>
      <a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener">Rute</a>
    </div>
  </div>`;
}

function polygonPopupHtml(rec) {
  const isRiwayat = rec.status === STATUS_RIWAYAT;
  const center = centroidOfPolygon(rec.koordinat);
  const link = normalizeMymapsUrl(rec.mymaps_url) || (center ? googleMapsPointUrl(center.lat, center.lng) : "");
  const route = center ? googleMapsDirectionsUrl(center.lat, center.lng) : "";
  return `<div class="lk-pop">
    <div class="lk-pop-kind lk-pop-kind-daerah">Daerah${isRiwayat ? " &middot; Riwayat" : ""}</div>
    <div class="lk-pop-title">${escapeHtml(rec.nama)}</div>
    <div class="lk-pop-coord">${center ? escapeHtml(formatCoord(center.lat, center.lng)) : "Tanpa koordinat"}</div>
    <div class="lk-pop-actions">
      ${link ? `<button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(link)}">Salin link</button>` : ""}
      ${route ? `<a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(route)}" target="_blank" rel="noopener">Rute</a>` : ""}
    </div>
  </div>`;
}

function renderMap() {
  if (lkContent.classList.contains("hidden")) return;
  initMap();
  map.invalidateSize();
  layerGroup.clearLayers();
  recordLayers.clear();
  let globalPdlLayer = null;

  const active = activeRecords();
  const riwayat = showRiwayat ? riwayatRecords() : [];
  const visible = active.concat(riwayat);

  visible.forEach((rec) => {
    const isRiwayat = rec.status === STATUS_RIWAYAT;
    const entry = { poly: null, parkir: [], pdlLayer: null };

    if (rec.koordinat.length >= 3) {
      const poly = L.polygon(rec.koordinat, isRiwayat
        ? { color: "#94a3b8", weight: 2, dashArray: "6 6", fillColor: "#94a3b8", fillOpacity: 0.1 }
        : {
            color: LUAR_KOTA_COLORS.daerah,
            weight: 2.5,
            fillColor: LUAR_KOTA_COLORS.daerah,
            fillOpacity: LUAR_KOTA_COLORS.daerahFill
          });
      poly.bindTooltip(escapeHtml(rec.nama), {
        permanent: true,
        direction: "center",
        className: "lk-poly-label" + (isRiwayat ? " is-riwayat" : ""),
        pane: "lkPolyLabel",
        interactive: false
      });
      poly.bindPopup(polygonPopupHtml(rec), { maxWidth: 260 });
      poly.on("click", () => selectRecord(rec.id, { focus: false }));
      poly.addTo(layerGroup);
      entry.poly = poly;
    }

    rec.parkir.forEach((p) => {
      const marker = L.marker([p.lat, p.lng], {
        icon: pointIcon("parkir", { riwayat: isRiwayat }),
        keyboard: false
      });
      marker.bindPopup(pointPopupHtml({ kind: "parkir", nama: p.nama, lat: p.lat, lng: p.lng, riwayat: isRiwayat }), { maxWidth: 260 });
      marker.addTo(layerGroup);
      entry.parkir.push({ id: p.id, layer: marker });
    });

    if (isRiwayat) {
      const pdl = resolvePdlForRecord(rec, null);
      if (pdl) {
        const marker = L.marker([pdl.lat, pdl.lng], {
          icon: pointIcon("pdl", { riwayat: true }),
          keyboard: false
        });
        marker.bindPopup(pointPopupHtml({ kind: "pdl", nama: pdl.nama, lat: pdl.lat, lng: pdl.lng, riwayat: true }), { maxWidth: 260 });
        marker.addTo(layerGroup);
        entry.pdlLayer = marker;
      }
    }

    recordLayers.set(rec.id, entry);
  });

  // PDL global: satu titik untuk semua daerah aktif.
  if (globalPdl && active.length > 0) {
    const marker = L.marker([globalPdl.lat, globalPdl.lng], {
      icon: pointIcon("pdl"),
      keyboard: false,
      zIndexOffset: 400
    });
    marker.bindPopup(pointPopupHtml({ kind: "pdl", nama: globalPdl.nama, lat: globalPdl.lat, lng: globalPdl.lng }), { maxWidth: 260 });
    marker.addTo(layerGroup);
    globalPdlLayer = marker;
  }

  const key = visible.map((r) => r.id).join("|") + (showRiwayat ? "::riwayat" : "::aktif");
  if (key !== visibleKey) {
    visibleKey = key;
    if (layerGroup.getLayers().length > 0) {
      const bounds = L.featureGroup(layerGroup.getLayers()).getBounds();
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 15 });
    } else {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    }
  }

  updateSelectionStyles();
}

function updateSelectionStyles() {
  recordLayers.forEach((entry, id) => {
    if (!entry.poly) return;
    const rec = records.find((r) => r.id === id);
    if (!rec || rec.status === STATUS_RIWAYAT) return;
    if (id === selectedId) {
      entry.poly.setStyle({ weight: 3.5, color: "#6d28d9", fillOpacity: 0.34 });
      entry.poly.bringToFront();
    } else {
      entry.poly.setStyle({
        weight: 2.5,
        color: LUAR_KOTA_COLORS.daerah,
        fillOpacity: LUAR_KOTA_COLORS.daerahFill
      });
    }
  });
}

function focusRecord(id) {
  const entry = recordLayers.get(id);
  if (!map || !entry) return;
  const layers = [];
  if (entry.poly) layers.push(entry.poly);
  entry.parkir.forEach((p) => layers.push(p.layer));
  if (entry.pdlLayer) layers.push(entry.pdlLayer);
  if (layers.length === 0) return;
  const bounds = L.featureGroup(layers).getBounds();
  map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
}

// === DAFTAR DAERAH ===
function renderList() {
  const active = activeRecords();
  const riwayat = showRiwayat ? riwayatRecords() : [];
  const visible = active.concat(riwayat);

  if (visible.length === 0) {
    const editor = Boolean(session?.isEditor);
    if (records.length === 0) {
      lkList.innerHTML = `<div class="lk-empty">Belum ada daerah ${escapeHtml(LUAR_KOTA_LABEL)} yang ditambahkan.${
        editor ? `<br><a class="btn btn-outline btn-sm" href="kelola-luar-kota.html">Kelola ${escapeHtml(LUAR_KOTA_LABEL)}</a>` : ""
      }</div>`;
    } else {
      lkList.innerHTML = `<div class="lk-empty">Tidak ada daerah aktif.${
        showRiwayat ? "" : "<br>Nyalakan <strong>Tampilkan riwayat</strong> untuk melihat daerah yang sudah diarsipkan."
      }</div>`;
    }
    return;
  }

  lkList.innerHTML = visible.map((rec) => {
    const isRiwayat = rec.status === STATUS_RIWAYAT;
    const selected = rec.id === selectedId;
    const cls = ["lk-card"];
    if (isRiwayat) cls.push("is-riwayat");
    if (selected) cls.push("is-selected");
    return `<article class="${cls.join(" ")}" data-lk-id="${escapeHtml(rec.id)}" tabindex="0" role="button" aria-pressed="${selected}">
      <div class="lk-card-main">
        <div class="lk-card-title">${escapeHtml(rec.nama)}</div>
        <div class="lk-card-meta">
          <span class="lk-pill ${isRiwayat ? "lk-pill-riwayat" : "lk-pill-aktif"}">${isRiwayat ? "Riwayat" : "Aktif"}</span>
        </div>
      </div>
      ${isRiwayat ? "" : `<div class="lk-card-actions"><button type="button" class="btn btn-success btn-sm lk-wa-btn" data-lk-wa="${escapeHtml(rec.id)}">Kirim WA</button></div>`}
    </article>`;
  }).join("");
}

function selectRecord(id, { focus = false } = {}) {
  selectedId = id;
  lkList.querySelectorAll(".lk-card").forEach((el) => {
    const on = el.dataset.lkId === id;
    el.classList.toggle("is-selected", on);
    el.setAttribute("aria-pressed", String(on));
  });
  updateSelectionStyles();
  if (focus) focusRecord(id);
}

// === MODAL KIRIM WA ===
function waCheckedRecords() {
  return activeRecords().filter((r) => wa.daerahIds.has(r.id));
}

function getWaPdl() {
  for (const rec of waCheckedRecords()) {
    const pdl = resolvePdlForRecord(rec, globalPdl);
    if (pdl) return pdl;
  }
  return null;
}

function getWaParkirList() {
  const out = [];
  waCheckedRecords().forEach((rec) => {
    rec.parkir.forEach((p) => {
      out.push({ key: `${rec.id}:${p.id}`, recId: rec.id, recNama: rec.nama, point: p });
    });
  });
  return out;
}

function pruneWaParkirSelection() {
  const allowed = new Set(getWaParkirList().map((item) => item.key));
  [...wa.parkirSelected].forEach((key) => {
    if (!allowed.has(key)) wa.parkirSelected.delete(key);
  });
}

function renderWaDaerahList() {
  const active = activeRecords();
  if (active.length === 0) {
    waDaerahList.innerHTML = `<div class="lk-empty">Belum ada daerah aktif yang bisa dikirim.</div>`;
    return;
  }
  waDaerahList.innerHTML = active.map((rec) => {
    const checked = wa.daerahIds.has(rec.id);
    return `<label class="wa-daerah-row${checked ? " is-checked" : ""}">
      <input type="checkbox" data-wa-daerah="${escapeHtml(rec.id)}" ${checked ? "checked" : ""} />
      <span class="wa-daerah-name">${escapeHtml(rec.nama)}</span>
    </label>`;
  }).join("");
}

function renderWaOptionsState() {
  waOptDaerah.closest(".wa-option")?.classList.toggle("is-checked", wa.includeDaerah);
  waOptPdl.closest(".wa-option")?.classList.toggle("is-checked", wa.includePdl);
  waOptParkir.closest(".wa-option")?.classList.toggle("is-checked", wa.includeParkir);
}

function initWaMap() {
  if (waMap) return;
  waMap = L.map("waPickerMap", { zoomControl: true, attributionControl: false }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(waMap);
  waLayer = L.layerGroup().addTo(waMap);
}

function renderWaPicker() {
  if (!waOpen) return;
  const needPicker = wa.includePdl || wa.includeParkir;
  waPickerSection.classList.toggle("hidden", !needPicker);
  if (!needPicker) return;

  initWaMap();
  waLayer.clearLayers();
  waMap.invalidateSize();

  const recs = waCheckedRecords();
  const hints = [];
  const bounds = [];

  if (recs.length === 0) {
    waPickerHint.textContent = "Pilih minimal satu daerah terlebih dahulu.";
    waMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
    return;
  }

  if (wa.includePdl) {
    const pdl = getWaPdl();
    if (!pdl) {
      wa.pdlSelected = false;
      hints.push("Titik PDL belum diatur, jadi belum ada yang bisa dikirim.");
    } else {
      const marker = L.marker([pdl.lat, pdl.lng], {
        icon: pointIcon("pdl", { selectable: true, selected: wa.pdlSelected }),
        keyboard: false,
        zIndexOffset: 500
      });
      marker.bindTooltip(escapeHtml(pdl.nama), { direction: "top", offset: [0, -14] });
      marker.on("click", () => {
        wa.pdlSelected = !wa.pdlSelected;
        marker.setIcon(pointIcon("pdl", { selectable: true, selected: wa.pdlSelected }));
        updateWaPreview();
      });
      marker.addTo(waLayer);
      bounds.push(L.latLngBounds([pdl.lat, pdl.lng], [pdl.lat, pdl.lng]));
      hints.push("Ketuk titik PDL di peta untuk memilih atau membatalkan.");
    }
  }

  if (wa.includeParkir) {
    const list = getWaParkirList();
    if (list.length === 0) {
      hints.push("Daerah yang dipilih belum punya titik parkir.");
    } else {
      list.forEach((item) => {
        const selected = wa.parkirSelected.has(item.key);
        const marker = L.marker([item.point.lat, item.point.lng], {
          icon: pointIcon("parkir", { selectable: true, selected }),
          keyboard: false
        });
        marker.bindTooltip(escapeHtml(item.point.nama), { direction: "top", offset: [0, -14] });
        marker.on("click", () => {
          if (wa.parkirSelected.has(item.key)) wa.parkirSelected.delete(item.key);
          else wa.parkirSelected.add(item.key);
          marker.setIcon(pointIcon("parkir", { selectable: true, selected: wa.parkirSelected.has(item.key) }));
          updateWaPreview();
        });
        marker.addTo(waLayer);
        bounds.push(L.latLngBounds([item.point.lat, item.point.lng], [item.point.lat, item.point.lng]));
      });
      hints.push("Ketuk titik parkir di peta untuk memilih atau membatalkan.");
    }
  }

  waPickerHint.textContent = hints.join(" ");

  if (bounds.length > 0) {
    const gb = bounds.reduce((acc, b) => acc.extend(b), L.latLngBounds(bounds[0].getSouthWest(), bounds[0].getNorthEast()));
    waMap.fitBounds(gb, { padding: [34, 34], maxZoom: 15, animate: false });
  } else {
    waMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
  }
}

function updateWaPreview() {
  const recs = waCheckedRecords();
  const entries = recs.map((rec) => ({
    nama: rec.nama,
    mymaps_url: rec.mymaps_url,
    koordinat: rec.koordinat,
    parkir: wa.includeParkir
      ? rec.parkir.filter((p) => wa.parkirSelected.has(`${rec.id}:${p.id}`))
      : [],
    pdl: wa.includePdl && wa.pdlSelected ? resolvePdlForRecord(rec, globalPdl) : null
  }));

  const msg = buildWhatsAppMessage({
    entries,
    includeDaerah: wa.includeDaerah,
    includePdl: wa.includePdl,
    includeParkir: wa.includeParkir
  });

  wa.message = msg;
  waPreview.textContent = msg;
  waSendBtn.disabled = !msg;
  waCopyBtn.disabled = !msg;
}

function openWaModal(recordId) {
  const rec = records.find((r) => r.id === recordId && r.status === STATUS_AKTIF);
  if (!rec) return;

  wa.daerahIds = new Set([recordId]);
  wa.includeDaerah = true;
  wa.includePdl = false;
  wa.includeParkir = false;
  wa.pdlSelected = false;
  wa.parkirSelected = new Set();

  waOptDaerah.checked = true;
  waOptPdl.checked = false;
  waOptParkir.checked = false;

  waOpen = true;
  waModal.classList.remove("hidden");

  renderWaDaerahList();
  renderWaOptionsState();
  renderWaPicker();
  updateWaPreview();

  requestAnimationFrame(() => {
    if (waMap) {
      waMap.invalidateSize();
      renderWaPicker();
    }
    waClose.focus();
  });
}

function closeWaModal() {
  if (!waOpen) return;
  waOpen = false;
  waModal.classList.add("hidden");
}

function refreshWaModal() {
  const activeIds = new Set(activeRecords().map((r) => r.id));
  [...wa.daerahIds].forEach((id) => {
    if (!activeIds.has(id)) wa.daerahIds.delete(id);
  });
  pruneWaParkirSelection();
  if (wa.includePdl) wa.pdlSelected = wa.pdlSelected && Boolean(getWaPdl());
  renderWaDaerahList();
  renderWaOptionsState();
  renderWaPicker();
  updateWaPreview();
}

// === EVENT ===
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;

  loginForm.addEventListener("submit", handleLogin);
  btnDeniedLogout.addEventListener("click", handleLogout);
  lkRetryBtn.addEventListener("click", () => window.location.reload());

  lkShowRiwayat.addEventListener("change", () => {
    showRiwayat = lkShowRiwayat.checked;
    if (!showRiwayat && selectedId) {
      const rec = records.find((r) => r.id === selectedId);
      if (rec && rec.status === STATUS_RIWAYAT) selectedId = null;
    }
    renderList();
    renderMap();
  });

  lkList.addEventListener("click", (e) => {
    const waBtn = e.target.closest("[data-lk-wa]");
    if (waBtn) {
      e.stopPropagation();
      openWaModal(waBtn.dataset.lkWa);
      return;
    }
    const card = e.target.closest(".lk-card");
    if (card) selectRecord(card.dataset.lkId, { focus: true });
  });

  lkList.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest(".lk-card");
    if (!card || e.target.closest("button")) return;
    e.preventDefault();
    selectRecord(card.dataset.lkId, { focus: true });
  });

  // Tombol "Salin link" di popup peta
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-lk-copy]");
    if (!btn) return;
    e.preventDefault();
    const ok = await copyText(btn.dataset.lkCopy);
    toast(ok ? "Link disalin." : "Gagal menyalin link.", ok ? "success" : "error");
  });

  // Modal Kirim WA
  waClose.addEventListener("click", closeWaModal);
  waModal.addEventListener("click", (e) => {
    if (e.target === waModal) closeWaModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && waOpen) closeWaModal();
  });

  waDaerahList.addEventListener("change", (e) => {
    const cb = e.target.closest("[data-wa-daerah]");
    if (!cb) return;
    const id = cb.dataset.waDaerah;
    if (cb.checked) wa.daerahIds.add(id);
    else wa.daerahIds.delete(id);
    cb.closest(".wa-daerah-row")?.classList.toggle("is-checked", cb.checked);
    pruneWaParkirSelection();
    if (wa.includePdl) wa.pdlSelected = wa.pdlSelected && Boolean(getWaPdl());
    renderWaPicker();
    updateWaPreview();
  });

  waOptDaerah.addEventListener("change", () => {
    wa.includeDaerah = waOptDaerah.checked;
    renderWaOptionsState();
    updateWaPreview();
  });

  waOptPdl.addEventListener("change", () => {
    wa.includePdl = waOptPdl.checked;
    if (wa.includePdl) wa.pdlSelected = Boolean(getWaPdl());
    renderWaOptionsState();
    renderWaPicker();
    updateWaPreview();
  });

  waOptParkir.addEventListener("change", () => {
    wa.includeParkir = waOptParkir.checked;
    if (!wa.includeParkir) wa.parkirSelected.clear();
    renderWaOptionsState();
    renderWaPicker();
    updateWaPreview();
  });

  waSendBtn.addEventListener("click", () => {
    if (!wa.message) return;
    window.open(buildWhatsAppUrl(wa.message), "_blank", "noopener");
  });

  waCopyBtn.addEventListener("click", async () => {
    if (!wa.message) return;
    const ok = await copyText(wa.message);
    toast(ok ? "Teks pesan disalin." : "Gagal menyalin teks.", ok ? "success" : "error");
  });
}

// Form login harus sudah aktif sebelum sesi ada
bindEvents();
