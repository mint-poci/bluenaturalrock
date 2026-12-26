// ============================================================
// HALAMAN KELOLA LUAR KOTA (section SPA #pageKelolaLuarKota, khusus editor)
// Editor: hamba_daerah, asisten_hamba_daerah, super admin.
// Satu event = satu tanggal: pilih/buat/hapus event, atur PDL event,
// import/import ulang My Maps, titik parkir, rename, hapus daerah, log.
// Event yang sudah lewat hanya bisa dilihat.
// Dipanggil dari js/app.js & js/desktop.js setelah login (lazy).
// ============================================================

import { db, SUPER_ADMIN } from "./firebase-config.js";
import { ref, onValue, set, update, remove, push } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { escapeHtml, buildActivityEntry } from "./core.js";
import { showToast } from "./ui.js";
import {
  LUAR_KOTA_LABEL,
  FEATURE_FLAG,
  FEATURE_SETTINGS_PATH,
  EVENTS_PATH,
  LUAR_KOTA_COLORS,
  MAX_NAME_LENGTH,
  MAX_POINT_NAME_LENGTH,
  isLuarKotaEditor,
  normalizeMymapsUrl,
  extractMymapsMid,
  fetchKmlFromLink,
  parseKmlText,
  normalizeEvents,
  isValidDateKey,
  todayKey,
  isPastDateKey,
  pickEventDate,
  formatEventDate,
  eventPath,
  eventPdlPath,
  eventDaerahPath,
  daerahItemPath,
  formatCoord
} from "./luar-kota-core.js";
import { createKelolaBagianPanel } from "./luar-kota-kelola-bagian.js";

const DEFAULT_CENTER = [-6.9, 109.2];
const DEFAULT_ZOOM = 10;

