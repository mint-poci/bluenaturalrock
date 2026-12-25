// ============================================================
// HALAMAN LUAR KOTA (section SPA #pageLuarKota di dashboard & desktop)
// Satu event = satu tanggal: pilih event, lihat peta daerah & bagiannya,
// titik parkir, titik PDL event itu, penugasan petugas bagian, dan Kirim WA.
// Modul ini dipanggil dari js/app.js & js/desktop.js setelah login
// (khusus pengguna Tipe 1), serta bisa memakai dataSource mock untuk preview.
// ============================================================

import { escapeHtml, withButtonLock } from "./core.js";
import { showToast, showUndoToast, showConfirm, attachHolderAutocomplete } from "./ui.js";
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
  extractMymapsMid,
  buildKmlFetchUrl,
  googleMapsPointUrl,
  googleMapsDirectionsUrl,
  centroidOfPolygon,
  formatCoord,
  buildWhatsAppMessage,
  buildPointWhatsAppMessage,
  buildWhatsAppUrl
} from "./luar-kota-core.js";
import { createFirebaseLuarKotaDataSource } from "./luar-kota-data.js";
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
  parseBagianKml,
  buildBagianWaMessage,
  buildBagianWaUrl,
  planCopyBagian,
  isBagianFeatureEnabled
} from "./luar-kota-bagian-core.js";

