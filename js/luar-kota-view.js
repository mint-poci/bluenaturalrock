// ============================================================
// HALAMAN LUAR KOTA (section SPA #pageLuarKota di dashboard & desktop)
// Satu event = satu tanggal: pilih event, lihat peta daerah, titik parkir,
// titik PDL event itu, dan Kirim WA. Event yang sudah lewat hanya dilihat.
// Modul ini dipanggil dari js/app.js & js/desktop.js setelah login
// (khusus pengguna Tipe 1), mengikuti pola createKpwPage di branch KPW.
// ============================================================

import { db } from "./firebase-config.js";
import { ref, onValue } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { escapeHtml } from "./core.js";
import { showToast } from "./ui.js";
import {
  LUAR_KOTA_LABEL,
  FEATURE_FLAG,
  FEATURE_SETTINGS_PATH,
  EVENTS_PATH,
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

const DEFAULT_CENTER = [-6.9, 109.2];
const DEFAULT_ZOOM = 10;

export function createLuarKotaPage({ profile = null, user = null } = {}) {
  const email = String(user?.email || profile?.email || "").toLowerCase();
  const session = {
    email,
    name: profile?.name || (email ? email.split("@")[0] : "Pengguna"),
    isEditor: isLuarKotaEditor(profile, email)
  };

  // === ELEMEN ===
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
  const lkEventSummary = document.getElementById("lkEventSummary");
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
  let eventsBound = false;
  let flagUnsub = null;
  let eventsUnsub = null;

  let flagsKnown = false;
  let eventsKnown = false;
  let featureActive = false;
  let flagReadError = false;
  let eventsError = "";

  let events = [];
  let selectedDate = "";
  let selectedId = null;

  let map = null;
  let layerGroup = null;
  const recordLayers = new Map(); // id -> { poly, parkir:[{id, layer}] }
  let visibleKey = "";
  let initialFitTimer = null;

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

  // === DATA ===
  function resetSubscriptions() {
    if (flagUnsub) { flagUnsub(); flagUnsub = null; }
    if (eventsUnsub) { eventsUnsub(); eventsUnsub = null; }
    flagsKnown = false;
    eventsKnown = false;
    featureActive = false;
    flagReadError = false;
    eventsError = "";
    events = [];
    selectedDate = "";
    selectedId = null;
    visibleKey = "";
    if (initialFitTimer) { clearTimeout(initialFitTimer); initialFitTimer = null; }
    closeWaModal();
    recordLayers.clear();
    if (layerGroup) layerGroup.clearLayers();
    if (waLayer) waLayer.clearLayers();
  }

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

    eventsUnsub = onValue(
      ref(db, EVENTS_PATH),
      (snap) => {
        events = normalizeEvents(snap.val());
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
  }

  function onDataChanged() {
    if (!flagsKnown || !eventsKnown) {
      showPanel("loading");
      return;
    }

    if (!featureActive) {
      closeWaModal();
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
      lkErrorText.textContent = `Data ${LUAR_KOTA_LABEL} tidak bisa dibaca (${eventsError}). Periksa koneksi internet lalu coba lagi.`;
      showPanel("error");
      return;
    }

    showPanel("content");

    if (!selectedDate || !currentEvent()) {
      selectedDate = pickEventDate(events.map((ev) => ev.date));
    }
    if (selectedId && !eventRecords().some((r) => r.id === selectedId)) selectedId = null;

    renderEventBar();
    renderList();
    renderMap();
    renderNav();
    renderDetail();
    requestAnimationFrame(() => {
      if (map && !lkContent.classList.contains("hidden")) map.invalidateSize();
    });
    if (waOpen) refreshWaModal();
  }

  function renderEventBar() {
    const today = todayKey();
    const visible = eventRecords();
    const totalParkir = visible.reduce((sum, r) => sum + r.parkir.length, 0);
    if (lkEventSummary) {
      lkEventSummary.textContent = selectedDate
        ? `${visible.length} daerah · ${totalParkir} titik parkir`
        : "";
    }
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
    layerGroup = L.layerGroup().addTo(map);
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
    const waUrl = pointWaUrl(kind, nama, lat, lng, daerahNama);
    return `<div class="lk-pop">
    <div class="lk-pop-kind lk-pop-kind-${kind}">${label}</div>
    <div class="lk-pop-title">${escapeHtml(nama)}</div>
    <div class="lk-pop-coord">${escapeHtml(formatCoord(lat, lng))}</div>
    ${daerahNama ? `<div class="lk-pop-sub">Daerah: ${escapeHtml(daerahNama)}</div>` : ""}
    <div class="lk-pop-actions">
      <button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(pointUrl)}">Salin link</button>
      <a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener">Rute</a>
    </div>
    ${waUrl ? `<div class="lk-pop-actions lk-pop-actions-sub">
      <a class="lk-pop-btn lk-pop-btn-wa" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener">Kirim WA</a>
    </div>` : ""}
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
    <div class="lk-pop-title">${escapeHtml(rec.nama)}</div>
    <div class="lk-pop-coord">${center ? escapeHtml(formatCoord(center.lat, center.lng)) : "Tanpa koordinat"}</div>
    <div class="lk-pop-sub">${rec.parkir.length} titik parkir${rec.koordinat.length >= 3 ? " · ada poligon" : ""}</div>
    <div class="lk-pop-actions">
      ${link ? `<button type="button" class="lk-pop-btn" data-lk-copy="${escapeHtml(link)}">Salin link</button>` : ""}
      ${route ? `<a class="lk-pop-btn lk-pop-btn-primary" href="${escapeHtml(route)}" target="_blank" rel="noopener">Rute</a>` : ""}
    </div>
    ${mymapsUrl || waUrl ? `<div class="lk-pop-actions lk-pop-actions-sub">
      ${mymapsUrl ? `<a class="lk-pop-btn" href="${escapeHtml(mymapsUrl)}" target="_blank" rel="noopener">My Maps</a>` : ""}
      ${waUrl ? `<a class="lk-pop-btn lk-pop-btn-wa" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener">Kirim WA</a>` : ""}
    </div>` : ""}
  </div>`;
  }

  function renderMap() {
    if (lkContent.classList.contains("hidden")) return;
    initMap();
    map.invalidateSize();
    layerGroup.clearLayers();
    recordLayers.clear();

    const visible = eventRecords();
    const pdl = eventPdl();

    visible.forEach((rec) => {
      const entry = { poly: null, parkir: [] };

      if (rec.koordinat.length >= 3) {
        const poly = L.polygon(rec.koordinat, {
          color: LUAR_KOTA_COLORS.daerah,
          weight: 2.5,
          fillColor: LUAR_KOTA_COLORS.daerah,
          fillOpacity: LUAR_KOTA_COLORS.daerahFill
        });
        poly.bindTooltip(escapeHtml(rec.nama), {
          permanent: true,
          direction: "center",
          className: "lk-poly-label",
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
          icon: pointIcon("parkir"),
          keyboard: false
        });
        marker.bindPopup(pointPopupHtml({ kind: "parkir", nama: p.nama, lat: p.lat, lng: p.lng, daerahNama: rec.nama }), { maxWidth: 270 });
        marker.addTo(layerGroup);
        entry.parkir.push({ id: p.id, layer: marker });
      });

      recordLayers.set(rec.id, entry);
    });

    if (pdl) {
      const marker = L.marker([pdl.lat, pdl.lng], {
        icon: pointIcon("pdl"),
        keyboard: false,
        zIndexOffset: 400
      });
      marker.bindPopup(pointPopupHtml({ kind: "pdl", nama: pdl.nama, lat: pdl.lat, lng: pdl.lng }), { maxWidth: 270 });
      marker.addTo(layerGroup);
    }

    const key = selectedDate + "|" + visible.map((r) => r.id).join("|") + "|" + (pdl ? "pdl" : "");
    if (key !== visibleKey) {
      visibleKey = key;
      fitAllBounds(false);
    }

    if (!initialFitTimer) {
      initialFitTimer = setTimeout(() => {
        initialFitTimer = null;
        if (!map || lkContent.classList.contains("hidden")) return;
        map.invalidateSize();
        if (!selectedId) fitAllBounds(false);
      }, 160);
    }

    updateSelectionStyles();
  }

  function updateSelectionStyles() {
    recordLayers.forEach((entry, id) => {
      if (!entry.poly) return;
      if (id === selectedId) {
        entry.poly.setStyle({ weight: 3.5, color: "#1d4ed8", fillOpacity: 0.34 });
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
      map.fitBounds(bounds, { padding: [20, 20], maxZoom: 16, animate });
    } else {
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    }
  }

  function fitAll({ clearSelection = true } = {}) {
    if (clearSelection && selectedId) {
      selectedId = null;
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

  function stepDaerah(dir) {
    const list = eventRecords();
    if (list.length === 0) return;
    const idx = list.findIndex((r) => r.id === selectedId);
    let nextIdx;
    if (idx === -1) nextIdx = dir > 0 ? 0 : list.length - 1;
    else nextIdx = (idx + dir + list.length) % list.length;
    selectRecord(list[nextIdx].id, { focus: true });
  }

  function renderNav() {
    const list = eventRecords();
    const idx = list.findIndex((r) => r.id === selectedId);
    const totalParkir = list.reduce((s, r) => s + r.parkir.length, 0);
    if (lkPrevBtn) lkPrevBtn.disabled = list.length === 0;
    if (lkNextBtn) lkNextBtn.disabled = list.length === 0;
    if (!lkNavLabel || !lkNavSub) return;
    if (idx >= 0) {
      const rec = list[idx];
      lkNavLabel.textContent = rec.nama;
      lkNavSub.textContent = `Daerah ${idx + 1} dari ${list.length} · ${rec.parkir.length} titik parkir`;
    } else {
      lkNavLabel.textContent = list.length ? "Semua daerah" : "Belum ada daerah";
      lkNavSub.textContent = list.length ? `${list.length} daerah · ${totalParkir} titik parkir` : "Pilih event lain di atas";
    }
  }

  function detailRowHtml({ title, sub, mapsUrl, waUrl }) {
    const titleHtml = mapsUrl
      ? `<a class="lk-detail-row-title lk-detail-link" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener" title="Buka di Google Maps">${escapeHtml(title)}</a>`
      : `<span class="lk-detail-row-title">${escapeHtml(title)}</span>`;
    return `<div class="lk-detail-row">
      <div class="lk-detail-row-main">
        ${titleHtml}
        <div class="lk-detail-row-sub">${escapeHtml(sub)}</div>
      </div>
      ${waUrl ? `<a class="lk-mini-wa" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener" title="Kirim WA langsung" aria-label="Kirim WA ${escapeHtml(title)}">Kirim WA</a>` : ""}
    </div>`;
  }

  function pointDetailRow(kind, nama, lat, lng, daerahNama = "") {
    const pointUrl = googleMapsPointUrl(lat, lng);
    return detailRowHtml({
      title: nama,
      sub: formatCoord(lat, lng) + (daerahNama ? ` · ${daerahNama}` : ""),
      mapsUrl: pointUrl,
      waUrl: pointWaUrl(kind, nama, lat, lng, daerahNama)
    });
  }

  function renderDetail() {
    if (!lkDetail) return;
    const list = eventRecords();
    const pdl = eventPdl();

    // Bagian PDL selalu tampil di event aktif
    let html = `<div class="lk-detail-sec">
      <div class="lk-detail-sec-head"><span class="lk-dot lk-dot-pdl"></span><h3>Lokasi PDL</h3></div>
      ${pdl
        ? pointDetailRow("pdl", pdl.nama, pdl.lat, pdl.lng)
        : `<div class="lk-detail-muted">Lokasi PDL belum diatur untuk event ini.</div>`}
    </div>`;

    const selected = list.find((r) => r.id === selectedId) || null;
    if (selected) {
      const center = centroidOfPolygon(selected.koordinat);
      const mymapsUrl = normalizeMymapsUrl(selected.mymaps_url);
      const waUrl = daerahWaUrl(selected);
      const centerUrl = center ? googleMapsPointUrl(center.lat, center.lng) : "";
      html += `<div class="lk-detail-sec">
        <div class="lk-detail-sec-head"><span class="lk-dot lk-dot-daerah"></span><h3>Detail Daerah</h3></div>
        <div class="lk-detail-daerah-name">${escapeHtml(selected.nama)}</div>
        <div class="lk-detail-daerah-meta">${center ? `Pusat: ${escapeHtml(formatCoord(center.lat, center.lng))}` : "Koordinat belum tersedia"} · ${selected.parkir.length} titik parkir</div>
        <div class="lk-detail-actions">
          ${mymapsUrl
            ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(mymapsUrl)}" target="_blank" rel="noopener">Buka My Maps</a>`
            : (centerUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(centerUrl)}" target="_blank" rel="noopener">Buka Maps</a>` : "")}
          ${waUrl ? `<a class="btn btn-success btn-sm" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener">Kirim WA Daerah</a>` : ""}
        </div>
        <div class="lk-detail-sub-label">Titik Parkir (${selected.parkir.length})</div>
        ${selected.parkir.length
          ? `<div class="lk-detail-rows">${selected.parkir.map((p) => pointDetailRow("parkir", p.nama, p.lat, p.lng)).join("")}</div>`
          : `<div class="lk-detail-muted">Belum ada titik parkir di daerah ini.</div>`}
      </div>`;
    } else {
      const allParkir = [];
      list.forEach((rec) => rec.parkir.forEach((p) => allParkir.push({ rec, p })));
      html += `<div class="lk-detail-sec">
        <div class="lk-detail-sec-head"><span class="lk-dot lk-dot-parkir"></span><h3>Semua Titik Parkir (${allParkir.length})</h3></div>
        ${allParkir.length
          ? `<div class="lk-detail-rows lk-parkir-scroll">${allParkir.map(({ rec, p }) => pointDetailRow("parkir", p.nama, p.lat, p.lng, rec.nama)).join("")}</div>`
          : `<div class="lk-detail-muted">Belum ada titik parkir di event ini.</div>`}
        <div class="lk-detail-hint">Tekan ‹ › di atas peta atau pilih daerah untuk melihat detail per daerah.</div>
      </div>`;
    }

    lkDetail.innerHTML = html;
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
      const waUrl = daerahWaUrl(rec);
      const meta = [
        `${rec.parkir.length} parkir`,
        rec.koordinat.length >= 3 ? "poligon" : "tanpa poligon",
        normalizeMymapsUrl(rec.mymaps_url) ? "My Maps" : ""
      ].filter(Boolean).join(" · ");
      return `<article class="${cls.join(" ")}" data-lk-id="${escapeHtml(rec.id)}" tabindex="0" role="button" aria-pressed="${selected}">
      <div class="lk-card-main">
        <div class="lk-card-title">${escapeHtml(rec.nama)}</div>
        <div class="lk-card-sub">${escapeHtml(meta)}</div>
      </div>
      <div class="lk-card-actions">${waUrl ? `<a class="btn btn-success btn-sm lk-wa-btn" data-lk-wa="${escapeHtml(rec.id)}" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener" title="Kirim WA daerah ini langsung">Kirim WA</a>` : ""}</div>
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
    renderNav();
    renderDetail();
    if (focus) focusRecord(id);
  }

  // === MODAL KIRIM WA ===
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
    if (eventsBound) return;
    eventsBound = true;

    lkRetryBtn.addEventListener("click", () => subscribeData());

    lkEventSelect?.addEventListener("change", () => {
      if (lkEventSelect.value === selectedDate) return;
      selectedDate = lkEventSelect.value;
      selectedId = null;
      visibleKey = "";
      closeWaModal();
      onDataChanged();
    });

    lkList.addEventListener("click", (e) => {
      const waLink = e.target.closest("a[data-lk-wa]");
      if (waLink) {
        // Anchor <a href="wa.me" target="_blank"> langsung dibuka browser tanpa modal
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

    lkPrevBtn?.addEventListener("click", () => stepDaerah(-1));
    lkNextBtn?.addEventListener("click", () => stepDaerah(1));
    lkFitAllBtn?.addEventListener("click", () => fitAll({ clearSelection: true }));
    lkWaAllBtn?.addEventListener("click", () => openWaModal(null));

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
  bindEvents();
  subscribeData();

  return {
    refresh() {
      if (!map || lkContent.classList.contains("hidden")) return;
      requestAnimationFrame(() => {
        map.invalidateSize();
        visibleKey = "";
        renderMap();
      });
    },
    destroy() {
      resetSubscriptions();
    }
  };
}
