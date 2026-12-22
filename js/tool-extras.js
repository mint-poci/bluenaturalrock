// ============================================================
// AKSI NAVBAR UNTUK HALAMAN ALAT
// Dipanggil oleh js/navbar.js saat variant === "tool" (kelola-luar-kota.html,
// import-mymaps.html) supaya tombol-tombol di navbar bekerja & tampil sama
// persis seperti di app: Install PWA, pill offline, pindah mobile/desktop,
// Edit Profil, Notifikasi Penting, dan Log Aktivitas.
// ============================================================

import { ref, onValue, set, query, limitToLast } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { db, SUPER_ADMIN } from "./firebase-config.js";
import {
  showToast,
  initNetworkStatusPill,
  registerPwa,
  initBrowserNotifSupport,
  maybeNotifyDueToday
} from "./ui.js";
import {
  escapeHtml,
  formatIndoTimestamp,
  emailToKey,
  cleanTerritoryName,
  formatDateDDMMYYYY,
  sortByTerritoryNumber,
  isAuditDue,
  isAuditWarning,
  isIncompleteTerritoryData,
  canReceiveAnomalyNotifForTerritory,
  describeTerritoryAnomaly,
  isLeaderRoleKdl
} from "./core.js";

const CLOSE_SVG = `<svg class="ico ico-sm" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

const MODALS_HTML = `
  <!-- Modal Notifikasi In-App -->
  <div class="modal-backdrop te-modal" id="notifModal">
    <div class="modal">
      <div class="modal-header">
        <div>
          <h3 style="font-size: 1.05rem;">Notifikasi Penting</h3>
          <p id="notifSubtitle" style="font-size: 0.76rem; color: var(--muted); margin-top: 0.15rem;">Ringkasan kartu yang perlu perhatian</p>
        </div>
        <button class="close-btn" id="closeNotifModalBtn" type="button" aria-label="Tutup">${CLOSE_SVG}</button>
      </div>
      <button type="button" class="btn-sm" id="enableBrowserNotifBtn" style="display: none; width: 100%; justify-content: center; margin-bottom: 0.75rem; background: rgba(37, 99, 235, 0.08); color: var(--primary); border-color: rgba(37, 99, 235, 0.25);">
        <svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        <span>Aktifkan Pengingat Browser</span>
      </button>
      <div id="notifListContainer" style="display: flex; flex-direction: column; gap: 0.5rem; max-height: 60vh; overflow-y: auto;"></div>
      <button type="button" class="btn btn-primary" id="notifViewAllDueBtn" style="margin-top: 0.85rem; display: none;">Lihat Semua di Daftar Peta</button>
    </div>
  </div>

  <!-- Modal Log Aktivitas -->
  <div class="modal-backdrop te-modal" id="auditLogModal">
    <div class="modal">
      <div class="modal-header">
        <div>
          <h3 style="font-size: 1.05rem;">Log Aktivitas Terkini</h3>
          <p style="font-size: 0.76rem; color: var(--muted); margin-top: 0.15rem;">50 perubahan terakhir pada data peta daerah</p>
        </div>
        <button class="close-btn" id="closeAuditLogBtn" type="button" aria-label="Tutup">${CLOSE_SVG}</button>
      </div>
      <div id="auditLogList" style="display: flex; flex-direction: column; gap: 0.5rem; max-height: 62vh; overflow-y: auto;"></div>
    </div>
  </div>

  <!-- Modal Edit Profil -->
  <div class="modal-backdrop te-modal" id="profileModal">
    <div class="modal" style="max-width: 400px;">
      <div class="modal-header">
        <h3 style="font-size: 1.02rem; font-weight: 700;">Informasi Profil</h3>
        <button class="close-btn" id="closeProfileModalBtn" type="button" aria-label="Tutup">${CLOSE_SVG}</button>
      </div>
      <form id="profileForm">
        <div class="field">
          <label for="profileInputName">Nama</label>
          <input type="text" id="profileInputName" placeholder="Nama lengkap atau panggilan" required>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 0.5rem;">
          <button type="button" class="btn-sm" id="cancelProfileModalBtn">Batal</button>
          <button type="submit" class="btn-sm" style="background: var(--primary); color: #fff; border-color: var(--primary);">Simpan</button>
        </div>
      </form>
    </div>
  </div>
