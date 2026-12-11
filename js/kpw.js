// ============================================================
// KPW — Kunjungan Pengawas Wilayah
// Modul bersama untuk dashboard.html (mobile) dan desktop.html.
// Markup kedua halaman identik (#pageKpw > #kpwRoot), jadi satu
// renderer dipakai untuk keduanya.
//
// Prinsip: KPW hanya ETALASE. Garis tidak disimpan di sini —
// dibaca dari territories/{tid}/progress_lines milik Daftar Peta.
// ============================================================

import { ref, onValue, set, update } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { db, SUPER_ADMIN } from "./firebase-config.js";
import { escapeHtml, normalizeProgressLines, sortByTerritoryNumber } from "./core.js";

const NAMA_HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const NAMA_BULAN = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];
const BULAN_SINGKAT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

const JUMLAH_HARI = 6;
const HARI_MULAI = 2; // Selasa
const ROLE_EDIT_PEKAN = ["hamba_daerah"];
const ROLE_EDIT_HARI = ["hamba_daerah", "asisten_hamba_daerah"];

// ---------- util tanggal (semua waktu lokal, tanpa UTC drift) ----------

function parseISO(value) {
  if (!value || typeof value !== "string") return null;
  const parts = value.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + n);
  return d;
}

function formatTanggal(date) {
  return `${date.getDate()} ${BULAN_SINGKAT[date.getMonth()]} ${date.getFullYear()}`;
}

function formatRentang(dates) {
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()) {
    return `${first.getDate()} – ${last.getDate()} ${NAMA_BULAN[last.getMonth()]} ${last.getFullYear()}`;
  }
  if (first.getFullYear() === last.getFullYear()) {
    return `${first.getDate()} ${NAMA_BULAN[first.getMonth()]} – ${last.getDate()} ${NAMA_BULAN[last.getMonth()]} ${last.getFullYear()}`;
  }
  return `${formatTanggal(first)} – ${formatTanggal(last)}`;
}

// Selasa berikutnya (atau hari ini bila sudah Selasa) sebagai nilai awal date input
function selasaBerikutnya() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const delta = (HARI_MULAI - today.getDay() + 7) % 7;
  return addDays(today, delta);
}

// ---------- controller ----------

