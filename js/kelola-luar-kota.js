// ============================================================
// HALAMAN KELOLA LUAR KOTA (khusus editor)
// Editor: hamba_daerah, asisten_hamba_daerah, super admin.
// Mengatur saklar fitur, import/import ulang My Maps, titik parkir,
// titik PDL global, rename, arsip/pulihkan, dan log aktivitas.
// ============================================================

import { auth, db, SUPER_ADMIN } from "./firebase-config.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { ref, onValue, get, set, update, remove, push } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { emailToKey, TIPE1_LABELS, TIPE2_LABELS, escapeHtml, buildActivityEntry } from "./core.js";
import { initNavbar } from "./navbar.js";
import { hideBootSkeleton } from "./ui.js";
import {
  LUAR_KOTA_LABEL,
  FEATURE_FLAG,
  FEATURE_SETTINGS_PATH,
  ROOT_PATH,
  PDL_PATH,
  STATUS_AKTIF,
  STATUS_RIWAYAT,
  LUAR_KOTA_COLORS,
  MAX_NAME_LENGTH,
  MAX_POINT_NAME_LENGTH,
  isLuarKotaEditor,
  normalizeMymapsUrl,
  extractMymapsMid,
  fetchKmlFromLink,
  parseKmlText,
  normalizeLuarKotaRecord,
  formatCoord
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
const deniedTitle = document.getElementById("deniedTitle");
const deniedText = document.getElementById("deniedText");
const btnDeniedLogout = document.getElementById("btnDeniedLogout");

const klTitle = document.getElementById("klTitle");
const klViewLink = document.getElementById("klViewLink");
const klLoading = document.getElementById("klLoading");
const klError = document.getElementById("klError");
const klErrorText = document.getElementById("klErrorText");
const klRetryBtn = document.getElementById("klRetryBtn");
const klContent = document.getElementById("klContent");

const klFeatureCard = document.getElementById("klFeatureCard");
const klFeatureName = document.getElementById("klFeatureName");
const klFeatureToggle = document.getElementById("klFeatureToggle");
const klFeatureState = document.getElementById("klFeatureState");

const klPdlBody = document.getElementById("klPdlBody");

const klLinksInput = document.getElementById("klLinksInput");
const klFetchBtn = document.getElementById("klFetchBtn");
const klClearBtn = document.getElementById("klClearBtn");
const klImportResults = document.getElementById("klImportResults");
const klList = document.getElementById("klList");

const pdlModal = document.getElementById("pdlModal");
const pdlModalTitle = document.getElementById("pdlModalTitle");
const pdlClose = document.getElementById("pdlClose");
const pdlNameInput = document.getElementById("pdlNameInput");
const pdlPickMapEl = document.getElementById("pdlPickMap");
const pdlPickStatus = document.getElementById("pdlPickStatus");
const pdlCancel = document.getElementById("pdlCancel");
const pdlSaveBtn = document.getElementById("pdlSaveBtn");

const parkirModal = document.getElementById("parkirModal");
const parkirModalTitle = document.getElementById("parkirModalTitle");
const parkirClose = document.getElementById("parkirClose");
const pkAddBtn = document.getElementById("pkAddBtn");
const pkHint = document.getElementById("pkHint");
const pkList = document.getElementById("pkList");
const pkMapEl = document.getElementById("pkMap");
const parkirDoneBtn = document.getElementById("parkirDoneBtn");

const reimportModal = document.getElementById("reimportModal");
const reimportTitle = document.getElementById("reimportTitle");
const reimportClose = document.getElementById("reimportClose");
const reLinkInput = document.getElementById("reLinkInput");
const reFetchBtn = document.getElementById("reFetchBtn");
const reStatus = document.getElementById("reStatus");
const rePreview = document.getElementById("rePreview");
const reMapEl = document.getElementById("reMap");
const reWarnings = document.getElementById("reWarnings");
const reRefreshParkirWrap = document.getElementById("reRefreshParkirWrap");
const reRefreshParkir = document.getElementById("reRefreshParkir");
const reRefreshParkirSub = document.getElementById("reRefreshParkirSub");
const reRefreshPdlWrap = document.getElementById("reRefreshPdlWrap");
const reRefreshPdl = document.getElementById("reRefreshPdl");
const reRefreshPdlSub = document.getElementById("reRefreshPdlSub");
const rePdlNote = document.getElementById("rePdlNote");
const rePdlChoice = document.getElementById("rePdlChoice");
const rePdlKeep = document.getElementById("rePdlKeep");
const rePdlKeepText = document.getElementById("rePdlKeepText");
const rePdlReplace = document.getElementById("rePdlReplace");
const rePdlReplaceText = document.getElementById("rePdlReplaceText");
const reCancel = document.getElementById("reCancel");
const reSaveBtn = document.getElementById("reSaveBtn");

const textModal = document.getElementById("textModal");
const textModalTitle = document.getElementById("textModalTitle");
const textModalLabel = document.getElementById("textModalLabel");
const textModalInput = document.getElementById("textModalInput");
const textModalCancel = document.getElementById("textModalCancel");
const textModalOk = document.getElementById("textModalOk");

const confirmModal = document.getElementById("confirmModal");
const confirmTitle = document.getElementById("confirmTitle");
const confirmText = document.getElementById("confirmText");
const confirmCancel = document.getElementById("confirmCancel");
const confirmOk = document.getElementById("confirmOk");

const toastWrap = document.getElementById("toastWrap");

const navbar = initNavbar({ variant: "tool", mode: "tool", active: "pageLuarKota", title: `Kelola ${LUAR_KOTA_LABEL}` });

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
let featureBusy = false;

let records = [];
let globalPdl = null;

// Import baru
let importResults = [];
let importSeq = 0;

// Modal PDL
let pdlModalOpen = false;
let pdlMap = null;
let pdlMarker = null;
let pdlPick = null;

// Modal parkir
const pk = {
  recId: null,
  addMode: false,
  map: null,
  layer: null,
  fitPending: false,
  lastMarkerClick: 0
};

// Modal import ulang
const re = {
  recId: null,
  parsed: null,
  normalizedUrl: "",
  warnings: [],
  refreshParkir: true,
  refreshPdl: true,
  pdlChoice: "keep",
  busy: false,
  map: null,
  layer: null
};

// Modal teks & konfirmasi
let textCb = null;
let confirmCb = null;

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
  hideBootSkeleton();
}

function showKlPanel(name) {
  klLoading.classList.toggle("hidden", name !== "loading");
  klError.classList.toggle("hidden", name !== "error");
  klContent.classList.toggle("hidden", name !== "content");
}

function nowIso() {
  return new Date().toISOString();
}

function samePoint(a, b) {
  if (!a || !b) return false;
  const la = Number(a.lat), lb = Number(b.lat);
  const ga = Number(a.lng), gb = Number(b.lng);
  if (![la, lb, ga, gb].every(Number.isFinite)) return false;
  return Math.abs(la - lb) < 1e-5 && Math.abs(ga - gb) < 1e-5;
}

function makeParkirId(idx = 0) {
  return `p_${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}_${idx}`;
}

function sortRecords(a, b) {
  return String(a.nama || "").localeCompare(String(b.nama || ""), "id", { sensitivity: "base" });
}

function activeRecords() {
  return records.filter((r) => r.status === STATUS_AKTIF).sort(sortRecords);
}

function formatDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
  } catch (_) {
    return d.toLocaleString("id-ID");
  }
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

function recordToDb(rec) {
  const out = {
    nama: String(rec.nama || "").trim(),
    mymaps_url: normalizeMymapsUrl(rec.mymaps_url) || String(rec.mymaps_url || ""),
    koordinat: (rec.koordinat || []).map((pair) => [Number(pair[0]), Number(pair[1])]),
    status: rec.status === STATUS_RIWAYAT ? STATUS_RIWAYAT : STATUS_AKTIF,
    dibuat_oleh: rec.dibuat_oleh || "",
    dibuat_pada: rec.dibuat_pada || "",
    diperbarui_oleh: rec.diperbarui_oleh || "",
    diperbarui_pada: rec.diperbarui_pada || ""
  };
  if (rec.diarsipkan_pada) out.diarsipkan_pada = rec.diarsipkan_pada;
  if (rec.pdl_terakhir && Number.isFinite(Number(rec.pdl_terakhir.lat)) && Number.isFinite(Number(rec.pdl_terakhir.lng))) {
    out.pdl_terakhir = {
      nama: String(rec.pdl_terakhir.nama || "").trim() || "PDL",
      lat: Number(rec.pdl_terakhir.lat),
      lng: Number(rec.pdl_terakhir.lng)
    };
  }
  if (Array.isArray(rec.parkir) && rec.parkir.length > 0) {
    const parkir = {};
    rec.parkir.forEach((p, i) => {
      const pid = p.id && /^[A-Za-z0-9_-]{1,64}$/.test(p.id) ? p.id : makeParkirId(i);
      parkir[pid] = {
        nama: String(p.nama || "").trim() || `Parkir ${i + 1}`,
        lat: Number(p.lat),
        lng: Number(p.lng)
      };
    });
    out.parkir = parkir;
  }
  return out;
}

