// ============================================================
// PANEL KELOLA BAGIAN (dipasang di halaman Kelola Luar Kota)
// Berisi: Gambar Bagian, Import My Maps/KML, Salin dari event lain,
// Ekspor KML per bagian, dan pengaturan Link My Maps per bagian.
// Dipindahkan dari halaman Luar Kota supaya tampilan Luar Kota bersih.
// ============================================================

import { escapeHtml, withButtonLock } from "./core.js";
import { showToast, showConfirm } from "./ui.js";
import {
  formatEventDate,
  normalizeEvents,
  normalizeMymapsUrl,
  extractMymapsMid,
  buildKmlFetchUrl
} from "./luar-kota-core.js";
import {
  MAX_PETUGAS_LENGTH,
  BAGIAN_UNASSIGNED_COLOR,
  canManageBagianShape,
  normalizeBagianMap,
  bagianColorHex,
  bagianParentDaerah,
  sortedEventBagian,
  pickNextBagianColor,
  inferDaerahIdForPolygon,
  parseBagianKml,
  planCopyBagian,
  buildBagianSingleKml
} from "./luar-kota-bagian-core.js";

const MYMAPS_HOME_URL = "https://www.google.com/maps/d/";

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "bagian";
}

function downloadTextFile(filename, content, mime = "application/vnd.google-earth.kml+xml") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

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
    } catch (_) {
      lastErr = new Error("Tidak bisa terhubung ke My Maps (periksa koneksi atau akses link).");
    }
  }
  throw lastErr || new Error("Gagal mengambil KML.");
}