const SEND_ICON_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="22 2 15 22 11 13 2 9 22 2" fill="none"/><line x1="22" y1="2" x2="11" y2="13"/></svg>`;
const PENCIL_ICON_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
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

  const store = dataSource || createFirebaseLuarKotaDataSource({
    getContext: () => ({ email: session.email, name: session.name })
  });

  // === ELEMEN ===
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
  const lkMapEl = document.getElementById("lkMap");
  const lkDaerahCount = document.getElementById("lkDaerahCount");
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
  const waPickerMapEl = document.getElementById("waPickerMap");
  const waPreview = document.getElementById("waPreview");
  const waCopyBtn = document.getElementById("waCopyBtn");
  const waSendBtn = document.getElementById("waSendBtn");

  if (!lkContent || !lkList || !lkMapEl || !waModal) {
    return { refresh() {}, destroy() {} };
  }

  // === STATE ===
  let flagUnsub = null;
  let eventsUnsub = null;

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
  let memberNamesLoaded = false;
  let lastDetailKey = "";

  let map = null;
  let layerGroup = null;
  const recordLayers = new Map(); // id -> { poly, parkir:[{id, layer}], bagianIds: [] }
  const bagianLayers = new Map(); // bagianId -> { poly, colorHex }
  let visibleKey = "";
  let initialFitTimer = null;
  let pdlMarker = null;
  let activePointKey = "";
  let labelMode = "petugas";
  try { labelMode = localStorage.getItem(LABEL_STORAGE_KEY) === "off" ? "off" : "petugas"; } catch (_) {}

  // Mode menggambar poligon bagian
  const draw = { active: false, daerahId: "", points: [] };
  let draftLayer = null;

  // State import & salin bagian
  let impBag = { items: [], docName: "", url: "" };
  let impModalOpen = false;
  let copyModalOpen = false;

  // Referensi DOM tambahan (dibuat sekali lewat ensureBagianDom)
  let lkMapCol = null;
  let lkListCol = null;
  let lkBagianBar = null;
  let lkDrawBar = null;
  let labelToggleBtn = null;
  let impModal = null;
  let copyModal = null;
  let bagianDomReady = false;
  let bagianDomBound = false;
  let immersiveObserver = null;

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
  function toast(msg, type = "info") {
    showToast(msg, type || "info");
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

  function currentEvent() {
    return events.find((ev) => ev.date === selectedDate) || null;
  }

  function eventRecords() {
    const ev = currentEvent();
    return ev ? [...ev.daerah].sort(sortRecords) : [];
  }

  function eventPdl() {
    const ev = currentEvent();
    return ev ? ev.pdl : null;
  }

  function rawEventFor(date) {
    return rawEvents && rawEvents[date] && typeof rawEvents[date] === "object" ? rawEvents[date] : null;
  }

  function bagianCountForDate(date) {
    const raw = rawEventFor(date);
    return normalizeBagianMap(raw?.bagian).length;
  }

  function parentDaerahOf(bagian) {
    return bagianParentDaerah(bagian, eventRecords());
  }

  function bagianIndexInEvent(bagianId) {
    return sortedEventBagian(bagianList, eventRecords()).findIndex((b) => b.id === bagianId);
  }

  function findBagian(bid) {
    return bagianList.find((b) => b.id === bid) || null;
  }

  function findDaerah(did) {
    return eventRecords().find((r) => r.id === did) || null;
  }

  function bagianColorFor(bagian, idxInEvent = -1) {
    const order = sortedEventBagian(bagianList, eventRecords());
    const pos = idxInEvent >= 0 ? idxInEvent : order.findIndex((b) => b.id === bagian.id);
    return bagianColorHex(bagian, pos < 0 ? 0 : pos);
  }

  function getPetugasSuggestions() {
    const map = new Map();
    const add = (v) => {
      const s = String(v || "").trim();
      if (s.length < 2) return;
      const k = s.toLowerCase();
      if (!map.has(k)) map.set(k, s);
    };
    memberNames.forEach(add);
    bagianList.forEach((b) => add(b.petugas));
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
  }

  function friendlyWriteError(err, contextLabel = "penugasan") {
    const code = String(err?.code || err?.message || "");
    if (/permission|PERMISSION_DENIED|denied/i.test(code)) {
      toast(`Izin ${contextLabel} ditolak oleh aturan database. Publish database.rules.json terbaru (blok bagian) di Firebase Console.`, "error", 6500);
    } else {
      toast(`Gagal menyimpan ${contextLabel}: ${err?.message || "coba lagi"}`, "error", 5000);
    }
  }

  // === DOM TAMBAHAN BAGIAN & MODE PETA TETAP ===
  function ensureBagianDom() {
    if (!bagianEnabled) return;
    if (bagianDomReady) return;
    bagianDomReady = true;
    if (lkSection) lkSection.classList.add("bagian-ui");

    const mapNav = lkSection.querySelector(".lk-map-nav");
    lkMapCol = lkSection.querySelector(".lk-map-col");
    lkListCol = lkSection.querySelector(".lk-list-col");

    // Bar kecil berisi ringkasan bagian + tombol pengelola bentuk (khusus editor)
    lkBagianBar = document.createElement("div");
    lkBagianBar.className = "lk-bagian-bar hidden";
    lkBagianBar.id = "lkBagianBar";
    if (mapNav && mapNav.parentElement) {
      mapNav.insertAdjacentElement("afterend", lkBagianBar);
    }

    // Toolbar mode menggambar poligon
    lkDrawBar = document.createElement("div");
    lkDrawBar.className = "pl-toolbar lk-draw-bar";
    lkDrawBar.id = "lkDrawBar";
    lkDrawBar.innerHTML = `
      <div class="pl-row">
        <span class="pl-hint" id="lkDrawHint">Ketuk peta untuk menaruh titik bidang</span>
        <span class="pl-count-badge" id="lkDrawCount">0 titik</span>
      </div>
      <div class="pl-row">
        <div class="pl-btn-group">
          <button type="button" class="pl-btn" id="lkDrawUndoBtn">Batal titik</button>
          <button type="button" class="pl-btn is-primary" id="lkDrawFinishBtn">Tutup bidang</button>
        </div>
        <button type="button" class="pl-btn is-danger" id="lkDrawCancelBtn">Batal</button>
      </div>
    `;
    const mapStage = lkSection.querySelector(".lk-map-stage");
    if (mapStage && mapStage.parentElement === lkMapCol) {
      mapStage.insertAdjacentElement("beforebegin", lkDrawBar);
    } else if (lkBagianBar) {
      lkBagianBar.insertAdjacentElement("afterend", lkDrawBar);
    }

    // Tombol toggle label petugas di sudut peta
    labelToggleBtn = document.createElement("button");
    labelToggleBtn.type = "button";
    labelToggleBtn.className = "map-layer-btn lk-bagian-label-btn";
    labelToggleBtn.id = "lkBagianLabelBtn";
    labelToggleBtn.textContent = "Label: Nama";
    labelToggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      labelMode = labelMode === "petugas" ? "off" : "petugas";
      try { localStorage.setItem(LABEL_STORAGE_KEY, labelMode); } catch (_) {}
      syncLabelToggleBtn();
      renderMap();
    });
    mapStage?.appendChild(labelToggleBtn);
    syncLabelToggleBtn();

    // Modal Import Bagian
    impModal = document.createElement("div");
    impModal.className = "modal-backdrop hidden";
    impModal.id = "lkImportBagianModal";
    impModal.setAttribute("role", "dialog");
    impModal.setAttribute("aria-modal", "true");
    impModal.innerHTML = `
      <div class="modal modal-bagian">
        <div class="modal-head">
          <h2>Import Bagian dari My Maps / KML</h2>
          <button type="button" class="modal-close" id="lkImpBagClose" aria-label="Tutup">&times;</button>
        </div>
        <div class="modal-body">
          <section class="wa-section">
            <h3>Sumber poligon bagian</h3>
            <p class="lk-modal-hint">Masukkan <strong>satu</strong> link My Maps yang berisi banyak poligon bagian sekaligus (nama tiap poligon di My Maps akan dijadikan tebakan nama petugas), atau pilih file <strong>.kml</strong>.</p>
            <label for="lkImpBagUrl">Link My Maps</label>
            <div class="lk-imp-fetch-row">
              <input type="url" id="lkImpBagUrl" placeholder="https://www.google.com/maps/d/viewer?mid=..." autocomplete="off" />
              <button type="button" class="btn btn-outline" id="lkImpBagFetchBtn">Ambil</button>
            </div>
            <label for="lkImpBagFile" style="margin-top:10px;">Atau file .kml</label>
            <input type="file" id="lkImpBagFile" accept=".kml" style="padding:8px;" />
            <div id="lkImpBagStatus" class="lk-modal-status" aria-live="polite"></div>
            <div id="lkImpBagWarn" class="lk-modal-warn hidden"></div>
          </section>
          <section class="wa-section hidden" id="lkImpBagPreviewWrap">
            <h3>Pratinjau bagian (<span id="lkImpBagCount">0</span> poligon)</h3>
            <p class="lk-modal-hint">Event tujuan: <strong id="lkImpBagTargetDate">—</strong>. Ubah nama petugas atau daerah induknya kalau perlu — perubahan di sini belum disimpan sampai kamu klik tombol Simpan.</p>
            <div class="lk-imp-table-wrap">
              <table class="lk-imp-table">
                <thead>
                  <tr><th style="width:18px;"></th><th>Nama petugas (label)</th><th>Daerah induk</th><th>Titik</th><th></th></tr>
                </thead>
                <tbody id="lkImpBagBody"></tbody>
              </table>
            </div>
            <label class="lk-switch" style="margin-top:8px;">
              <input type="checkbox" id="lkImpBagSkipEmpty" />
              <span class="lk-switch-track" aria-hidden="true"></span>
              <span>Lewati baris yang nama petugasnya kosong</span>
            </label>
          </section>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="lkImpBagCancel">Batal</button>
          <button type="button" class="btn btn-primary" id="lkImpBagSaveBtn" disabled>Simpan ke Peta</button>
        </div>
      </div>
    `;
    lkSection.appendChild(impModal);

    // Modal Salin Bagian
    copyModal = document.createElement("div");
    copyModal.className = "modal-backdrop hidden";
    copyModal.id = "lkCopyBagianModal";
    copyModal.setAttribute("role", "dialog");
    copyModal.setAttribute("aria-modal", "true");
    copyModal.innerHTML = `
      <div class="modal modal-sm">
        <div class="modal-head">
          <h2>Salin Bagian dari Event Lain</h2>
          <button type="button" class="modal-close" id="lkCopyClose" aria-label="Tutup">&times;</button>
        </div>
        <div class="modal-body">
          <label for="lkCopySourceSelect">Ambil dari event tanggal</label>
          <select id="lkCopySourceSelect"></select>
          <label class="lk-switch" style="margin-top:4px;">
            <input type="checkbox" id="lkCopyIncludePetugas" checked />
            <span class="lk-switch-track" aria-hidden="true"></span>
            <span>Sertakan nama petugas (label bagian)</span>
          </label>
          <p class="lk-modal-hint" id="lkCopySummary" style="margin:0;"></p>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline" id="lkCopyCancel">Batal</button>
          <button type="button" class="btn btn-primary" id="lkCopySaveBtn">Salin Sekarang</button>
        </div>
      </div>
    `;
    lkSection.appendChild(copyModal);

    // Pengamat status halaman agar body berubah ke layout peta-tetap hanya saat Luar Kota tampil
    const syncImmersive = () => {
      const visible = Boolean(lkSection && lkSection.style.display !== "none" && !lkContent.classList.contains("hidden"));
      document.body.classList.toggle("lk-bagian-screen", visible);
      if (visible) {
        requestAnimationFrame(() => {
          measureLayoutVars();
          if (map) map.invalidateSize();
        });
      }
    };
    if (typeof MutationObserver !== "undefined" && lkSection) {
      immersiveObserver = new MutationObserver(syncImmersive);
      immersiveObserver.observe(lkSection, { attributes: true, attributeFilter: ["style", "class"] });
      immersiveObserver.observe(lkContent, { attributes: true, attributeFilter: ["class"] });
    }
    window.addEventListener("resize", onWindowResize);
    syncImmersive();
  }

  function measureLayoutVars() {
    const isRendered = (el) => Boolean(el && getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0);
    const topNav = document.getElementById("appTopNav") || document.querySelector(".top-nav");
    const topH = isRendered(topNav) ? topNav.getBoundingClientRect().height : 0;
    const bottomNav = document.getElementById("appBottomNav") || document.querySelector(".bottom-nav");
    let bottomReserve = 14;
    if (isRendered(bottomNav)) {
      bottomReserve = bottomNav.getBoundingClientRect().height + 26;
    }
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--lk-top-h", `${Math.round(topH)}px`);
    rootStyle.setProperty("--lk-bottom-reserve", `${Math.round(bottomReserve)}px`);
  }

  function onWindowResize() {
    if (!document.body.classList.contains("lk-bagian-screen")) return;
    measureLayoutVars();
    if (map) map.invalidateSize();
  }

  function syncLabelToggleBtn() {
    if (!labelToggleBtn) return;
    labelToggleBtn.textContent = labelMode === "petugas" ? "Label: Nama" : "Label: Mati";
    labelToggleBtn.classList.toggle("is-off", labelMode !== "petugas");
  }

  function bagianCountOfDaerah(daerahId) {
    return bagianList.filter((b) => parentDaerahOf(b)?.id === daerahId).length;
  }

  function renderBagianBar() {
    if (!lkBagianBar) return;
    const total = bagianList.length;
    const assigned = bagianList.filter((b) => b.petugas).length;
    lkBagianBar.classList.toggle("hidden", !lkContent || lkContent.classList.contains("hidden"));
    const actionHtml = session.isEditor
      ? `<div class="lk-bagian-tools">
          <button type="button" class="pl-btn is-soft-primary" id="lkDrawStartBtn" title="Gambar poligon bagian baru">+ Gambar</button>
          <button type="button" class="pl-btn" id="lkImportBagOpenBtn" title="Import poligon bagian dari My Maps atau file KML">Import</button>
          <button type="button" class="pl-btn" id="lkCopyBagOpenBtn" title="Salin bagian dari event tanggal lain">Salin</button>
        </div>`
      : `<span class="lk-bagian-hint">Klik poligon bagian di peta untuk menugaskan</span>`;
    lkBagianBar.innerHTML = `<span class="lk-bagian-summary"><strong>${total}</strong> bagian <span>·</span> <strong>${assigned}</strong> ditugaskan</span>${actionHtml}`;
  }

  // === DATA ===
  function resetSubscriptions() {
    if (flagUnsub) { flagUnsub(); flagUnsub = null; }
    if (eventsUnsub) { eventsUnsub(); eventsUnsub = null; }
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
    closeImpBagModal();
    closeCopyBagModal();
    recordLayers.clear();
    bagianLayers.clear();
    if (layerGroup) layerGroup.clearLayers();
    if (waLayer) waLayer.clearLayers();
  }

  function subscribeData() {
    resetSubscriptions();
    if (!memberNamesLoaded && typeof store.fetchMemberNames === "function") {
      memberNamesLoaded = true;
      Promise.resolve(store.fetchMemberNames())
        .then((names) => {
          if (Array.isArray(names)) memberNames = names;
        })
        .catch(() => {});
    }

    flagUnsub = store.subscribeFlags(
      (flags) => {
        const obj = flags && typeof flags === "object" ? flags : {};
        featureActive = Boolean(obj[FEATURE_FLAG]);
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
        eventsError = err?.message || "Tidak bisa membaca data";
        eventsKnown = true;
        onDataChanged();
      }
    );
  }

  function showPanel(name) {
    lkLoading.classList.toggle("hidden", name !== "loading");
    lkError.classList.toggle("hidden", name !== "error");
    lkOff.classList.toggle("hidden", name !== "off");
    lkContent.classList.toggle("hidden", name !== "content");
    renderBagianBar();
  }

  function onDataChanged() {
    if (!flagsKnown || !eventsKnown) {
      showPanel("loading");
      return;
    }

    if (!featureActive) {
      closeWaModal();
      closeImpBagModal();
      closeCopyBagModal();
      if (draw.active) cancelDraw(false);
      const editor = Boolean(session.isEditor);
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

    if (eventsError) {
      closeWaModal();
      closeImpBagModal();
      closeCopyBagModal();
      lkErrorText.textContent = `Data ${LUAR_KOTA_LABEL} tidak bisa dibaca (${eventsError}). Periksa koneksi internet lalu coba lagi.`;
      showPanel("error");
      return;
    }

    showPanel("content");

    if (!selectedDate || !currentEvent()) {
      selectedDate = pickEventDate(events.map((ev) => ev.date));
    }

    const rawEv = rawEventFor(selectedDate);
    bagianList = bagianEnabled ? normalizeBagianMap(rawEv?.bagian) : [];

    if (selectedId && !eventRecords().some((r) => r.id === selectedId)) selectedId = null;
    if (selectedBagianId && !bagianList.some((b) => b.id === selectedBagianId)) selectedBagianId = null;

    renderEventBar();
    renderBagianBar();
    renderList();
    renderMap();
    renderNav();
    renderDetail();
    renderDrawToolbar();
    requestAnimationFrame(() => {
      if (map && !lkContent.classList.contains("hidden")) map.invalidateSize();
    });
    if (waOpen) refreshWaModal();
    if (impModalOpen) refreshImpBagTargetLabel();
    if (copyModalOpen) renderCopySourceOptions();
  }

  function renderEventBar() {
    const today = todayKey();
    const visible = eventRecords();
    if (lkDaerahCount) lkDaerahCount.textContent = String(visible.length);
    if (!lkEventSelect) return;
    if (events.length === 0) {
      lkEventSelect.innerHTML = `<option value="">Belum ada event</option>`;
      lkEventSelect.disabled = true;
    } else {
      lkEventSelect.disabled = false;
      lkEventSelect.innerHTML = events.map((ev) => {
        const suffix = ev.date === today ? " · Hari ini" : (ev.date < today ? " · Lewat" : "");
        return `<option value="${ev.date}"${ev.date === selectedDate ? " selected" : ""}>${escapeHtml(formatEventDate(ev.date) + suffix)}</option>`;
      }).join("");
    }
    if (lkEventBadge) {
      if (!selectedDate) {
        lkEventBadge.textContent = "";
        lkEventBadge.className = "lk-pill hidden";
      } else {
        const past = isPastDateKey(selectedDate, today);
        lkEventBadge.textContent = past ? "Sudah lewat" : (selectedDate === today ? "Hari ini" : "Akan datang");
        lkEventBadge.className = "lk-pill " + (past ? "lk-pill-riwayat" : "lk-pill-aktif");
      }
    }
  }

  // === PETA UTAMA ===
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

  function daerahWaUrl(rec) {
    const msg = buildWhatsAppMessage({
      entries: [{ nama: rec.nama, mymaps_url: rec.mymaps_url, koordinat: rec.koordinat, parkir: [], pdl: null }],
      includeDaerah: true
    });
    return msg ? buildWhatsAppUrl(msg) : "";
  }

  function pointPopupHtml({ kind, nama, lat, lng, daerahNama = "" }) {
    const label = kind === "pdl" ? "PDL" : "Parkir";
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
      ${waUrl ? `<a class="lk-pop-btn lk-pop-btn-wa lk-pop-icon" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener" title="Kirim WA" aria-label="Kirim WA ${escapeHtml(nama)}">${SEND_ICON_SVG}</a>` : ""}
    </div>
  </div>`;
  }

  function polygonPopupHtml(rec) {
    const center = centroidOfPolygon(rec.koordinat);
    const link = normalizeMymapsUrl(rec.mymaps_url) || (center ? googleMapsPointUrl(center.lat, center.lng) : "");
    const mymapsUrl = normalizeMymapsUrl(rec.mymaps_url);
    const route = center ? googleMapsDirectionsUrl(center.lat, center.lng) : "";
    const waUrl = daerahWaUrl(rec);
    return `<div class="lk-pop">
    <div class="lk-pop-kind lk-pop-kind-daerah">Daerah</div>
    ${link ? `<a class="lk-pop-title lk-pop-title-link" href="${escapeHtml(mymapsUrl || link)}" target="_blank" rel="noopener">${escapeHtml(rec.nama)}</a>` : `<div class="lk-pop-title">${escapeHtml(rec.nama)}</div>`}
    <div class="lk-pop-coord">${center ? escapeHtml(formatCoord(center.lat, center.lng)) : "Tanpa koordinat"}</div>
    <div class="lk-pop-actions">
      ${link ? `<button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(link)}">Salin link</button>` : ""}
      ${route ? `<a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(route)}" target="_blank" rel="noopener">Rute</a>` : ""}
      ${waUrl ? `<a class="lk-pop-btn lk-pop-btn-wa lk-pop-icon" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener" title="Kirim WA" aria-label="Kirim WA ${escapeHtml(rec.nama)}">${SEND_ICON_SVG}</a>` : ""}
    </div>
  </div>`;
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

    // 1) Poligon daerah induk (di bawah poligon bagian)
    visible.forEach((rec) => {
      const entry = { poly: null, parkir: [], bCount: 0 };
      const bCount = bagianCountOfDaerah(rec.id);
      entry.bCount = bCount;

      if (rec.koordinat.length >= 3) {
        const poly = L.polygon(rec.koordinat, daerahPolyStyle(rec.id, bCount), { interactive: !draw.active });
        if (bCount === 0 && labelMode === "petugas" && !draw.active) {
          poly.bindTooltip(escapeHtml(rec.nama), {
            permanent: true,
            direction: "center",
            className: "lk-poly-label",
            pane: "lkPolyLabel",
            interactive: false
          });
        }
        if (bCount === 0 && !draw.active) poly.bindPopup(polygonPopupHtml(rec), { maxWidth: 260 });
        poly.on("click", (e) => {
          if (draw.active) return;
          if (e) L.DomEvent.stopPropagation(e);
          selectRecord(rec.id, { focus: false });
        });
        poly.addTo(layerGroup);
        entry.poly = poly;
      }

      rec.parkir.forEach((p) => {
        const marker = L.marker([p.lat, p.lng], {
          icon: pointIcon("parkir"),
          keyboard: false
        });
        marker.bindPopup(pointPopupHtml({ kind: "parkir", nama: p.nama, lat: p.lat, lng: p.lng, daerahNama: rec.nama }), { maxWidth: 270 });
        marker.addTo(layerGroup);
        entry.parkir.push({ id: p.id, layer: marker });
      });

      recordLayers.set(rec.id, entry);
    });

    // 2) Poligon bagian di atas daerah induk (dengan label nama petugas)
    const orderedBagian = sortedEventBagian(bagianList, visible);
    orderedBagian.forEach((b, idx) => {
      if (!b.koordinat || b.koordinat.length < 3) return;
      const colorHex = bagianColorFor(b, idx);
      const poly = L.polygon(b.koordinat, bagianPolyStyle(b, colorHex, b.id === selectedBagianId), { interactive: !draw.active });
      if (labelMode === "petugas" && !draw.active) {
        const c = polygonCentroid(b.koordinat) || L.latLngBounds(b.koordinat).getCenter();
        L.marker([c.lat, c.lng], {
          icon: bagianChipIcon(b, colorHex),
          interactive: false,
          keyboard: false,
          pane: "lkBagianLabel"
        }).addTo(layerGroup);
      }
      poly.on("click", (e) => {
        if (draw.active) return;
        L.DomEvent.stopPropagation(e);
        selectBagian(b.id, { focus: false });
      });
      poly.addTo(layerGroup);
      bagianLayers.set(b.id, { poly, colorHex });
    });

    if (pdl) {
      const marker = L.marker([pdl.lat, pdl.lng], {
        icon: pointIcon("pdl"),
        keyboard: false,
        zIndexOffset: 400
      });
      marker.bindPopup(pointPopupHtml({ kind: "pdl", nama: pdl.nama, lat: pdl.lat, lng: pdl.lng }), { maxWidth: 270 });
      marker.addTo(layerGroup);
      pdlMarker = marker;
    }

    const bagianIdsKey = orderedBagian.map((b) => b.id).join(",");
    const key = selectedDate + "|" + visible.map((r) => r.id).join("|") + "|" + bagianIdsKey + "|" + (pdl ? "pdl" : "");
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

  function isDarkTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  function daerahPolyStyle(daerahId, bCount = 0) {
    const isSelected = daerahId === selectedId && !selectedBagianId;
    const hasChildren = bCount > 0;
    return {
      color: isSelected ? "#1d4ed8" : (hasChildren ? "#475569" : LUAR_KOTA_COLORS.daerah),
      weight: isSelected ? 3.5 : (hasChildren ? 1.8 : 2.5),
      fillColor: LUAR_KOTA_COLORS.daerah,
      fillOpacity: isSelected ? 0.16 : (hasChildren ? 0.06 : LUAR_KOTA_COLORS.daerahFill),
      dashArray: hasChildren ? "4, 4" : null
    };
  }

  function bagianChipIcon(b, colorHex) {
    const assigned = Boolean(b.petugas);
    const label = b.petugas || "Belum ditugaskan";
    return L.divIcon({
      className: "lk-bagian-chip-anchor",
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `<div class="lk-bagian-chip${assigned ? "" : " is-unassigned"}" style="border-color:${colorHex};"><span class="lk-chip-dot" style="${assigned ? `background:${colorHex};` : ""}"></span><span class="lk-chip-text">${escapeHtml(label)}</span></div>`
    });
  }

  function bagianPolyStyle(b, colorHex, selected) {
    if (selected) {
      return {
        color: isDarkTheme() ? "#f8fafc" : "#0f172a",
        weight: 3.8,
        fillColor: b.petugas ? colorHex : BAGIAN_UNASSIGNED_COLOR,
        fillOpacity: 0.52,
        dashArray: b.petugas ? null : "6, 4"
      };
    }
    if (!b.petugas) {
      return {
        color: BAGIAN_UNASSIGNED_COLOR,
        weight: 2,
        fillColor: "#f97316",
        fillOpacity: 0.13,
        dashArray: "5, 4"
      };
    }
    return {
      color: colorHex,
      weight: 2,
      fillColor: colorHex,
      fillOpacity: 0.34,
      dashArray: null
    };
  }

  function updateSelectionStyles() {
    recordLayers.forEach((entry, id) => {
      if (!entry.poly) return;
      entry.poly.setStyle(daerahPolyStyle(id, entry.bCount || 0));
    });
    bagianLayers.forEach((entry, id) => {
      const b = findBagian(id);
      if (!b || !entry.poly) return;
      entry.poly.setStyle(bagianPolyStyle(b, entry.colorHex, id === selectedBagianId));
      if (id === selectedBagianId) entry.poly.bringToFront();
    });
  }

  function focusBagian(id) {
    const entry = bagianLayers.get(id);
    if (!map || !entry?.poly) return;
    map.invalidateSize();
    map.fitBounds(entry.poly.getBounds(), { padding: [36, 36], maxZoom: 16.5, animate: true });
  }

  function focusRecord(id) {
    const entry = recordLayers.get(id);
    if (!map || !entry) return;
    const layers = [];
    if (entry.poly) layers.push(entry.poly);
    entry.parkir.forEach((p) => layers.push(p.layer));
    if (layers.length === 0) return;
    map.invalidateSize();
    const bounds = L.featureGroup(layers).getBounds();
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16, animate: true });
  }

  function fitAllBounds(animate = true) {
    if (!map) return;
    map.invalidateSize();
    const layers = layerGroup ? layerGroup.getLayers() : [];
    if (layers.length > 0) {
      const bounds = L.featureGroup(layers).getBounds();
      map.fitBounds(bounds, { padding: [22, 22], maxZoom: 16, animate });
    } else {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    }
  }

  function fitAll({ clearSelection = true } = {}) {
    activePointKey = "";
    syncPlaceActive();
    if (clearSelection && (selectedId || selectedBagianId)) {
      selectedId = null;
      selectedBagianId = null;
      lkList.querySelectorAll(".lk-card").forEach((el) => {
        el.classList.remove("is-selected");
        el.setAttribute("aria-pressed", "false");
      });
      updateSelectionStyles();
      renderNav();
      renderDetail();
    }
    if (map && !lkContent.classList.contains("hidden")) {
      map.closePopup();
      fitAllBounds(true);
    }
  }

  function navSequence() {
    // Urutan navigasi ‹ › : semua bagian di event (terurut daerah lalu nama) bila ada bagian.
    return sortedEventBagian(bagianList, eventRecords());
  }

  function stepDaerah(dir) {
    const seq = navSequence();
    if (seq.length > 0) {
      const curBagian = selectedBagianId ? bagianIndexInEvent(selectedBagianId) : -1;
      let nextIdx;
      if (curBagian === -1) nextIdx = dir > 0 ? 0 : seq.length - 1;
      else nextIdx = (curBagian + dir + seq.length) % seq.length;
      selectBagian(seq[nextIdx].id, { focus: true });
      return;
    }
    const list = eventRecords();
    if (list.length === 0) return;
    const idx = list.findIndex((r) => r.id === selectedId);
    let nextIdx;
    if (idx === -1) nextIdx = dir > 0 ? 0 : list.length - 1;
    else nextIdx = (idx + dir + list.length) % list.length;
    selectRecord(list[nextIdx].id, { focus: true });
  }

  function renderNav() {
    const bagianSeq = navSequence();
    const list = eventRecords();
    if (lkPrevBtn) lkPrevBtn.disabled = bagianSeq.length ? false : list.length === 0;
    if (lkNextBtn) lkNextBtn.disabled = bagianSeq.length ? false : list.length === 0;
    if (!lkNavLabel || !lkNavSub) return;

    if (selectedBagianId) {
      const b = findBagian(selectedBagianId);
      if (b) {
        const parent = parentDaerahOf(b);
        const pos = bagianIndexInEvent(b.id);
        lkNavLabel.textContent = b.petugas || "Belum ditugaskan";
        lkNavSub.textContent = `${parent ? parent.nama + " · " : ""}${pos + 1} / ${bagianSeq.length}`;
        return;
      }
    }
    if (selectedId) {
      const rec = list.find((r) => r.id === selectedId);
      if (rec) {
        const idx = list.findIndex((r) => r.id === selectedId);
        const assignedInDaerah = bagianList.filter((bg) => parentDaerahOf(bg)?.id === rec.id && bg.petugas).length;
        const bCount = bagianCountOfDaerah(rec.id);
        lkNavLabel.textContent = rec.nama;
        lkNavSub.textContent = bCount > 0
          ? `${assignedInDaerah}/${bCount} ditugaskan`
          : `${idx + 1} / ${list.length}`;
        return;
      }
    }
    lkNavLabel.textContent = list.length ? "Semua daerah" : "—";
    lkNavSub.textContent = bagianList.length ? `${bagianList.length} bagian` : "";
  }

  function syncPlaceActive() {
    if (!lkDetail) return;
    lkDetail.querySelectorAll(".lk-place-row").forEach((el) => {
      const key = el.dataset.lkPlace || "";
      el.classList.toggle("is-active", Boolean(key) && key === activePointKey);
    });
  }

  function bagianRowHtml(b, { compact = false } = {}) {
    const idx = bagianIndexInEvent(b.id);
    const colorHex = bagianColorHex(b, idx < 0 ? 0 : idx);
    const selected = b.id === selectedBagianId;
    return `<button type="button" class="lk-bagian-row${selected ? " is-selected" : ""}" data-lk-select-bagian="${escapeHtml(b.id)}">
      <span class="lk-bagian-dot" style="background:${b.petugas ? colorHex : "transparent"};border-color:${b.petugas ? colorHex : BAGIAN_UNASSIGNED_COLOR};${b.petugas ? "" : "border-style:dashed;"}"></span>
      <span class="lk-bagian-row-name">${escapeHtml(b.petugas || "Belum ditugaskan")}</span>
      ${b.petugas ? `<span class="lk-bagian-row-meta">${compact ? "Ubah" : "Petugas"}</span>` : `<span class="lk-bagian-row-meta is-warn">Tugaskan</span>`}
    </button>`;
  }

  function renderBagianCardHtml(b) {
    const parent = parentDaerahOf(b);
    const daerahNama = parent ? parent.nama : "Tanpa daerah induk";
    const siblings = parent
      ? sortedEventBagian(bagianList.filter((other) => other.id !== b.id && parentDaerahOf(other)?.id === parent.id), eventRecords())
      : [];
    const c = polygonCentroid(b.koordinat);
    const routeUrl = c ? googleMapsDirectionsUrl(c.lat, c.lng) : "";
    const pointUrl = c ? googleMapsPointUrl(c.lat, c.lng) : "";
    const waUrl = buildBagianWaUrl(buildBagianWaMessage({
      petugas: b.petugas,
      daerahNama: parent?.nama || "",
      eventLabel: formatEventDate(selectedDate),
      koordinat: b.koordinat
    }));
    const idx = bagianIndexInEvent(b.id);
    const colorHex = bagianColorHex(b, idx < 0 ? 0 : idx);

    return `<div class="lk-bagian-detail-card" data-bagian-card="${escapeHtml(b.id)}">
      <div class="lk-bagian-meta">
        <span class="lk-bagian-dot" style="background:${b.petugas ? colorHex : "transparent"};border-color:${b.petugas ? colorHex : BAGIAN_UNASSIGNED_COLOR};"></span>
        <span class="lk-bagian-parent">${escapeHtml(daerahNama)}</span>
        <span class="lk-pill ${b.petugas ? "lk-pill-aktif" : "lk-bagian-pill-warn"}">${b.petugas ? "Ditugaskan" : "Belum ditugaskan"}</span>
      </div>
      <div class="lk-bagian-card-title">${escapeHtml(b.petugas || "Siapa yang bertugas?")}</div>
      ${session.canAssign
        ? `<div class="lk-petugas-field">
            <label for="lkBagianPetugasInput">Nama Petugas</label>
            <input type="text" id="lkBagianPetugasInput" maxlength="${MAX_PETUGAS_LENGTH}" placeholder="Ketik atau pilih nama petugas…" value="${escapeHtml(b.petugas)}" autocomplete="off" />
          </div>
          <div class="lk-bagian-btn-grid">
            <button type="button" class="btn btn-primary" data-lk-save-petugas="${escapeHtml(b.id)}">Simpan Petugas</button>
            ${b.petugas ? `<button type="button" class="btn btn-outline" data-lk-clear-petugas="${escapeHtml(b.id)}">Kosongkan</button>` : ""}
          </div>`
        : `<p class="lk-modal-hint" style="margin:0;">Akun ini hanya dapat melihat penugasan bagian.</p>`}
      <div class="lk-bagian-link-row">
        ${routeUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener">Rute Google Maps</a>` : ""}
        ${pointUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(pointUrl)}" target="_blank" rel="noopener">Titik Area</a>` : ""}
        ${waUrl ? `<a class="btn btn-outline btn-sm lk-btn-wa" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener">${SEND_ICON_SVG}<span>Kirim WA</span></a>` : ""}
      </div>
      ${session.isEditor ? `<div class="lk-bagian-admin-row">
        <button type="button" class="lk-link-danger" data-lk-delete-bagian="${escapeHtml(b.id)}">Hapus bagian ini</button>
        <span class="lk-bagian-pts">${b.koordinat.length} titik poligon</span>
      </div>` : `<div class="lk-bagian-pts" style="margin-top:4px;">${b.koordinat.length} titik poligon</div>`}
    </div>
    ${siblings.length ? `<div class="lk-bagian-siblings">
      <div class="lk-detail-subtitle">Bagian lain di ${escapeHtml(daerahNama)} (${siblings.length})</div>
      ${siblings.map((sb) => bagianRowHtml(sb, { compact: true })).join("")}
    </div>` : ""}`;
  }

  function renderDaerahBagianHtml(rec) {
    const all = bagianList.filter((b) => parentDaerahOf(b)?.id === rec.id);
    const ordered = sortedEventBagian(all, [rec]);
    const assigned = ordered.filter((b) => b.petugas).length;
    const pct = ordered.length ? Math.round((assigned / ordered.length) * 100) : 0;
    const editorBtns = session.isEditor
      ? `<div class="lk-daerah-btns">
          <button type="button" class="pl-btn is-soft-primary" data-lk-draw-for="${escapeHtml(rec.id)}">${PENCIL_ICON_SVG}<span>Gambar Bagian</span></button>
          <button type="button" class="pl-btn" data-lk-import-for="${escapeHtml(rec.id)}">Import</button>
        </div>`
      : "";
    return `<div class="lk-daerah-bagian-box">
      <div class="lk-daerah-bagian-head">
        <div style="min-width:0;flex:1;">
          <div class="lk-bagian-card-title" style="margin:0;">${escapeHtml(rec.nama)}</div>
          <div class="lk-card-sub">${ordered.length} bagian · ${assigned} sudah ditugaskan</div>
        </div>
        <button type="button" class="btn btn-outline btn-sm" data-lk-fit-daerah="${escapeHtml(rec.id)}" style="width:auto;">Fokus</button>
      </div>
      ${ordered.length ? `<div class="progress-track" style="margin:6px 0 8px;"><div class="progress-fill" style="width:${pct}%;"></div></div>` : ""}
      ${editorBtns}
      ${ordered.length ? `<div class="lk-bagian-row-list">${ordered.map((b) => bagianRowHtml(b)).join("")}</div>` : `<div class="lk-empty" style="margin-top:6px;">Belum ada bagian di daerah ini.${session.isEditor ? "<br>Klik <strong>Gambar Bagian</strong> untuk membuat pembagian." : ""}</div>`}
    </div>`;
  }

  function renderDetail() {
    if (!lkDetail) return;
    const list = eventRecords();
    const pdl = eventPdl();
    const selected = list.find((r) => r.id === selectedId) || null;
    const bagian = selectedBagianId ? findBagian(selectedBagianId) : null;
    const detailKey = bagian ? `b:${bagian.id}` : (selected ? `d:${selected.id}` : "all");

    const inputEl = document.getElementById("lkBagianPetugasInput");
    const typedValue = (detailKey === lastDetailKey && inputEl && document.activeElement === inputEl)
      ? inputEl.value
      : null;

    const parkirScope = selected ? [selected] : list;
    const parkirItems = [];
    parkirScope.forEach((rec) => rec.parkir.forEach((p) => parkirItems.push({ rec, p })));

    let html = "";
    if (bagian) {
      html += renderBagianCardHtml(bagian);
    } else if (selected) {
      html += renderDaerahBagianHtml(selected);
    } else if (bagianList.length > 0) {
      const assigned = bagianList.filter((b) => b.petugas).length;
      html += `<div class="lk-bagian-overview-strip"><span><strong>${bagianList.length}</strong> bagian di event ini</span><span>${assigned} sudah ditugaskan · ${bagianList.length - assigned} belum</span></div>`;
    }

    if (pdl) {
      const key = "pdl";
      html += `<div class="lk-detail-sec">
        <div class="lk-detail-sec-head"><span class="lk-dot lk-dot-pdl"></span><h3>Lokasi PDL</h3></div>
        <button type="button" class="lk-place-row${activePointKey === key ? " is-active" : ""}" data-lk-place="${key}" data-lk-pdl="1">${escapeHtml(pdl.nama)}</button>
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

    lkDetail.innerHTML = html;
    lkDetail.classList.toggle("is-empty", !html.trim());
    lastDetailKey = detailKey;

    const newInput = document.getElementById("lkBagianPetugasInput");
    if (newInput) {
      if (typedValue !== null) {
        newInput.value = typedValue;
        try { newInput.focus({ preventScroll: true }); } catch (_) { newInput.focus(); }
      }
      attachHolderAutocomplete(newInput, () => getPetugasSuggestions());
    }
  }

  function focusPlacePopup(latlng, marker, key) {
    if (!map || !marker || !latlng) return;
    const targetZoom = Math.max(map.getZoom(), 15);
    map.setView(latlng, targetZoom, { animate: false });
    marker.openPopup();
    activePointKey = key;
    syncPlaceActive();
  }

  // === DAFTAR DAERAH ===
  function renderList() {
    const visible = eventRecords();

    if (!selectedDate) {
      const editor = Boolean(session.isEditor);
      lkList.innerHTML = `<div class="lk-empty">Belum ada event ${escapeHtml(LUAR_KOTA_LABEL)}.${
        editor ? `<br><a class="btn btn-outline btn-sm" href="kelola-luar-kota.html">Kelola ${escapeHtml(LUAR_KOTA_LABEL)}</a>` : ""
      }</div>`;
      return;
    }

    if (visible.length === 0) {
      lkList.innerHTML = `<div class="lk-empty">Belum ada daerah di event ini.</div>`;
      return;
    }

    lkList.innerHTML = visible.map((rec) => {
      const selected = rec.id === selectedId;
      const cls = ["lk-card"];
      if (selected) cls.push("is-selected");
      const bCount = bagianCountOfDaerah(rec.id);
      return `<article class="${cls.join(" ")}" data-lk-id="${escapeHtml(rec.id)}" tabindex="0" role="button" aria-pressed="${selected}">
      <div class="lk-card-main">
        <div class="lk-card-title">${escapeHtml(rec.nama)}</div>
      </div>
      ${bCount > 0 ? `<span class="lk-daerah-bcount" title="Jumlah bagian">${bCount} bagian</span>` : ""}
    </article>`;
    }).join("");
  }

  function selectRecord(id, { focus = false } = {}) {
    selectedId = id;
    selectedBagianId = null;
    activePointKey = "";
    renderList();
    updateSelectionStyles();
    renderNav();
    renderDetail();
    if (focus) focusRecord(id);
  }

  function selectBagian(id, { focus = false } = {}) {
    const b = findBagian(id);
    if (!b) return;
    selectedBagianId = id;
    const parent = parentDaerahOf(b);
    if (parent) selectedId = parent.id;
    activePointKey = "";
    map?.closePopup();
    renderList();
    updateSelectionStyles();
    renderNav();
    renderDetail();
    lkListCol?.scrollTo({ top: 0, behavior: "smooth" });
    if (focus) focusBagian(id);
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
        if (selectedDate === date && findBagian(bagianId)) {
          // Optimis sedikit untuk mode mock tanpa penundaan event
          const localB = findBagian(bagianId);
          if (localB) localB.petugas = petugas;
        }
        showUndoToast(
          petugas ? `Petugas diatur ke ${petugas}.` : "Petugas bagian dikosongkan.",
          () => {
            store.setBagianPetugas(date, bagianId, prevPetugas).then(() => {
              onDataChanged();
            }).catch((err) => friendlyWriteError(err, "pembatalan"));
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

  async function handleDeleteBagian(bagianId) {
    if (!session.isEditor) return;
    const b = findBagian(bagianId);
    if (!b) return;
    const ok = await showConfirm(
      `Hapus bagian${b.petugas ? ` milik ${b.petugas}` : ""} dari event ini? Tindakan ini menghapus bentuk poligon bagiannya.`,
      { title: "Hapus Bagian", confirmText: "Hapus Bagian" }
    );
    if (!ok) return;
    try {
      await store.deleteBagian(selectedDate, bagianId, b);
      if (selectedBagianId === bagianId) selectedBagianId = null;
      toast("Bagian dihapus.", "info");
      onDataChanged();
    } catch (err) {
      friendlyWriteError(err, "penghapusan bagian");
    }
  }

  // === GAMBAR POLIGON BAGIAN ===
  function startDraw(preferredDaerahId = "") {
    if (!session.isEditor) return;
    if (!selectedDate) {
      toast("Pilih event terlebih dahulu sebelum menggambar bagian.", "warning");
      return;
    }
    initMap();
    closeWaModal();
    closeImpBagModal();
    closeCopyBagModal();
    draw.active = true;
    draw.daerahId = preferredDaerahId || (selectedId || "");
    draw.points = [];
    map.closePopup();
    map.doubleClickZoom.disable();
    map.boxZoom?.disable();
    map.getContainer().classList.add("is-drawing-progress");
    renderMap();
    renderDraftPoly();
    renderDrawToolbar();
    if (draw.daerahId && recordLayers.get(draw.daerahId)?.poly) {
      focusRecord(draw.daerahId);
    }
    toast("Mode gambar bagian aktif — ketuk peta untuk menaruh titik sudut bidang.", "info", 3600);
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
        fillColor: idx === 0 ? "#16a34a" : "#2563eb",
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
    if (hint) hint.textContent = count < 3 ? "Ketuk peta minimal 3 titik sudut bidang (hijau = titik awal)" : "Bidang siap ditutup — bisa tambah titik lagi";
    if (countEl) countEl.textContent = `${count} titik`;
    if (undoBtn) undoBtn.disabled = count === 0;
    if (finishBtn) finishBtn.disabled = count < 3;
    const barBtn = document.getElementById("lkDrawStartBtn");
    if (barBtn) barBtn.textContent = draw.active ? "Batal Gambar" : "+ Gambar";
  }

  async function finishDraw() {
    if (!draw.active) return;
    if (draw.points.length < 3) {
      toast("Poligon bagian minimal punya 3 titik sudut.", "warning");
      return;
    }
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
      toast("Bagian tersimpan! Sekarang isi nama petugasnya.", "success");
      onDataChanged();
      if (selectedDate === date && newId) {
        // Jika dataSource mock/fetch lambat, bagian akan terpilih otomatis setelah event datang.
        // Sengaja tidak auto-focus input: dropdown saran & keyboard HP menutupi tombol Simpan.
        selectedBagianId = newId;
        if (daerahId) selectedId = daerahId;
        onDataChanged();
        focusBagian(newId);
      }
    } catch (err) {
      friendlyWriteError(err, "penyimpanan bagian");
      draw.points = coords;
      cancelDraw(false);
      onDataChanged();
    }
  }

  // === IMPORT BAGIAN (MY MAPS / KML) ===
  async function fetchKmlTextForUrl(rawUrl) {
    const clean = String(rawUrl || "").trim();
    if (!clean) throw new Error("Isi link My Maps terlebih dahulu.");
    const mid = extractMymapsMid(clean);
    let directUrl = "";
    if (mid) directUrl = buildKmlFetchUrl(mid);
    else if (/\.kml(\?|$)/i.test(clean)) directUrl = clean;
    else directUrl = normalizeMymapsUrl(clean) || clean;

    const candidates = mid
      ? [directUrl, `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`]
      : [directUrl];
    let lastErr = null;
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          lastErr = new Error(`HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        if (/<kml\b/i.test(text)) return text;
        lastErr = new Error("Isi yang diambil bukan KML (pastikan link My Maps bisa diakses publik).");
      } catch (err) {
        lastErr = new Error("Tidak bisa terhubung ke My Maps (periksa koneksi atau akses link).");
      }
    }
    throw lastErr || new Error("Gagal mengambil KML.");
  }

  function openImpBagModal(preferredDaerahId = "") {
    if (!session.isEditor) return;
    if (!selectedDate) {
      toast("Pilih event terlebih dahulu.", "warning");
      return;
    }
    if (draw.active) cancelDraw();
    impBag = { items: [], docName: "", url: "", preferredDaerahId };
    impModalOpen = true;
    impModal.classList.remove("hidden");
    document.getElementById("lkImpBagStatus").textContent = "";
    document.getElementById("lkImpBagStatus").className = "lk-modal-status";
    document.getElementById("lkImpBagWarn").classList.add("hidden");
    document.getElementById("lkImpBagPreviewWrap").classList.add("hidden");
    document.getElementById("lkImpBagSaveBtn").disabled = true;
    document.getElementById("lkImpBagSaveBtn").textContent = "Simpan ke Peta";
    const fileInput = document.getElementById("lkImpBagFile");
    if (fileInput) fileInput.value = "";
    const urlInput = document.getElementById("lkImpBagUrl");
    if (urlInput) urlInput.value = "";
    refreshImpBagTargetLabel();
  }

  function closeImpBagModal() {
    if (!impModalOpen) return;
    impModalOpen = false;
    impModal?.classList.add("hidden");
  }

  function refreshImpBagTargetLabel() {
    const el = document.getElementById("lkImpBagTargetDate");
    if (el) el.textContent = selectedDate ? `${formatEventDate(selectedDate)} (${selectedDate})` : "—";
  }

  function setImpStatus(text, type = "") {
    const el = document.getElementById("lkImpBagStatus");
    if (!el) return;
    el.textContent = text || "";
    el.className = `lk-modal-status${type === "error" ? " is-error" : type === "ok" ? " is-ok" : ""}`;
  }

  function applyParsedBagianKml(text, sourceLabel) {
    const res = parseBagianKml(text);
    const daerahOpts = eventRecords();
    const warnEl = document.getElementById("lkImpBagWarn");
    if (!res.ok) {
      setImpStatus(res.errors.join(" "), "error");
      warnEl.classList.add("hidden");
      return false;
    }
    impBag.docName = res.docName || sourceLabel || "";
    impBag.items = res.items.map((it, i) => ({
      ...it,
      warna: pickNextBagianColor(new Array(i)),
      daerah_id: inferDaerahIdForPolygon(it.koordinat, daerahOpts, impBag.preferredDaerahId || selectedId || "")
    }));
    setImpStatus(`${res.items.length} poligon siap ditinjau${res.docName ? ` dari "${res.docName}"` : ""}.`, "ok");
    if (res.warnings.length) {
      warnEl.innerHTML = res.warnings.map((w) => `<div>${escapeHtml(w)}</div>`).join("");
      warnEl.classList.remove("hidden");
    } else {
      warnEl.classList.add("hidden");
    }
    renderImpPreviewRows();
    return true;
  }

  function renderImpPreviewRows() {
    const body = document.getElementById("lkImpBagBody");
    const wrap = document.getElementById("lkImpBagPreviewWrap");
    const countEl = document.getElementById("lkImpBagCount");
    const saveBtn = document.getElementById("lkImpBagSaveBtn");
    if (!body || !wrap || !saveBtn) return;
    const daerahOpts = eventRecords();
    wrap.classList.toggle("hidden", impBag.items.length === 0);
    if (countEl) countEl.textContent = String(impBag.items.length);
    saveBtn.disabled = impBag.items.length === 0;
    body.innerHTML = impBag.items.map((it, idx) => {
      const daerahSelect = daerahOpts.length
        ? `<select data-imp-daerah="${escapeHtml(it.tempId)}">${daerahOpts.map((d) => `<option value="${escapeHtml(d.id)}"${d.id === it.daerah_id ? " selected" : ""}>${escapeHtml(d.nama)}</option>`).join("")}</select>`
        : `<span class="lk-modal-hint">Tanpa daerah</span>`;
      return `<tr data-imp-row="${escapeHtml(it.tempId)}">
        <td><span class="lk-bagian-dot" style="display:inline-block;background:${escapeHtml(it.warna)};"></span></td>
        <td><input type="text" maxlength="${MAX_PETUGAS_LENGTH}" data-imp-petugas="${escapeHtml(it.tempId)}" value="${escapeHtml(it.petugas)}" placeholder="Kosongkan = belum ditugaskan" /></td>
        <td>${daerahSelect}</td>
        <td style="text-align:center;">${it.koordinat.length}</td>
        <td><button type="button" class="lk-link-danger" data-imp-remove="${escapeHtml(it.tempId)}" title="Hapus baris ini">&times;</button></td>
      </tr>`;
    }).join("");
  }

  async function handleFetchImpBag() {
    const url = document.getElementById("lkImpBagUrl")?.value || "";
    const btn = document.getElementById("lkImpBagFetchBtn");
    setImpStatus("Mengambil data dari My Maps…");
    await withButtonLock(btn, async () => {
      try {
        const text = await fetchKmlTextForUrl(url);
        impBag.url = normalizeMymapsUrl(url) || url;
        applyParsedBagianKml(text, "My Maps");
      } catch (err) {
        setImpStatus(err?.message || "Gagal mengambil dari My Maps.", "error");
      }
    }, "Mengambil…");
  }

  async function handleImportBagFile(file) {
    if (!file) return;
    setImpStatus(`Membaca file ${file.name}…`);
    try {
      const text = await file.text();
      impBag.url = "";
      applyParsedBagianKml(text, file.name.replace(/\.kml$/i, ""));
    } catch (err) {
      setImpStatus(err?.message || "Gagal membaca file .kml.", "error");
    }
  }

  async function handleSaveImportBag(btnEl) {
    if (!session.isEditor || !impBag.items.length) return;
    const skipEmpty = Boolean(document.getElementById("lkImpBagSkipEmpty")?.checked);
    const toSave = impBag.items
      .map((it) => ({ ...it, petugas: String(it.petugas || "").trim().slice(0, MAX_PETUGAS_LENGTH) }))
      .filter((it) => !(skipEmpty && !it.petugas));
    if (!toSave.length) {
      setImpStatus("Semua baris terlewati karena nama petugasnya kosong.", "error");
      return;
    }
    const date = selectedDate;
    await withButtonLock(btnEl, async () => {
      try {
        const n = await store.importBagianBatch(date, toSave, { existingCount: bagianList.length });
        closeImpBagModal();
        toast(`${n} bagian berhasil diimport ke peta.`, "success");
        onDataChanged();
        setTimeout(() => {
          const layers = impBag.items.length ? layerGroup?.getLayers() : [];
          if (map && layers?.length) fitAllBounds(true);
        }, 120);
      } catch (err) {
        friendlyWriteError(err, "import bagian");
        setImpStatus("Gagal menyimpan ke database: " + (err?.message || "periksa izin akses."), "error");
      }
    }, "Menyimpan…");
  }

  // === SALIN BAGIAN DARI EVENT LAIN ===
  function openCopyBagModal() {
    if (!session.isEditor) return;
    if (!selectedDate) {
      toast("Pilih event tujuan terlebih dahulu.", "warning");
      return;
    }
    const sources = events.filter((ev) => ev.date !== selectedDate && bagianCountForDate(ev.date) > 0);
    if (!sources.length) {
      toast("Belum ada event lain yang punya bagian untuk disalin.", "warning", 4200);
      return;
    }
    copyModalOpen = true;
    renderCopySourceOptions();
    copyModal.classList.remove("hidden");
  }

  function renderCopySourceOptions() {
    const sel = document.getElementById("lkCopySourceSelect");
    if (!sel) return;
    const prev = sel.value;
    const sources = events.filter((ev) => ev.date !== selectedDate && bagianCountForDate(ev.date) > 0);
    sel.innerHTML = sources.map((ev) => `<option value="${ev.date}">${escapeHtml(formatEventDate(ev.date))} — ${bagianCountForDate(ev.date)} bagian</option>`).join("");
    if (prev && sources.some((s) => s.date === prev)) sel.value = prev;
    updateCopySummary();
  }

  function updateCopySummary() {
    const srcDate = document.getElementById("lkCopySourceSelect")?.value || "";
    const includePetugas = Boolean(document.getElementById("lkCopyIncludePetugas")?.checked);
    const sum = document.getElementById("lkCopySummary");
    if (!sum) return;
    if (!srcDate) {
      sum.textContent = "Pilih event sumber terlebih dahulu.";
      return;
    }
    const srcRaw = rawEventFor(srcDate);
    const srcDaerah = normalizeEvents({ [srcDate]: srcRaw })[0]?.daerah || [];
    const srcBagian = normalizeBagianMap(srcRaw?.bagian);
    const planned = planCopyBagian(srcBagian, srcDaerah, eventRecords(), bagianList, { includePetugas });
    const skipped = srcBagian.length - planned.length;
    sum.textContent = `${planned.length} bagian akan disalin ke event ${formatEventDate(selectedDate)}${skipped > 0 ? ` (${skipped} dilewati karena poligonnya sudah ada)` : ""}. Daerah induk dicocokkan otomatis.`;
  }

  function closeCopyBagModal() {
    if (!copyModalOpen) return;
    copyModalOpen = false;
    copyModal?.classList.add("hidden");
  }

  async function handleSaveCopyBag(btnEl) {
    if (!session.isEditor) return;
    const srcDate = document.getElementById("lkCopySourceSelect")?.value || "";
    const includePetugas = Boolean(document.getElementById("lkCopyIncludePetugas")?.checked);
    if (!srcDate || srcDate === selectedDate) return;
    const srcRaw = rawEventFor(srcDate);
    const srcDaerah = normalizeEvents({ [srcDate]: srcRaw })[0]?.daerah || [];
    const srcBagian = normalizeBagianMap(srcRaw?.bagian);
    const planned = planCopyBagian(srcBagian, srcDaerah, eventRecords(), bagianList, { includePetugas });
    if (!planned.length) {
      toast("Tidak ada bagian baru yang perlu disalin (bentuknya sudah ada semua).", "info");
      return;
    }
    await withButtonLock(btnEl, async () => {
      try {
        const n = await store.importBagianBatch(selectedDate, planned, { existingCount: bagianList.length });
        closeCopyBagModal();
        toast(`${n} bagian disalin ke event ini.`, "success");
        onDataChanged();
      } catch (err) {
        friendlyWriteError(err, "penyalinan bagian");
      }
    }, "Menyalin…");
  }

  // === MODAL KIRIM WA (tidak berubah dari perilaku asli) ===
  function waCheckedRecords() {
    return eventRecords().filter((r) => wa.daerahIds.has(r.id));
  }

  function getWaPdl() {
    if (waCheckedRecords().length === 0) return null;
    return eventPdl();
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
    const active = eventRecords();
    if (active.length === 0) {
      waDaerahList.innerHTML = `<div class="lk-empty">Belum ada daerah di event ini.</div>`;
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
      pdl: wa.includePdl && wa.pdlSelected ? eventPdl() : null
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
    const targetId = recordId || eventRecords()[0]?.id;
    const rec = eventRecords().find((r) => r.id === targetId);
    if (!rec) return;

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
    const activeIds = new Set(eventRecords().map((r) => r.id));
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
    if (bagianDomBound) return;
    bagianDomBound = true;

    lkRetryBtn.addEventListener("click", () => subscribeData());

    lkEventSelect?.addEventListener("change", () => {
      if (lkEventSelect.value === selectedDate) return;
      if (draw.active) cancelDraw();
      selectedDate = lkEventSelect.value;
      selectedId = null;
      selectedBagianId = null;
      lastDetailKey = "";
      activePointKey = "";
      visibleKey = "";
      closeWaModal();
      closeImpBagModal();
      closeCopyBagModal();
      onDataChanged();
    });

    lkList.addEventListener("click", (e) => {
      const waLink = e.target.closest("a[data-lk-wa]");
      if (waLink) {
        e.stopPropagation();
        return;
      }
      const card = e.target.closest(".lk-card");
      if (card && !e.target.closest("a, button")) selectRecord(card.dataset.lkId, { focus: true });
    });

    lkList.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".lk-card");
      if (!card || e.target.closest("a, button")) return;
      e.preventDefault();
      selectRecord(card.dataset.lkId, { focus: true });
    });

    lkDetail?.addEventListener("click", (e) => {
      const selBagian = e.target.closest("[data-lk-select-bagian]");
      if (selBagian) {
        selectBagian(selBagian.dataset.lkSelectBagian, { focus: true });
        lkListCol?.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const savePet = e.target.closest("[data-lk-save-petugas]");
      if (savePet) {
        handleSavePetugas(savePet.dataset.lkSavePetugas, null, savePet);
        return;
      }
      const clearPet = e.target.closest("[data-lk-clear-petugas]");
      if (clearPet) {
        handleSavePetugas(clearPet.dataset.lkClearPetugas, "", null);
        return;
      }
      const delBag = e.target.closest("[data-lk-delete-bagian]");
      if (delBag) {
        handleDeleteBagian(delBag.dataset.lkDeleteBagian);
        return;
      }
      const drawFor = e.target.closest("[data-lk-draw-for]");
      if (drawFor) {
        startDraw(drawFor.dataset.lkDrawFor);
        return;
      }
      const impFor = e.target.closest("[data-lk-import-for]");
      if (impFor) {
        openImpBagModal(impFor.dataset.lkImportFor);
        return;
      }
      const fitDaerah = e.target.closest("[data-lk-fit-daerah]");
      if (fitDaerah) {
        focusRecord(fitDaerah.dataset.lkFitDaerah);
        return;
      }
      const row = e.target.closest("[data-lk-place]");
      if (!row) return;
      if (row.dataset.lkPdl) {
        const pdl = eventPdl();
        if (!pdl || !pdlMarker) return;
        focusPlacePopup([pdl.lat, pdl.lng], pdlMarker, "pdl");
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
      if (!point || !found) return;
      focusPlacePopup([point.lat, point.lng], found.layer, key);
    });

    lkDetail?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target && e.target.id === "lkBagianPetugasInput") {
        e.preventDefault();
        const card = lkDetail.querySelector("[data-bagian-card]");
        const bid = card?.dataset.bagianCard;
        if (bid) handleSavePetugas(bid, null, lkDetail.querySelector("[data-lk-save-petugas]"));
      }
    });

    lkPrevBtn?.addEventListener("click", () => stepDaerah(-1));
    lkNextBtn?.addEventListener("click", () => stepDaerah(1));
    lkFitAllBtn?.addEventListener("click", () => fitAll({ clearSelection: true }));
    lkWaAllBtn?.addEventListener("click", () => openWaModal(null));

    // Toolbar bagian & toolbar menggambar (delegasi di lkSection)
    lkSection?.addEventListener("click", (e) => {
      const startBtn = e.target.closest("#lkDrawStartBtn");
      if (startBtn) {
        if (draw.active) { cancelDraw(); } else { startDraw(selectedId || ""); }
        return;
      }
      const openImp = e.target.closest("#lkImportBagOpenBtn");
      if (openImp) { openImpBagModal(); return; }
      const openCopy = e.target.closest("#lkCopyBagOpenBtn");
      if (openCopy) { openCopyBagModal(); return; }
      if (e.target.closest("#lkDrawUndoBtn")) {
        if (draw.points.length) { draw.points.pop(); renderDraftPoly(); renderDrawToolbar(); }
        return;
      }
      if (e.target.closest("#lkDrawFinishBtn")) { finishDraw(); return; }
      if (e.target.closest("#lkDrawCancelBtn")) { cancelDraw(); return; }
    });

    // Modal Import Bagian events
    document.getElementById("lkImpBagClose")?.addEventListener("click", closeImpBagModal);
    document.getElementById("lkImpBagCancel")?.addEventListener("click", closeImpBagModal);
    impModal?.addEventListener("click", (e) => {
      if (e.target === impModal) closeImpBagModal();
    });
    document.getElementById("lkImpBagFetchBtn")?.addEventListener("click", handleFetchImpBag);
    document.getElementById("lkImpBagUrl")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleFetchImpBag(); }
    });
    document.getElementById("lkImpBagFile")?.addEventListener("change", (e) => {
      handleImportBagFile(e.target.files?.[0] || null);
    });
    document.getElementById("lkImpBagSaveBtn")?.addEventListener("click", (e) => handleSaveImportBag(e.currentTarget));
    document.getElementById("lkImpBagBody")?.addEventListener("input", (e) => {
      const pid = e.target?.dataset?.impPetugas;
      if (!pid) return;
      const item = impBag.items.find((it) => it.tempId === pid);
      if (item) item.petugas = e.target.value;
    });
    document.getElementById("lkImpBagBody")?.addEventListener("change", (e) => {
      const did = e.target?.dataset?.impDaerah;
      if (!did) return;
      const item = impBag.items.find((it) => it.tempId === did);
      if (item) item.daerah_id = e.target.value;
    });
    document.getElementById("lkImpBagBody")?.addEventListener("click", (e) => {
      const rem = e.target.closest("[data-imp-remove]");
      if (!rem) return;
      impBag.items = impBag.items.filter((it) => it.tempId !== rem.dataset.impRemove);
      renderImpPreviewRows();
    });

    // Modal Salin Bagian events
    document.getElementById("lkCopyClose")?.addEventListener("click", closeCopyBagModal);
    document.getElementById("lkCopyCancel")?.addEventListener("click", closeCopyBagModal);
    copyModal?.addEventListener("click", (e) => {
      if (e.target === copyModal) closeCopyBagModal();
    });
    document.getElementById("lkCopySourceSelect")?.addEventListener("change", updateCopySummary);
    document.getElementById("lkCopyIncludePetugas")?.addEventListener("change", updateCopySummary);
    document.getElementById("lkCopySaveBtn")?.addEventListener("click", (e) => handleSaveCopyBag(e.currentTarget));

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (draw.active) { cancelDraw(); return; }
      if (impModalOpen) { closeImpBagModal(); return; }
      if (copyModalOpen) { closeCopyBagModal(); return; }
      if (waOpen) closeWaModal();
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

  // === MULAI ===
  lkOffManageBtn.textContent = `Buka Kelola ${LUAR_KOTA_LABEL}`;
  ensureBagianDom();
  bindEvents();
  subscribeData();

  window.addEventListener("terita:themechange", () => {
    if (map && !lkContent.classList.contains("hidden")) updateSelectionStyles();
  });

  return {
    refresh() {
      measureLayoutVars();
      if (!map || lkContent.classList.contains("hidden")) return;
      requestAnimationFrame(() => {
        map.invalidateSize();
        renderMap();
      });
    },
    destroy() {
      if (draw.active) cancelDraw(false);
      if (immersiveObserver) { immersiveObserver.disconnect(); immersiveObserver = null; }
      window.removeEventListener("resize", onWindowResize);
      document.body.classList.remove("lk-bagian-screen");
      resetSubscriptions();
    }
  };
}