function logAudit(action, { id = "", nama = "" } = {}, detail = "") {
  try {
    const entry = buildActivityEntry({
      actorName: session?.name || "Pengguna",
      actorEmail: session?.email || "",
      action,
      territory: { id, nama },
      detail
    });
    return push(ref(db, "audit_logs"), entry).catch(() => {});
  } catch (_) {
    return Promise.resolve();
  }
}

async function saveRecord(rec, { action = "", detail = "" } = {}) {
  const updated = {
    ...rec,
    diperbarui_oleh: session?.email || "",
    diperbarui_pada: nowIso()
  };
  await set(ref(db, `${ROOT_PATH}/${rec.id}`), recordToDb(updated));
  if (action) logAudit(action, { id: rec.id, nama: updated.nama }, detail);
  return updated;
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

function resetDataState() {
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
  featureBusy = false;
  clearImportResults();
  closeAllModals();
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    session = null;
    resetDataState();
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
  const isEditor = isLuarKotaEditor(profile, email);

  if (!isEditor) {
    const label = TIPE1_LABELS[roleDaerah] || TIPE2_LABELS[roleKdl] || roleDaerah || "anggota";
    deniedTitle.textContent = "Tidak punya akses";
    deniedText.textContent = `Halaman kelola hanya untuk Hamba Daerah, Asisten Hamba Daerah, dan Super Admin. Akun ${email} tercatat sebagai ${label}.`;
    showGate("denied");
    return;
  }

  session = {
    email,
    name: profile?.name || email.split("@")[0],
    roleDaerah,
    roleKdl,
    isSuper,
    isEditor
  };

  enterApp();
});

function enterApp() {
  klTitle.textContent = `Kelola ${LUAR_KOTA_LABEL}`;
  klFeatureName.textContent = LUAR_KOTA_LABEL;
  klViewLink.textContent = `Lihat halaman ${LUAR_KOTA_LABEL}`;
  const wide = Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 0) >= 1024;
  klViewLink.href = (wide ? "desktop.html" : "dashboard.html") + "?page=pageLuarKota";
  document.querySelectorAll(".kl-feature-label").forEach((el) => { el.textContent = LUAR_KOTA_LABEL; });
  document.title = `Kelola ${LUAR_KOTA_LABEL} — Terita`;

  navbar.setVisible(true);
  showGate("app");
  bindEvents();
  subscribeData();
}

// === DATA ===
function subscribeData() {
  resetDataState();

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

function onDataChanged() {
  if (!flagsKnown || !recordsKnown || !pdlKnown) {
    showKlPanel("loading");
    return;
  }
  if (recordsError) {
    showKlPanel("error");
    klErrorText.textContent = `Data ${LUAR_KOTA_LABEL} tidak bisa dibaca (${recordsError}). Pastikan database.rules.json sudah dipublikasikan dan koneksi internet tersambung.`;
    return;
  }
  showKlPanel("content");
  renderFeatureCard();
  renderPdlCard();
  renderList();
  if (pk.recId) syncParkirView();
}

function renderFeatureCard() {
  if (featureBusy) return;
  klFeatureToggle.checked = featureActive;
  klFeatureCard.classList.toggle("is-on", featureActive);
  klFeatureState.textContent = flagReadError ? "Tidak bisa dibaca" : (featureActive ? "Aktif" : "Nonaktif");
}

async function handleFeatureToggle() {
  if (featureBusy) return;
  const next = klFeatureToggle.checked;
  featureBusy = true;
  klFeatureToggle.disabled = true;
  try {
    await set(ref(db, `${FEATURE_SETTINGS_PATH}/${FEATURE_FLAG}`), next);
    featureActive = next;
    flagReadError = false;
    logAudit(
      next ? `Aktifkan Fitur ${LUAR_KOTA_LABEL}` : `Nonaktifkan Fitur ${LUAR_KOTA_LABEL}`,
      {},
      next ? "Saklar fitur dinyalakan." : "Saklar fitur dimatikan."
    );
    toast(next ? `Fitur ${LUAR_KOTA_LABEL} diaktifkan.` : `Fitur ${LUAR_KOTA_LABEL} dimatikan.`, "success");
  } catch (err) {
    klFeatureToggle.checked = featureActive;
    toast(`Gagal mengubah saklar fitur: ${err?.message || "coba lagi"}`, "error");
  } finally {
    featureBusy = false;
    klFeatureToggle.disabled = false;
    renderFeatureCard();
  }
}

// === KARTU PDL GLOBAL ===
function renderPdlCard() {
  if (!globalPdl) {
    klPdlBody.innerHTML = `<div class="lk-empty">Belum ada titik PDL global. Titik PDL dipakai bersama oleh semua daerah aktif.
      <br><button type="button" class="btn btn-primary btn-sm" data-pdl-action="set">Atur Titik PDL</button></div>`;
    return;
  }
  klPdlBody.innerHTML = `<div class="kl-pdl-row">
    <span class="lk-pill lk-pill-pdl">PDL</span>
    <div class="kl-pdl-info">
      <div class="kl-pdl-name">${escapeHtml(globalPdl.nama)}</div>
      <div class="kl-pdl-coord">${escapeHtml(formatCoord(globalPdl.lat, globalPdl.lng))}</div>
    </div>
    <div class="kl-pdl-actions">
      <button type="button" class="btn btn-outline btn-sm" data-pdl-action="move">Pindah</button>
      <button type="button" class="btn btn-outline btn-sm" data-pdl-action="rename">Ubah Nama</button>
      <button type="button" class="btn btn-danger-ghost btn-sm" data-pdl-action="delete">Hapus</button>
    </div>
  </div>`;
}

function handlePdlAction(action) {
  if (action === "set" || action === "move") {
    openPdlModal();
    return;
  }
  if (!globalPdl) return;
  if (action === "rename") {
    openTextModal({
      title: "Ubah Nama Titik PDL",
      label: "Nama titik PDL",
      value: globalPdl.nama,
      maxLength: MAX_NAME_LENGTH,
      onSave: async (val) => {
        if (val === globalPdl.nama) return true;
        await set(ref(db, PDL_PATH), { nama: val, lat: globalPdl.lat, lng: globalPdl.lng });
        logAudit(`Ubah Nama PDL ${LUAR_KOTA_LABEL}`, {}, `PDL: ${val}`);
        toast("Nama titik PDL diperbarui.", "success");
        return true;
      }
    });
    return;
  }
  if (action === "delete") {
    openConfirm({
      title: "Hapus titik PDL global?",
      text: "Titik PDL global akan dihapus. Daerah aktif tidak menampilkan titik PDL sampai diatur lagi. Riwayat tetap memakai snapshot PDL masing-masing.",
      okText: "Hapus PDL",
      okClass: "btn-danger",
      onConfirm: async () => {
        await remove(ref(db, PDL_PATH));
        logAudit(`Hapus PDL ${LUAR_KOTA_LABEL}`, {}, "Titik PDL global dihapus.");
        toast("Titik PDL global dihapus.", "success");
      }
    });
  }
}

// === MODAL PDL ===
function initPdlMap() {
  if (pdlMap) return;
  pdlMap = L.map("pdlPickMap", { zoomControl: true }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(pdlMap);
  pdlMap.on("click", (e) => {
    pdlPick = { lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) };
    renderPdlMarker();
    updatePdlPickStatus();
    pdlSaveBtn.disabled = false;
  });
}

function updatePdlPickStatus() {
  pdlPickStatus.textContent = pdlPick
    ? `Titik dipilih: ${formatCoord(pdlPick.lat, pdlPick.lng)}`
    : "Belum ada titik dipilih. Klik peta untuk memilih lokasi.";
}

function renderPdlMarker() {
  if (pdlMarker) { pdlMarker.remove(); pdlMarker = null; }
  if (!pdlMap || !pdlPick) return;
  pdlMarker = L.marker([pdlPick.lat, pdlPick.lng], {
    draggable: true,
    icon: pointIcon("pdl", { selectable: true, selected: true })
  }).addTo(pdlMap);
  pdlMarker.on("dragend", () => {
    const ll = pdlMarker.getLatLng();
    pdlPick = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) };
    updatePdlPickStatus();
  });
}

