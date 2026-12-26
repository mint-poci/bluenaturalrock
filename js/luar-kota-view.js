// Halaman Luar Kota (#pageLuarKota di dashboard & desktop).
// Satu event = satu tanggal. Peta menampilkan daerah, bagian (bila fitur aktif),
// titik kumpul, dan parkir. Daftar hanya nama; detail & kirim WA lewat popup peta.

import { escapeHtml, withButtonLock } from "./core.js";
import { showToast, showUndoToast, attachHolderAutocomplete } from "./ui.js";
import {
  LUAR_KOTA_LABEL,
  FEATURE_FLAG,
  LUAR_KOTA_COLORS,
  isLuarKotaEditor,
  normalizeEvents,
  pickEventDate,
  todayKey,
  isPastDateKey,
  formatEventDate,
  normalizeMymapsUrl,
  googleMapsPointUrl,
  googleMapsDirectionsUrl,
  centroidOfPolygon,
  formatCoord,
  buildWhatsAppMessage,
  buildPointWhatsAppMessage,
  buildWhatsAppUrl
} from "./luar-kota-core.js";
import {
  BAGIAN_UNASSIGNED_COLOR,
  MAX_PETUGAS_LENGTH,
  isTipe1Assigner,
  normalizeBagianMap,
  bagianParentDaerah,
  bagianColorHex,
  pickNextBagianColor,
  sortedEventBagian,
  inferDaerahIdForPolygon,
  polygonCentroid,
  buildBagianMymapsWaText,
  isBagianFeatureEnabled
} from "./luar-kota-bagian-core.js";

const SEND_ICON_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;
const CHEV_ICON_SVG = `<svg class="lk-acc-chev" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>`;
const DEFAULT_CENTER = [-6.9, 109.2];
const DEFAULT_ZOOM = 10;
const LABEL_STORAGE_KEY = "terita_lk_bagian_labels";