export function createKelolaLuarKotaPage({ profile = null, user = null } = {}) {
  const email = String(user?.email || profile?.email || "").toLowerCase();
  const isSuper = email === SUPER_ADMIN;
  const roleDaerah = profile?.role_daerah || "";
  const roleKdl = profile?.role_kdl || "";
  const isEditor = isLuarKotaEditor(profile, email);

  // === ELEMEN ===
const klLoading = document.getElementById("klLoading");
const klError = document.getElementById("klError");
const klErrorText = document.getElementById("klErrorText");
const klRetryBtn = document.getElementById("klRetryBtn");
const klContent = document.getElementById("klContent");

const klFeatureCard = document.getElementById("klFeatureCard");
const klFeatureName = document.getElementById("klFeatureName");
const klFeatureToggle = document.getElementById("klFeatureToggle");
const klFeatureState = document.getElementById("klFeatureState");

const klPdlCard = document.getElementById("klPdlCard");
const klPdlBody = document.getElementById("klPdlBody");
const klImportCard = document.getElementById("klImportCard");
const klListCard = document.getElementById("klListCard");
const klEventSelect = document.getElementById("klEventSelect");
const klNewEventBtn = document.getElementById("klNewEventBtn");
const klDeleteEventBtn = document.getElementById("klDeleteEventBtn");
const klEventBadge = document.getElementById("klEventBadge");
const klReadonlyNote = document.getElementById("klReadonlyNote");

const eventModal = document.getElementById("eventModal");
const eventClose = document.getElementById("eventClose");
const eventDateInput = document.getElementById("eventDateInput");
const eventDateStatus = document.getElementById("eventDateStatus");
const eventCancel = document.getElementById("eventCancel");
const eventSaveBtn = document.getElementById("eventSaveBtn");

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

if (!klContent || !klList) {
  return { refresh() {}, destroy() {} };
}

// === STATE ===
const session = {
  email,
  name: profile?.name || (email ? email.split("@")[0] : "Pengguna"),
  roleDaerah,
  roleKdl,
  isSuper,
  isEditor
};
let eventsBound = false;

let flagUnsub = null;
let eventsUnsub = null;
let flagsKnown = false;
let eventsKnown = false;
let rawEventsMap = {};
let bagianPanel = null;
let featureActive = false;
let flagReadError = false;
let eventsError = "";
let featureBusy = false;

let events = [];
let selectedDate = "";
let pendingSelectDate = "";

// Import baru
let importResults = [];
let importSeq = 0;

// Modal PDL
let pdlModalOpen = false;
let pdlDate = "";
let pdlMap = null;
let pdlMarker = null;
let pdlPick = null;

// Modal parkir
const pk = {
  recId: null,
  date: "",
  addMode: false,
  map: null,
  layer: null,
  fitPending: false,
  lastMarkerClick: 0
};

// Modal import ulang
const re = {
  recId: null,
  date: "",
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

// Modal event & teks & konfirmasi
let eventModalOpen = false;
let textCb = null;
let confirmCb = null;

// === UTIL ===
function toast(msg, type = "") {
  showToast(msg, type || "info");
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

function eventOf(date) {
  return events.find((ev) => ev.date === date) || null;
}

function currentEvent() {
  return eventOf(selectedDate);
}

function eventRecords() {
  const ev = currentEvent();
  return ev ? ev.daerah : [];
}

function pdlOf(date) {
  const ev = eventOf(date);
  return ev ? ev.pdl : null;
}

function eventPdl() {
  return pdlOf(selectedDate);
}

function findRecord(recId, date = selectedDate) {
  const ev = eventOf(date);
  return ev ? ev.daerah.find((r) => r.id === recId) || null : null;
}

function isReadOnly() {
  return isPastDateKey(selectedDate, todayKey());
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
    dibuat_oleh: rec.dibuat_oleh || "",
    dibuat_pada: rec.dibuat_pada || "",
    diperbarui_oleh: rec.diperbarui_oleh || "",
    diperbarui_pada: rec.diperbarui_pada || ""
  };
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

async function saveRecord(rec, { date = selectedDate, action = "", detail = "" } = {}) {
  const updated = {
    ...rec,
    diperbarui_oleh: session?.email || "",
    diperbarui_pada: nowIso()
  };
  await set(ref(db, daerahItemPath(date, rec.id)), recordToDb(updated));
  if (action) logAudit(action, { id: rec.id, nama: updated.nama }, detail);
  return updated;
}

function resetDataState() {
  if (flagUnsub) { flagUnsub(); flagUnsub = null; }
  if (eventsUnsub) { eventsUnsub(); eventsUnsub = null; }
  flagsKnown = false;
  eventsKnown = false;
  featureActive = false;
  flagReadError = false;
  eventsError = "";
  events = [];
  rawEventsMap = {};
  bagianPanel?.closeModals();
  selectedDate = "";
  pendingSelectDate = "";
  featureBusy = false;
  clearImportResults();
  closeAllModals();
}

function start() {
  klFeatureName.textContent = LUAR_KOTA_LABEL;
  document.querySelectorAll(".kl-feature-label").forEach((el) => { el.textContent = LUAR_KOTA_LABEL; });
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

  eventsUnsub = onValue(
    ref(db, EVENTS_PATH),
    (snap) => {
      rawEventsMap = snap.val() || {};
      events = normalizeEvents(rawEventsMap);
      eventsError = "";
      eventsKnown = true;
      onDataChanged();
    },
    (err) => {
      eventsError = err?.message || "Tidak bisa membaca data";
      eventsKnown = true;
      onDataChanged();
    }
  );
}

function onDataChanged() {
  if (!flagsKnown || !eventsKnown) {
    bagianPanel?.update({ visible: false });
    showKlPanel("loading");
    return;
  }
  if (eventsError) {
    bagianPanel?.update({ visible: false });
    showKlPanel("error");
    klErrorText.textContent = `Data ${LUAR_KOTA_LABEL} tidak bisa dibaca. Periksa koneksi internet lalu muat ulang.`;
    return;
  }
  showKlPanel("content");
  if (pendingSelectDate) {
    selectedDate = pendingSelectDate;
    if (eventOf(pendingSelectDate)) pendingSelectDate = "";
  } else if (!selectedDate || !eventOf(selectedDate)) {
    selectedDate = pickEventDate(events.map((ev) => ev.date));
  }
  renderFeatureCard();
  renderEventCard();
  renderPdlCard();
  renderList();
  if (bagianPanel) {
    bagianPanel.update({
      visible: Boolean(isEditor && selectedDate && events.length > 0),
      date: selectedDate,
      daerahList: eventOf(selectedDate)?.daerah || [],
      rawEventsMap,
      eventDates: events.map((ev) => ev.date),
      readOnly: isReadOnly()
    });
  }
  if (pk.recId) syncParkirView();
}

function renderEventCard() {
  const hasEvents = events.length > 0;
  const today = todayKey();

  if (!hasEvents) {
    klEventSelect.innerHTML = `<option value="">Belum ada event</option>`;
    klEventSelect.disabled = true;
  } else {
    klEventSelect.disabled = false;
    klEventSelect.innerHTML = events.map((ev) => {
      const suffix = ev.date === today ? " · Hari ini" : (ev.date < today ? " · Lewat" : "");
      return `<option value="${ev.date}"${ev.date === selectedDate ? " selected" : ""}>${escapeHtml(formatEventDate(ev.date) + suffix)}</option>`;
    }).join("");
  }

  klNewEventBtn.textContent = hasEvents ? "Event Baru" : "Buat Event";
  klDeleteEventBtn.classList.toggle("hidden", !hasEvents);

  const ro = hasEvents && isReadOnly();
  klContent.classList.toggle("is-readonly", ro);
  klImportCard.classList.toggle("hidden", !hasEvents || ro);
  klPdlCard.classList.toggle("hidden", !hasEvents);
  klListCard.classList.toggle("hidden", !hasEvents);
  klReadonlyNote?.classList.toggle("hidden", !ro);

  if (!hasEvents) {
    if (klEventBadge) {
      klEventBadge.textContent = "";
      klEventBadge.className = "lk-pill hidden";
    }
    return;
  }
  if (klEventBadge) {
    klEventBadge.textContent = ro ? "Sudah lewat" : (selectedDate === today ? "Hari ini" : "Akan datang");
    klEventBadge.className = "lk-pill " + (ro ? "lk-pill-riwayat" : "lk-pill-aktif");
  }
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

// === KARTU PDL EVENT ===
function renderPdlCard() {
  const pdl = eventPdl();
  const ro = isReadOnly();
  if (!pdl) {
    klPdlBody.innerHTML = ro
      ? `<div class="lk-empty">Belum ada titik kumpul.</div>`
      : `<div class="lk-empty">Belum ada titik kumpul. <button type="button" class="btn btn-primary btn-sm" data-pdl-action="set">Atur</button></div>`;
    return;
  }
  klPdlBody.innerHTML = `<div class="kl-pdl-row">
    <span class="lk-pill lk-pill-pdl">Titik Kumpul</span>
    <div class="kl-pdl-info">
      <div class="kl-pdl-name">${escapeHtml(pdl.nama)}</div>
      <div class="kl-pdl-coord">${escapeHtml(formatCoord(pdl.lat, pdl.lng))}</div>
    </div>
    ${ro ? "" : `<div class="kl-pdl-actions">
      <button type="button" class="btn btn-outline btn-sm" data-pdl-action="move">Pindah</button>
      <button type="button" class="btn btn-outline btn-sm" data-pdl-action="rename">Ubah Nama</button>
      <button type="button" class="btn btn-danger-ghost btn-sm" data-pdl-action="delete">Hapus</button>
    </div>`}
  </div>`;
}

function handlePdlAction(action) {
  if (isReadOnly()) return;
  const pdl = eventPdl();
  if (action === "set" || action === "move") {
    openPdlModal();
    return;
  }
  if (!pdl) return;
  const date = selectedDate;
  if (action === "rename") {
    openTextModal({
      title: "Ubah Nama Titik Kumpul",
      label: "Nama",
      value: pdl.nama,
      maxLength: MAX_NAME_LENGTH,
      onSave: async (val) => {
        if (val === pdl.nama) return true;
        await set(ref(db, eventPdlPath(date)), { nama: val, lat: pdl.lat, lng: pdl.lng });
        logAudit(`Ubah Nama Titik Kumpul ${LUAR_KOTA_LABEL}`, {}, `Titik Kumpul: ${val}`);
        toast("Nama titik kumpul diperbarui.", "success");
        return true;
      }
    });
    return;
  }
  if (action === "delete") {
    openConfirm({
      title: "Hapus titik kumpul?",
      text: "Titik kumpul akan dihapus dari tanggal ini.",
      okText: "Hapus",
      okClass: "btn-danger",
      onConfirm: async () => {
        await remove(ref(db, eventPdlPath(date)));
        logAudit(`Hapus Titik Kumpul ${LUAR_KOTA_LABEL}`, {}, "Titik kumpul dihapus.");
        toast("Titik kumpul dihapus.", "success");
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
    : "Klik peta untuk memilih lokasi.";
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
  const rec = [...eventRecords()].sort(sortRecords).find((r) => r.koordinat.length >= 3);
  if (rec) {
    pdlMap.fitBounds(L.polygon(rec.koordinat).getBounds(), { padding: [30, 30], maxZoom: 14 });
  } else {
    pdlMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  }
}

function openPdlModal() {
  const pdl = eventPdl();
  pdlModalOpen = true;
  pdlDate = selectedDate;
  pdlPick = pdl ? { lat: pdl.lat, lng: pdl.lng } : null;
  pdlModalTitle.textContent = pdl ? "Pindah Titik Kumpul" : "Atur Titik Kumpul";
  pdlNameInput.value = pdl?.nama || "Titik Kumpul";
  pdlSaveBtn.disabled = !pdlPick;
  pdlSaveBtn.textContent = "Simpan Titik Kumpul";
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
  pdlSaveBtn.textContent = "Simpan Titik Kumpul";
}

async function savePdl() {
  const name = pdlNameInput.value.trim().slice(0, MAX_NAME_LENGTH);
  if (!name) {
    toast("Nama titik kumpul wajib diisi.", "error");
    pdlNameInput.focus();
    return;
  }
  if (!pdlPick) {
    toast("Klik peta untuk memilih lokasi titik kumpul.", "error");
    return;
  }
  const wasExisting = Boolean(pdlOf(pdlDate || selectedDate));
  pdlSaveBtn.disabled = true;
  pdlSaveBtn.textContent = "Menyimpan…";
  try {
    await set(ref(db, eventPdlPath(pdlDate || selectedDate)), { nama: name, lat: pdlPick.lat, lng: pdlPick.lng });
    logAudit(
      wasExisting ? `Pindah Titik Kumpul ${LUAR_KOTA_LABEL}` : `Atur Titik Kumpul ${LUAR_KOTA_LABEL}`,
      {},
      `${name} — ${formatCoord(pdlPick.lat, pdlPick.lng)}`
    );
    toast("Titik kumpul disimpan.", "success");
    pdlModalOpen = false;
    pdlModal.classList.add("hidden");
  } catch (err) {
    toast(`Gagal menyimpan titik kumpul: ${err?.message || "coba lagi"}`, "error");
  } finally {
    pdlSaveBtn.disabled = false;
    pdlSaveBtn.textContent = "Simpan Titik Kumpul";
  }
}

// === DAFTAR DAERAH ===
function renderList() {
  if (!selectedDate) {
    klList.innerHTML = "";
    return;
  }
  const sorted = [...eventRecords()].sort(sortRecords);
  const ro = isReadOnly();

  if (sorted.length === 0) {
    klList.innerHTML = ro
      ? `<div class="lk-empty">Belum ada daerah di event ini.</div>`
      : `<div class="lk-empty">Belum ada daerah di event ini. Tempel link My Maps di atas untuk menambahkan.</div>`;
    return;
  }

  klList.innerHTML = sorted.map((rec) => {
    const sub = rec.diperbarui_pada ? `Diperbarui ${formatDateTime(rec.diperbarui_pada)}` : "";
    return `<div class="kl-row" data-rec-id="${escapeHtml(rec.id)}">
      <div class="kl-row-main">
        <div class="kl-row-title">${escapeHtml(rec.nama)}</div>
        ${sub ? `<div class="kl-row-meta"><span class="kl-row-sub">${escapeHtml(sub)}</span></div>` : ""}
      </div>
      ${ro ? "" : `<div class="kl-row-actions">
        <button type="button" class="btn btn-outline btn-sm" data-rec-action="parkir">Titik Parkir</button>
        <button type="button" class="btn btn-outline btn-sm" data-rec-action="rename">Ubah Nama</button>
        <button type="button" class="btn btn-outline btn-sm" data-rec-action="reimport">Import Ulang</button>
        <button type="button" class="btn btn-danger-ghost btn-sm" data-rec-action="delete">Hapus</button>
      </div>`}
    </div>`;
  }).join("");
}

function handleRecAction(rec, action) {
  if (!rec || isReadOnly()) return;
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
  if (action === "delete") {
    const date = selectedDate;
    openConfirm({
      title: "Hapus daerah ini?",
      text: `Daerah "${rec.nama}" akan dihapus dari event ini.`,
      okText: "Hapus",
      okClass: "btn-danger",
      onConfirm: async () => {
        await remove(ref(db, daerahItemPath(date, rec.id)));
        logAudit(`Hapus Daerah ${LUAR_KOTA_LABEL}`, { id: rec.id, nama: rec.nama }, `Event ${date}`);
        toast(`Daerah "${rec.nama}" dihapus.`, "success");
      }
    });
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
    ? "Klik peta untuk menambah titik."
    : "Seret marker untuk memindahkan titik.";
  pkMapEl.classList.toggle("is-adding", pk.addMode);
}

function fitParkirMap() {
  const rec = findRecord(pk.recId, pk.date);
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
  const rec = findRecord(pk.recId, pk.date);
  if (!rec) {
    closeParkirModal();
    return;
  }
  parkirModalTitle.textContent = `Titik Parkir — ${rec.nama}`;

  if (rec.parkir.length === 0) {
    pkList.innerHTML = `<div class="lk-empty">Belum ada titik parkir.${
      pk.addMode ? " Klik peta untuk menambah titik." : " Tekan + Tambah Titik."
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

  const pkPdl = pdlOf(pk.date);
  if (pkPdl) {
    L.marker([pkPdl.lat, pkPdl.lng], {
      icon: pointIcon("pdl"),
      interactive: false,
      keyboard: false,
      zIndexOffset: -100
    })
      .bindTooltip(`Titik Kumpul: ${escapeHtml(pkPdl.nama)}`, { direction: "top", offset: [0, -14] })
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
      const cur = findRecord(pk.recId, pk.date);
      const pt = cur?.parkir.find((x) => x.id === p.id);
      if (!cur || !pt) return;
      if (Math.abs(pt.lat - lat) < 1e-7 && Math.abs(pt.lng - lng) < 1e-7) return;
      pt.lat = lat;
      pt.lng = lng;
      try {
        await saveRecord(cur, {
          date: pk.date,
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
  if (!pk.addMode || !pk.recId || isReadOnly()) return;
  if (Date.now() - pk.lastMarkerClick < 300) return;
  const rec = findRecord(pk.recId, pk.date);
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
      date: pk.date,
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
  if (isReadOnly()) return;
  const rec = findRecord(recId, selectedDate);
  if (!rec) return;
  pk.recId = recId;
  pk.date = selectedDate;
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
  pk.date = "";
  pk.addMode = false;
  pk.fitPending = false;
  parkirModal.classList.add("hidden");
}

async function renameParkirPoint(recId, pid, value) {
  const rec = findRecord(recId, pk.date);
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
      date: pk.date,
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
  const rec = findRecord(recId, pk.date);
  const pt = rec?.parkir.find((p) => p.id === pid);
  if (!rec || !pt) return;
  const date = pk.date;
  openConfirm({
    title: "Hapus titik parkir?",
    text: `Titik parkir "${pt.nama}" akan dihapus dari daerah "${rec.nama}". Tindakan ini tidak bisa dibatalkan.`,
    okText: "Hapus titik",
    okClass: "btn-danger",
    onConfirm: async () => {
      const cur = findRecord(recId, date);
      if (!cur) return;
      cur.parkir = cur.parkir.filter((p) => p.id !== pid);
      await saveRecord(cur, {
        date,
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
  const curPdl = eventPdl();
  if (!pdl) {
    if (curPdl) {
      return `<div class="imp-note">Titik kumpul tetap: <strong>${escapeHtml(curPdl.nama)}</strong>.</div>`;
    }
    return `<div class="imp-note is-warn">Belum ada titik kumpul. Atur di kartu <strong>Titik Kumpul</strong>.</div>`;
  }
  if (!curPdl) {
    return `<div class="imp-note">Titik kumpul dari peta: <strong>${escapeHtml(pdl.nama)}</strong>.</div>`;
  }
  if (samePoint(curPdl, pdl)) {
    return `<div class="imp-note">Titik kumpul sama (<strong>${escapeHtml(curPdl.nama)}</strong>).</div>`;
  }
  return `<div class="imp-note is-warn">Titik kumpul berbeda:</div>
    <div class="imp-pdl-choice">
      <label class="imp-radio"><input type="radio" name="impPdl_${item.id}" value="keep" ${item.pdlChoice !== "replace" ? "checked" : ""} /><span>Pakai yang sekarang (${escapeHtml(curPdl.nama)} — ${escapeHtml(formatCoord(curPdl.lat, curPdl.lng))})</span></label>
      <label class="imp-radio"><input type="radio" name="impPdl_${item.id}" value="replace" ${item.pdlChoice === "replace" ? "checked" : ""} /><span>Pakai dari peta (${escapeHtml(pdl.nama)} — ${escapeHtml(formatCoord(pdl.lat, pdl.lng))})</span></label>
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
    return `<div class="imp-card is-duplicate" data-imp-id="${item.id}">
      <div class="imp-head">
        <span class="imp-link">${escapeHtml(item.normalizedUrl || item.link)}</span>
        <span class="lk-pill lk-pill-riwayat">Sudah terdaftar</span>
      </div>
      <div class="imp-note">Link ini sudah terdaftar sebagai <strong>${escapeHtml(item.existingNama)}</strong> di event ini.</div>
      <div class="imp-actions">
        <button type="button" class="btn btn-primary btn-sm" data-imp-reimport="${escapeHtml(item.existingId)}">Import Ulang Daerah Ini</button>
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
  if (!selectedDate || isReadOnly()) return;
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

    const existing = eventRecords().find((r) => extractMymapsMid(r.mymaps_url) === mid);
    if (existing) {
      seen.add(mid);
      importResults.push(makeImportItem({
        link: token,
        mid,
        normalizedUrl: normalized,
        status: "duplicate",
        existingId: existing.id,
        existingNama: existing.nama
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
  if (!selectedDate || isReadOnly()) return;
  const date = selectedDate;
  const nameInput = klImportResults.querySelector(`[data-imp-name="${item.id}"]`);
  const nama = String(nameInput ? nameInput.value : item.nameValue).trim().slice(0, MAX_NAME_LENGTH);
  if (!nama) {
    toast("Nama daerah wajib diisi.", "error");
    if (nameInput) nameInput.focus();
    return;
  }
  item.nameValue = nama;

  const existing = eventRecords().find((r) => extractMymapsMid(r.mymaps_url) === item.mid);
  if (existing) {
    item.status = "duplicate";
    item.existingId = existing.id;
    item.existingNama = existing.nama;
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
    const newKey = push(ref(db, eventDaerahPath(date))).key;
    const parkir = {};
    item.parsed.parkir.forEach((p, i) => {
      parkir[makeParkirId(i)] = { nama: p.nama, lat: Number(p.lat), lng: Number(p.lng) };
    });
    const record = {
      nama,
      mymaps_url: item.normalizedUrl,
      koordinat: item.parsed.koordinat.map((pair) => [Number(pair[0]), Number(pair[1])]),
      dibuat_oleh: session?.email || "",
      dibuat_pada: now,
      diperbarui_oleh: session?.email || "",
      diperbarui_pada: now
    };
    if (Object.keys(parkir).length > 0) record.parkir = parkir;

    const updates = { [daerahItemPath(date, newKey)]: record };
    const curPdl = pdlOf(date);
    let pdlNote = "Tanpa titik kumpul.";
    if (item.parsed.pdl) {
      const pdl = {
        nama: item.parsed.pdl.nama || "Titik Kumpul",
        lat: Number(item.parsed.pdl.lat),
        lng: Number(item.parsed.pdl.lng)
      };
      if (!curPdl) {
        updates[eventPdlPath(date)] = pdl;
        pdlNote = "Titik kumpul diatur dari peta.";
      } else if (!samePoint(curPdl, pdl)) {
        if (item.pdlChoice === "replace") {
          updates[eventPdlPath(date)] = pdl;
          pdlNote = "Titik kumpul diganti.";
        } else {
          pdlNote = "Titik kumpul dipertahankan.";
        }
      } else {
        pdlNote = "Titik kumpul sama.";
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
  if (isReadOnly()) return;
  const rec = findRecord(recId, selectedDate);
  if (!rec) return;
  re.recId = recId;
  re.date = selectedDate;
  re.parsed = null;
  re.normalizedUrl = "";
  re.warnings = [];
  re.refreshParkir = true;
  re.refreshPdl = true;
  re.pdlChoice = "keep";
  re.busy = false;

  reimportTitle.textContent = `Import Ulang — ${rec.nama}`;
  reLinkInput.value = rec.mymaps_url || "";
  setReStatus("Tempel link My Maps.");
  rePreview.classList.add("hidden");
  reWarnings.innerHTML = "";
  rePdlChoice.classList.add("hidden");
  rePdlNote.textContent = "";
  rePdlNote.className = "re-status";
  reSaveBtn.disabled = true;
  reSaveBtn.textContent = "Simpan";
  reFetchBtn.disabled = false;
  reFetchBtn.textContent = "Ambil";
  reimportModal.classList.remove("hidden");
}

function closeReimportModal() {
  if (re.busy) return;
  re.recId = null;
  re.date = "";
  re.parsed = null;
  reimportModal.classList.add("hidden");
}

function updateRePdlChoiceVisibility() {
  const parsed = re.parsed;
  if (!parsed || !parsed.pdl) {
    rePdlChoice.classList.add("hidden");
    return;
  }
  const curPdl = pdlOf(re.date);
  const checked = reRefreshPdl.checked && !reRefreshPdl.disabled;
  const conflict = curPdl && !samePoint(curPdl, parsed.pdl);
  if (conflict) {
    if (checked) {
      rePdlNote.textContent = "Titik kumpul berbeda:";
      rePdlNote.className = "re-status";
      rePdlChoice.classList.remove("hidden");
      rePdlKeepText.textContent = `Pakai yang sekarang (${curPdl.nama} — ${formatCoord(curPdl.lat, curPdl.lng)})`;
      rePdlReplaceText.textContent = `Pakai dari peta (${parsed.pdl.nama} — ${formatCoord(parsed.pdl.lat, parsed.pdl.lng)})`;
      rePdlKeep.checked = re.pdlChoice !== "replace";
      rePdlReplace.checked = re.pdlChoice === "replace";
    } else {
      rePdlNote.textContent = `Titik kumpul: ${curPdl.nama}.`;
      rePdlNote.className = "re-status";
      rePdlChoice.classList.add("hidden");
    }
    return;
  }
  if (!curPdl) {
    rePdlNote.textContent = checked
      ? "Titik kumpul diatur dari peta ini."
      : "Titik kumpul tidak diubah.";
    rePdlNote.className = "re-status" + (checked ? " is-ok" : "");
  } else {
    rePdlNote.textContent = checked
      ? `Titik kumpul sama (${curPdl.nama}).`
      : "Titik kumpul tidak diubah.";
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

  const rec = findRecord(re.recId, re.date);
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
  const rec = findRecord(re.recId, re.date);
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
    reRefreshParkirSub.textContent = "Tidak ada titik parkir.";
  } else {
    re.refreshParkir = true;
    reRefreshParkir.disabled = false;
    reRefreshParkirWrap.classList.remove("is-disabled");
    reRefreshParkir.checked = true;
    reRefreshParkirSub.textContent = `${parsed.parkir.length} titik parkir dari peta.`;
  }

  const pdl = parsed.pdl;
  if (!pdl) {
    re.refreshPdl = false;
    reRefreshPdl.checked = false;
    reRefreshPdl.disabled = true;
    reRefreshPdlWrap.classList.add("is-disabled");
    reRefreshPdlSub.textContent = "Peta ini tanpa titik kumpul.";
    const curPdl = pdlOf(re.date);
    rePdlNote.textContent = curPdl
      ? `Peta tanpa titik kumpul, tetap pakai ${curPdl.nama}.`
      : "Peta ini tanpa titik kumpul.";
    rePdlNote.className = "re-status";
  } else {
    re.refreshPdl = true;
    reRefreshPdl.disabled = false;
    reRefreshPdlWrap.classList.remove("is-disabled");
    reRefreshPdl.checked = true;
    reRefreshPdlSub.textContent = `${pdl.nama} (${formatCoord(pdl.lat, pdl.lng)}).`;
  }

  updateRePdlChoiceVisibility();
  renderReimportMap();
}

async function handleReimportFetch() {
  const rec = findRecord(re.recId, re.date);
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

  const other = eventRecords().find((r) => r.id !== rec.id && extractMymapsMid(r.mymaps_url) === mid);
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
    reFetchBtn.textContent = "Ambil";
  }
}

async function saveReimport() {
  const date = re.date;
  const rec = findRecord(re.recId, date);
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

    const updates = { [daerahItemPath(date, rec.id)]: recordToDb(updated) };
    const notes = ["Poligon diperbarui", refreshParkir ? "parkir diperbarui dari KML" : "parkir dipertahankan"];

    const refreshPdl = re.refreshPdl && reRefreshPdl.checked && !reRefreshPdl.disabled && Boolean(parsed.pdl);
    const curPdl = pdlOf(date);
    let pdlNote = "Titik kumpul tidak diubah";
    if (refreshPdl) {
      const pdl = {
        nama: parsed.pdl.nama || "Titik Kumpul",
        lat: Number(parsed.pdl.lat),
        lng: Number(parsed.pdl.lng)
      };
      if (!curPdl) {
        updates[eventPdlPath(date)] = pdl;
        pdlNote = "Titik kumpul diatur dari peta";
      } else if (!samePoint(curPdl, pdl)) {
        if (re.pdlChoice === "replace") {
          updates[eventPdlPath(date)] = pdl;
          pdlNote = "Titik kumpul diganti";
        } else {
          pdlNote = "Titik kumpul dipertahankan";
        }
      } else {
        pdlNote = "Titik kumpul sama";
      }
    } else if (!parsed.pdl) {
      pdlNote = "KML tanpa titik kumpul";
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
    reSaveBtn.textContent = "Simpan";
  }
}

// === EVENT: PILIH / BUAT / HAPUS ===
function setSelectedDate(date) {
  if (date === selectedDate) return;
  selectedDate = date;
  clearImportResults();
  closeAllModals();
  onDataChanged();
}

function updateEventDateStatus() {
  const val = eventDateInput.value;
  const today = todayKey();
  let msg = "Pilih tanggal event.";
  let kind = "";
  let ok = false;
  if (!isValidDateKey(val)) {
    msg = "Tanggal tidak valid.";
    kind = "is-error";
  } else if (val < today) {
    msg = "Tanggal sudah lewat.";
    kind = "is-error";
  } else if (events.some((ev) => ev.date === val)) {
    msg = "Event di tanggal ini sudah ada.";
    kind = "is-error";
  } else {
    msg = `Event baru: ${formatEventDate(val)}`;
    kind = "is-ok";
    ok = true;
  }
  eventDateStatus.textContent = msg;
  eventDateStatus.className = "re-status" + (kind ? " " + kind : "");
  eventSaveBtn.disabled = !ok;
}

function openEventModal() {
  const today = todayKey();
  eventDateInput.min = today;
  eventDateInput.value = today;
  eventSaveBtn.textContent = "Buat";
  eventModalOpen = true;
  eventModal.classList.remove("hidden");
  updateEventDateStatus();
  setTimeout(() => {
    eventDateInput.focus();
  }, 30);
}

function closeEventModal() {
  if (eventSaveBtn.disabled && eventSaveBtn.textContent === "Menyimpan…") return;
  eventModalOpen = false;
  eventModal.classList.add("hidden");
}

async function submitEventModal() {
  const val = eventDateInput.value;
  const today = todayKey();
  if (!isValidDateKey(val) || val < today || events.some((ev) => ev.date === val)) {
    updateEventDateStatus();
    return;
  }
  eventSaveBtn.disabled = true;
  eventSaveBtn.textContent = "Menyimpan…";
  try {
    await set(ref(db, eventPath(val)), {
      dibuat_oleh: session?.email || "",
      dibuat_pada: nowIso()
    });
    const label = formatEventDate(val);
    logAudit(`Tambah Event ${LUAR_KOTA_LABEL}`, { id: val, nama: label }, label);
    eventModalOpen = false;
    eventModal.classList.add("hidden");
    pendingSelectDate = val;
    selectedDate = val;
    clearImportResults();
    onDataChanged();
    toast(`Event ${label} dibuat.`, "success");
  } catch (err) {
    pendingSelectDate = "";
    toast(`Gagal membuat event: ${err?.message || "coba lagi"}`, "error");
  } finally {
    eventSaveBtn.disabled = false;
    eventSaveBtn.textContent = "Buat";
  }
}

function handleDeleteEvent() {
  const date = selectedDate;
  if (!date || !eventOf(date)) return;
  const label = formatEventDate(date);
  const count = eventRecords().length;
  openConfirm({
    title: "Hapus event ini?",
    text: `Tanggal ${label} beserta ${count} daerah dan titik kumpulnya akan dihapus.`,
    okText: "Hapus Event",
    okClass: "btn-danger",
    onConfirm: async () => {
      await remove(ref(db, eventPath(date)));
      logAudit(`Hapus Event ${LUAR_KOTA_LABEL}`, { id: date, nama: label }, `${count} daerah dihapus.`);
      toast(`Event ${label} dihapus.`, "success");
      pendingSelectDate = "";
      selectedDate = "";
      clearImportResults();
    }
  });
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
  eventModal.classList.add("hidden");
  bagianPanel?.closeModals();
  pk.recId = null;
  pk.date = "";
  pk.addMode = false;
  re.recId = null;
  re.date = "";
  re.parsed = null;
  eventModalOpen = false;
  textCb = null;
  confirmCb = null;
}

// === EVENT ===
function bindEvents() {
  if (eventsBound) return;
  eventsBound = true;

  klRetryBtn.addEventListener("click", () => subscribeData());

  // Event
  klEventSelect.addEventListener("change", () => setSelectedDate(klEventSelect.value));
  klNewEventBtn.addEventListener("click", openEventModal);
  klDeleteEventBtn.addEventListener("click", handleDeleteEvent);
  eventDateInput.addEventListener("input", updateEventDateStatus);
  eventDateInput.addEventListener("change", updateEventDateStatus);
  eventClose.addEventListener("click", closeEventModal);
  eventCancel.addEventListener("click", closeEventModal);
  eventSaveBtn.addEventListener("click", submitEventModal);
  eventDateInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitEventModal();
    }
  });
  eventModal.addEventListener("click", (e) => {
    if (e.target === eventModal) closeEventModal();
  });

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
    const rec = findRecord(row?.dataset.recId, selectedDate);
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
    if (!eventModal.classList.contains("hidden")) { closeEventModal(); return; }
    if (!reimportModal.classList.contains("hidden")) { closeReimportModal(); return; }
    if (!parkirModal.classList.contains("hidden")) { closeParkirModal(); return; }
    if (!pdlModal.classList.contains("hidden")) { closePdlModal(); }
  });
}

  bagianPanel = createKelolaBagianPanel({
    hostSection: document.getElementById("pageKelolaLuarKota") || klContent.parentElement,
    insertAfterEl: klListCard,
    profile,
    user,
    onDrawRequest: ({ date, daerahId }) => {
      closeAllModals();
      if (typeof window.switchPage === "function") window.switchPage("pageLuarKota");
      window.dispatchEvent(new CustomEvent("terita:lk-start-draw", { detail: { date, daerahId } }));
    }
  });

  start();
  return {
    // Data sudah tersambung lewat listener; jangan subscribe ulang tiap pindah halaman.
    refresh() {
      if (bagianPanel) bagianPanel.closeModals();
    },
    destroy() { resetDataState(); bagianPanel?.update({ visible: false }); }
  };
}