function fitPdlMap() {
  if (!pdlMap) return;
  if (pdlPick) {
    pdlMap.setView([pdlPick.lat, pdlPick.lng], 14);
    return;
  }
  const rec = activeRecords().find((r) => r.koordinat.length >= 3);
  if (rec) {
    pdlMap.fitBounds(L.polygon(rec.koordinat).getBounds(), { padding: [30, 30], maxZoom: 14 });
  } else {
    pdlMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  }
}

function openPdlModal() {
  pdlModalOpen = true;
  pdlPick = globalPdl ? { lat: globalPdl.lat, lng: globalPdl.lng } : null;
  pdlModalTitle.textContent = globalPdl ? "Pindah Titik PDL" : "Atur Titik PDL";
  pdlNameInput.value = globalPdl?.nama || "PDL";
  pdlSaveBtn.disabled = !pdlPick;
  pdlSaveBtn.textContent = "Simpan PDL";
  pdlModal.classList.remove("hidden");
  initPdlMap();
  requestAnimationFrame(() => {
    pdlMap.invalidateSize();
    fitPdlMap();
    renderPdlMarker();
    updatePdlPickStatus();
  });
}

function closePdlModal() {
  if (pdlSaveBtn.disabled && pdlModalOpen && pdlSaveBtn.textContent === "Menyimpan…") return;
  pdlModalOpen = false;
  pdlModal.classList.add("hidden");
  pdlSaveBtn.disabled = false;
  pdlSaveBtn.textContent = "Simpan PDL";
}

async function savePdl() {
  const name = pdlNameInput.value.trim().slice(0, MAX_NAME_LENGTH);
  if (!name) {
    toast("Nama titik PDL wajib diisi.", "error");
    pdlNameInput.focus();
    return;
  }
  if (!pdlPick) {
    toast("Klik peta untuk memilih lokasi PDL.", "error");
    return;
  }
  const wasExisting = Boolean(globalPdl);
  pdlSaveBtn.disabled = true;
  pdlSaveBtn.textContent = "Menyimpan…";
  try {
    await set(ref(db, PDL_PATH), { nama: name, lat: pdlPick.lat, lng: pdlPick.lng });
    logAudit(
      wasExisting ? `Pindah Titik PDL ${LUAR_KOTA_LABEL}` : `Atur Titik PDL ${LUAR_KOTA_LABEL}`,
      {},
      `${name} — ${formatCoord(pdlPick.lat, pdlPick.lng)}`
    );
    toast("Titik PDL disimpan.", "success");
    pdlModalOpen = false;
    pdlModal.classList.add("hidden");
  } catch (err) {
    toast(`Gagal menyimpan PDL: ${err?.message || "coba lagi"}`, "error");
  } finally {
    pdlSaveBtn.disabled = false;
    pdlSaveBtn.textContent = "Simpan PDL";
  }
}

// === DAFTAR DAERAH ===
function renderList() {
  const sorted = [...records].sort((a, b) => {
    const ar = a.status === STATUS_RIWAYAT ? 1 : 0;
    const br = b.status === STATUS_RIWAYAT ? 1 : 0;
    if (ar !== br) return ar - br;
    return sortRecords(a, b);
  });

  if (sorted.length === 0) {
    klList.innerHTML = `<div class="lk-empty">Belum ada daerah ${escapeHtml(LUAR_KOTA_LABEL)}. Tempel link My Maps di atas untuk menambahkan.</div>`;
    return;
  }

  klList.innerHTML = sorted.map((rec) => {
    const riwayat = rec.status === STATUS_RIWAYAT;
    let sub = "";
    if (riwayat) {
      if (rec.diarsipkan_pada) sub = `Diarsipkan ${formatDateTime(rec.diarsipkan_pada)}`;
    } else if (rec.diperbarui_pada) {
      sub = `Diperbarui ${formatDateTime(rec.diperbarui_pada)}`;
    }
    return `<div class="kl-row${riwayat ? " is-riwayat" : ""}" data-rec-id="${escapeHtml(rec.id)}">
      <div class="kl-row-main">
        <div class="kl-row-title">${escapeHtml(rec.nama)}</div>
        <div class="kl-row-meta">
          <span class="lk-pill ${riwayat ? "lk-pill-riwayat" : "lk-pill-aktif"}">${riwayat ? "Riwayat" : "Aktif"}</span>
          ${sub ? `<span class="kl-row-sub">${escapeHtml(sub)}</span>` : ""}
        </div>
      </div>
      <div class="kl-row-actions">
        <button type="button" class="btn btn-outline btn-sm" data-rec-action="parkir">Titik Parkir</button>
        <button type="button" class="btn btn-outline btn-sm" data-rec-action="rename">Ubah Nama</button>
        ${riwayat ? "" : `<button type="button" class="btn btn-outline btn-sm" data-rec-action="reimport">Import Ulang</button>`}
        ${riwayat
          ? `<button type="button" class="btn btn-success btn-sm" data-rec-action="restore">Pulihkan</button>`
          : `<button type="button" class="btn btn-danger-ghost btn-sm" data-rec-action="archive">Arsipkan</button>`}
      </div>
    </div>`;
  }).join("");
}

function handleRecAction(rec, action) {
  if (!rec) return;
  if (action === "parkir") { openParkirModal(rec.id); return; }
  if (action === "reimport") { openReimportModal(rec.id); return; }
  if (action === "rename") {
    openTextModal({
      title: "Ubah Nama Daerah",
      label: "Nama daerah",
      value: rec.nama,
      maxLength: MAX_NAME_LENGTH,
      onSave: async (val) => {
        if (val === rec.nama) return true;
        const updated = { ...rec, nama: val };
        await saveRecord(updated, {
          action: `Ubah Nama Daerah ${LUAR_KOTA_LABEL}`,
          detail: `${rec.nama} → ${val}`
        });
        toast("Nama daerah diperbarui.", "success");
        return true;
      }
    });
    return;
  }
  if (action === "archive") {
    const snap = globalPdl ? { nama: globalPdl.nama, lat: globalPdl.lat, lng: globalPdl.lng } : null;
    openConfirm({
      title: "Arsipkan daerah ini?",
      text: snap
        ? `Daerah "${rec.nama}" akan masuk riwayat dan hilang dari daftar aktif. Titik PDL saat ini (${snap.nama}) disimpan sebagai snapshot untuk riwayat. Poligon dan titik parkir tetap tersimpan dan bisa dipulihkan.`
        : `Daerah "${rec.nama}" akan masuk riwayat dan hilang dari daftar aktif. Belum ada titik PDL global, jadi riwayat tidak menampilkan titik PDL. Poligon dan titik parkir tetap tersimpan dan bisa dipulihkan.`,
      okText: "Arsipkan",
      okClass: "btn-primary",
      onConfirm: async () => {
        const updated = {
          ...rec,
          status: STATUS_RIWAYAT,
          diarsipkan_pada: nowIso(),
          pdl_terakhir: snap
        };
        await saveRecord(updated, {
          action: `Arsipkan Daerah ${LUAR_KOTA_LABEL}`,
          detail: snap ? `Snapshot PDL: ${snap.nama}` : "Tanpa PDL global."
        });
        toast(`Daerah "${rec.nama}" diarsipkan.`, "success");
      }
    });
    return;
  }
  if (action === "restore") {
    (async () => {
      try {
        const updated = { ...rec, status: STATUS_AKTIF, diarsipkan_pada: "", pdl_terakhir: null };
        await saveRecord(updated, {
          action: `Pulihkan Daerah ${LUAR_KOTA_LABEL}`,
          detail: "Dikembalikan ke daftar aktif."
        });
        toast(`Daerah "${rec.nama}" dipulihkan.`, "success");
      } catch (err) {
        toast(`Gagal memulihkan: ${err?.message || "coba lagi"}`, "error");
      }
    })();
  }
}