export function createLuarKotaPage({ profile = null, user = null, dataSource = null } = {}) {
  const email = String(user?.email || profile?.email || "").toLowerCase();
  const session = {
    email,
    name: profile?.name || (email ? email.split("@")[0] : "Pengguna"),
    isEditor: isLuarKotaEditor(profile, email),
    canAssign: isTipe1Assigner(profile, email)
  };
  const bagianEnabled = isBagianFeatureEnabled();

  let store = dataSource || null;
  let storeLoadingPromise = null;
  function ensureStore() {
    if (store) return Promise.resolve(store);
    if (!storeLoadingPromise) {
      storeLoadingPromise = import("./luar-kota-data.js")
        .then((mod) => {
          if (!store) store = mod.createFirebaseLuarKotaDataSource({ getContext: () => ({ email: session.email, name: session.name }) });
          return store;
        })
        .catch((err) => { storeLoadingPromise = null; throw err; });
    }
    return storeLoadingPromise;
  }

  const lkSection = document.getElementById("pageLuarKota");
  const lkLoading = document.getElementById("lkLoading");
  const lkError = document.getElementById("lkError");
  const lkErrorText = document.getElementById("lkErrorText");
  const lkRetryBtn = document.getElementById("lkRetryBtn");
  const lkOff = document.getElementById("lkOff");
  const lkOffTitle = document.getElementById("lkOffTitle");
  const lkOffText = document.getElementById("lkOffText");
  const lkOffManageBtn = document.getElementById("lkOffManageBtn");
  const lkContent = document.getElementById("lkContent");
  const lkEventSelect = document.getElementById("lkEventSelect");
  const lkEventBadge = document.getElementById("lkEventBadge");
  const lkList = document.getElementById("lkList");
  const lkListHead = lkSection.querySelector(".lk-list-head");
  const lkMapEl = document.getElementById("lkMap");
  const lkDetail = document.getElementById("lkDetail");
  const lkPrevBtn = document.getElementById("lkPrevBtn");
  const lkNextBtn = document.getElementById("lkNextBtn");
  const lkFitAllBtn = document.getElementById("lkFitAllBtn");
  const lkNavLabel = document.getElementById("lkNavLabel");
  const lkNavSub = document.getElementById("lkNavSub");
  const lkWaAllBtn = document.getElementById("lkWaAllBtn");

  const waModal = document.getElementById("waModal");
  const waClose = document.getElementById("waClose");
  const waDaerahList = document.getElementById("waDaerahList");
  const waOptDaerah = document.getElementById("waOptDaerah");
  const waOptPdl = document.getElementById("waOptPdl");
  const waOptParkir = document.getElementById("waOptParkir");
  const waPickerSection = document.getElementById("waPickerSection");
  const waPickerHint = document.getElementById("waPickerHint");
  const waPreview = document.getElementById("waPreview");
  const waCopyBtn = document.getElementById("waCopyBtn");
  const waSendBtn = document.getElementById("waSendBtn");

  if (!lkSection || !lkContent || !lkList || !lkMapEl || !waModal || !lkDetail) {
    return { refresh() {}, pause() {}, destroy() {} };
  }

  let flagUnsub = null;
  let eventsUnsub = null;
  let listening = false;
  let flagsKnown = false;
  let eventsKnown = false;
  let featureActive = false;
  let flagReadError = false;
  let eventsError = "";

  let rawEvents = {};
  let events = [];
  let selectedDate = "";
  let selectedId = null;
  let selectedBagianId = null;
  let bagianList = [];
  let memberNames = [];
  let memberNamesPromise = null;
  let lastDetailKey = "";

  let map = null;
  let layerGroup = null;
  let draftLayer = null;
  const recordLayers = new Map(); // daerahId -> { poly, parkir: [{ id, layer }] }
  const bagianLayers = new Map(); // bagianId -> { poly, colorHex }
  let visibleKey = "";
  let initialFitTimer = null;
  let pdlMarker = null;
  let activePointKey = "";
  let labelMode = "petugas";
  try { labelMode = localStorage.getItem(LABEL_STORAGE_KEY) === "off" ? "off" : "petugas"; } catch (_) {}

  const draw = { active: false, daerahId: "", points: [] };
  let pendingDraw = null;
  let lkDrawBar = null;
  let labelToggleBtn = null;
  let openAccSection = null;
  let inlineBagianId = null;
  let lastIsMobileView = isMobileViewport();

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

  const toast = (msg, type = "info", duration) => showToast(msg, type, duration);

  function isMobileViewport() {
    try { return window.matchMedia("(max-width: 1023px)").matches; }
    catch (_) { return (window.innerWidth || 1024) < 1024; }
  }

  function isMobileMode() {
    return bagianEnabled && isMobileViewport();
  }

  function currentEvent() {
    return events.find((ev) => ev.date === selectedDate) || null;
  }

  function eventRecords() {
    const ev = currentEvent();
    return ev ? [...ev.daerah].sort((a, b) => String(a.nama || "").localeCompare(String(b.nama || ""), "id", { sensitivity: "base" })) : [];
  }

  function eventPdl() {
    return currentEvent()?.pdl || null;
  }

  function rawEventFor(date) {
    return rawEvents && rawEvents[date] && typeof rawEvents[date] === "object" ? rawEvents[date] : null;
  }

  function findBagian(bid) {
    return bagianList.find((b) => b.id === bid) || null;
  }

  function parentDaerahOf(b) {
    return bagianParentDaerah(b, eventRecords());
  }

  function bagianColorFor(b) {
    const order = sortedEventBagian(bagianList, eventRecords());
    const pos = order.findIndex((x) => x.id === b.id);
    return bagianColorHex(b, pos < 0 ? 0 : pos);
  }

  function getPetugasSuggestions() {
    const set = new Set();
    const add = (v) => { const s = String(v || "").trim(); if (s.length >= 2) set.add(s); };
    memberNames.forEach(add);
    bagianList.forEach((b) => add(b.petugas));
    return Array.from(set).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
  }

  function ensureMemberNames() {
    if (memberNamesPromise || !store || typeof store.fetchMemberNames !== "function") return;
    memberNamesPromise = Promise.resolve(store.fetchMemberNames())
      .then((names) => {
        if (Array.isArray(names) && names.length) {
          memberNames = names;
          const input = document.getElementById("lkBagianPetugasInput");
          if (input && document.activeElement === input) input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      })
      .catch(() => {});
  }

  async function copyText(text) {
    const value = String(text || "");
    if (!value) return false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_) { /* fallback */ }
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

  function friendlyWriteError(err, contextLabel = "perubahan") {
    const code = String(err?.code || err?.message || "");
    if (/permission|denied/i.test(code)) {
      toast("Kamu tidak punya izin untuk mengubah data ini.", "error");
    } else {
      toast(`Gagal menyimpan ${contextLabel}. Coba lagi.`, "error");
    }
  }

  // === DOM TAMBAHAN (toolbar gambar & tombol label) ===
  function ensureBagianDom() {
    if (bagianEnabled) lkSection.classList.add("bagian-ui");
    if (!bagianEnabled || lkDrawBar) return;
    const mapStage = lkSection.querySelector(".lk-map-stage");
    lkDrawBar = document.createElement("div");
    lkDrawBar.className = "pl-toolbar lk-draw-bar";
    lkDrawBar.id = "lkDrawBar";
    lkDrawBar.style.display = "none";
    lkDrawBar.innerHTML = `
      <div class="pl-row">
        <span class="pl-hint" id="lkDrawHint">Ketuk peta untuk menaruh titik</span>
        <span class="pl-count-badge" id="lkDrawCount">0 titik</span>
      </div>
      <div class="pl-row">
        <div class="pl-btn-group">
          <button type="button" class="pl-btn" id="lkDrawUndoBtn">Urungkan</button>
          <button type="button" class="pl-btn is-primary" id="lkDrawFinishBtn">Simpan bidang</button>
        </div>
        <button type="button" class="pl-btn is-danger" id="lkDrawCancelBtn">Batal</button>
      </div>`;
    if (mapStage) mapStage.insertAdjacentElement("beforebegin", lkDrawBar);

    labelToggleBtn = document.createElement("button");
    labelToggleBtn.type = "button";
    labelToggleBtn.className = "map-layer-btn lk-bagian-label-btn";
    labelToggleBtn.id = "lkBagianLabelBtn";
    labelToggleBtn.title = "Tampilkan nama petugas di peta";
    labelToggleBtn.setAttribute("aria-label", "Tampilkan nama petugas di peta");
    labelToggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      labelMode = labelMode === "petugas" ? "off" : "petugas";
      try { localStorage.setItem(LABEL_STORAGE_KEY, labelMode); } catch (_) {}
      syncLabelToggleBtn();
      renderMap();
    });
    mapStage?.appendChild(labelToggleBtn);
    syncLabelToggleBtn();

    window.addEventListener("resize", onWindowResize);
    syncBodyMode();
  }

  function syncBodyMode() {
    const visible = bagianEnabled
      && lkSection.style.display !== "none"
      && !lkContent.classList.contains("hidden");
    document.body.classList.toggle("lk-bagian-screen", visible);
  }

  function measureLayoutVars() {
    const isRendered = (el) => Boolean(el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0);
    const topNav = document.getElementById("appNavbar") || document.getElementById("appTopNav") || document.querySelector(".top-nav");
    const topH = isRendered(topNav) ? topNav.getBoundingClientRect().height : 0;
    const bottomNav = document.getElementById("appBottomNav") || document.querySelector(".bottom-nav");
    let bottomReserve = 14;
    if (isRendered(bottomNav)) {
      bottomReserve = Math.max(24, window.innerHeight - bottomNav.getBoundingClientRect().top + 14);
    }
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--lk-top-h", `${Math.round(topH)}px`);
    rootStyle.setProperty("--lk-bottom-reserve", `${Math.round(bottomReserve)}px`);
  }

  function onWindowResize() {
    if (!document.body.classList.contains("lk-bagian-screen")) return;
    measureLayoutVars();
    if (isMobileMode() !== lastIsMobileView) {
      lastIsMobileView = isMobileMode();
      renderDetail();
    }
    if (map) map.invalidateSize();
  }

  function syncLabelToggleBtn() {
    if (!labelToggleBtn) return;
    const on = labelMode === "petugas";
    labelToggleBtn.textContent = "Label";
    labelToggleBtn.classList.toggle("is-off", !on);
    labelToggleBtn.setAttribute("aria-pressed", String(on));
  }

  // === DATA & LISTENER ===
  function startListening() {
    if (listening || !store) return;
    listening = true;

    flagUnsub = store.subscribeFlags(
      (flags) => {
        featureActive = Boolean(flags && typeof flags === "object" && flags[FEATURE_FLAG]);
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

    eventsUnsub = store.subscribeEvents(
      (raw) => {
        rawEvents = raw && typeof raw === "object" ? raw : {};
        events = normalizeEvents(rawEvents);
        eventsError = "";
        eventsKnown = true;
        onDataChanged();
      },
      (err) => {
        console.warn("Luar Kota events read failed:", err);
        eventsError = "read_error";
        eventsKnown = true;
        onDataChanged();
      }
    );
  }

  function stopListening() {
    listening = false;
    if (flagUnsub) { flagUnsub(); flagUnsub = null; }
    if (eventsUnsub) { eventsUnsub(); eventsUnsub = null; }
  }

  function clearLocalState() {
    stopListening();
    flagsKnown = false;
    eventsKnown = false;
    featureActive = false;
    flagReadError = false;
    eventsError = "";
    rawEvents = {};
    events = [];
    bagianList = [];
    selectedDate = "";
    selectedId = null;
    selectedBagianId = null;
    visibleKey = "";
    lastDetailKey = "";
    if (draw.active) cancelDraw(false);
    if (initialFitTimer) { clearTimeout(initialFitTimer); initialFitTimer = null; }
    pdlMarker = null;
    activePointKey = "";
    closeWaModal();
    recordLayers.clear();
    bagianLayers.clear();
    if (layerGroup) layerGroup.clearLayers();
    if (waLayer) waLayer.clearLayers();
  }

  function showPanel(name) {
    lkLoading.classList.toggle("hidden", name !== "loading");
    lkError.classList.toggle("hidden", name !== "error");
    lkOff.classList.toggle("hidden", name !== "off");
    lkContent.classList.toggle("hidden", name !== "content");
    syncBodyMode();
  }

  function onDataChanged() {
    if (!flagsKnown || !eventsKnown) {
      showPanel("loading");
      return;
    }

    if (!featureActive) {
      closeWaModal();
      if (draw.active) cancelDraw(false);
      lkOffTitle.textContent = flagReadError ? `Fitur ${LUAR_KOTA_LABEL} belum bisa diperiksa` : `Fitur ${LUAR_KOTA_LABEL} belum diaktifkan`;
      lkOffText.textContent = flagReadError
        ? "Pengaturan fitur tidak bisa dibaca. Periksa koneksi lalu muat ulang halaman."
        : (session.isEditor
          ? `Fitur ini sedang dimatikan. Aktifkan di halaman Kelola ${LUAR_KOTA_LABEL}.`
          : `Fitur ini sedang dimatikan oleh pengurus daerah.`);
      lkOffManageBtn.classList.toggle("hidden", !session.isEditor);
      showPanel("off");
      return;
    }

    if (eventsError) {
      closeWaModal();
      lkErrorText.textContent = "Data tidak bisa dibaca. Periksa koneksi internet lalu coba lagi.";
      showPanel("error");
      return;
    }

    showPanel("content");
    if (!selectedDate || !currentEvent()) selectedDate = pickEventDate(events.map((ev) => ev.date));

    const rawEv = rawEventFor(selectedDate);
    bagianList = bagianEnabled ? normalizeBagianMap(rawEv?.bagian) : [];

    if (selectedId && !eventRecords().some((r) => r.id === selectedId)) selectedId = null;
    if (selectedBagianId && !bagianList.some((b) => b.id === selectedBagianId)) selectedBagianId = null;
    if (inlineBagianId && !bagianList.some((b) => b.id === inlineBagianId)) inlineBagianId = null;

    measureLayoutVars();
    renderEventBar();
    renderList();
    renderMap();
    renderNav();
    renderDetail();
    renderDrawToolbar();
    if (map) {
      requestAnimationFrame(() => {
        if (map && !lkContent.classList.contains("hidden")) map.invalidateSize();
      });
    }
    if (waOpen) refreshWaModal();
    tryStartPendingDraw();
  }

  function renderEventBar() {
    const today = todayKey();
    if (!lkEventSelect) return;
    if (events.length === 0) {
      lkEventSelect.innerHTML = `<option value="">Belum ada event</option>`;
      lkEventSelect.disabled = true;
    } else {
      lkEventSelect.disabled = false;
      lkEventSelect.innerHTML = events.map((ev) => {
        const suffix = ev.date < today ? " · Lewat" : "";
        return `<option value="${ev.date}"${ev.date === selectedDate ? " selected" : ""}>${escapeHtml(formatEventDate(ev.date) + suffix)}</option>`;
      }).join("");
    }
    if (lkEventBadge) {
      if (!selectedDate) {
        lkEventBadge.textContent = "";
        lkEventBadge.className = "lk-pill hidden";
      } else {
        const past = isPastDateKey(selectedDate, today);
        lkEventBadge.textContent = past ? "Lewat" : (selectedDate === today ? "Hari ini" : "Akan datang");
        lkEventBadge.className = "lk-pill " + (past ? "lk-pill-riwayat" : "lk-pill-aktif");
      }
    }
  }

  // === PETA ===
  function initMap() {
    if (map) return;
    map = L.map("lkMap", { zoomControl: true, zoomSnap: 0.25, zoomDelta: 0.5 }).setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap"
    }).addTo(map);
    map.createPane("lkPolyLabel");
    map.getPane("lkPolyLabel").style.zIndex = "450";
    map.getPane("lkPolyLabel").style.pointerEvents = "none";
    map.createPane("lkBagianLabel");
    map.getPane("lkBagianLabel").style.zIndex = "645";
    map.getPane("lkBagianLabel").style.pointerEvents = "none";
    layerGroup = L.layerGroup().addTo(map);
    draftLayer = L.layerGroup().addTo(map);
    map.on("click", handleDrawMapClick);
    map.on("popupclose", () => {
      activePointKey = "";
      syncPlaceActive();
    });
  }

  function pointIcon(kind, opts = {}) {
    const cls = ["lk-marker", `lk-marker-${kind}`];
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

  function pointWaUrl(kind, nama, lat, lng, daerahNama = "") {
    const msg = buildPointWhatsAppMessage({ kind, nama, lat, lng, daerahNama });
    return msg ? buildWhatsAppUrl(msg) : "";
  }

  function waActionHtml(waUrl, label) {
    return waUrl
      ? `<a class="lk-pop-btn lk-pop-btn-wa lk-pop-icon" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener" title="Kirim WA" aria-label="Kirim WA ${escapeHtml(label)}">${SEND_ICON_SVG}</a>`
      : "";
  }

  function pointPopupHtml({ kind, nama, lat, lng, daerahNama = "" }) {
    const label = kind === "pdl" ? "Titik Kumpul" : "Parkir";
    const pointUrl = googleMapsPointUrl(lat, lng);
    const routeUrl = googleMapsDirectionsUrl(lat, lng);
    const waUrl = pointWaUrl(kind, nama, lat, lng, kind === "parkir" ? daerahNama : "");
    return `<div class="lk-pop">
      <div class="lk-pop-kind lk-pop-kind-${kind}">${label}</div>
      <a class="lk-pop-title lk-pop-title-link" href="${escapeHtml(pointUrl)}" target="_blank" rel="noopener">${escapeHtml(nama)}</a>
      <div class="lk-pop-coord">${escapeHtml(formatCoord(lat, lng))}</div>
      <div class="lk-pop-actions">
        <button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(pointUrl)}">Salin link</button>
        <a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener">Rute</a>
        ${waActionHtml(waUrl, nama)}
      </div>
    </div>`;
  }

  function daerahWaUrl(rec) {
    const msg = buildWhatsAppMessage({
      entries: [{ nama: rec.nama, mymaps_url: rec.mymaps_url, koordinat: rec.koordinat, parkir: [], pdl: null }],
      includeDaerah: true
    });
    return msg ? buildWhatsAppUrl(msg) : "";
  }

  function polygonPopupHtml(rec) {
    const center = centroidOfPolygon(rec.koordinat);
    const mymapsUrl = normalizeMymapsUrl(rec.mymaps_url);
    const link = mymapsUrl || (center ? googleMapsPointUrl(center.lat, center.lng) : "");
    const route = center ? googleMapsDirectionsUrl(center.lat, center.lng) : "";
    return `<div class="lk-pop">
      <div class="lk-pop-kind lk-pop-kind-daerah">Daerah</div>
      ${link ? `<a class="lk-pop-title lk-pop-title-link" href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(rec.nama)}</a>` : `<div class="lk-pop-title">${escapeHtml(rec.nama)}</div>`}
      <div class="lk-pop-coord">${center ? escapeHtml(formatCoord(center.lat, center.lng)) : "Tanpa koordinat"}</div>
      <div class="lk-pop-actions">
        ${link ? `<button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(link)}">Salin link</button>` : ""}
        ${route ? `<a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(route)}" target="_blank" rel="noopener">Rute</a>` : ""}
        ${waActionHtml(daerahWaUrl(rec), rec.nama)}
      </div>
    </div>`;
  }

  function bagianPopupHtml(b) {
    const parent = parentDaerahOf(b);
    const c = polygonCentroid(b.koordinat);
    const title = b.petugas || "Belum ditugaskan";
    const mymapsUrl = normalizeMymapsUrl(b.mymaps_url);
    const pointUrl = c ? googleMapsPointUrl(c.lat, c.lng) : "";
    const routeUrl = c ? googleMapsDirectionsUrl(c.lat, c.lng) : "";
    const link = mymapsUrl || pointUrl;
    const waUrl = buildWhatsAppUrl(buildBagianMymapsWaText(b, parent));
    return `<div class="lk-pop">
      <div class="lk-pop-kind lk-pop-kind-bagian">${escapeHtml(parent ? parent.nama : "Bagian")}</div>
      ${mymapsUrl ? `<a class="lk-pop-title lk-pop-title-link" href="${escapeHtml(mymapsUrl)}" target="_blank" rel="noopener">${escapeHtml(title)}</a>` : `<div class="lk-pop-title">${escapeHtml(title)}</div>`}
      <div class="lk-pop-actions">
        ${link ? `<button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(link)}">Salin link</button>` : ""}
        ${routeUrl ? `<a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener">Rute</a>` : ""}
        ${waActionHtml(waUrl, title)}
      </div>
    </div>`;
  }

  function bagianChipIcon(b, colorHex) {
    return L.divIcon({
      className: "lk-bagian-chip-anchor",
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `<div class="lk-bagian-chip" style="border-color:${colorHex};"><span class="lk-chip-dot" style="background:${colorHex};"></span><span class="lk-chip-text">${escapeHtml(b.petugas)}</span></div>`
    });
  }

  function bagianPolyStyle(b, colorHex, selected) {
    if (selected) {
      return {
        color: document.documentElement.getAttribute("data-theme") === "dark" ? "#f8fafc" : "#0f172a",
        weight: 3.5,
        fillColor: b.petugas ? colorHex : BAGIAN_UNASSIGNED_COLOR,
        fillOpacity: 0.48,
        dashArray: b.petugas ? null : "6, 4"
      };
    }
    if (!b.petugas) {
      return { color: BAGIAN_UNASSIGNED_COLOR, weight: 2, fillColor: "#f97316", fillOpacity: 0.12, dashArray: "5, 4" };
    }
    return { color: colorHex, weight: 2, fillColor: colorHex, fillOpacity: 0.32, dashArray: null };
  }

  function daerahPolyStyle(daerahId, bCount) {
    const isSelected = daerahId === selectedId && !selectedBagianId;
    const hasChildren = bCount > 0;
    return {
      color: isSelected ? "#1d4ed8" : (hasChildren ? "#64748b" : LUAR_KOTA_COLORS.daerah),
      weight: isSelected ? 3 : (hasChildren ? 1.6 : 2.4),
      fillColor: LUAR_KOTA_COLORS.daerah,
      fillOpacity: isSelected ? 0.14 : (hasChildren ? 0.05 : LUAR_KOTA_COLORS.daerahFill),
      dashArray: hasChildren ? "4, 4" : null
    };
  }

  function renderMap() {
    if (lkContent.classList.contains("hidden")) return;
    initMap();
    map.invalidateSize();
    layerGroup.clearLayers();
    recordLayers.clear();
    bagianLayers.clear();
    pdlMarker = null;

    const visible = eventRecords();
    const pdl = eventPdl();
    const showLabels = labelMode === "petugas" && !draw.active;

    visible.forEach((rec) => {
      const bCount = bagianEnabled ? bagianList.filter((b) => parentDaerahOf(b)?.id === rec.id).length : 0;
      const entry = { poly: null, parkir: [] };
      if (rec.koordinat.length >= 3) {
        const poly = L.polygon(rec.koordinat, daerahPolyStyle(rec.id, bCount), { interactive: !draw.active });
        poly.bindPopup(polygonPopupHtml(rec), { maxWidth: 270 });
        if (bCount === 0 && showLabels) {
          poly.bindTooltip(escapeHtml(rec.nama), {
            permanent: true,
            direction: "center",
            className: "lk-poly-label",
            pane: "lkPolyLabel",
            interactive: false
          });
        }
        poly.on("click", (e) => {
          if (draw.active) return;
          if (e) L.DomEvent.stopPropagation(e);
          selectRecord(rec.id, { focus: false });
        });
        poly.addTo(layerGroup);
        entry.poly = poly;
      }
      rec.parkir.forEach((p) => {
        const marker = L.marker([p.lat, p.lng], { icon: pointIcon("parkir"), keyboard: false });
        marker.bindPopup(pointPopupHtml({ kind: "parkir", nama: p.nama, lat: p.lat, lng: p.lng, daerahNama: rec.nama }), { maxWidth: 270 });
        marker.addTo(layerGroup);
        entry.parkir.push({ id: p.id, layer: marker });
      });
      recordLayers.set(rec.id, entry);
    });

    if (bagianEnabled) {
      const orderedBagian = sortedEventBagian(bagianList, visible);
      orderedBagian.forEach((b) => {
        if (!b.koordinat || b.koordinat.length < 3) return;
        const colorHex = bagianColorFor(b);
        const poly = L.polygon(b.koordinat, bagianPolyStyle(b, colorHex, b.id === selectedBagianId), { interactive: !draw.active });
        poly.bindPopup(bagianPopupHtml(b), { maxWidth: 280 });
        poly.on("click", (e) => {
          if (draw.active) return;
          L.DomEvent.stopPropagation(e);
          selectBagian(b.id, { focus: false });
        });
        poly.addTo(layerGroup);
        bagianLayers.set(b.id, { poly, colorHex });
        if (b.petugas && showLabels) {
          const c = polygonCentroid(b.koordinat) || L.latLngBounds(b.koordinat).getCenter();
          L.marker([c.lat, c.lng], {
            icon: bagianChipIcon(b, colorHex),
            interactive: false,
            keyboard: false,
            pane: "lkBagianLabel"
          }).addTo(layerGroup);
        }
      });
    }

    if (pdl) {
      const marker = L.marker([pdl.lat, pdl.lng], { icon: pointIcon("pdl"), keyboard: false, zIndexOffset: 400 });
      marker.bindPopup(pointPopupHtml({ kind: "pdl", nama: pdl.nama, lat: pdl.lat, lng: pdl.lng }), { maxWidth: 270 });
      marker.addTo(layerGroup);
      pdlMarker = marker;
    }

    const key = [
      selectedDate,
      visible.map((r) => r.id).join(","),
      bagianList.length,
      pdl ? "pdl" : ""
    ].join("|");
    if (key !== visibleKey) {
      visibleKey = key;
      fitAllBounds(false);
    }

    if (!initialFitTimer) {
      initialFitTimer = setTimeout(() => {
        initialFitTimer = null;
        if (!map || lkContent.classList.contains("hidden")) return;
        map.invalidateSize();
        if (!selectedId && !selectedBagianId) fitAllBounds(false);
      }, 160);
    }

    updateSelectionStyles();
  }

  function updateSelectionStyles() {
    recordLayers.forEach((entry, id) => {
      if (!entry.poly) return;
      const bCount = bagianEnabled ? bagianList.filter((b) => parentDaerahOf(b)?.id === id).length : 0;
      entry.poly.setStyle(daerahPolyStyle(id, bCount));
    });
    bagianLayers.forEach((entry, id) => {
      const b = findBagian(id);
      if (!b || !entry.poly) return;
      entry.poly.setStyle(bagianPolyStyle(b, entry.colorHex, id === selectedBagianId));
      if (id === selectedBagianId) entry.poly.bringToFront();
    });
  }

  function focusBoundsOf(layers, maxZoom = 16) {
    if (!map || !layers.length) return;
    map.invalidateSize();
    const bounds = L.featureGroup(layers).getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [36, 36], maxZoom, animate: false });
  }

  function focusBagian(id, { openPopup = false } = {}) {
    const entry = bagianLayers.get(id);
    if (!map || !entry?.poly) return;
    focusBoundsOf([entry.poly], 16.5);
    if (openPopup) entry.poly.openPopup();
  }

  function focusRecord(id, { openPopup = false } = {}) {
    const entry = recordLayers.get(id);
    if (!map || !entry) return;
    const layers = [];
    if (entry.poly) layers.push(entry.poly);
    entry.parkir.forEach((p) => layers.push(p.layer));
    focusBoundsOf(layers, 16);
    if (openPopup && entry.poly) entry.poly.openPopup();
  }

  function fitAllBounds(animate = true) {
    if (!map) return;
    map.invalidateSize();
    const layers = layerGroup ? layerGroup.getLayers() : [];
    if (layers.length) {
      const bounds = L.featureGroup(layers).getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [22, 22], maxZoom: 16, animate });
        return;
      }
    }
    map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
  }

  function fitAll({ clearSelection = true } = {}) {
    activePointKey = "";
    syncPlaceActive();
    if (clearSelection && (selectedId || selectedBagianId)) {
      selectedId = null;
      selectedBagianId = null;
      updateSelectionStyles();
      renderList();
      renderNav();
      renderDetail();
    }
    if (map && !lkContent.classList.contains("hidden")) {
      map.closePopup();
      fitAllBounds(true);
    }
  }

  function navSequence() {
    return bagianEnabled ? sortedEventBagian(bagianList, eventRecords()) : [];
  }

  function stepDaerah(dir) {
    const seq = navSequence();
    if (seq.length) {
      const cur = selectedBagianId ? seq.findIndex((b) => b.id === selectedBagianId) : -1;
      const nextIdx = cur === -1 ? (dir > 0 ? 0 : seq.length - 1) : (cur + dir + seq.length) % seq.length;
      selectBagian(seq[nextIdx].id, { focus: true, openPopup: true });
      return;
    }
    const list = eventRecords();
    if (!list.length) return;
    const idx = list.findIndex((r) => r.id === selectedId);
    const nextIdx = idx === -1 ? (dir > 0 ? 0 : list.length - 1) : (idx + dir + list.length) % list.length;
    selectRecord(list[nextIdx].id, { focus: true, openPopup: true });
  }

  function renderNav() {
    const bagianSeq = navSequence();
    const list = eventRecords();
    const hasItems = bagianSeq.length ? true : list.length > 0;
    if (lkPrevBtn) lkPrevBtn.disabled = !hasItems;
    if (lkNextBtn) lkNextBtn.disabled = !hasItems;
    if (!lkNavLabel || !lkNavSub) return;

    if (selectedBagianId) {
      const b = findBagian(selectedBagianId);
      if (b) {
        const pos = bagianSeq.findIndex((x) => x.id === b.id);
        lkNavLabel.textContent = b.petugas || "Belum ditugaskan";
        lkNavSub.textContent = pos >= 0 ? `${pos + 1} / ${bagianSeq.length}` : "";
        return;
      }
    }
    if (selectedId) {
      const idx = list.findIndex((r) => r.id === selectedId);
      if (idx >= 0) {
        lkNavLabel.textContent = list[idx].nama;
        lkNavSub.textContent = `${idx + 1} / ${list.length}`;
        return;
      }
    }
    lkNavLabel.textContent = "Semua daerah";
    lkNavSub.textContent = "";
  }

  function syncPlaceActive() {
    lkDetail.querySelectorAll("[data-lk-place]").forEach((el) => {
      el.classList.toggle("is-active", Boolean(el.dataset.lkPlace) && el.dataset.lkPlace === activePointKey);
    });
  }

  // === PANEL KIRI: DETAIL & DAFTAR ===
  function bagianDotStyle(b, colorHex) {
    return `background:${b.petugas ? colorHex : "transparent"};border-color:${b.petugas ? colorHex : BAGIAN_UNASSIGNED_COLOR};${b.petugas ? "" : "border-style:dashed;"}`;
  }

  function bagianSelectRowHtml(b) {
    const colorHex = bagianColorFor(b);
    return `<button type="button" class="lk-bagian-row${b.id === selectedBagianId ? " is-selected" : ""}" data-lk-select-bagian="${escapeHtml(b.id)}">
      <span class="lk-bagian-dot" style="${bagianDotStyle(b, colorHex)}"></span>
      <span class="lk-bagian-row-name">${escapeHtml(b.petugas || "Belum ditugaskan")}</span>
    </button>`;
  }

  function petugasInputWrapHtml(b, btnText = "Simpan") {
    return `<div class="lk-petugas-inline">
      <div class="lk-petugas-input-wrap">
        <input type="text" id="lkBagianPetugasInput" maxlength="${MAX_PETUGAS_LENGTH}" placeholder="Nama petugas" value="${escapeHtml(b.petugas)}" autocomplete="off" />
      </div>
      <button type="button" class="btn btn-primary btn-sm" data-lk-save-petugas="${escapeHtml(b.id)}">${btnText}</button>
    </div>`;
  }

  function renderBagianDetailHtml(b) {
    const parent = parentDaerahOf(b);
    const c = polygonCentroid(b.koordinat);
    const routeUrl = c ? googleMapsDirectionsUrl(c.lat, c.lng) : "";
    const mymapsUrl = normalizeMymapsUrl(b.mymaps_url) || normalizeMymapsUrl(parent?.mymaps_url);
    const colorHex = bagianColorFor(b);
    return `<div class="lk-selected-card" data-bagian-card="${escapeHtml(b.id)}">
      <div class="lk-bagian-dot-title">
        <span class="lk-bagian-dot" style="${bagianDotStyle(b, colorHex)}"></span>
        <strong>${escapeHtml(b.petugas || "Belum ditugaskan")}</strong>
      </div>
      ${parent ? `<div class="lk-detail-subline">${escapeHtml(parent.nama)}</div>` : ""}
      ${session.canAssign ? petugasInputWrapHtml(b) : ""}
      <div class="lk-detail-links">
        ${routeUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener">Rute</a>` : ""}
        ${mymapsUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(mymapsUrl)}" target="_blank" rel="noopener">My Maps</a>` : ""}
      </div>
    </div>`;
  }

  function renderDaerahBagianHtml(rec) {
    const ordered = sortedEventBagian(bagianList.filter((b) => parentDaerahOf(b)?.id === rec.id), [rec]);
    const mymapsUrl = normalizeMymapsUrl(rec.mymaps_url);
    return `<div class="lk-selected-card" data-daerah-card="${escapeHtml(rec.id)}">
      <div class="lk-daerah-card-top">
        <strong>${escapeHtml(rec.nama)}</strong>
        ${mymapsUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(mymapsUrl)}" target="_blank" rel="noopener">My Maps</a>` : ""}
      </div>
      ${ordered.length ? `<div class="lk-bagian-row-list">${ordered.map(bagianSelectRowHtml).join("")}</div>` : ""}
    </div>`;
  }

  function placeRowsHtml() {
    const list = eventRecords();
    const selected = list.find((r) => r.id === selectedId) || null;
    const pdl = eventPdl();
    const parkirScope = selected ? [selected] : list;
    const parkirItems = [];
    parkirScope.forEach((rec) => rec.parkir.forEach((p) => parkirItems.push({ rec, p })));

    let html = "";
    if (pdl) {
      html += `<div class="lk-detail-sec">
        <div class="lk-detail-sec-head"><span class="lk-dot lk-dot-pdl"></span><h3>Titik Kumpul</h3></div>
        <button type="button" class="lk-place-row${activePointKey === "pdl" ? " is-active" : ""}" data-lk-place="pdl" data-lk-pdl="1">${escapeHtml(pdl.nama)}</button>
      </div>`;
    }
    if (parkirItems.length) {
      html += `<div class="lk-detail-sec">
        <div class="lk-detail-sec-head"><span class="lk-dot lk-dot-parkir"></span><h3>Parkir</h3></div>
        <div class="lk-place-list">${parkirItems.map(({ rec, p }) => {
          const key = `${rec.id}:${p.id}`;
          return `<button type="button" class="lk-place-row${activePointKey === key ? " is-active" : ""}" data-lk-place="${escapeHtml(key)}" data-lk-parkir="${escapeHtml(key)}">${escapeHtml(p.nama)}</button>`;
        }).join("")}</div>
      </div>`;
    }
    return html;
  }

  function renderMobileDetail() {
    const pdl = eventPdl();
    const allDaerah = eventRecords();
    const parkirItems = [];
    allDaerah.forEach((rec) => rec.parkir.forEach((p) => parkirItems.push({ rec, p })));
    const orderedBagian = sortedEventBagian(bagianList, allDaerah);

    const sections = [
      {
        key: "titik",
        title: "Titik Kumpul",
        body: pdl
          ? `<button type="button" class="lk-bacc-main${activePointKey === "pdl" ? " is-active" : ""}" data-lk-place="pdl" data-lk-pdl="1">
              <span class="lk-dot lk-dot-pdl"></span>
              <span class="lk-bacc-name">${escapeHtml(pdl.nama)}</span>
            </button>`
          : `<div class="lk-bacc-empty">Belum diatur</div>`
      },
      {
        key: "parkir",
        title: "Parkir",
        body: parkirItems.length
          ? parkirItems.map(({ rec, p }) => {
              const key = `${rec.id}:${p.id}`;
              return `<button type="button" class="lk-bacc-main${activePointKey === key ? " is-active" : ""}" data-lk-place="${escapeHtml(key)}" data-lk-parkir="${escapeHtml(key)}">
                <span class="lk-dot lk-dot-parkir"></span>
                <span class="lk-bacc-text"><span class="lk-bacc-name">${escapeHtml(p.nama)}</span><span class="lk-bacc-sub">${escapeHtml(rec.nama)}</span></span>
              </button>`;
            }).join("")
          : `<div class="lk-bacc-empty">Belum ada titik parkir</div>`
      },
      {
        key: "penugasan",
        title: "Penugasan Daerah",
        body: orderedBagian.length
          ? orderedBagian.map((b) => {
              const colorHex = bagianColorFor(b);
              const parent = parentDaerahOf(b);
              const expanded = inlineBagianId === b.id;
              const editor = expanded && session.canAssign
                ? `<div class="lk-bacc-edit">${petugasInputWrapHtml(b)}</div>`
                : "";
              return `<div class="lk-bacc-item${b.id === selectedBagianId ? " is-selected" : ""}${expanded ? " is-expanded" : ""}" data-bagian-card="${escapeHtml(b.id)}">
                <button type="button" class="lk-bacc-main" data-lk-row-bagian="${escapeHtml(b.id)}" aria-expanded="${expanded}">
                  <span class="lk-bagian-dot" style="${bagianDotStyle(b, colorHex)}"></span>
                  <span class="lk-bacc-text">
                    <span class="lk-bacc-name">${escapeHtml(b.petugas || "Belum ditugaskan")}</span>
                    ${parent ? `<span class="lk-bacc-sub">${escapeHtml(parent.nama)}</span>` : ""}
                  </span>
                </button>
                ${editor}
              </div>`;
            }).join("")
          : `<div class="lk-bacc-empty">Belum ada bagian</div>`
      }
    ];

    let html = `<div class="lk-acc-list">`;
    for (const sec of sections) {
      const open = openAccSection === sec.key;
      html += `<div class="lk-acc${open ? " is-open" : ""}" data-acc="${sec.key}">
        <button type="button" class="lk-acc-head" data-lk-acc="${sec.key}" aria-expanded="${open}">
          <span class="lk-acc-title">${sec.title}</span>
          ${CHEV_ICON_SVG}
        </button>
        ${open ? `<div class="lk-acc-body">${sec.body}</div>` : ""}
      </div>`;
    }
    html += `</div>`;

    const inputEl = document.getElementById("lkBagianPetugasInput");
    const typedValue = inputEl && document.activeElement === inputEl ? inputEl.value : null;

    lkDetail.innerHTML = html;
    lkDetail.classList.remove("is-empty");
    lkDetail.classList.add("is-mobile-acc");
    lastDetailKey = `acc:${openAccSection}:${inlineBagianId || ""}`;

    const newInput = document.getElementById("lkBagianPetugasInput");
    if (newInput) {
      if (typedValue !== null) newInput.value = typedValue;
      attachHolderAutocomplete(newInput, getPetugasSuggestions);
    }
  }

  function renderDetail() {
    if (isMobileMode()) {
      renderMobileDetail();
      return;
    }
    lkDetail.classList.remove("is-mobile-acc");
    const list = eventRecords();
    const selected = list.find((r) => r.id === selectedId) || null;
    const bagian = selectedBagianId ? findBagian(selectedBagianId) : null;
    const detailKey = bagian ? `b:${bagian.id}` : (selected ? `d:${selected.id}` : "all");

    const inputEl = document.getElementById("lkBagianPetugasInput");
    const keepTyping = detailKey === lastDetailKey && inputEl && document.activeElement === inputEl;
    const typedValue = keepTyping ? inputEl.value : null;

    let html = "";
    if (bagian) html += renderBagianDetailHtml(bagian);
    else if (selected && bagianEnabled) html += renderDaerahBagianHtml(selected);
    html += placeRowsHtml();

    lkDetail.innerHTML = html;
    lkDetail.classList.toggle("is-empty", !html.trim());
    lastDetailKey = detailKey;

    const newInput = document.getElementById("lkBagianPetugasInput");
    if (newInput) {
      if (typedValue !== null) {
        newInput.value = typedValue;
        try { newInput.focus({ preventScroll: true }); } catch (_) { newInput.focus(); }
      }
      attachHolderAutocomplete(newInput, getPetugasSuggestions);
    }
  }

  function focusPlacePopup(latlng, marker, key) {
    if (!map || !marker || !latlng) return;
    map.setView(latlng, Math.max(map.getZoom(), 15), { animate: false });
    marker.openPopup();
    activePointKey = key;
    syncPlaceActive();
  }

  function renderList() {
    const visible = eventRecords();
    if (lkListHead) lkListHead.classList.toggle("hidden", visible.length === 0);
    if (!selectedDate) {
      lkList.innerHTML = `<div class="lk-empty">Belum ada event ${escapeHtml(LUAR_KOTA_LABEL)}.</div>`;
      return;
    }
    if (!visible.length) {
      lkList.innerHTML = `<div class="lk-empty">Belum ada daerah di event ini.</div>`;
      return;
    }
    lkList.innerHTML = visible.map((rec) => {
      const selected = rec.id === selectedId;
      return `<button type="button" class="lk-card${selected ? " is-selected" : ""}" data-lk-id="${escapeHtml(rec.id)}" aria-pressed="${selected}">
        <span class="lk-card-title">${escapeHtml(rec.nama)}</span>
      </button>`;
    }).join("");
  }

  function selectRecord(id, { focus = false, openPopup = false } = {}) {
    selectedId = id;
    selectedBagianId = null;
    activePointKey = "";
    renderList();
    updateSelectionStyles();
    renderNav();
    renderDetail();
    if (focus) focusRecord(id, { openPopup });
  }

  function selectBagian(id, { focus = false, openPopup = false, expandMobile = false } = {}) {
    const b = findBagian(id);
    if (!b) return;
    selectedBagianId = id;
    const parent = parentDaerahOf(b);
    if (parent) selectedId = parent.id;
    activePointKey = "";
    renderList();
    updateSelectionStyles();
    if (expandMobile && isMobileMode()) {
      openAccSection = "penugasan";
      inlineBagianId = id;
    }
    renderNav();
    renderDetail();
    if (focus || openPopup) focusBagian(id, { openPopup });
  }

  // === PENUGASAN PETUGAS ===
  async function handleSavePetugas(bagianId, valueOverride = null, btnEl = null) {
    const b = findBagian(bagianId);
    if (!b || !session.canAssign) return;
    const input = document.getElementById("lkBagianPetugasInput");
    const rawVal = valueOverride !== null ? valueOverride : (input ? input.value : b.petugas);
    if (input) input.blur();
    const petugas = String(rawVal || "").trim().slice(0, MAX_PETUGAS_LENGTH);
    const prevPetugas = b.petugas;
    const date = selectedDate;
    if (petugas === prevPetugas) {
      toast("Nama petugas tidak berubah.");
      return;
    }

    const run = async () => {
      try {
        await store.setBagianPetugas(date, bagianId, petugas);
        const localB = findBagian(bagianId);
        if (localB) localB.petugas = petugas;
        showUndoToast(
          petugas ? `Petugas diatur ke ${petugas}.` : "Petugas dikosongkan.",
          () => {
            store.setBagianPetugas(date, bagianId, prevPetugas).catch((err) => friendlyWriteError(err, "pembatalan"));
          }
        );
        onDataChanged();
      } catch (err) {
        friendlyWriteError(err, "penugasan");
      }
    };

    if (btnEl) await withButtonLock(btnEl, run, "Menyimpan…");
    else await run();
  }

  // === GAMBAR POLIGON BAGIAN ===
  function onExternalDrawRequest(e) {
    if (!bagianEnabled || !session.isEditor) return;
    pendingDraw = {
      date: String(e?.detail?.date || ""),
      daerahId: String(e?.detail?.daerahId || "")
    };
    tryStartPendingDraw();
  }

  function tryStartPendingDraw() {
    if (!pendingDraw || !listening) return;
    if (!flagsKnown || !eventsKnown || !featureActive || eventsError) return;
    const req = pendingDraw;
    pendingDraw = null;
    if (req.date && events.some((ev) => ev.date === req.date)) selectedDate = req.date;
    selectedBagianId = null;
    selectedId = req.daerahId || selectedId || null;
    visibleKey = "";
    onDataChanged();
    requestAnimationFrame(() => {
      if (map) map.invalidateSize();
      startDraw(req.daerahId);
    });
  }

  function startDraw(preferredDaerahId = "") {
    if (!session.isEditor) return;
    if (!selectedDate) {
      toast("Belum ada event untuk digambar.", "warning");
      return;
    }
    initMap();
    closeWaModal();
    draw.active = true;
    draw.daerahId = preferredDaerahId || selectedId || "";
    draw.points = [];
    map.closePopup();
    map.doubleClickZoom.disable();
    map.boxZoom?.disable();
    map.getContainer().classList.add("is-drawing-progress");
    renderMap();
    renderDraftPoly();
    renderDrawToolbar();
    if (draw.daerahId && recordLayers.get(draw.daerahId)?.poly) focusRecord(draw.daerahId);
  }

  function cancelDraw(rerender = true) {
    draw.active = false;
    draw.daerahId = "";
    draw.points = [];
    if (draftLayer) draftLayer.clearLayers();
    if (map) {
      map.doubleClickZoom.enable();
      map.boxZoom?.enable();
      map.getContainer().classList.remove("is-drawing-progress");
    }
    renderDrawToolbar();
    if (rerender) renderMap();
  }

  function handleDrawMapClick(e) {
    if (!draw.active || !map) return;
    const pt = [Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))];
    const last = draw.points[draw.points.length - 1];
    if (last && Math.abs(last[0] - pt[0]) < 1e-7 && Math.abs(last[1] - pt[1]) < 1e-7) return;
    draw.points.push(pt);
    renderDraftPoly();
    renderDrawToolbar();
  }

  function renderDraftPoly() {
    if (!draftLayer) return;
    draftLayer.clearLayers();
    if (!draw.active) return;
    const pts = draw.points;
    if (pts.length >= 3) {
      L.polygon(pts, { color: "#2563eb", weight: 2.5, fillColor: "#2563eb", fillOpacity: 0.2, dashArray: "6, 4", interactive: false }).addTo(draftLayer);
    } else if (pts.length >= 2) {
      L.polyline(pts, { color: "#2563eb", weight: 2.5, dashArray: "6, 4", interactive: false }).addTo(draftLayer);
    }
    pts.forEach((pt, idx) => {
      L.circleMarker(pt, {
        radius: idx === 0 ? 6 : 4.5,
        color: "#ffffff",
        weight: 2,
        fillColor: idx === 0 ? "#2563eb" : "#2563eb",
        fillOpacity: 1,
        interactive: false
      }).addTo(draftLayer);
    });
  }

  function renderDrawToolbar() {
    if (!lkDrawBar) return;
    lkDrawBar.style.display = draw.active ? "flex" : "none";
    if (!draw.active) return;
    const count = draw.points.length;
    const hint = document.getElementById("lkDrawHint");
    const countEl = document.getElementById("lkDrawCount");
    const undoBtn = document.getElementById("lkDrawUndoBtn");
    const finishBtn = document.getElementById("lkDrawFinishBtn");
    if (hint) hint.textContent = count < 3 ? "Ketuk peta (min. 3 titik)" : "Bidang siap ditutup";
    if (countEl) countEl.textContent = `${count} titik`;
    if (undoBtn) undoBtn.disabled = count === 0;
    if (finishBtn) finishBtn.disabled = count < 3;
  }

  async function finishDraw() {
    if (!draw.active || draw.points.length < 3) return;
    const coords = draw.points.map((p) => [p[0], p[1]]);
    const daerahId = inferDaerahIdForPolygon(coords, eventRecords(), draw.daerahId || selectedId || "");
    const warna = pickNextBagianColor(bagianList);
    const date = selectedDate;

    draw.active = false;
    draw.points = [];
    draw.daerahId = "";
    if (draftLayer) draftLayer.clearLayers();
    map?.doubleClickZoom.enable();
    map?.boxZoom?.enable();
    map?.getContainer().classList.remove("is-drawing-progress");

    try {
      const newId = await store.createBagian(date, { daerah_id: daerahId, petugas: "", koordinat: coords, warna }, bagianList.length);
      toast("Bagian tersimpan.", "success");
      if (selectedDate === date && newId) {
        selectedBagianId = newId;
        if (daerahId) selectedId = daerahId;
        if (isMobileMode()) { openAccSection = "penugasan"; inlineBagianId = newId; }
      }
      onDataChanged();
      if (selectedDate === date && newId) focusBagian(newId);
    } catch (err) {
      friendlyWriteError(err, "bagian");
      draw.points = coords;
      cancelDraw(false);
      onDataChanged();
    }
  }

  // === MODAL KIRIM WA GABUNGAN ===
  function waCheckedRecords() {
    return eventRecords().filter((r) => wa.daerahIds.has(r.id));
  }

  function getWaPdl() {
    return waCheckedRecords().length ? eventPdl() : null;
  }

  function getWaParkirList() {
    const out = [];
    waCheckedRecords().forEach((rec) => {
      rec.parkir.forEach((p) => out.push({ key: `${rec.id}:${p.id}`, point: p }));
    });
    return out;
  }

  function pruneWaSelection() {
    const allowed = new Set(getWaParkirList().map((item) => item.key));
    [...wa.parkirSelected].forEach((key) => { if (!allowed.has(key)) wa.parkirSelected.delete(key); });
    if (wa.includePdl) wa.pdlSelected = wa.pdlSelected && Boolean(getWaPdl());
  }

  function renderWaDaerahList() {
    const active = eventRecords();
    waDaerahList.innerHTML = active.length
      ? active.map((rec) => {
          const checked = wa.daerahIds.has(rec.id);
          return `<label class="wa-daerah-row${checked ? " is-checked" : ""}">
            <input type="checkbox" data-wa-daerah="${escapeHtml(rec.id)}" ${checked ? "checked" : ""} />
            <span class="wa-daerah-name">${escapeHtml(rec.nama)}</span>
          </label>`;
        }).join("")
      : `<div class="lk-empty">Belum ada daerah di event ini.</div>`;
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
    const bounds = [];
    if (!recs.length) {
      waPickerHint.textContent = "Pilih minimal satu daerah.";
      waMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
      return;
    }

    waPickerHint.textContent = "Ketuk titik di peta untuk memilih.";

    if (wa.includePdl) {
      const pdl = getWaPdl();
      if (pdl) {
        const marker = L.marker([pdl.lat, pdl.lng], { icon: pointIcon("pdl", { selectable: true, selected: wa.pdlSelected }), keyboard: false, zIndexOffset: 500 });
        marker.bindTooltip(escapeHtml(pdl.nama), { direction: "top", offset: [0, -14] });
        marker.on("click", () => {
          wa.pdlSelected = !wa.pdlSelected;
          marker.setIcon(pointIcon("pdl", { selectable: true, selected: wa.pdlSelected }));
          updateWaPreview();
        });
        marker.addTo(waLayer);
        bounds.push(L.latLngBounds([pdl.lat, pdl.lng], [pdl.lat, pdl.lng]));
      }
    }

    if (wa.includeParkir) {
      getWaParkirList().forEach((item) => {
        const selected = wa.parkirSelected.has(item.key);
        const marker = L.marker([item.point.lat, item.point.lng], { icon: pointIcon("parkir", { selectable: true, selected }), keyboard: false });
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
    }

    if (bounds.length) {
      const gb = bounds.reduce((acc, b) => acc.extend(b), L.latLngBounds(bounds[0].getSouthWest(), bounds[0].getNorthEast()));
      waMap.fitBounds(gb, { padding: [34, 34], maxZoom: 15, animate: false });
    } else {
      waPickerHint.textContent = "Tidak ada titik yang bisa dipilih.";
      waMap.setView(DEFAULT_CENTER, DEFAULT_ZOOM, { animate: false });
    }
  }

  function updateWaPreview() {
    const entries = waCheckedRecords().map((rec) => ({
      nama: rec.nama,
      mymaps_url: rec.mymaps_url,
      koordinat: rec.koordinat,
      parkir: wa.includeParkir ? rec.parkir.filter((p) => wa.parkirSelected.has(`${rec.id}:${p.id}`)) : [],
      pdl: wa.includePdl && wa.pdlSelected ? eventPdl() : null
    }));
    wa.message = buildWhatsAppMessage({
      entries,
      includeDaerah: wa.includeDaerah,
      includePdl: wa.includePdl,
      includeParkir: wa.includeParkir
    });
    waPreview.textContent = wa.message;
    waSendBtn.disabled = !wa.message;
    waCopyBtn.disabled = !wa.message;
  }

  function openWaModal() {
    const targetId = eventRecords()[0]?.id;
    if (!targetId) {
      toast("Belum ada daerah di event ini.", "warning");
      return;
    }
    wa.daerahIds = new Set([targetId]);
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
      if (waMap) { waMap.invalidateSize(); renderWaPicker(); }
      waClose.focus();
    });
  }

  function closeWaModal() {
    if (!waOpen) return;
    waOpen = false;
    waModal.classList.add("hidden");
  }

  function refreshWaModal() {
    const activeIds = new Set(eventRecords().map((r) => r.id));
    [...wa.daerahIds].forEach((id) => { if (!activeIds.has(id)) wa.daerahIds.delete(id); });
    pruneWaSelection();
    renderWaDaerahList();
    renderWaOptionsState();
    renderWaPicker();
    updateWaPreview();
  }

  // === EVENT HANDLERS ===
  function onDocKeydown(e) {
    if (e.key !== "Escape") return;
    if (draw.active) { cancelDraw(); return; }
    if (waOpen) closeWaModal();
  }

  async function onDocClick(e) {
    const btn = e.target.closest("[data-lk-copy]");
    if (!btn) return;
    e.preventDefault();
    const ok = await copyText(btn.dataset.lkCopy);
    toast(ok ? "Link disalin." : "Gagal menyalin link.", ok ? "success" : "error");
  }

  function pausePage() {
    if (waOpen) closeWaModal();
    if (draw.active) cancelDraw(false);
    pendingDraw = null;
    stopListening();
    document.body.classList.remove("lk-bagian-screen");
  }

  function bindEvents() {
    lkRetryBtn?.addEventListener("click", () => ensureStore().then(() => { startListening(); }));

    lkEventSelect?.addEventListener("change", () => {
      if (lkEventSelect.value === selectedDate) return;
      if (draw.active) cancelDraw();
      selectedDate = lkEventSelect.value;
      selectedId = null;
      selectedBagianId = null;
      lastDetailKey = "";
      activePointKey = "";
      visibleKey = "";
      openAccSection = null;
      inlineBagianId = null;
      closeWaModal();
      onDataChanged();
    });

    lkList.addEventListener("click", (e) => {
      const card = e.target.closest("[data-lk-id]");
      if (card) selectRecord(card.dataset.lkId, { focus: true, openPopup: true });
    });

    lkDetail.addEventListener("focusin", (e) => {
      if (e.target && e.target.id === "lkBagianPetugasInput") ensureMemberNames();
    });

    lkDetail.addEventListener("click", (e) => {
      const accBtn = e.target.closest("[data-lk-acc]");
      if (accBtn) {
        const key = accBtn.dataset.lkAcc;
        openAccSection = openAccSection === key ? null : key;
        if (key !== "penugasan" || openAccSection === null) inlineBagianId = null;
        renderDetail();
        return;
      }
      const rowBagianBtn = e.target.closest("[data-lk-row-bagian]");
      if (rowBagianBtn) {
        const bid = rowBagianBtn.dataset.lkRowBagian;
        if (inlineBagianId === bid) {
          inlineBagianId = null;
          renderDetail();
        } else {
          selectBagian(bid, { focus: true, openPopup: true, expandMobile: true });
        }
        return;
      }
      const selBagian = e.target.closest("[data-lk-select-bagian]");
      if (selBagian) {
        selectBagian(selBagian.dataset.lkSelectBagian, { focus: true, openPopup: true });
        return;
      }
      const savePet = e.target.closest("[data-lk-save-petugas]");
      if (savePet) {
        handleSavePetugas(savePet.dataset.lkSavePetugas, null, savePet);
        return;
      }
      const row = e.target.closest("[data-lk-place]");
      if (!row) return;
      if (row.dataset.lkPdl) {
        const pdl = eventPdl();
        if (pdl && pdlMarker) focusPlacePopup([pdl.lat, pdl.lng], pdlMarker, "pdl");
        return;
      }
      const key = row.dataset.lkParkir || "";
      const sep = key.indexOf(":");
      if (sep === -1) return;
      const recId = key.slice(0, sep);
      const parkirId = key.slice(sep + 1);
      const rec = eventRecords().find((r) => r.id === recId);
      const point = rec ? rec.parkir.find((p) => p.id === parkirId) : null;
      const entry = recordLayers.get(recId);
      const found = entry ? entry.parkir.find((item) => item.id === parkirId) : null;
      if (point && found) focusPlacePopup([point.lat, point.lng], found.layer, key);
    });

    lkDetail.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !e.target || e.target.id !== "lkBagianPetugasInput") return;
      e.preventDefault();
      const bid = selectedBagianId || inlineBagianId;
      const btn = bid ? lkDetail.querySelector(`[data-lk-save-petugas="${CSS.escape(bid)}"]`) : null;
      if (bid) handleSavePetugas(bid, null, btn);
    });

    lkPrevBtn?.addEventListener("click", () => stepDaerah(-1));
    lkNextBtn?.addEventListener("click", () => stepDaerah(1));
    lkFitAllBtn?.addEventListener("click", () => fitAll({ clearSelection: true }));
    lkWaAllBtn?.addEventListener("click", openWaModal);

    lkSection.addEventListener("click", (e) => {
      if (e.target.closest("#lkDrawUndoBtn")) {
        if (draw.points.length) { draw.points.pop(); renderDraftPoly(); renderDrawToolbar(); }
      } else if (e.target.closest("#lkDrawFinishBtn")) {
        finishDraw();
      } else if (e.target.closest("#lkDrawCancelBtn")) {
        cancelDraw();
      }
    });

    document.addEventListener("keydown", onDocKeydown);
    document.addEventListener("click", onDocClick);
    window.addEventListener("terita:lk-start-draw", onExternalDrawRequest);
    window.addEventListener("terita:themechange", onThemeChange);

    waClose?.addEventListener("click", closeWaModal);
    waModal.addEventListener("click", (e) => { if (e.target === waModal) closeWaModal(); });
    waDaerahList.addEventListener("change", (e) => {
      const cb = e.target.closest("[data-wa-daerah]");
      if (!cb) return;
      const id = cb.dataset.waDaerah;
      if (cb.checked) wa.daerahIds.add(id);
      else wa.daerahIds.delete(id);
      cb.closest(".wa-daerah-row")?.classList.toggle("is-checked", cb.checked);
      pruneWaSelection();
      renderWaPicker();
      updateWaPreview();
    });
    waOptDaerah?.addEventListener("change", () => {
      wa.includeDaerah = waOptDaerah.checked;
      renderWaOptionsState();
      updateWaPreview();
    });
    waOptPdl?.addEventListener("change", () => {
      wa.includePdl = waOptPdl.checked;
      if (wa.includePdl) wa.pdlSelected = Boolean(getWaPdl());
      renderWaOptionsState();
      renderWaPicker();
      updateWaPreview();
    });
    waOptParkir?.addEventListener("change", () => {
      wa.includeParkir = waOptParkir.checked;
      if (!wa.includeParkir) wa.parkirSelected.clear();
      renderWaOptionsState();
      renderWaPicker();
      updateWaPreview();
    });
    waSendBtn?.addEventListener("click", () => {
      if (wa.message) window.open(buildWhatsAppUrl(wa.message), "_blank", "noopener");
    });
    waCopyBtn?.addEventListener("click", async () => {
      if (!wa.message) return;
      const ok = await copyText(wa.message);
      toast(ok ? "Teks disalin." : "Gagal menyalin teks.", ok ? "success" : "error");
    });
  }

  function onThemeChange() {
    if (map && !lkContent.classList.contains("hidden")) updateSelectionStyles();
  }

  lkOffManageBtn.textContent = `Kelola ${LUAR_KOTA_LABEL}`;
  ensureBagianDom();
  bindEvents();
  ensureStore()
    .then(() => startListening())
    .catch((err) => {
      console.warn("Luar Kota store failed:", err);
      eventsError = "store_error";
      eventsKnown = true;
      flagsKnown = true;
      featureActive = true;
      onDataChanged();
    });

  return {
    refresh() {
      measureLayoutVars();
      startListening();
      syncBodyMode();
      requestAnimationFrame(() => {
        if (map && !lkContent.classList.contains("hidden")) {
          map.invalidateSize();
          if (!visibleKey) renderMap();
        }
      });
    },
    pause() {
      pausePage();
    },
    destroy() {
      pausePage();
      if (initialFitTimer) clearTimeout(initialFitTimer)
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("terita:lk-start-draw", onExternalDrawRequest);
      window.removeEventListener("terita:themechange", onThemeChange);
      document.removeEventListener("keydown", onDocKeydown);
      document.removeEventListener("click", onDocClick);
      lkDrawBar?.remove();
      labelToggleBtn?.remove();
      if (waMap) { waMap.remove(); waMap = null; }
      if (map) { map.remove(); map = null; }
      clearLocalState();
      lkSection.classList.remove("bagian-ui");
    }
  };


}