export function createKpwPage({ showToast, getProfile, getTerritories, onOpenTerritory }) {
  const section = document.getElementById("pageKpw");
  const root = document.getElementById("kpwRoot");
  if (!section || !root) return { refresh() {}, destroy() {} };

  const state = {
    mulai: "",
    hari: {},
    loaded: false,
    denied: false,
    errorCode: ""
  };

  let pendingRender = false;
  let statusTimer = null;
  let noteTimer = null;
  let unsub = null;

  // ---------- izin ----------

  function profileEmail() {
    return String(getProfile()?.email || "").toLowerCase();
  }

  function isSuperAdmin() {
    return profileEmail() === String(SUPER_ADMIN || "").toLowerCase();
  }

  function canEditPekan() {
    if (isSuperAdmin()) return true;
    return ROLE_EDIT_PEKAN.includes(getProfile()?.role_daerah || "");
  }

  function canEditHari() {
    if (isSuperAdmin()) return true;
    return ROLE_EDIT_HARI.includes(getProfile()?.role_daerah || "");
  }

  // ---------- data territories ----------

  function daftarTerritory() {
    const raw = getTerritories() || {};
    return Object.entries(raw)
      .map(([tid, t]) => ({ ...(t || {}), tid }))
      .sort(sortByTerritoryNumber);
  }

  function cariTerritory(tid) {
    if (!tid) return null;
    const raw = getTerritories() || {};
    const t = raw[tid];
    return t ? { ...t, tid } : null;
  }

  function jumlahGaris(t) {
    return t ? normalizeProgressLines(t.progress_lines).length : 0;
  }

  function labelDaerah(t) {
    const nomor = String(t.nomor || t.tid || "").trim();
    const pemegang = String(t.pemegang || "").trim();
    return pemegang ? `${nomor} · ${pemegang}` : `${nomor} · tanpa pemegang`;
  }

  // ---------- struktur hari ----------

  function tanggalPekan() {
    const mulai = parseISO(state.mulai);
    if (!mulai) return [];
    return Array.from({ length: JUMLAH_HARI }, (_, i) => addDays(mulai, i));
  }

  function cadanganDari(hari) {
    const arr = Array.isArray(hari?.cadangan) ? hari.cadangan : [];
    return arr.map((v) => (typeof v === "string" ? v : "")).filter(Boolean);
  }

  // ---------- opsi select (dibangun malas, karena jumlah daerah bisa ratusan) ----------

  function bangunOpsi(selected, terpakai) {
    const list = daftarTerritory();
    let html = `<option value="">— belum dipilih —</option>`;
    for (const t of list) {
      if (terpakai.has(t.tid) && t.tid !== selected) continue;
      const sel = t.tid === selected ? " selected" : "";
      html += `<option value="${escapeHtml(t.tid)}"${sel}>${escapeHtml(labelDaerah(t))}</option>`;
    }
    return html;
  }

  function pastikanOpsi(select) {
    if (!select || select.dataset.opsi === "1") return;
    const selected = select.value;
    const terpakai = new Set((select.dataset.terpakai || "").split("|").filter(Boolean));
    select.innerHTML = bangunOpsi(selected, terpakai);
    // Daerah yang sudah dihapus dari Daftar Peta tetap ditampilkan apa adanya,
    // supaya jadwal lama tidak diam-diam berubah jadi "belum dipilih".
    if (selected && select.value !== selected) {
      const opt = document.createElement("option");
      opt.value = selected;
      opt.textContent = "Daerah tidak ditemukan";
      select.insertBefore(opt, select.firstChild);
      select.value = selected;
    }
    select.dataset.opsi = "1";
  }

  // ---------- status simpan ----------

  function setStatus(text, clearAfter) {
    const el = document.getElementById("kpwSaveStatus");
    if (!el) return;
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    el.textContent = text || "";
    el.classList.toggle("is-visible", Boolean(text));
    el.classList.toggle("is-error", text === "Gagal menyimpan");
    if (clearAfter) {
      statusTimer = setTimeout(() => {
        el.textContent = "";
        el.classList.remove("is-visible", "is-error");
      }, clearAfter);
    }
  }

  // ---------- render ----------

  function renderSlot({ iso, slotKey, label, tid, bisaEdit, terpakai, disabled, disabledHint }) {
    const t = cariTerritory(tid);
    const garis = jumlahGaris(t);
    const hilang = Boolean(tid) && !t;

    let kontrol;
    if (bisaEdit) {
      const attrs = [
        `class="kpw-select"`,
        `data-slot="${slotKey}"`,
        `data-date="${iso}"`,
        `data-terpakai="${escapeHtml([...terpakai].join("|"))}"`
      ];
      if (disabled) attrs.push("disabled");
      kontrol = `<select ${attrs.join(" ")}>${`<option value="${escapeHtml(tid)}" selected>${escapeHtml(
        t ? labelDaerah(t) : hilang ? "Daerah tidak ditemukan" : "— belum dipilih —"
      )}</option>`}</select>`;
      if (disabled && disabledHint) {
        kontrol += `<div class="kpw-hint">${escapeHtml(disabledHint)}</div>`;
      }
    } else {
      kontrol = `<div class="kpw-value">${escapeHtml(
        t ? labelDaerah(t) : hilang ? "Daerah tidak ditemukan" : "—"
      )}</div>`;
    }

    let meta = "";
    if (t) {
      meta = `
        <div class="kpw-slot-meta">
          <button type="button" class="kpw-link" data-open="${escapeHtml(t.tid)}">Buka di Daftar Peta</button>
          <span class="kpw-dot">·</span>
          <span class="${garis > 0 ? "kpw-lines" : "kpw-lines is-empty"}">${garis > 0 ? `${garis} garis` : "belum ada garis"}</span>
        </div>`;
      if (garis === 0) {
        meta += `<div class="kpw-warn">Daerah ini belum punya garis. Buat garisnya dulu di Daftar Peta.</div>`;
      }
    } else if (hilang) {
      meta = `<div class="kpw-warn">Daerah ini sudah tidak ada di Daftar Peta. Pilih daerah lain.</div>`;
    }

    return `
      <div class="kpw-slot${disabled ? " is-disabled" : ""}">
        <div class="kpw-slot-label">${escapeHtml(label)}</div>
        ${kontrol}
        ${meta}
      </div>`;
  }

  function renderKosong() {
    if (canEditPekan()) {
      return `
        <div class="kpw-empty">
          <div class="kpw-empty-title">Pekan KPW belum diatur</div>
          <div class="kpw-empty-text">Tetapkan tanggal mulai pekan. Enam hari akan dibuat otomatis, Selasa sampai Minggu.</div>
          <label class="kpw-week-edit">
            <span>Mulai</span>
            <input type="date" id="kpwStartInput" value="${toISO(selasaBerikutnya())}">
          </label>
          <button type="button" class="btn btn-primary kpw-empty-btn" id="kpwSetWeekBtn">Tetapkan Pekan</button>
        </div>`;
    }
    return `
      <div class="kpw-empty">
        <div class="kpw-empty-title">Pekan KPW belum diatur</div>
        <div class="kpw-empty-text">Hamba Daerah belum menetapkan jadwal kunjungan untuk pekan ini.</div>
      </div>`;
  }

  function render() {
    if (!state.loaded) {
      root.innerHTML = `<div class="kpw-loading">Memuat jadwal…</div>`;
      return;
    }
    if (state.denied) {
      const kode = String(state.errorCode || "");
      const karenaIzin = /permission|denied/i.test(kode);
      root.innerHTML = karenaIzin
        ? `
        <div class="kpw-empty">
          <div class="kpw-empty-title">Data KPW belum bisa dibaca</div>
          <div class="kpw-empty-text">
            Server menolak pembacaan data KPW. Penyebab paling sering: aturan database untuk
            <strong>kpw</strong> belum dipublikasikan. Buka Firebase Console → Realtime Database →
            Rules, tempel isi <strong>database.rules.json</strong>, lalu Publish.
          </div>
          <div class="kpw-empty-actions">
            <button type="button" class="btn btn-primary kpw-empty-btn" id="kpwRetryBtn">Coba lagi</button>
            <span class="kpw-empty-code">${escapeHtml(kode)}</span>
          </div>
        </div>`
        : `
        <div class="kpw-empty">
          <div class="kpw-empty-title">Gagal memuat data KPW</div>
          <div class="kpw-empty-text">Terjadi kesalahan saat menghubungi server. Periksa koneksi lalu coba lagi.</div>
          <div class="kpw-empty-actions">
            <button type="button" class="btn btn-primary kpw-empty-btn" id="kpwRetryBtn">Coba lagi</button>
            <span class="kpw-empty-code">${escapeHtml(kode || "tanpa kode")}</span>
          </div>
        </div>`;
      return;
    }

    const dates = tanggalPekan();
    if (!dates.length) {
      root.innerHTML = renderKosong();
      return;
    }

    const bisaEditPekan = canEditPekan();
    const bisaEditHari = canEditHari();
    const bukanSelasa = dates[0].getDay() !== HARI_MULAI;

    const header = `
      <div class="kpw-week">
        <div class="kpw-week-main">
          <div class="kpw-week-label">Pekan berjalan</div>
          <div class="kpw-week-range">${escapeHtml(formatRentang(dates))}</div>
          <div class="kpw-week-hint${bukanSelasa ? " is-warning" : ""}">
            ${bukanSelasa
              ? `Dimulai hari ${NAMA_HARI[dates[0].getDay()]} — biasanya KPW mulai hari Selasa.`
              : "Selasa sampai Minggu"}
          </div>
        </div>
        ${bisaEditPekan
          ? `<label class="kpw-week-edit">
               <span>Mulai</span>
               <input type="date" id="kpwStartInput" value="${state.mulai}">
             </label>`
          : ""}
      </div>`;

    const cards = dates.map((date, index) => {
      const iso = toISO(date);
      const hari = state.hari?.[iso] || {};
      const utama = typeof hari.utama === "string" ? hari.utama : "";
      const cadangan = cadanganDari(hari);
      const catatan = typeof hari.catatan === "string" ? hari.catatan : "";

      const dipakaiUtama = new Set(utama ? [utama] : []);
      const dipakaiC1 = new Set([...dipakaiUtama, cadangan[0]].filter(Boolean));
      const dipakaiC2 = new Set([...dipakaiC1, cadangan[1]].filter(Boolean));

      const slots = [
        renderSlot({
          iso, slotKey: "utama", label: "Daerah utama", tid: utama,
          bisaEdit: bisaEditHari, terpakai: new Set(cadangan)
        }),
        renderSlot({
          iso, slotKey: "cadangan0", label: "Cadangan 1", tid: cadangan[0] || "",
          bisaEdit: bisaEditHari, terpakai: dipakaiUtama
        }),
        renderSlot({
          iso, slotKey: "cadangan1", label: "Cadangan 2", tid: cadangan[1] || "",
          bisaEdit: bisaEditHari, terpakai: dipakaiC1,
          disabled: bisaEditHari && !cadangan[0],
          disabledHint: "Isi Cadangan 1 dulu."
        })
      ].join("");

      const catatanKontrol = bisaEditHari
        ? `<input type="text" class="kpw-note-input" data-note="${iso}"
             value="${escapeHtml(catatan)}" maxlength="120" placeholder="Opsional">`
        : `<div class="kpw-value">${escapeHtml(catatan || "—")}</div>`;

      return `
        <article class="kpw-day" data-date="${iso}">
          <header class="kpw-day-head">
            <span class="kpw-day-name">${NAMA_HARI[date.getDay()]}</span>
            <span class="kpw-day-date">${formatTanggal(date)}</span>
            <span class="kpw-day-index">Hari ${index + 1}</span>
          </header>
          ${slots}
          <div class="kpw-slot kpw-note">
            <div class="kpw-slot-label">Catatan</div>
            ${catatanKontrol}
          </div>
        </article>`;
    }).join("");

    root.innerHTML = `${header}<div class="kpw-days">${cards}</div>`;
  }

  function requestRender(force = false) {
    const active = document.activeElement;
    const sedangFokus = active && root.contains(active);
    if (!force && sedangFokus) {
      pendingRender = true;
      return;
    }
    pendingRender = false;
    render();
  }

  // ---------- simpan ----------

  async function simpanHari(iso, patch) {
    const lama = state.hari?.[iso] || {};
    const baru = { ...lama, ...patch };
    state.hari = { ...state.hari, [iso]: baru };

    const cadangan = cadanganDari(baru);
    const payload = {
      utama: baru.utama || null,
      cadangan: cadangan.length ? cadangan : null,
      catatan: (baru.catatan || "").trim() || null
    };

    setStatus("Menyimpan…");
    try {
      await update(ref(db, `kpw/hari/${iso}`), payload);
      setStatus("Tersimpan", 1500);
    } catch (err) {
      setStatus("Gagal menyimpan");
      showToast("Gagal menyimpan jadwal KPW. Periksa koneksi atau izin akun.", "error");
    }
  }

  async function simpanMulai(value) {
    const iso = String(value || "");
    if (!parseISO(iso)) {
      showToast("Tanggal tidak valid.", "error");
      return;
    }
    const lama = state.mulai;
    state.mulai = iso;
    setStatus("Menyimpan…");
    try {
      await set(ref(db, "kpw/mulai"), iso);
      setStatus("Tersimpan", 1500);
    } catch (err) {
      state.mulai = lama;
      setStatus("Gagal menyimpan");
      showToast("Gagal menyimpan tanggal pekan.", "error");
      requestRender(true);
      return;
    }
    requestRender(true);
  }

  // ---------- event ----------

  function hariPada(iso) {
    return state.hari?.[iso] || {};
  }

  function onSelectChange(select) {
    const iso = select.dataset.date;
    const slot = select.dataset.slot;
    const value = select.value || "";
    const hari = hariPada(iso);
    const utama = typeof hari.utama === "string" ? hari.utama : "";
    const cadangan = cadanganDari(hari);

    if (slot === "utama") {
      if (value && cadangan.includes(value)) {
        showToast("Daerah itu sudah dipakai sebagai cadangan di hari yang sama.", "error");
        select.value = utama;
        return;
      }
      simpanHari(iso, { utama: value });
      return;
    }

    const index = slot === "cadangan0" ? 0 : 1;
    const lain = cadangan.filter((_, i) => i !== index);

    if (value && (value === utama || lain.includes(value))) {
      showToast("Daerah itu sudah dipakai di hari yang sama.", "error");
      select.value = cadangan[index] || "";
      return;
    }

    const next = [...cadangan];
    if (index === 0) next[0] = value;
    else next[1] = value;

    // Cadangan 2 baru bisa dipakai setelah Cadangan 1 terisi. Supaya tidak perlu
    // render ulang (dan kehilangan fokus), statusnya diperbarui langsung di sini.
    const card = select.closest(".kpw-day");
    const c2 = card?.querySelector('select[data-slot="cadangan1"]');
    if (index === 0 && c2) {
      if (value) {
        c2.dataset.terpakai = [utama, value].filter(Boolean).join("|");
        c2.dataset.opsi = "";
        c2.disabled = false;
        c2.closest(".kpw-slot")?.querySelector(".kpw-hint")?.remove();
      } else if (c2.value) {
        // Cadangan 1 dikosongkan tapi Cadangan 2 masih terisi: rapikan lewat render ulang.
        simpanHari(iso, { cadangan: next.filter(Boolean) }).then(() => requestRender(true));
        return;
      } else {
        c2.disabled = true;
      }
    }

    simpanHari(iso, { cadangan: next.filter(Boolean) });
  }

  root.addEventListener("change", (event) => {
    const select = event.target.closest("select[data-slot]");
    if (select) {
      onSelectChange(select);
      return;
    }
    if (event.target.id === "kpwStartInput") {
      simpanMulai(event.target.value);
    }
  });

  root.addEventListener("input", (event) => {
    const input = event.target.closest("input[data-note]");
    if (!input) return;
    const iso = input.dataset.note;
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      simpanHari(iso, { catatan: input.value });
    }, 700);
  });

  root.addEventListener("click", (event) => {
    const openBtn = event.target.closest("[data-open]");
    if (openBtn) {
      const tid = openBtn.dataset.open;
      if (tid && typeof onOpenTerritory === "function") onOpenTerritory(tid);
      return;
    }
    if (event.target.id === "kpwSetWeekBtn") {
      const input = document.getElementById("kpwStartInput");
      simpanMulai(input?.value);
      return;
    }
    if (event.target.id === "kpwRetryBtn") {
      cobaLagi();
    }
  });

  ["focusin", "pointerdown"].forEach((evt) => {
    root.addEventListener(evt, (event) => {
      const select = event.target.closest("select[data-slot]");
      if (select) pastikanOpsi(select);
    });
  });

  root.addEventListener("focusout", () => {
    setTimeout(() => {
      if (pendingRender && !root.contains(document.activeElement)) requestRender(true);
    }, 0);
  });

  // ---------- siklus hidup ----------

  function mulaiDengar() {
    if (unsub) return;
    unsub = onValue(
      ref(db, "kpw"),
      (snap) => {
        const val = snap.val() || {};
        state.mulai = typeof val.mulai === "string" ? val.mulai : "";
        state.hari = val.hari && typeof val.hari === "object" ? val.hari : {};
        state.loaded = true;
        state.denied = false;
        state.errorCode = "";
        requestRender();
      },
      (err) => {
        state.loaded = true;
        state.denied = true;
        state.errorCode = String(err?.code || err?.message || "");
        requestRender(true);
      }
    );
  }

  // Dipakai tombol "Coba lagi" — berguna setelah rules dipublikasikan,
  // tanpa perlu memuat ulang seluruh halaman.
  function cobaLagi() {
    if (typeof unsub === "function") unsub();
    unsub = null;
    state.denied = false;
    state.loaded = false;
    state.errorCode = "";
    render();
    mulaiDengar();
  }

  mulaiDengar();
  render();

  return {
    refresh(force = false) {
      requestRender(force === true);
    },
    destroy() {
      if (typeof unsub === "function") unsub();
      unsub = null;
    }
  };
}