// === MODAL PARKIR ===
function initPkMap() {
  if (pk.map) return;
  pk.map = L.map("pkMap", { zoomControl: true }).setView(DEFAULT_CENTER, 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(pk.map);
  pk.layer = L.layerGroup().addTo(pk.map);
  pk.map.on("click", handlePkMapClick);
}

function updatePkAddBtn() {
  pkAddBtn.classList.toggle("is-active", pk.addMode);
  pkAddBtn.textContent = pk.addMode ? "Selesai Menambah" : "+ Tambah Titik";
  pkHint.textContent = pk.addMode
    ? "Mode tambah aktif: klik peta untuk menambah titik parkir. Tekan tombol lagi untuk berhenti."
    : "Seret marker untuk memindahkan titik. Ubah nama lewat kolom di daftar.";
  pkMapEl.classList.toggle("is-adding", pk.addMode);
}

function fitParkirMap() {
  const rec = records.find((r) => r.id === pk.recId);
  if (!pk.map || !rec) return;
  const layers = [];
  if (rec.koordinat.length >= 3) layers.push(L.polygon(rec.koordinat));
  rec.parkir.forEach((p) => layers.push(L.marker([p.lat, p.lng])));
  if (layers.length === 0) {
    pk.map.setView(DEFAULT_CENTER, 11);
    return;
  }
  pk.map.fitBounds(L.featureGroup(layers).getBounds(), { padding: [30, 30], maxZoom: 16 });
}

function syncParkirView() {
  const rec = records.find((r) => r.id === pk.recId);
  if (!rec) {
    closeParkirModal();
    return;
  }
  parkirModalTitle.textContent = `Titik Parkir — ${rec.nama}`;

  if (rec.parkir.length === 0) {
    pkList.innerHTML = `<div class="lk-empty">Belum ada titik parkir.${
      pk.addMode ? " Klik peta untuk menambah titik." : " Tekan + Tambah Titik lalu klik peta."
    }</div>`;
  } else {
    pkList.innerHTML = rec.parkir.map((p) => `<div class="pk-row" data-pid="${escapeHtml(p.id)}">
      <span class="pk-num" aria-hidden="true">P</span>
      <input class="pk-name-input" type="text" data-pk-name="${escapeHtml(p.id)}" value="${escapeHtml(p.nama)}" maxlength="${MAX_POINT_NAME_LENGTH}" aria-label="Nama titik parkir" />
      <button type="button" class="btn btn-danger-ghost btn-sm pk-del" data-pk-del="${escapeHtml(p.id)}">Hapus</button>
      <span class="pk-coord">${escapeHtml(formatCoord(p.lat, p.lng))}</span>
    </div>`).join("");
  }

  if (!pk.map || !pk.layer) return;
  pk.layer.clearLayers();

  if (rec.koordinat.length >= 3) {
    L.polygon(rec.koordinat, {
      color: LUAR_KOTA_COLORS.daerah,
      weight: 2,
      fillColor: LUAR_KOTA_COLORS.daerah,
      fillOpacity: 0.14,
      interactive: false
    }).addTo(pk.layer);
  }

  if (globalPdl) {
    L.marker([globalPdl.lat, globalPdl.lng], {
      icon: pointIcon("pdl"),
      interactive: false,
      keyboard: false,
      zIndexOffset: -100
    })
      .bindTooltip(`PDL global: ${escapeHtml(globalPdl.nama)}`, { direction: "top", offset: [0, -14] })
      .addTo(pk.layer);
  }

  rec.parkir.forEach((p) => {
    const marker = L.marker([p.lat, p.lng], {
      draggable: true,
      icon: pointIcon("parkir", { selectable: true }),
      keyboard: false
    });
    marker.bindTooltip(escapeHtml(p.nama), { direction: "top", offset: [0, -14] });
    marker.on("click", () => { pk.lastMarkerClick = Date.now(); });
    marker.on("dragend", async () => {
      const ll = marker.getLatLng();
      const lat = +ll.lat.toFixed(6);
      const lng = +ll.lng.toFixed(6);
      const cur = records.find((r) => r.id === pk.recId);
      const pt = cur?.parkir.find((x) => x.id === p.id);
      if (!cur || !pt) return;
      if (Math.abs(pt.lat - lat) < 1e-7 && Math.abs(pt.lng - lng) < 1e-7) return;
      pt.lat = lat;
      pt.lng = lng;
      try {
        await saveRecord(cur, {
          action: `Pindah Titik Parkir ${LUAR_KOTA_LABEL}`,
          detail: `${pt.nama}: ${formatCoord(lat, lng)}`
        });
        syncParkirView();
      } catch (err) {
        toast(`Gagal memindahkan titik: ${err?.message || "coba lagi"}`, "error");
        syncParkirView();
      }
    });
    marker.addTo(pk.layer);
  });

  if (pk.fitPending) {
    fitParkirMap();
    pk.fitPending = false;
  }
}

async function handlePkMapClick(e) {
  if (!pk.addMode || !pk.recId) return;
  if (Date.now() - pk.lastMarkerClick < 300) return;
  const rec = records.find((r) => r.id === pk.recId);
  if (!rec) return;

  const lat = +e.latlng.lat.toFixed(6);
  const lng = +e.latlng.lng.toFixed(6);
  let n = rec.parkir.length + 1;
  let nama = `Parkir ${n}`;
  const used = new Set(rec.parkir.map((p) => p.nama.toLowerCase()));
  while (used.has(nama.toLowerCase())) {
    n++;
    nama = `Parkir ${n}`;
  }

  const point = { id: makeParkirId(rec.parkir.length), nama, lat, lng };
  rec.parkir.push(point);
  try {
    await saveRecord(rec, {
      action: `Tambah Titik Parkir ${LUAR_KOTA_LABEL}`,
      detail: `${nama}: ${formatCoord(lat, lng)}`
    });
    syncParkirView();
  } catch (err) {
    rec.parkir = rec.parkir.filter((p) => p.id !== point.id);
    toast(`Gagal menambah titik: ${err?.message || "coba lagi"}`, "error");
    syncParkirView();
  }
}

function openParkirModal(recId) {
  const rec = records.find((r) => r.id === recId);
  if (!rec) return;
  pk.recId = recId;
  pk.addMode = false;
  pk.fitPending = true;
  updatePkAddBtn();
  parkirModalTitle.textContent = `Titik Parkir — ${rec.nama}`;
  parkirModal.classList.remove("hidden");
  initPkMap();
  requestAnimationFrame(() => {
    pk.map.invalidateSize();
    syncParkirView();
  });
}

function closeParkirModal() {
  pk.recId = null;
  pk.addMode = false;
  pk.fitPending = false;
  parkirModal.classList.add("hidden");
}

async function renameParkirPoint(recId, pid, value) {
  const rec = records.find((r) => r.id === recId);
  const pt = rec?.parkir.find((p) => p.id === pid);
  if (!rec || !pt) return;
  const val = String(value || "").trim().slice(0, MAX_POINT_NAME_LENGTH);
  if (!val) {
    toast("Nama titik tidak boleh kosong.", "error");
    syncParkirView();
    return;
  }
  if (val === pt.nama) return;
  const old = pt.nama;
  pt.nama = val;
  try {
    await saveRecord(rec, {
      action: `Ubah Nama Parkir ${LUAR_KOTA_LABEL}`,
      detail: `${old} → ${val}`
    });
    syncParkirView();
  } catch (err) {
    pt.nama = old;
    toast(`Gagal mengubah nama: ${err?.message || "coba lagi"}`, "error");
    syncParkirView();
  }
}

function confirmDeleteParkirPoint(recId, pid) {
  const rec = records.find((r) => r.id === recId);
  const pt = rec?.parkir.find((p) => p.id === pid);
  if (!rec || !pt) return;
  openConfirm({
    title: "Hapus titik parkir?",
    text: `Titik parkir "${pt.nama}" akan dihapus dari daerah "${rec.nama}". Tindakan ini tidak bisa dibatalkan.`,
    okText: "Hapus titik",
    okClass: "btn-danger",
    onConfirm: async () => {
      const cur = records.find((r) => r.id === recId);
      if (!cur) return;
      cur.parkir = cur.parkir.filter((p) => p.id !== pid);
      await saveRecord(cur, {
        action: `Hapus Titik Parkir ${LUAR_KOTA_LABEL}`,
        detail: `${pt.nama} (${formatCoord(pt.lat, pt.lng)})`
      });
      toast("Titik parkir dihapus.", "success");
      syncParkirView();
    }
  });
}

// === IMPORT BARU ===
function makeImportItem(partial) {
  return {
    id: `imp_${++importSeq}`,
    link: "",
    mid: "",
    normalizedUrl: "",
    status: "ok",
    errors: [],
    warnings: [],
    parsed: null,
    existingId: "",
    existingNama: "",
    existingStatus: "",
    nameValue: "",
    pdlChoice: "keep",
    map: null,
    ...partial
  };
}

function destroyImportItem(item) {
  if (item && item.map) {
    item.map.remove();
    item.map = null;
  }
}

function clearImportResults() {
  importResults.forEach(destroyImportItem);
  importResults = [];
  if (klImportResults) klImportResults.innerHTML = "";
}

function importPdlNotesHtml(item) {
  const pdl = item.parsed.pdl;
  if (!pdl) {
    if (globalPdl) {
      return `<div class="imp-note">KML tidak punya titik PDL; daerah ini akan memakai PDL global (<strong>${escapeHtml(globalPdl.nama)}</strong>).</div>`;
    }
    return `<div class="imp-note is-warn">Belum ada titik PDL, baik di KML maupun global. Atur nanti di kartu <strong>Titik PDL</strong>.</div>`;
  }
  if (!globalPdl) {
    return `<div class="imp-note">PDL global belum ada, jadi akan diatur dari KML ini: <strong>${escapeHtml(pdl.nama)}</strong> (${escapeHtml(formatCoord(pdl.lat, pdl.lng))}).</div>`;
  }
  if (samePoint(globalPdl, pdl)) {
    return `<div class="imp-note">Titik PDL di KML sama dengan PDL global saat ini (<strong>${escapeHtml(globalPdl.nama)}</strong>).</div>`;
  }
  return `<div class="imp-note is-warn">Titik PDL di KML (<strong>${escapeHtml(pdl.nama)}</strong>) berbeda dengan PDL global saat ini (<strong>${escapeHtml(globalPdl.nama)}</strong>). Pilih yang dipakai:</div>
    <div class="imp-pdl-choice">
      <label class="imp-radio"><input type="radio" name="impPdl_${item.id}" value="keep" ${item.pdlChoice !== "replace" ? "checked" : ""} /><span>Tetap pakai PDL global saat ini (${escapeHtml(globalPdl.nama)} — ${escapeHtml(formatCoord(globalPdl.lat, globalPdl.lng))})</span></label>
      <label class="imp-radio"><input type="radio" name="impPdl_${item.id}" value="replace" ${item.pdlChoice === "replace" ? "checked" : ""} /><span>Ganti PDL global dengan PDL dari KML (${escapeHtml(pdl.nama)} — ${escapeHtml(formatCoord(pdl.lat, pdl.lng))})</span></label>
    </div>`;
}

function importResultHtml(item) {
  if (item.status === "error") {
    return `<div class="imp-card is-error" data-imp-id="${item.id}">
      <div class="imp-head">
        <span class="imp-link">${escapeHtml(item.link || item.normalizedUrl)}</span>
        <span class="lk-pill lk-pill-riwayat">Gagal</span>
      </div>
      <ul class="imp-errors">${item.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>
      ${item.warnings && item.warnings.length ? `<ul class="imp-warnings">${item.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>` : ""}
      <div class="imp-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-imp-discard="${item.id}">Buang</button>
      </div>
    </div>`;
  }

  if (item.status === "duplicate") {
    const riwayat = item.existingStatus === STATUS_RIWAYAT;
    return `<div class="imp-card is-duplicate" data-imp-id="${item.id}">
      <div class="imp-head">
        <span class="imp-link">${escapeHtml(item.normalizedUrl || item.link)}</span>
        <span class="lk-pill lk-pill-riwayat">Sudah terdaftar</span>
      </div>
      <div class="imp-note">Link ini sudah terdaftar sebagai <strong>${escapeHtml(item.existingNama)}</strong>${riwayat ? " (riwayat)" : ""}. Satu link My Maps hanya untuk satu daerah.</div>
      <div class="imp-actions">
        ${riwayat
          ? `<span class="re-status">Daerah ini ada di riwayat. Pulihkan dulu dari daftar di bawah kalau ingin mengubahnya.</span>`
          : `<button type="button" class="btn btn-primary btn-sm" data-imp-reimport="${escapeHtml(item.existingId)}">Import Ulang Daerah Ini</button>`}
        <button type="button" class="btn btn-ghost btn-sm" data-imp-discard="${item.id}">Buang</button>
      </div>
    </div>`;
  }

  return `<div class="imp-card" data-imp-id="${item.id}">
    <div class="imp-head">
      <span class="imp-link">${escapeHtml(item.normalizedUrl)}</span>
      <span class="lk-pill lk-pill-aktif">Siap disimpan</span>
    </div>
    ${item.warnings && item.warnings.length ? `<ul class="imp-warnings">${item.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>` : ""}
    <div class="imp-grid">
      <div>
        <div class="imp-field">
          <label for="impName_${item.id}">Nama daerah</label>
          <input type="text" id="impName_${item.id}" data-imp-name="${item.id}" maxlength="${MAX_NAME_LENGTH}" value="${escapeHtml(item.nameValue)}" />
        </div>
        ${importPdlNotesHtml(item)}
      </div>
      <div class="imp-map" id="impMap_${item.id}"></div>
    </div>
    <div class="imp-actions">
      <button type="button" class="btn btn-success btn-sm" data-imp-save="${item.id}">Simpan Daerah</button>
      <button type="button" class="btn btn-ghost btn-sm" data-imp-discard="${item.id}">Buang</button>
    </div>
  </div>`;
}

function initImportMap(item) {
  const el = document.getElementById(`impMap_${item.id}`);
  if (!el || !item.parsed) return;
  const map = L.map(el, { zoomControl: false, attributionControl: false, scrollWheelZoom: false }).setView(DEFAULT_CENTER, 11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);
  const bounds = [];
  if (item.parsed.koordinat.length >= 3) {
    const poly = L.polygon(item.parsed.koordinat, {
      color: LUAR_KOTA_COLORS.daerah,
      weight: 2.5,
      fillColor: LUAR_KOTA_COLORS.daerah,
      fillOpacity: 0.22,
      interactive: false
    }).addTo(map);
    bounds.push(poly.getBounds());
  }
  item.parsed.parkir.forEach((p) => {
    L.marker([p.lat, p.lng], { icon: pointIcon("parkir", { selectable: true }), interactive: false, keyboard: false }).addTo(map);
    bounds.push(L.latLngBounds([p.lat, p.lng], [p.lat, p.lng]));
  });
  if (item.parsed.pdl) {
    L.marker([item.parsed.pdl.lat, item.parsed.pdl.lng], { icon: pointIcon("pdl", { selectable: true }), interactive: false, keyboard: false, zIndexOffset: 400 }).addTo(map);
    bounds.push(L.latLngBounds([item.parsed.pdl.lat, item.parsed.pdl.lng], [item.parsed.pdl.lat, item.parsed.pdl.lng]));
  }
  if (bounds.length > 0) {
    const gb = bounds.reduce((acc, b) => acc.extend(b), L.latLngBounds(bounds[0].getSouthWest(), bounds[0].getNorthEast()));
    map.fitBounds(gb, { padding: [20, 20], maxZoom: 15 });
  }
  item.map = map;
}

function renderImportResults() {
  importResults.forEach(destroyImportItem);
  if (importResults.length === 0) {
    klImportResults.innerHTML = "";
    return;
  }
  klImportResults.innerHTML = importResults.map(importResultHtml).join("");
  importResults.forEach((item) => {
    if (item.status === "ok" && item.parsed) initImportMap(item);
  });
}

async function handleFetchLinks() {
  const raw = klLinksInput.value.trim();
  if (!raw) {
    toast("Tempel minimal satu link Google My Maps.", "error");
    return;
  }
  const tokens = raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const seen = new Set(importResults.filter((it) => it.mid).map((it) => it.mid));
  let pushed = 0;
  let okCount = 0;
  let failCount = 0;
  let dupCount = 0;

  klFetchBtn.disabled = true;
  klFetchBtn.textContent = "Memeriksa…";

  for (const token of tokens) {
    const normalized = normalizeMymapsUrl(token);
    const mid = extractMymapsMid(normalized || token);

    if (!normalized || !mid) {
      importResults.push(makeImportItem({
        link: token,
        status: "error",
        errors: ["Link tidak valid. Pastikan link Google My Maps mengandung parameter mid=..."]
      }));
      pushed++;
      failCount++;
      continue;
    }
    if (seen.has(mid)) {
      dupCount++;
      continue;
    }

    const existing = records.find((r) => extractMymapsMid(r.mymaps_url) === mid);
    if (existing) {
      seen.add(mid);
      importResults.push(makeImportItem({
        link: token,
        mid,
        normalizedUrl: normalized,
        status: "duplicate",
        existingId: existing.id,
        existingNama: existing.nama,
        existingStatus: existing.status
      }));
      pushed++;
      dupCount++;
      continue;
    }

    try {
      const { text } = await fetchKmlFromLink(normalized);
      const parsed = parseKmlText(text, { sourceUrl: normalized, fallbackName: "Daerah Luar Kota" });
      seen.add(mid);
      if (!parsed.ok) {
        importResults.push(makeImportItem({
          link: token,
          mid,
          normalizedUrl: normalized,
          status: "error",
          errors: parsed.errors,
          warnings: parsed.warnings
        }));
        failCount++;
      } else {
        importResults.push(makeImportItem({
          link: token,
          mid,
          normalizedUrl: normalized,
          status: "ok",
          parsed,
          warnings: parsed.warnings,
          nameValue: parsed.nama,
          pdlChoice: "keep"
        }));
        okCount++;
      }
      pushed++;
    } catch (err) {
      seen.add(mid);
      importResults.push(makeImportItem({
        link: token,
        mid,
        normalizedUrl: normalized,
        status: "error",
        errors: [err?.message || "Gagal mengambil KML."]
      }));
      pushed++;
      failCount++;
    }
  }

  klFetchBtn.disabled = false;
  klFetchBtn.textContent = "Ambil & Periksa";
  renderImportResults();

  if (pushed === 0) {
    toast(dupCount > 0 ? "Semua link sudah ada di daftar." : "Tidak ada link yang bisa diperiksa.", "info");
  } else if (failCount > 0) {
    toast(`${okCount} siap, ${failCount} gagal${dupCount ? `, ${dupCount} duplikat` : ""}.`, "error");
  } else {
    toast(`${pushed} link diperiksa${dupCount ? ` (${dupCount} duplikat)` : ""}.`, "success");
  }
  if (pushed > 0) klImportResults.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function saveNewImport(item) {
  if (!item || item.status !== "ok" || !item.parsed) return;
  const nameInput = klImportResults.querySelector(`[data-imp-name="${item.id}"]`);
  const nama = String(nameInput ? nameInput.value : item.nameValue).trim().slice(0, MAX_NAME_LENGTH);
  if (!nama) {
    toast("Nama daerah wajib diisi.", "error");
    if (nameInput) nameInput.focus();
    return;
  }
  item.nameValue = nama;

  const existing = records.find((r) => extractMymapsMid(r.mymaps_url) === item.mid);
  if (existing) {
    item.status = "duplicate";
    item.existingId = existing.id;
    item.existingNama = existing.nama;
    item.existingStatus = existing.status;
    renderImportResults();
    toast(`Link ini sudah terdaftar sebagai "${existing.nama}".`, "error");
    return;
  }

  const saveBtn = klImportResults.querySelector(`[data-imp-save="${item.id}"]`);
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Menyimpan…";
  }

  try {
    const now = nowIso();
    const newKey = push(ref(db, ROOT_PATH)).key;
    const parkir = {};
    item.parsed.parkir.forEach((p, i) => {
      parkir[makeParkirId(i)] = { nama: p.nama, lat: Number(p.lat), lng: Number(p.lng) };
    });
    const record = {
      nama,
      mymaps_url: item.normalizedUrl,
      status: STATUS_AKTIF,
      koordinat: item.parsed.koordinat.map((pair) => [Number(pair[0]), Number(pair[1])]),
      dibuat_oleh: session?.email || "",
      dibuat_pada: now,
      diperbarui_oleh: session?.email || "",
      diperbarui_pada: now
    };
    if (Object.keys(parkir).length > 0) record.parkir = parkir;

    const updates = { [`${ROOT_PATH}/${newKey}`]: record };
    let pdlNote = "Tanpa PDL di KML.";
    if (item.parsed.pdl) {
      const pdl = {
        nama: item.parsed.pdl.nama || "PDL",
        lat: Number(item.parsed.pdl.lat),
        lng: Number(item.parsed.pdl.lng)
      };
      if (!globalPdl) {
        updates[PDL_PATH] = pdl;
        pdlNote = "PDL global diatur dari KML.";
      } else if (!samePoint(globalPdl, pdl)) {
        if (item.pdlChoice === "replace") {
          updates[PDL_PATH] = pdl;
          pdlNote = "PDL global diganti dari KML.";
        } else {
          pdlNote = "PDL global dipertahankan.";
        }
      } else {
        pdlNote = "PDL global sama.";
      }
    }

    await update(ref(db), updates);
    logAudit(
      `Tambah Daerah ${LUAR_KOTA_LABEL}`,
      { id: newKey, nama },
      `${item.parsed.koordinat.length} titik poligon; ${item.parsed.parkir.length} titik parkir; ${pdlNote}`
    );
    destroyImportItem(item);
    importResults = importResults.filter((it) => it.id !== item.id);
    renderImportResults();
    toast(`Daerah "${nama}" berhasil disimpan.`, "success");
  } catch (err) {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Simpan Daerah";
    }
    toast(`Gagal menyimpan: ${err?.message || "coba lagi"}`, "error");
  }
}

// === IMPORT ULANG ===
function setReStatus(text, kind = "") {
  reStatus.textContent = text;
  reStatus.className = "re-status" + (kind ? ` is-${kind}` : "");
}

function openReimportModal(recId) {
  const rec = records.find((r) => r.id === recId && r.status === STATUS_AKTIF);
  if (!rec) return;
  re.recId = recId;
  re.parsed = null;
  re.normalizedUrl = "";
  re.warnings = [];
  re.refreshParkir = true;
  re.refreshPdl = true;
  re.pdlChoice = "keep";
  re.busy = false;

  reimportTitle.textContent = `Import Ulang — ${rec.nama}`;
  reLinkInput.value = rec.mymaps_url || "";
  setReStatus("Tempel link My Maps daerah ini, lalu klik Ambil KML.");
  rePreview.classList.add("hidden");
  reWarnings.innerHTML = "";
  rePdlChoice.classList.add("hidden");
  rePdlNote.textContent = "";
  rePdlNote.className = "re-status";
  reSaveBtn.disabled = true;
  reSaveBtn.textContent = "Simpan Import Ulang";
  reFetchBtn.disabled = false;
  reFetchBtn.textContent = "Ambil KML";
  reimportModal.classList.remove("hidden");
}

function closeReimportModal() {
  if (re.busy) return;
  re.recId = null;
  re.parsed = null;
  reimportModal.classList.add("hidden");
}

function updateRePdlChoiceVisibility() {
  const parsed = re.parsed;
  if (!parsed || !parsed.pdl) {
    rePdlChoice.classList.add("hidden");
    return;
  }
  const checked = reRefreshPdl.checked && !reRefreshPdl.disabled;
  const conflict = globalPdl && !samePoint(globalPdl, parsed.pdl);
  if (conflict) {
    if (checked) {
      rePdlNote.textContent = "Titik PDL di KML berbeda dengan PDL global saat ini. Pilih salah satu:";
      rePdlNote.className = "re-status";
      rePdlChoice.classList.remove("hidden");
      rePdlKeepText.textContent = `Tetap pakai PDL global saat ini (${globalPdl.nama} — ${formatCoord(globalPdl.lat, globalPdl.lng)})`;
      rePdlReplaceText.textContent = `Ganti PDL global dengan PDL dari KML (${parsed.pdl.nama} — ${formatCoord(parsed.pdl.lat, parsed.pdl.lng)})`;
      rePdlKeep.checked = re.pdlChoice !== "replace";
      rePdlReplace.checked = re.pdlChoice === "replace";
    } else {
      rePdlNote.textContent = `PDL global tetap (${globalPdl.nama}); tidak diperbarui dari KML.`;
      rePdlNote.className = "re-status";
      rePdlChoice.classList.add("hidden");
    }
    return;
  }
  if (!globalPdl) {
    rePdlNote.textContent = checked
      ? "PDL global belum ada, jadi akan diatur dari KML ini."
      : "PDL global tidak diubah.";
    rePdlNote.className = "re-status" + (checked ? " is-ok" : "");
  } else {
    rePdlNote.textContent = checked
      ? `Titik PDL di KML sama dengan PDL global saat ini (${globalPdl.nama}).`
      : "PDL global tidak diubah.";
    rePdlNote.className = "re-status" + (checked ? " is-ok" : "");
  }
  rePdlChoice.classList.add("hidden");
}

function renderReimportMap() {
  if (!re.map) {
    re.map = L.map("reMap", { zoomControl: true, attributionControl: false }).setView(DEFAULT_CENTER, 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(re.map);
    re.layer = L.layerGroup().addTo(re.map);
  }
  re.map.invalidateSize();
  re.layer.clearLayers();

  const rec = records.find((r) => r.id === re.recId);
  const parsed = re.parsed;
  if (!rec || !parsed) return;
  const bounds = [];

  if (rec.koordinat.length >= 3) {
    L.polygon(rec.koordinat, {
      color: "#94a3b8",
      weight: 2,
      dashArray: "6 6",
      fillColor: "#94a3b8",
      fillOpacity: 0.06,
      interactive: false
    }).addTo(re.layer);
  }
  if (parsed.koordinat.length >= 3) {
    const poly = L.polygon(parsed.koordinat, {
      color: LUAR_KOTA_COLORS.daerah,
      weight: 2.5,
      fillColor: LUAR_KOTA_COLORS.daerah,
      fillOpacity: 0.22,
      interactive: false
    }).addTo(re.layer);
    bounds.push(poly.getBounds());
  }
  parsed.parkir.forEach((p) => {
    L.marker([p.lat, p.lng], { icon: pointIcon("parkir", { selectable: true }), interactive: false, keyboard: false }).addTo(re.layer);
    bounds.push(L.latLngBounds([p.lat, p.lng], [p.lat, p.lng]));
  });
  if (parsed.pdl) {
    L.marker([parsed.pdl.lat, parsed.pdl.lng], { icon: pointIcon("pdl", { selectable: true }), interactive: false, keyboard: false, zIndexOffset: 400 }).addTo(re.layer);
    bounds.push(L.latLngBounds([parsed.pdl.lat, parsed.pdl.lng], [parsed.pdl.lat, parsed.pdl.lng]));
  }

  if (bounds.length > 0) {
    const gb = bounds.reduce((acc, b) => acc.extend(b), L.latLngBounds(bounds[0].getSouthWest(), bounds[0].getNorthEast()));
    re.map.fitBounds(gb, { padding: [26, 26], maxZoom: 16 });
  } else if (rec.koordinat.length >= 3) {
    re.map.fitBounds(L.polygon(rec.koordinat).getBounds(), { padding: [26, 26], maxZoom: 16 });
  }
}

function renderReimportPreview() {
  const rec = records.find((r) => r.id === re.recId);
  const parsed = re.parsed;
  if (!rec || !parsed) return;

  rePreview.classList.remove("hidden");
  reSaveBtn.disabled = false;

  if (re.warnings.length > 0) {
    reWarnings.innerHTML = re.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("");
    reWarnings.classList.remove("hidden");
  } else {
    reWarnings.innerHTML = "";
    reWarnings.classList.add("hidden");
  }

  if (parsed.parkir.length === 0) {
    re.refreshParkir = false;
    reRefreshParkir.checked = false;
    reRefreshParkir.disabled = true;
    reRefreshParkirWrap.classList.add("is-disabled");
    reRefreshParkirSub.textContent = "KML ini tidak berisi titik parkir; titik parkir lama tidak diubah.";
  } else {
    re.refreshParkir = true;
    reRefreshParkir.disabled = false;
    reRefreshParkirWrap.classList.remove("is-disabled");
    reRefreshParkir.checked = true;
    reRefreshParkirSub.textContent = `Titik parkir lama akan diganti dengan ${parsed.parkir.length} titik parkir dari KML. Kosongkan centang kalau hanya ingin memperbaiki poligon.`;
  }

  const pdl = parsed.pdl;
  if (!pdl) {
    re.refreshPdl = false;
    reRefreshPdl.checked = false;
    reRefreshPdl.disabled = true;
    reRefreshPdlWrap.classList.add("is-disabled");
    reRefreshPdlSub.textContent = "KML ini tidak punya titik PDL; PDL global tidak berubah.";
    rePdlNote.textContent = globalPdl
      ? `KML ini tidak punya titik PDL; PDL global tetap (${globalPdl.nama}).`
      : "KML ini tidak punya titik PDL dan PDL global belum ada.";
    rePdlNote.className = "re-status";
  } else {
    re.refreshPdl = true;
    reRefreshPdl.disabled = false;
    reRefreshPdlWrap.classList.remove("is-disabled");
    reRefreshPdl.checked = true;
    reRefreshPdlSub.textContent = `PDL di KML: ${pdl.nama} (${formatCoord(pdl.lat, pdl.lng)}).`;
  }

  updateRePdlChoiceVisibility();
  renderReimportMap();
}

async function handleReimportFetch() {
  const rec = records.find((r) => r.id === re.recId);
  if (!rec) return;

  const raw = reLinkInput.value.trim();
  const normalized = normalizeMymapsUrl(raw);
  const mid = extractMymapsMid(normalized || raw);
  if (!normalized || !mid) {
    re.parsed = null;
    rePreview.classList.add("hidden");
    reSaveBtn.disabled = true;
    setReStatus("Link My Maps tidak valid. Pastikan link mengandung parameter mid=...", "error");
    return;
  }

  const other = records.find((r) => r.id !== rec.id && extractMymapsMid(r.mymaps_url) === mid);
  if (other) {
    re.parsed = null;
    rePreview.classList.add("hidden");
    reSaveBtn.disabled = true;
    setReStatus(`Link ini sudah dipakai daerah lain ("${other.nama}"). Satu link My Maps hanya untuk satu daerah.`, "error");
    return;
  }

  reFetchBtn.disabled = true;
  reFetchBtn.textContent = "Mengambil…";
  setReStatus("Mengambil KML dari Google My Maps…");

  try {
    const { text } = await fetchKmlFromLink(normalized);
    const parsed = parseKmlText(text, { sourceUrl: normalized, fallbackName: rec.nama });
    if (!parsed.ok) {
      re.parsed = null;
      rePreview.classList.add("hidden");
      reSaveBtn.disabled = true;
      setReStatus("KML tidak bisa dipakai: " + parsed.errors.join(" "), "error");
      return;
    }
    re.parsed = parsed;
    re.normalizedUrl = normalized;
    re.warnings = parsed.warnings || [];
    re.pdlChoice = "keep";
    renderReimportPreview();
    setReStatus("KML terbaca. Periksa pilihan di bawah lalu simpan.", "ok");
  } catch (err) {
    re.parsed = null;
    rePreview.classList.add("hidden");
    reSaveBtn.disabled = true;
    setReStatus(err?.message || "Gagal mengambil KML.", "error");
  } finally {
    reFetchBtn.disabled = false;
    reFetchBtn.textContent = "Ambil KML";
  }
}

async function saveReimport() {
  const rec = records.find((r) => r.id === re.recId);
  const parsed = re.parsed;
  if (!rec || !parsed || re.busy) return;

  re.busy = true;
  reSaveBtn.disabled = true;
  reSaveBtn.textContent = "Menyimpan…";

  try {
    const now = nowIso();
    const refreshParkir = re.refreshParkir && reRefreshParkir.checked && !reRefreshParkir.disabled && parsed.parkir.length > 0;

    const updated = {
      ...rec,
      mymaps_url: re.normalizedUrl || rec.mymaps_url,
      koordinat: parsed.koordinat.map((pair) => [Number(pair[0]), Number(pair[1])]),
      diperbarui_oleh: session?.email || "",
      diperbarui_pada: now
    };
    if (refreshParkir) {
      updated.parkir = parsed.parkir.map((p, i) => ({
        id: makeParkirId(i),
        nama: p.nama,
        lat: Number(p.lat),
        lng: Number(p.lng)
      }));
    }

    const updates = { [`${ROOT_PATH}/${rec.id}`]: recordToDb(updated) };
    const notes = ["Poligon diperbarui", refreshParkir ? "parkir diperbarui dari KML" : "parkir dipertahankan"];

    const refreshPdl = re.refreshPdl && reRefreshPdl.checked && !reRefreshPdl.disabled && Boolean(parsed.pdl);
    let pdlNote = "PDL tidak diubah";
    if (refreshPdl) {
      const pdl = {
        nama: parsed.pdl.nama || "PDL",
        lat: Number(parsed.pdl.lat),
        lng: Number(parsed.pdl.lng)
      };
      if (!globalPdl) {
        updates[PDL_PATH] = pdl;
        pdlNote = "PDL global diatur dari KML";
      } else if (!samePoint(globalPdl, pdl)) {
        if (re.pdlChoice === "replace") {
          updates[PDL_PATH] = pdl;
          pdlNote = "PDL global diganti dari KML";
        } else {
          pdlNote = "PDL global tetap";
        }
      } else {
        pdlNote = "PDL global sama";
      }
    } else if (!parsed.pdl) {
      pdlNote = "KML tanpa PDL";
    }
    notes.push(pdlNote);

    await update(ref(db), updates);
    logAudit(`Import Ulang Daerah ${LUAR_KOTA_LABEL}`, { id: rec.id, nama: rec.nama }, notes.join("; ") + ".");
    toast(`Daerah "${rec.nama}" berhasil diperbarui.`, "success");
    re.busy = false;
    closeReimportModal();
  } catch (err) {
    re.busy = false;
    setReStatus(`Gagal menyimpan: ${err?.message || "coba lagi"}`, "error");
    toast(`Gagal menyimpan import ulang: ${err?.message || "coba lagi"}`, "error");
  } finally {
    re.busy = false;
    reSaveBtn.disabled = !re.parsed;
    reSaveBtn.textContent = "Simpan Import Ulang";
  }
}

// === MODAL TEKS & KONFIRMASI ===
function openTextModal({ title, label, value = "", maxLength = 120, placeholder = "", okText = "Simpan", onSave }) {
  textModalTitle.textContent = title;
  textModalLabel.textContent = label;
  textModalInput.maxLength = maxLength;
  textModalInput.placeholder = placeholder;
  textModalInput.value = value;
  textModalOk.textContent = okText;
  textModalOk.disabled = false;
  textCb = onSave;
  textModal.classList.remove("hidden");
  setTimeout(() => {
    textModalInput.focus();
    textModalInput.select();
  }, 30);
}

function closeTextModal() {
  if (textModalOk.disabled) return;
  textModal.classList.add("hidden");
  textCb = null;
}

async function submitTextModal() {
  const val = textModalInput.value.trim();
  if (!val) {
    toast("Nama tidak boleh kosong.", "error");
    textModalInput.focus();
    return;
  }
  if (!textCb) return;
  textModalOk.disabled = true;
  try {
    const ok = await textCb(val);
    if (ok !== false) {
      textModal.classList.add("hidden");
      textCb = null;
    }
  } catch (err) {
    toast(`Gagal menyimpan: ${err?.message || "coba lagi"}`, "error");
  } finally {
    textModalOk.disabled = false;
  }
}

function openConfirm({ title, text, okText = "Hapus", okClass = "btn-danger", onConfirm }) {
  confirmTitle.textContent = title;
  confirmText.textContent = text;
  confirmOk.textContent = okText;
  confirmOk.className = "btn " + okClass;
  confirmOk.disabled = false;
  confirmCb = onConfirm;
  confirmModal.classList.remove("hidden");
  confirmCancel.focus();
}

function closeConfirmModal() {
  if (confirmOk.disabled) return;
  confirmModal.classList.add("hidden");
  confirmCb = null;
}

async function submitConfirmModal() {
  if (!confirmCb) return;
  confirmOk.disabled = true;
  try {
    await confirmCb();
    confirmOk.disabled = false;
    closeConfirmModal();
  } catch (err) {
    confirmOk.disabled = false;
    toast(`Gagal: ${err?.message || "coba lagi"}`, "error");
  }
}

function closeAllModals() {
  pdlModalOpen = false;
  pdlModal.classList.add("hidden");
  parkirModal.classList.add("hidden");
  reimportModal.classList.add("hidden");
  textModal.classList.add("hidden");
  confirmModal.classList.add("hidden");
  pk.recId = null;
  pk.addMode = false;
  re.recId = null;
  re.parsed = null;
  textCb = null;
  confirmCb = null;
}

// === EVENT ===
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;

  loginForm.addEventListener("submit", handleLogin);
  btnDeniedLogout.addEventListener("click", handleLogout);
  klRetryBtn.addEventListener("click", () => window.location.reload());

  // Saklar fitur
  klFeatureToggle.addEventListener("change", handleFeatureToggle);

  // PDL global
  klPdlBody.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-pdl-action]");
    if (btn) handlePdlAction(btn.dataset.pdlAction);
  });

  // Import baru
  klFetchBtn.addEventListener("click", handleFetchLinks);
  klClearBtn.addEventListener("click", () => {
    klLinksInput.value = "";
    clearImportResults();
  });

  klImportResults.addEventListener("input", (e) => {
    const input = e.target.closest("[data-imp-name]");
    if (!input) return;
    const item = importResults.find((it) => it.id === input.dataset.impName);
    if (item) item.nameValue = input.value;
  });

  klImportResults.addEventListener("change", (e) => {
    const radio = e.target.closest('input[type="radio"][name^="impPdl_"]');
    if (!radio) return;
    const card = radio.closest("[data-imp-id]");
    const item = importResults.find((it) => it.id === card?.dataset.impId);
    if (item) item.pdlChoice = radio.value === "replace" ? "replace" : "keep";
  });

  klImportResults.addEventListener("click", (e) => {
    const saveBtn = e.target.closest("[data-imp-save]");
    if (saveBtn) {
      const item = importResults.find((it) => it.id === saveBtn.dataset.impSave);
      saveNewImport(item);
      return;
    }
    const discardBtn = e.target.closest("[data-imp-discard]");
    if (discardBtn) {
      const item = importResults.find((it) => it.id === discardBtn.dataset.impDiscard);
      if (item) destroyImportItem(item);
      importResults = importResults.filter((it) => it.id !== discardBtn.dataset.impDiscard);
      renderImportResults();
      return;
    }
    const reimportBtn = e.target.closest("[data-imp-reimport]");
    if (reimportBtn) {
      openReimportModal(reimportBtn.dataset.impReimport);
    }
  });

  // Daftar daerah
  klList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rec-action]");
    if (!btn) return;
    const row = btn.closest("[data-rec-id]");
    const rec = records.find((r) => r.id === row?.dataset.recId);
    handleRecAction(rec, btn.dataset.recAction);
  });

  // Modal PDL
  pdlClose.addEventListener("click", closePdlModal);
  pdlCancel.addEventListener("click", closePdlModal);
  pdlSaveBtn.addEventListener("click", savePdl);
  pdlModal.addEventListener("click", (e) => {
    if (e.target === pdlModal) closePdlModal();
  });

  // Modal parkir
  parkirClose.addEventListener("click", closeParkirModal);
  parkirDoneBtn.addEventListener("click", closeParkirModal);
  parkirModal.addEventListener("click", (e) => {
    if (e.target === parkirModal) closeParkirModal();
  });
  pkAddBtn.addEventListener("click", () => {
    pk.addMode = !pk.addMode;
    updatePkAddBtn();
    syncParkirView();
  });
  pkList.addEventListener("change", (e) => {
    const input = e.target.closest("[data-pk-name]");
    if (!input || !pk.recId) return;
    renameParkirPoint(pk.recId, input.dataset.pkName, input.value);
  });
  pkList.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.closest("[data-pk-name]")) {
      e.preventDefault();
      e.target.blur();
    }
  });
  pkList.addEventListener("click", (e) => {
    const del = e.target.closest("[data-pk-del]");
    if (del && pk.recId) confirmDeleteParkirPoint(pk.recId, del.dataset.pkDel);
  });

  // Modal import ulang
  reimportClose.addEventListener("click", closeReimportModal);
  reCancel.addEventListener("click", closeReimportModal);
  reimportModal.addEventListener("click", (e) => {
    if (e.target === reimportModal) closeReimportModal();
  });
  reFetchBtn.addEventListener("click", handleReimportFetch);
  reLinkInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleReimportFetch();
    }
  });
  reRefreshParkir.addEventListener("change", () => {
    re.refreshParkir = reRefreshParkir.checked;
  });
  reRefreshPdl.addEventListener("change", () => {
    re.refreshPdl = reRefreshPdl.checked;
    updateRePdlChoiceVisibility();
  });
  rePdlChoice.addEventListener("change", (e) => {
    const radio = e.target.closest('input[name="rePdlChoice"]');
    if (!radio) return;
    re.pdlChoice = radio.value === "replace" ? "replace" : "keep";
  });
  reSaveBtn.addEventListener("click", saveReimport);

  // Modal teks
  textModalCancel.addEventListener("click", closeTextModal);
  textModalOk.addEventListener("click", submitTextModal);
  textModalInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitTextModal();
    }
  });
  textModal.addEventListener("click", (e) => {
    if (e.target === textModal) closeTextModal();
  });

  // Modal konfirmasi
  confirmCancel.addEventListener("click", closeConfirmModal);
  confirmOk.addEventListener("click", submitConfirmModal);
  confirmModal.addEventListener("click", (e) => {
    if (e.target === confirmModal) closeConfirmModal();
  });

  // Escape menutup modal paling atas
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!confirmModal.classList.contains("hidden")) { closeConfirmModal(); return; }
    if (!textModal.classList.contains("hidden")) { closeTextModal(); return; }
    if (!reimportModal.classList.contains("hidden")) { closeReimportModal(); return; }
    if (!parkirModal.classList.contains("hidden")) { closeParkirModal(); return; }
    if (!pdlModal.classList.contains("hidden")) { closePdlModal(); }
  });
}

// Form login harus sudah aktif sebelum sesi ada
bindEvents();