export function createKelolaBagianPanel({
  hostSection = null,
  insertAfterEl = null,
  profile = null,
  user = null,
  dataSource = null,
  onDrawRequest = null
} = {}) {
  const email = String(user?.email || profile?.email || "").toLowerCase();
  const isEditor = canManageBagianShape(profile, email);
  if (!isEditor || !hostSection) {
    return { update() {}, destroy() {}, closeModals() {} };
  }

  let store = dataSource || null;
  let storeLoadingPromise = null;
  function getStore() {
    if (store) return Promise.resolve(store);
    if (!storeLoadingPromise) {
      storeLoadingPromise = import("./luar-kota-data.js").then((mod) => {
        if (!store) store = mod.createFirebaseLuarKotaDataSource({ getContext: () => ({ email, name: profile?.name || email.split("@")[0] }) });
        return store;
      }).catch((err) => { storeLoadingPromise = null; throw err; });
    }
    return storeLoadingPromise;
  }

  // === STATE ===
  let currentDate = "";
  let currentDaerah = [];
  let currentBagian = [];
  let currentRawEvents = {};
  let currentEventDates = [];
  let currentReadOnly = false;
  let visible = false;
  let lastStructuralKey = "";
  const draftUrls = new Map(); // bagianId -> typed value (melindungi ketikan saat render ulang)
  const closedGroups = new Set();
  const expandedGroupInit = new Set();

  let impBag = { items: [], docName: "", url: "" };
  let impOpen = false;
  let copyOpen = false;

  // === ELEMEN ===
  const card = document.createElement("section");
  card.className = "card kl-bagian-panel-card hidden";
  card.id = "klBagianPanelCard";
  card.setAttribute("aria-label", "Atur bagian daerah luar kota");
  if (insertAfterEl && insertAfterEl.parentNode) {
    insertAfterEl.insertAdjacentElement("afterend", card);
  } else {
    hostSection.appendChild(card);
  }

  // === MODAL IMPORT ===
  const impModal = document.createElement("div");
  impModal.className = "modal-backdrop hidden";
  impModal.id = "klbImportBagModal";
  impModal.setAttribute("role", "dialog");
  impModal.setAttribute("aria-modal", "true");
  impModal.innerHTML = `
    <div class="modal modal-bagian">
      <div class="modal-head">
        <h2>Import Bagian dari My Maps / KML</h2>
        <button type="button" class="modal-close" id="klbImpClose" aria-label="Tutup">&times;</button>
      </div>
      <div class="modal-body">
        <section class="wa-section">
          <h3>Sumber poligon bagian</h3>
          <p class="lk-modal-hint">Masukkan <strong>satu</strong> link My Maps yang berisi banyak poligon bagian sekaligus (nama tiap poligon di My Maps akan dijadikan tebakan nama petugas), atau pilih file <strong>.kml</strong>.</p>
          <label for="klbImpUrl">Link My Maps</label>
          <div class="lk-imp-fetch-row">
            <input type="url" id="klbImpUrl" placeholder="https://www.google.com/maps/d/viewer?mid=..." autocomplete="off" />
            <button type="button" class="btn btn-outline" id="klbImpFetchBtn">Ambil</button>
          </div>
          <label for="klbImpFile" style="margin-top:10px;">Atau file .kml</label>
          <input type="file" id="klbImpFile" accept=".kml" style="padding:8px;" />
          <div id="klbImpStatus" class="lk-modal-status" aria-live="polite"></div>
          <div id="klbImpWarn" class="lk-modal-warn hidden"></div>
        </section>
        <section class="wa-section hidden" id="klbImpPreviewWrap">
          <h3>Pratinjau bagian (<span id="klbImpCount">0</span> poligon)</h3>
          <p class="lk-modal-hint">Event tujuan: <strong id="klbImpTargetDate">—</strong>. Ubah nama petugas atau daerah induknya kalau perlu. Link My Maps per bagian bisa diisi setelah bagian tersimpan.</p>
          <div class="lk-imp-table-wrap">
            <table class="lk-imp-table">
              <thead>
                <tr><th style="width:18px;"></th><th>Nama petugas (label)</th><th>Daerah induk</th><th>Titik</th><th></th></tr>
              </thead>
              <tbody id="klbImpBody"></tbody>
            </table>
          </div>
          <label class="lk-switch" style="margin-top:8px;">
            <input type="checkbox" id="klbImpSkipEmpty" />
            <span class="lk-switch-track" aria-hidden="true"></span>
            <span>Lewati baris yang nama petugasnya kosong</span>
          </label>
        </section>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="klbImpCancel">Batal</button>
        <button type="button" class="btn btn-primary" id="klbImpSaveBtn" disabled>Simpan Bagian</button>
      </div>
    </div>
  `;
  hostSection.appendChild(impModal);

  // === MODAL SALIN ===
  const copyModal = document.createElement("div");
  copyModal.className = "modal-backdrop hidden";
  copyModal.id = "klbCopyBagModal";
  copyModal.setAttribute("role", "dialog");
  copyModal.setAttribute("aria-modal", "true");
  copyModal.innerHTML = `
    <div class="modal modal-sm">
      <div class="modal-head">
        <h2>Salin Bagian dari Event Lain</h2>
        <button type="button" class="modal-close" id="klbCopyClose" aria-label="Tutup">&times;</button>
      </div>
      <div class="modal-body">
        <label for="klbCopySourceSelect">Ambil dari event tanggal</label>
        <select id="klbCopySourceSelect"></select>
        <label class="lk-switch" style="margin-top:4px;">
          <input type="checkbox" id="klbCopyIncludePetugas" checked />
          <span class="lk-switch-track" aria-hidden="true"></span>
          <span>Sertakan nama petugas (label bagian)</span>
        </label>
        <p class="lk-modal-hint" id="klbCopySummary" style="margin:0;"></p>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline" id="klbCopyCancel">Batal</button>
        <button type="button" class="btn btn-primary" id="klbCopySaveBtn">Salin Sekarang</button>
      </div>
    </div>
  `;
  hostSection.appendChild(copyModal);

  // === UTIL ===
  function toast(msg, type = "info") {
    showToast(msg, type || "info");
  }

  function friendlyWriteError(err, contextLabel = "penyimpanan bagian") {
    const code = String(err?.code || err?.message || "");
    if (/permission|PERMISSION_DENIED|denied/i.test(code)) {
      toast(`Izin ${contextLabel} ditolak. Pastikan database.rules.json terbaru sudah dipublikasikan di Firebase Console.`, "error", 6500);
    } else {
      toast(`Gagal menyimpan ${contextLabel}: ${err?.message || "coba lagi"}`, "error", 5000);
    }
  }

  function bagianCountForDate(date) {
    const raw = currentRawEvents && currentRawEvents[date];
    return normalizeBagianMap(raw?.bagian).length;
  }

  function parentDaerahOf(b) {
    return bagianParentDaerah(b, currentDaerah);
  }

  function colorFor(b) {
    const sorted = sortedEventBagian(currentBagian, currentDaerah);
    const idx = sorted.findIndex((x) => x.id === b.id);
    return bagianColorHex(b, idx < 0 ? 0 : idx);
  }

  function closeImpModal() {
    if (!impOpen) return;
    impOpen = false;
    impModal.classList.add("hidden");
  }

  function closeCopyModal() {
    if (!copyOpen) return;
    copyOpen = false;
    copyModal.classList.add("hidden");
  }

  function closeModals() {
    closeImpModal();
    closeCopyModal();
  }

  // === RENDER KARTU ===
  function captureDraftInputs() {
    card.querySelectorAll("[data-kl-bag-url]").forEach((inp) => {
      const id = inp.dataset.klBagUrl;
      if (document.activeElement === inp || inp.value !== (inp.dataset.savedValue || "")) {
        draftUrls.set(id, inp.value);
      }
    });
  }

  function groupState(daerahId, index) {
    // Grup pertama dibuka default, lainnya mengikuti state user; simpan di closedGroups.
    if (!expandedGroupInit.has(daerahId)) {
      expandedGroupInit.add(daerahId);
      if (index === 0) closedGroups.delete(daerahId);
      else closedGroups.add(daerahId);
    }
    return !closedGroups.has(daerahId);
  }

  function bagianRowHtml(b, colorHex, readOnly) {
    const hasLink = Boolean(normalizeMymapsUrl(b.mymaps_url));
    const urlVal = draftUrls.has(b.id) ? draftUrls.get(b.id) : (b.mymaps_url || "");
    return `<div class="kl-bag-item" data-kl-bag-item="${escapeHtml(b.id)}">
      <div class="kl-bag-item-top">
        <span class="lk-bagian-dot" style="background:${b.petugas ? colorHex : "transparent"};border-color:${b.petugas ? colorHex : BAGIAN_UNASSIGNED_COLOR};"></span>
        <div class="kl-bag-item-titles">
          <div class="kl-bag-item-name">${escapeHtml(b.petugas || "Belum ditugaskan")}</div>
          <div class="kl-bag-item-sub">${b.koordinat.length} titik poligon</div>
        </div>
        <span class="kl-bag-status ${hasLink ? "is-linked" : "is-empty"}" data-kl-bag-status="${escapeHtml(b.id)}">${hasLink ? "My Maps terhubung" : "My Maps belum diisi"}</span>
      </div>
      <div class="kl-bag-url-row">
        <input type="url" class="kl-bag-url-input" data-kl-bag-url="${escapeHtml(b.id)}" data-saved-value="${escapeHtml(b.mymaps_url || "")}" value="${escapeHtml(urlVal)}" placeholder="Tempel link My Maps bagian di sini…" autocomplete="off" ${readOnly ? "disabled" : ""} />
        ${readOnly ? "" : `<button type="button" class="btn btn-primary btn-sm kl-bag-save-url-btn" data-kl-bag-save-url="${escapeHtml(b.id)}">Simpan</button>`}
      </div>
      <div class="kl-bag-actions">
        <button type="button" class="btn btn-outline btn-sm" data-kl-bag-kml="${escapeHtml(b.id)}" title="Unduh file .kml poligon bagian ini untuk di-import ke My Maps">Ekspor KML</button>
        <a class="btn btn-outline btn-sm" href="${MYMAPS_HOME_URL}" target="_blank" rel="noopener">Buka My Maps</a>
        ${readOnly ? "" : `<button type="button" class="lk-link-danger kl-bag-del-btn" data-kl-bag-del="${escapeHtml(b.id)}">Hapus</button>`}
      </div>
    </div>`;
  }

  function renderCard({ force = false } = {}) {
    card.classList.toggle("hidden", !visible);
    if (!visible) {
      closeModals();
      return;
    }
    const bagianIds = currentBagian.map((b) => b.id).join(",");
    const structuralKey = [
      currentDate,
      currentReadOnly ? "ro" : "rw",
      currentDaerah.map((d) => d.id).join(","),
      bagianIds
    ].join("|");

    const roNote = currentReadOnly
      ? `<div class="kl-bag-ro-note">Event sudah lewat — hanya bisa dilihat dan diekspor KML-nya saja.</div>`
      : "";

    if (structuralKey !== lastStructuralKey || force || !card.innerHTML) {
      captureDraftInputs();
      // Pastikan nilai tersimpan yang baru disimpan tidak tertimpa draft lama kalau user tidak sedang mengedit
      card.querySelectorAll("[data-kl-bag-url]").forEach((inp) => {
        const id = inp.dataset.klBagUrl;
        const nb = currentBagian.find((x) => x.id === id);
        if (nb && document.activeElement !== inp && inp.value === (inp.dataset.savedValue || "")) {
          draftUrls.delete(id);
        }
      });

      const groups = [];
      currentDaerah.forEach((d) => {
        const list = sortedEventBagian(currentBagian.filter((b) => (parentDaerahOf(b)?.id || b.daerah_id) === d.id), currentDaerah);
        if (list.length) groups.push({ id: d.id, nama: d.nama, list });
      });
      const knownParentIds = new Set(groups.map((g) => g.id));
      const orphans = currentBagian.filter((b) => !knownParentIds.has(parentDaerahOf(b)?.id || b.daerah_id));
      if (orphans.length) groups.push({ id: "__lain__", nama: "Bagian lain / belum terpetakan", list: orphans });

      const total = currentBagian.length;
      const linked = currentBagian.filter((b) => normalizeMymapsUrl(b.mymaps_url)).length;

      card.innerHTML = `
        <div class="kl-bag-head">
          <div style="min-width:0;flex:1;">
            <h2 style="margin:0;">Atur Bagian Daerah</h2>
            <p class="kl-bag-sub">Kelola poligon bagian &amp; link My Maps untuk tombol kirim di halaman Luar Kota. (<strong>${total}</strong> bagian · <strong>${linked}</strong> punya link My Maps)</p>
          </div>
        </div>
        ${roNote}
        ${!currentReadOnly ? `<div class="kl-bag-top-actions">
          <button type="button" class="btn btn-primary btn-sm" id="klbDrawBtn" ${currentDate ? "" : "disabled"}>+ Gambar Bagian</button>
          <button type="button" class="btn btn-outline btn-sm" id="klbImportBtn" ${currentDate ? "" : "disabled"}>Import My Maps / KML</button>
          <button type="button" class="btn btn-outline btn-sm" id="klbCopyBtn" ${currentDate ? "" : "disabled"}>Salin dari Event</button>
        </div>` : ""}
        <div class="kl-bag-guide">
          <div class="kl-bag-guide-title">Cara menghubungkan My Maps ke tombol kirim (paperplane):</div>
          <ol>
            <li>Klik <strong>Ekspor KML</strong> pada bagian lalu klik <strong>Buka My Maps</strong>.</li>
            <li>Di My Maps: buat <strong>Peta baru</strong> (atau buka peta bagian itu), menu <strong>⋮ → Impor</strong> → pilih file <strong>.kml</strong> tadi.</li>
            <li>Bagikan peta itu (akses: <em>Siapa saja yang memiliki link dapat melihat</em>), salin link <code>?mid=...</code>, lalu tempel di kolom link bagian ini &amp; klik <strong>Simpan</strong>.</li>
          </ol>
          <div class="kl-bag-guide-note">Kalau link bagian belum diisi, tombol paperplane otomatis mengirim link My Maps daerah induk (arah ke area bagian) dengan catatan kecil.</div>
        </div>
        <div class="kl-bag-groups">
          ${groups.length
            ? groups.map((g, gi) => {
                const open = groupState(g.id, gi);
                const gLinked = g.list.filter((b) => normalizeMymapsUrl(b.mymaps_url)).length;
                return `<details class="kl-bag-group" data-kl-bag-group="${escapeHtml(g.id)}"${open ? " open" : ""}>
                  <summary><span class="kl-bag-group-title">${escapeHtml(g.nama)}</span><span class="kl-bag-group-meta">${g.list.length} bagian · ${gLinked} link</span></summary>
                  <div class="kl-bag-group-body">${g.list.map((b) => bagianRowHtml(b, colorFor(b), currentReadOnly)).join("")}</div>
                </details>`;
              }).join("")
            : `<div class="lk-empty">Belum ada bagian di event ini.${currentReadOnly ? "" : " Klik <strong>+ Gambar Bagian</strong> atau <strong>Import My Maps / KML</strong> untuk mulai."}</div>`}
        </div>
      `;
      lastStructuralKey = structuralKey;
      return;
    }

    // Update ringan tanpa mengganti DOM input yang sedang diketik
    const totalLinked = currentBagian.filter((b) => normalizeMymapsUrl(b.mymaps_url)).length;
    const subEl = card.querySelector(".kl-bag-sub");
    if (subEl) subEl.innerHTML = `Kelola poligon bagian &amp; link My Maps untuk tombol kirim di halaman Luar Kota. (<strong>${currentBagian.length}</strong> bagian · <strong>${totalLinked}</strong> punya link My Maps)`;
    card.querySelectorAll("[data-kl-bag-group]").forEach((det) => {
      const gItems = currentBagian.filter((b) => {
        const pId = parentDaerahOf(b)?.id || b.daerah_id;
        return det.dataset.klBagGroup === "__lain__"
          ? !currentDaerah.some((d) => d.id === pId)
          : pId === det.dataset.klBagGroup;
      });
      const meta = det.querySelector(".kl-bag-group-meta");
      if (meta) meta.textContent = `${gItems.length} bagian · ${gItems.filter((b) => normalizeMymapsUrl(b.mymaps_url)).length} link`;
    });
    currentBagian.forEach((b) => {
      const statusEl = card.querySelector(`[data-kl-bag-status="${CSS.escape(b.id)}"]`);
      const hasLink = Boolean(normalizeMymapsUrl(b.mymaps_url));
      if (statusEl) {
        statusEl.textContent = hasLink ? "My Maps terhubung" : "My Maps belum diisi";
        statusEl.className = `kl-bag-status ${hasLink ? "is-linked" : "is-empty"}`;
      }
      const inp = card.querySelector(`[data-kl-bag-url="${CSS.escape(b.id)}"]`);
      if (inp && document.activeElement !== inp) {
        inp.value = b.mymaps_url || "";
        inp.dataset.savedValue = b.mymaps_url || "";
        draftUrls.delete(b.id);
      }
    });
  }

  // === AKSI BAGIAN ===
  function exportBagianKml(bagianId) {
    const b = currentBagian.find((x) => x.id === bagianId);
    if (!b) return;
    const parent = parentDaerahOf(b);
    const colorHex = colorFor(b);
    const kml = buildBagianSingleKml({
      petugas: b.petugas || "",
      daerahNama: parent?.nama || "",
      koordinat: b.koordinat,
      colorHex
    });
    if (!kml) {
      toast("Poligon bagian tidak valid untuk diekspor.", "error");
      return;
    }
    const fname = `bagian-${slugify(b.petugas || b.id)}-${currentDate || "luar-kota"}.kml`;
    downloadTextFile(fname, kml);
    toast(`KML ${b.petugas || "bagian"} diunduh. Buka My Maps lalu Impor file ini.`, "success", 5200);
  }

  async function saveBagianUrl(bagianId, btnEl) {
    const b = currentBagian.find((x) => x.id === bagianId);
    if (!b || currentReadOnly) return;
    const inp = card.querySelector(`[data-kl-bag-url="${CSS.escape(bagianId)}"]`);
    const raw = String(inp?.value || "").trim();
    if (raw && !normalizeMymapsUrl(raw)) {
      toast("Link tidak valid. Pastikan formatnya https://... (link My Maps yang dibagikan).", "warning", 4200);
      return;
    }
    const clean = normalizeMymapsUrl(raw) || "";
    if (inp) inp.value = clean;
    const ds = await getStore();
    await withButtonLock(btnEl, async () => {
      try {
        await ds.setBagianMymapsUrl(currentDate, bagianId, clean);
        draftUrls.delete(bagianId);
        b.mymaps_url = clean;
        toast(clean ? "Link My Maps bagian disimpan." : "Link My Maps bagian dikosongkan.", "success");
        renderCard();
      } catch (err) {
        friendlyWriteError(err, "penyimpanan link My Maps");
      }
    }, "Menyimpan…");
  }

  async function deleteBagian(bagianId) {
    if (currentReadOnly) return;
    const b = currentBagian.find((x) => x.id === bagianId);
    if (!b) return;
    const ok = await showConfirm(
      `Hapus bagian${b.petugas ? ` milik ${b.petugas}` : ""} dari event ini? Bentuk poligon bagiannya akan dihapus.`,
      { title: "Hapus Bagian", confirmText: "Hapus Bagian" }
    );
    if (!ok) return;
    try {
      const ds = await getStore();
      await ds.deleteBagian(currentDate, bagianId, b);
      draftUrls.delete(bagianId);
      toast("Bagian dihapus.", "info");
    } catch (err) {
      friendlyWriteError(err, "penghapusan bagian");
    }
  }

  function startDrawFlow(daerahId = "") {
    if (currentReadOnly || !currentDate) return;
    closeModals();
    if (typeof onDrawRequest === "function") {
      onDrawRequest({ date: currentDate, daerahId });
    }
  }

  // === MODAL IMPORT LOGIC ===
  function setImpStatus(text, type = "") {
    const el = impModal.querySelector("#klbImpStatus");
    if (!el) return;
    el.textContent = text || "";
    el.className = `lk-modal-status${type === "error" ? " is-error" : type === "ok" ? " is-ok" : ""}`;
  }

  function openImpModal() {
    if (currentReadOnly || !currentDate) {
      toast("Pilih event aktif yang belum lewat terlebih dahulu.", "warning");
      return;
    }
    impBag = { items: [], docName: "", url: "" };
    impOpen = true;
    impModal.classList.remove("hidden");
    setImpStatus("", "");
    impModal.querySelector("#klbImpWarn").classList.add("hidden");
    impModal.querySelector("#klbImpPreviewWrap").classList.add("hidden");
    const saveBtn = impModal.querySelector("#klbImpSaveBtn");
    saveBtn.disabled = true;
    saveBtn.textContent = "Simpan Bagian";
    impModal.querySelector("#klbImpFile").value = "";
    impModal.querySelector("#klbImpUrl").value = "";
    impModal.querySelector("#klbImpTargetDate").textContent = `${formatEventDate(currentDate)} (${currentDate})`;
  }

  function applyParsedBagianKml(text, sourceLabel) {
    const res = parseBagianKml(text);
    const warnEl = impModal.querySelector("#klbImpWarn");
    if (!res.ok) {
      setImpStatus(res.errors.join(" "), "error");
      warnEl.classList.add("hidden");
      return false;
    }
    impBag.docName = res.docName || sourceLabel || "";
    impBag.items = res.items.map((it, i) => ({
      ...it,
      warna: pickNextBagianColor(new Array(currentBagian.length + i)),
      daerah_id: inferDaerahIdForPolygon(it.koordinat, currentDaerah, "")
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
    const body = impModal.querySelector("#klbImpBody");
    const wrap = impModal.querySelector("#klbImpPreviewWrap");
    const countEl = impModal.querySelector("#klbImpCount");
    const saveBtn = impModal.querySelector("#klbImpSaveBtn");
    wrap.classList.toggle("hidden", impBag.items.length === 0);
    countEl.textContent = String(impBag.items.length);
    saveBtn.disabled = impBag.items.length === 0;
    body.innerHTML = impBag.items.map((it) => {
      const daerahSelect = currentDaerah.length
        ? `<select data-klb-imp-daerah="${escapeHtml(it.tempId)}">${currentDaerah.map((d) => `<option value="${escapeHtml(d.id)}"${d.id === it.daerah_id ? " selected" : ""}>${escapeHtml(d.nama)}</option>`).join("")}</select>`
        : `<span class="lk-modal-hint">Tanpa daerah</span>`;
      return `<tr data-klb-imp-row="${escapeHtml(it.tempId)}">
        <td><span class="lk-bagian-dot" style="display:inline-block;background:${escapeHtml(it.warna)};"></span></td>
        <td><input type="text" maxlength="${MAX_PETUGAS_LENGTH}" data-klb-imp-petugas="${escapeHtml(it.tempId)}" value="${escapeHtml(it.petugas)}" placeholder="Kosongkan = belum ditugaskan" /></td>
        <td>${daerahSelect}</td>
        <td style="text-align:center;">${it.koordinat.length}</td>
        <td><button type="button" class="lk-link-danger" data-klb-imp-remove="${escapeHtml(it.tempId)}" title="Hapus baris ini">&times;</button></td>
      </tr>`;
    }).join("");
  }

  async function handleFetchImp() {
    const url = impModal.querySelector("#klbImpUrl")?.value || "";
    const btn = impModal.querySelector("#klbImpFetchBtn");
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

  async function handleImportFile(file) {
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

  async function handleSaveImport(btnEl) {
    if (currentReadOnly || !impBag.items.length) return;
    const skipEmpty = Boolean(impModal.querySelector("#klbImpSkipEmpty")?.checked);
    const toSave = impBag.items
      .map((it) => ({ ...it, petugas: String(it.petugas || "").trim().slice(0, MAX_PETUGAS_LENGTH), mymaps_url: "" }))
      .filter((it) => !(skipEmpty && !it.petugas));
    if (!toSave.length) {
      setImpStatus("Semua baris terlewati karena nama petugasnya kosong.", "error");
      return;
    }
    const ds = await getStore();
    await withButtonLock(btnEl, async () => {
      try {
        const n = await ds.importBagianBatch(currentDate, toSave, { existingCount: currentBagian.length });
        closeImpModal();
        toast(`${n} bagian berhasil diimport. Link My Maps bisa diisi di panel ini.`, "success", 5200);
      } catch (err) {
        friendlyWriteError(err, "import bagian");
        setImpStatus("Gagal menyimpan ke database: " + (err?.message || "periksa izin akses."), "error");
      }
    }, "Menyimpan…");
  }

  // === MODAL SALIN LOGIC ===
  function sourceDatesWithBagian() {
    return currentEventDates.filter((d) => d !== currentDate && bagianCountForDate(d) > 0);
  }

  function openCopyModal() {
    if (currentReadOnly || !currentDate) {
      toast("Pilih event tujuan yang belum lewat terlebih dahulu.", "warning");
      return;
    }
    if (!sourceDatesWithBagian().length) {
      toast("Belum ada event lain yang punya bagian untuk disalin.", "warning", 4200);
      return;
    }
    copyOpen = true;
    renderCopySourceOptions();
    copyModal.classList.remove("hidden");
  }

  function renderCopySourceOptions() {
    const sel = copyModal.querySelector("#klbCopySourceSelect");
    const prev = sel.value;
    const sources = sourceDatesWithBagian();
    sel.innerHTML = sources.map((d) => `<option value="${d}">${escapeHtml(formatEventDate(d))} — ${bagianCountForDate(d)} bagian</option>`).join("");
    if (prev && sources.includes(prev)) sel.value = prev;
    updateCopySummary();
  }

  function copyPlan() {
    const srcDate = copyModal.querySelector("#klbCopySourceSelect")?.value || "";
    const includePetugas = Boolean(copyModal.querySelector("#klbCopyIncludePetugas")?.checked);
    const srcRaw = currentRawEvents[srcDate];
    const srcDaerah = normalizeEvents({ [srcDate]: srcRaw })[0]?.daerah || [];
    const srcBagian = normalizeBagianMap(srcRaw?.bagian);
    return {
      srcDate,
      srcBagian,
      planned: planCopyBagian(srcBagian, srcDaerah, currentDaerah, currentBagian, { includePetugas })
    };
  }

  function updateCopySummary() {
    const sum = copyModal.querySelector("#klbCopySummary");
    const { srcDate, srcBagian, planned } = copyPlan();
    if (!srcDate) {
      sum.textContent = "Pilih event sumber terlebih dahulu.";
      return;
    }
    const skipped = srcBagian.length - planned.length;
    sum.textContent = `${planned.length} bagian akan disalin ke event ${formatEventDate(currentDate)}${skipped > 0 ? ` (${skipped} dilewati karena poligonnya sudah ada)` : ""}. Daerah induk dicocokkan otomatis.`;
  }

  async function handleSaveCopy(btnEl) {
    if (currentReadOnly) return;
    const includePetugas = Boolean(copyModal.querySelector("#klbCopyIncludePetugas")?.checked);
    const { srcDate, planned } = copyPlan();
    if (!srcDate || srcDate === currentDate) return;
    if (!planned.length) {
      toast("Tidak ada bagian baru yang perlu disalin (bentuknya sudah ada semua).", "info");
      return;
    }
    const ds = await getStore();
    await withButtonLock(btnEl, async () => {
      try {
        const n = await ds.importBagianBatch(currentDate, planned, { existingCount: currentBagian.length });
        closeCopyModal();
        toast(`${n} bagian disalin ke event ini.`, "success");
      } catch (err) {
        friendlyWriteError(err, "penyalinan bagian");
      }
    }, "Menyalin…");
  }

  // === BIND EVENTS ===
  function bindEvents() {
    card.addEventListener("click", (e) => {
      if (e.target.closest("#klbDrawBtn")) { startDrawFlow(""); return; }
      if (e.target.closest("#klbImportBtn")) { openImpModal(); return; }
      if (e.target.closest("#klbCopyBtn")) { openCopyModal(); return; }
      const saveUrl = e.target.closest("[data-kl-bag-save-url]");
      if (saveUrl) { saveBagianUrl(saveUrl.dataset.klBagSaveUrl, saveUrl); return; }
      const kmlBtn = e.target.closest("[data-kl-bag-kml]");
      if (kmlBtn) { exportBagianKml(kmlBtn.dataset.klBagKml); return; }
      const delBtn = e.target.closest("[data-kl-bag-del]");
      if (delBtn) { deleteBagian(delBtn.dataset.klBagDel); return; }
    });

    card.addEventListener("keydown", (e) => {
      const inp = e.target.closest("[data-kl-bag-url]");
      if (inp && e.key === "Enter") {
        e.preventDefault();
        saveBagianUrl(inp.dataset.klBagUrl, card.querySelector(`[data-kl-bag-save-url="${CSS.escape(inp.dataset.klBagUrl)}"]`));
      }
    });

    card.addEventListener("toggle", (e) => {
      const det = e.target.closest?.("[data-kl-bag-group]");
      if (!det) return;
      const gid = det.dataset.klBagGroup;
      if (det.open) closedGroups.delete(gid);
      else closedGroups.add(gid);
    }, true);

    // Modal Import
    impModal.querySelector("#klbImpClose")?.addEventListener("click", closeImpModal);
    impModal.querySelector("#klbImpCancel")?.addEventListener("click", closeImpModal);
    impModal.addEventListener("click", (e) => { if (e.target === impModal) closeImpModal(); });
    impModal.querySelector("#klbImpFetchBtn")?.addEventListener("click", handleFetchImp);
    impModal.querySelector("#klbImpUrl")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); handleFetchImp(); }
    });
    impModal.querySelector("#klbImpFile")?.addEventListener("change", (e) => handleImportFile(e.target.files?.[0] || null));
    impModal.querySelector("#klbImpSaveBtn")?.addEventListener("click", (e) => handleSaveImport(e.currentTarget));
    impModal.querySelector("#klbImpBody")?.addEventListener("input", (e) => {
      const pid = e.target?.dataset?.klbImpPetugas;
      if (!pid) return;
      const item = impBag.items.find((it) => it.tempId === pid);
      if (item) item.petugas = e.target.value;
    });
    impModal.querySelector("#klbImpBody")?.addEventListener("change", (e) => {
      const did = e.target?.dataset?.klbImpDaerah;
      if (!did) return;
      const item = impBag.items.find((it) => it.tempId === did);
      if (item) item.daerah_id = e.target.value;
    });
    impModal.querySelector("#klbImpBody")?.addEventListener("click", (e) => {
      const rem = e.target.closest("[data-klb-imp-remove]");
      if (!rem) return;
      impBag.items = impBag.items.filter((it) => it.tempId !== rem.dataset.klbImpRemove);
      renderImpPreviewRows();
    });

    // Modal Salin
    copyModal.querySelector("#klbCopyClose")?.addEventListener("click", closeCopyModal);
    copyModal.querySelector("#klbCopyCancel")?.addEventListener("click", closeCopyModal);
    copyModal.addEventListener("click", (e) => { if (e.target === copyModal) closeCopyModal(); });
    copyModal.querySelector("#klbCopySourceSelect")?.addEventListener("change", updateCopySummary);
    copyModal.querySelector("#klbCopyIncludePetugas")?.addEventListener("change", updateCopySummary);
    copyModal.querySelector("#klbCopySaveBtn")?.addEventListener("click", (e) => handleSaveCopy(e.currentTarget));

    document.addEventListener("keydown", onDocKeydown);
  }

  function onDocKeydown(e) {
    if (e.key !== "Escape") return;
    if (impOpen) { closeImpModal(); return; }
    if (copyOpen) closeCopyModal();
  }

  bindEvents();

  return {
    update({
      visible: vis = true,
      date = "",
      daerahList = [],
      bagianList: explicitBagian = null,
      rawEventsMap = {},
      eventDates = [],
      readOnly = false
    } = {}) {
      visible = Boolean(vis && date);
      currentDate = date || "";
      currentDaerah = Array.isArray(daerahList) ? daerahList : [];
      const rawBag = explicitBagian || normalizeBagianMap(rawEventsMap?.[date]?.bagian);
      currentBagian = Array.isArray(rawBag) ? rawBag : [];
      currentRawEvents = rawEventsMap || {};
      currentEventDates = Array.isArray(eventDates) ? eventDates : [];
      currentReadOnly = Boolean(readOnly);
      renderCard();
      if (impOpen) {
        const el = impModal.querySelector("#klbImpTargetDate");
        if (el) el.textContent = `${formatEventDate(currentDate)} (${currentDate})`;
      }
      if (copyOpen) renderCopySourceOptions();
    },
    closeModals,
    destroy() {
      closeModals();
      document.removeEventListener("keydown", onDocKeydown);
      card.remove();
      impModal.remove();
      copyModal.remove();
    }
  };
}