`;

let currentUser = null;
let currentProfile = null;
let isTipe1 = false;
let canEdit = false;
let allTerritories = {};
let latestAuditLogs = [];
let territoriesUnsub = null;
let auditUnsub = null;
let navbarApi = null;

function appUrlFor(pageId) {
  const wide = Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 0) >= 1024;
  const target = wide ? "desktop.html" : "dashboard.html";
  if (!pageId || pageId === "pageHome") return target;
  return `${target}?page=${encodeURIComponent(pageId)}`;
}

function goApp(pageId) {
  window.location.href = appUrlFor(pageId);
}

function ensureModals() {
  if (document.getElementById("notifModal")) return;
  const wrap = document.createElement("div");
  wrap.id = "toolExtrasRoot";
  wrap.innerHTML = MODALS_HTML;
  document.body.appendChild(wrap);

  wrap.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.style.display = "none";
    });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    wrap.querySelectorAll(".modal-backdrop").forEach((el) => {
      if (el.style.display === "flex") el.style.display = "none";
    });
  });
}

function isMyTerritory(t) {
  if (isTipe1) return true;
  return Boolean(currentProfile?.kdl) && (t.kdl || "") === currentProfile.kdl;
}

function getNotifSummaryCounts() {
  const list = Object.values(allTerritories);
  const mineList = list.filter((t) => isMyTerritory(t));
  return {
    dueCount: mineList.filter((t) => isAuditDue(t)).length,
    warnCount: mineList.filter((t) => isAuditWarning(t)).length,
    anomalyCount: list.filter((t) => isIncompleteTerritoryData(t) && canReceiveAnomalyNotifForTerritory(currentProfile, t)).length
  };
}

function renderNotifications() {
  const list = Object.values(allTerritories);
  const mineList = list.filter((t) => isMyTerritory(t));
  const dueCards = mineList.filter((t) => isAuditDue(t)).sort(sortByTerritoryNumber);
  const warnCards = mineList.filter((t) => isAuditWarning(t)).sort(sortByTerritoryNumber);
  const anomalyCards = list
    .filter((t) => isIncompleteTerritoryData(t) && canReceiveAnomalyNotifForTerritory(currentProfile, t))
    .sort(sortByTerritoryNumber);
  const unassignedCount = isTipe1 ? list.filter((t) => !t.kdl).length : 0;

  if (list.length > 0) {
    maybeNotifyDueToday({
      dueCount: dueCards.length,
      warnCount: warnCards.length,
      anomalyCount: anomalyCards.length
    });
  }

  const totalNotif = anomalyCards.length + dueCards.length + warnCards.length + (unassignedCount > 0 ? 1 : 0);
  const badgeEl = document.getElementById("notifBadgeCount");
  if (badgeEl) {
    if (totalNotif > 0) {
      badgeEl.textContent = totalNotif > 99 ? "99+" : totalNotif;
      badgeEl.style.display = "flex";
    } else {
      badgeEl.style.display = "none";
    }
  }

  const container = document.getElementById("notifListContainer");
  const subtitleEl = document.getElementById("notifSubtitle");
  const viewAllBtn = document.getElementById("notifViewAllDueBtn");
  if (!container) return;

  if (totalNotif === 0) {
    if (subtitleEl) subtitleEl.textContent = "Semua kartu terpantau aman";
    if (viewAllBtn) viewAllBtn.style.display = "none";
    container.innerHTML = `<div style="padding: 1.5rem 1rem; text-align: center; color: var(--muted); font-size: 0.82rem;">Belum ada notifikasi penting saat ini.</div>`;
    return;
  }

  if (subtitleEl) subtitleEl.textContent = `${totalNotif} pemberitahuan perlu ditindaklanjuti`;
  if (viewAllBtn) viewAllBtn.style.display = (dueCards.length + warnCards.length) > 0 ? "block" : "none";

  let html = "";
  html += anomalyCards.map((t) => `
    <div class="list-item is-due" data-tid="${escapeHtml(t.id)}" style="border: 1px solid rgba(239, 68, 68, 0.35); border-radius: 12px; background: rgba(239, 68, 68, 0.06);">
      <div class="item-left">
        <span class="item-num">#${escapeHtml(t.nomor)}</span>
        <div class="item-info">
          <div class="item-title">${escapeHtml(cleanTerritoryName(t))}</div>
          <div class="item-sub">${escapeHtml(describeTerritoryAnomaly(t))}</div>
        </div>
      </div>
      <span class="badge b-due">Data Kurang</span>
    </div>
  `).join("");

  if (unassignedCount > 0) {
    html += `
      <div class="list-item" data-notif-action="unassigned" style="border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 12px; background: rgba(245, 158, 11, 0.08);">
        <div class="item-info">
          <div class="item-title" style="color: var(--warning);">Peta Belum Masuk KDL</div>
          <div class="item-sub">Ada ${unassignedCount} peta belum diatur wilayah KDL-nya. Ketuk untuk cek.</div>
        </div>
        <span class="badge b-warn">Info</span>
      </div>
    `;
  }

  html += dueCards.map((t) => `
    <div class="list-item is-due" data-tid="${escapeHtml(t.id)}" style="border: 1px solid var(--border); border-radius: 12px;">
      <div class="item-left">
        <span class="item-num">#${escapeHtml(t.nomor)}</span>
        <div class="item-info">
          <div class="item-title">${escapeHtml(cleanTerritoryName(t))}</div>
          <div class="item-sub">${escapeHtml(t.pemegang)} • Jatuh tempo ${escapeHtml(formatDateDDMMYYYY(t.jatuh_tempo_audit))}</div>
        </div>
      </div>
      <span class="badge b-due">Audit</span>
    </div>
  `).join("");

  html += warnCards.map((t) => `
    <div class="list-item is-warn" data-tid="${escapeHtml(t.id)}" style="border: 1px solid var(--border); border-radius: 12px;">
      <div class="item-left">
        <span class="item-num">#${escapeHtml(t.nomor)}</span>
        <div class="item-info">
          <div class="item-title">${escapeHtml(cleanTerritoryName(t))}</div>
          <div class="item-sub">${escapeHtml(t.pemegang)} • Segera jatuh tempo ${escapeHtml(formatDateDDMMYYYY(t.jatuh_tempo_audit))}</div>
        </div>
      </div>
      <span class="badge b-warn">Segera Audit</span>
    </div>
  `).join("");

  container.innerHTML = html;
}

function renderAuditLogs() {
  const listEl = document.getElementById("auditLogList");
  if (!listEl) return;

  if (latestAuditLogs.length === 0) {
    listEl.innerHTML = `<div style="padding: 1.5rem 1rem; text-align: center; color: var(--muted); font-size: 0.82rem;">Belum ada catatan aktivitas terbaru.</div>`;
    return;
  }

  listEl.innerHTML = latestAuditLogs.map((item) => `
    <div class="hist-item">
      <div style="min-width: 0; flex: 1;">
        <strong>${escapeHtml(item.actor_name || "Pengguna")}</strong>
        <span class="role-tag" style="margin-left: 0.25rem;">${escapeHtml(item.action || "Update")}</span>
        <div style="font-size: 0.76rem; color: var(--text); margin-top: 0.16rem;">
          ${item.territory_nomor && item.territory_nomor !== "-" ? `#${escapeHtml(item.territory_nomor)} ` : ""}${escapeHtml(item.territory_nama || "-")}${item.detail ? ` • ${escapeHtml(item.detail)}` : ""}
        </div>
      </div>
      <div style="text-align: right; font-size: 0.7rem; color: var(--muted); flex-shrink: 0;">${escapeHtml(formatIndoTimestamp(item.timestamp))}</div>
    </div>
  `).join("");
}

function listenAuditLogs() {
  if (!canEdit) return;
  if (auditUnsub) {
    auditUnsub();
    auditUnsub = null;
  }
  const q = query(ref(db, "audit_logs"), limitToLast(50));
  auditUnsub = onValue(q, (snap) => {
    latestAuditLogs = Object.values(snap.val() || {})
      .sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
    renderAuditLogs();
  }, () => {
    latestAuditLogs = [];
    renderAuditLogs();
  });
}

function listenTerritories() {
  if (territoriesUnsub) {
    territoriesUnsub();
    territoriesUnsub = null;
  }
  territoriesUnsub = onValue(ref(db, "territories"), (snap) => {
    allTerritories = snap.val() || {};
    renderNotifications();
  }, () => {
    allTerritories = {};
    renderNotifications();
  });
}

function openModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.style.display = "flex";
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (modal) modal.style.display = "none";
}

function bindEvents() {
  // Semua listener didelegasikan ke document karena navbar bisa dirender ulang saat resize.
  document.addEventListener("click", (e) => {
    if (e.target.closest("#openAuditLogBtn")) {
      if (!canEdit) return;
      renderAuditLogs();
      openModal("auditLogModal");
      return;
    }
    if (e.target.closest("#closeAuditLogBtn")) {
      closeModal("auditLogModal");
      return;
    }
    if (e.target.closest("#notifBellBtn")) {
      renderNotifications();
      openModal("notifModal");
      return;
    }
    if (e.target.closest("#closeNotifModalBtn")) {
      closeModal("notifModal");
      return;
    }
    if (e.target.closest("#notifViewAllDueBtn")) {
      closeModal("notifModal");
      window.location.href = `${appUrlFor("pageTerritories")}&filter=due`;
      return;
    }
    if (e.target.closest("#notifListContainer [data-tid], #notifListContainer [data-notif-action]")) {
      closeModal("notifModal");
      goApp("pageTerritories");
      return;
    }
    if (e.target.closest("#openProfileModalBtn")) {
      document.getElementById("profileDropdown")?.classList.remove("open");
      const user = currentUser;
      const profileName = currentProfile?.name || "";
      const input = document.getElementById("profileInputName");
      if (input) input.value = profileName || user?.email?.split("@")[0] || "";
      openModal("profileModal");
      return;
    }
    if (e.target.closest("#closeProfileModalBtn, #cancelProfileModalBtn")) {
      closeModal("profileModal");
      return;
    }
    if (e.target.closest("#switchMobileBtn")) {
      sessionStorage.removeItem("forceMode");
      sessionStorage.setItem("forceMode", "mobile");
      window.location.replace("dashboard.html" + window.location.search);
      return;
    }
  });

  document.getElementById("profileForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("profileInputName");
    const newName = input ? input.value.trim() : "";
    if (!newName) return;
    if (currentProfile) currentProfile.name = newName;
    const submitBtn = e.target.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      if (currentUser?.email) {
        const userKey = emailToKey(String(currentUser.email).toLowerCase());
        await set(ref(db, `users/${userKey}/name`), newName);
      }
      if (navbarApi) {
        if (navbarApi.state?.profile) navbarApi.state.profile.name = newName;
        navbarApi.refresh?.();
      }
      closeModal("profileModal");
      showToast("Nama profil berhasil diperbarui.", "success");
    } catch (err) {
      showToast("Gagal menyimpan nama profil: " + (err?.message || "coba lagi"), "error");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

function applyAuth(detail) {
  const user = detail?.user || null;
  currentUser = user;
  if (!user) {
    currentProfile = null;
    isTipe1 = false;
    canEdit = false;
    allTerritories = {};
    latestAuditLogs = [];
    if (territoriesUnsub) { territoriesUnsub(); territoriesUnsub = null; }
    if (auditUnsub) { auditUnsub(); auditUnsub = null; }
    const auditBtn = document.getElementById("openAuditLogBtn");
    if (auditBtn) auditBtn.style.display = "none";
    renderNotifications();
    return;
  }

  currentProfile = detail.profile || {};
  isTipe1 = Boolean(detail.isTipe1);
  const email = String(user.email || "").toLowerCase();
  const roleDaerah = currentProfile.role_daerah || "";
  canEdit = email === SUPER_ADMIN
    || isTipe1
    || Boolean(currentProfile.kdl && isLeaderRoleKdl(currentProfile.role_kdl))
    || roleDaerah === "hamba_daerah"
    || roleDaerah === "asisten_hamba_daerah";

  const auditBtn = document.getElementById("openAuditLogBtn");
  if (auditBtn) auditBtn.style.display = canEdit ? "inline-flex" : "none";

  if (canEdit) listenAuditLogs();
  listenTerritories();
}

export function initToolExtras({ navbar } = {}) {
  navbarApi = navbar || null;
  ensureModals();
  registerPwa({ installBtnId: "installPwaBtn" });
  initNetworkStatusPill();
  initBrowserNotifSupport(() => getNotifSummaryCounts());
  bindEvents();

  document.addEventListener("terita:navbar-auth", (e) => {
    applyAuth(e.detail || {});
  });
}
