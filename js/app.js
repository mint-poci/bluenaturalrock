import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { ref, onValue, update, push, set, remove, get, query, limitToLast, orderByChild, equalTo } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import {
  SUPER_ADMIN,
  auth,
  db,
  createMemberAuthAccount,
  updateCurrentUserPassword
} from "./firebase-config.js";
import { generateS13Pdf } from "./s13-export.js";
import { initNavbar } from "./navbar.js";
import { createLuarKotaPage } from "./luar-kota-view.js";
import { createKelolaLuarKotaPage } from "./kelola-luar-kota-view.js";
import { createImportMapsPage } from "./import-mymaps.js";
import {
  LUAR_KOTA_LABEL,
  FEATURE_FLAG,
  FEATURE_SETTINGS_PATH,
  EVENTS_PATH,
  LUAR_KOTA_COLORS,
  normalizeEvents,
  pickEventDate
} from "./luar-kota-core.js";
import {
  TIPE1_LABELS,
  TIPE2_LABELS,
  KDL_LIST,
  sendMemberWebhook,
  escapeHtml,
  safeHttpUrl,
  emailToKey,
  getLocalDateStr,
  formatDateDDMMYYYY,
  formatIndoTimestamp,
  getTimeGreeting,
  normalizeMember,
  isLeaderRoleKdl,
  getKdlLeader,
  cleanTerritoryName,
  formatShortKdl,
  getInitials,
  formatMemberHeadline,
  addFourMonths,
  isAuditDue,
  isAuditWarning,
  isAuditAttention,
  isWorkedTerritory,
  getDueStatusInfo,
  sortByTerritoryNumber,
  populateServiceYearSelect,
  debounce,
  withButtonLock,
  collectHolderSuggestions,
  saveSessionState,
  loadSessionState,
  buildActivityEntry,
  computeHomeStats,
  hasKoordinat,
  findMapSearchMatch,
  matchesTerritorySearch,
  filterTerritories,
  buildActiveFilterLabels,
  getFullMapPolygonStyle,
  validateTerritoryHolderAndDate,
  isIncompleteTerritoryData,
  describeTerritoryAnomaly,
  canReceiveAnomalyNotifForTerritory
} from "./core.js";
import {
  showToast,
  showAlert,
  showConfirm,
  hideBootSkeleton,
  initNetworkStatusPill,
  registerPwa,
  initModalDismissals,
  bindMemberAuthTypeControls,
  initUpdatePasswordPrompt,
  showUndoToast,
  attachHolderAutocomplete,
  attachMapLayerToggle,
  initBrowserNotifSupport,
  maybeNotifyDueToday,
  initFirstTimeTour,
  syncPolygonNumLabels,
  bindDelegatedLists,
  setPrintStatusPill,
  renderListPrintChip,
  buildTerritoryListSubText,
  syncFullMapLegend,
  createProgressLineController
} from "./ui.js";
import {
  getCachedKoordinat,
  loadKoordinat,
  loadSemuaKoordinat,
  koordinatTertunda,
  clearFailedKoordinat
} from "./territory-coords.js";

let currentUser = null;
let currentProfile = { name: "Eden", role_daerah: "hamba_daerah", kdl: "", role_kdl: "" };
let hasTipe1Access = false;
let hasBulkAccess = false;
let canEditTerritory = false;
function canEditThisTerritory(t) {
  return Boolean(canEditTerritory || (t && t.daerah_kelompok));
}
let allTerritories = {};
let allMembers = {};
let luarKotaPage = null;
let kelolaLuarKotaPage = null;
let importMapsPage = null;

// State Filter Daftar Peta
let activeKdlFilter = "ALL";
let printQuickFilter = "";
let tagQuickFilter = "";
let kategoriQuickFilter = "";
let statusQuickFilter = "";
let extraQuickFilter = "";
let sortQuickMode = "num_asc";
let fullMapColorMode = localStorage.getItem("terita_fm_color_mode") === "print" ? "print" : "status";
let currentMobilePage = "pageHome";
let uiReadyToPersist = false;
let auditLogUnsub = null;

let selectedId = null;
let editHistoryMode = false;
let editingMemberEmail = null;
let selectedBulkIds = new Set();

// Peta Detail & Peta Sebaran Opsional
let map = null;
let currentPolygon = null;
let overviewMap = null;
let overviewLayers = {};
let overviewLabelGroup = null;
let overviewRendered = false;
let fmSelectedId = null;

// Luar Kota di Peta Sebaran (toggle tidak disimpan — selalu mulai mati)
let luarKotaEnabled = false;
let luarKotaFeatureActive = false;
let luarKotaRecords = [];
let luarKotaLayers = [];
let luarKotaUnsub = null;
let luarKotaFlagsUnsub = null;

const navbar = initNavbar({
  variant: "mobile",
  mode: "app",
  active: "pageHome",
  onNavigate: (pageId) => window.switchPage?.(pageId)
});

function isDesktopViewport() {
  return window.innerWidth >= 1024;
}

const progressLineCtrl = createProgressLineController({
  getMap: () => map,
  getMapContainer: () => document.getElementById("mapContainer"),
  getTerritory: (tid) => allTerritories[tid],
  getProfile: () => currentProfile,
  onSaveLines: async (tid, nextLines) => {
    if (nextLines === null) await remove(ref(db, `territories/${tid}/progress_lines`));
    else await set(ref(db, `territories/${tid}/progress_lines`), nextLines);
  },
  onRecordActivity: (action, territory, detail) => recordActivity(action, territory, detail)
});

registerPwa({ installBtnId: "installPwaBtn" });
initNetworkStatusPill();
initModalDismissals(() => {
  if (document.getElementById("detailModal")?.style.display !== "flex") {
    closeModal();
  }
});
document.getElementById("detailModal")?.addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeModal();
});
bindMemberAuthTypeControls();
attachHolderAutocomplete(document.getElementById("fPemegang"), () => {
  ensureMembers();
  return collectHolderSuggestions(allMembers, allTerritories);
});
initBrowserNotifSupport(() => getNotifSummaryCounts());
bindDelegatedLists({
  onEditMember: (email) => window.openEditMemberModal(email),
  onOpenHomeActive: (tid) => window.openDetail(tid),
  onOpenKdlFilter: (kdl, tipe) => window.openFilteredList(kdl, "", tipe),
  onOpenTerritory: (tid) => window.openDetail(tid),
  onDeleteHistory: (histKey, holder) => window.deleteHistoryItem(histKey, holder),
  onToggleBulk: (tid) => window.toggleBulkItem(tid),
  onOpenNotifUnassigned: () => { window.closeNotifModal(); window.openFilteredList("UNASSIGNED"); },
  onOpenNotifTerritory: (tid) => { window.closeNotifModal(); window.switchPage("pageTerritories"); window.openDetail(tid); }
});

// Prefetch koordinat saat kartu peta disentuh/di-hover supaya detail terasa instan
["territoryList", "homeActiveList"].forEach((elId) => {
  const el = document.getElementById(elId);
  if (!el) return;
  const prefetch = (e) => {
    const row = e.target.closest("[data-tid]");
    if (!row) return;
    const t = allTerritories[row.dataset.tid];
    if (t && hasKoordinat(t)) loadKoordinat(row.dataset.tid, t);
  };
  el.addEventListener("pointerdown", prefetch, { passive: true });
  el.addEventListener("mouseover", prefetch, { passive: true });
});

function persistMobileUiState() {
  if (!uiReadyToPersist) return;
  saveSessionState("terita_mob_ui", {
    page: currentMobilePage,
    activeKdlFilter,
    printQuickFilter,
    tagQuickFilter,
    kategoriQuickFilter,
    statusQuickFilter,
    extraQuickFilter,
    sortQuickMode,
    search: document.getElementById("searchInput")?.value || ""
  });
}

function recordActivity(action, territory, detail = "") {
  if (!currentUser || !territory) return Promise.resolve();
  const entry = buildActivityEntry({
    actorName: currentProfile?.name || currentUser.email?.split("@")[0] || "Pengguna",
    actorEmail: currentUser.email || "",
    action,
    territory,
    detail
  });
  return push(ref(db, "audit_logs"), entry).catch(() => {});
}

// === AUTH & INISIALISASI ===
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "index.html";
    return;
  }
  currentUser = user;
  const userEmail = user.email.toLowerCase();
  const userKey = emailToKey(userEmail);

  const snap = await get(ref(db, `users/${userKey}`));
  if (!snap.exists()) {
    if (userEmail === SUPER_ADMIN) {
      currentProfile = { email: userEmail, name: "Eden", role_daerah: "hamba_daerah", kdl: "", role_kdl: "" };
      await set(ref(db, `users/${userKey}`), currentProfile);
    } else {
      hideBootSkeleton();
      await showAlert(`Maaf, email Anda (${user.email}) belum terdaftar. Hubungi Hamba Daerah.`, "Akses Ditolak");
      await signOut(auth);
      window.location.href = "index.html";
      return;
    }
  } else {
    currentProfile = normalizeMember(snap.val());
  }

  hasTipe1Access = (userEmail === SUPER_ADMIN || Boolean(TIPE1_LABELS[currentProfile.role_daerah]));
  hasBulkAccess = (
    userEmail === SUPER_ADMIN ||
    currentProfile.role_daerah === "hamba_daerah" ||
    currentProfile.role_daerah === "asisten_hamba_daerah"
  );
  const hasKdlEditRole = Boolean(currentProfile.kdl && isLeaderRoleKdl(currentProfile.role_kdl));
  canEditTerritory = hasTipe1Access || hasKdlEditRole;

  if (!hasTipe1Access && !currentProfile.kdl) {
    hideBootSkeleton();
    await showAlert("Akun Anda belum ditempatkan di KDL mana pun. Hubungi Hamba Daerah.", "Belum Ditempatkan");
    await signOut(auth);
    window.location.href = "index.html";
    return;
  }

  document.body.style.display = "flex";
  hideBootSkeleton();
  document.getElementById("greetingTime").textContent = getTimeGreeting();
  document.getElementById("greetingName").textContent = currentProfile.name || user.email.split("@")[0];
  loadProfileUI();

  const roleParts = [];
  if (TIPE1_LABELS[currentProfile.role_daerah]) roleParts.push(TIPE1_LABELS[currentProfile.role_daerah]);
  if (currentProfile.kdl && TIPE2_LABELS[currentProfile.role_kdl]) roleParts.push(TIPE2_LABELS[currentProfile.role_kdl]);

  const rolesEl = document.getElementById("greetingRolesText");
  if (roleParts.length > 0) {
    rolesEl.textContent = roleParts.join(" | ");
    rolesEl.style.display = "block";
  } else {
    rolesEl.style.display = "none";
  }

  document.getElementById("greetingKdlText").textContent = currentProfile.kdl || "Semua KDL";

  if (hasTipe1Access) {
    const s13Grid = document.getElementById("s13CardGrid");
    if (s13Grid) s13Grid.style.display = "grid";

    const s13Card = document.getElementById("s13FeatureCard");
    if (s13Card) s13Card.style.display = "flex";

    const toolCard = document.getElementById("toolFeatureCard");
    if (toolCard) toolCard.style.display = "flex";

    listenS13Logs();
    initLuarKotaFeature();
  } else {
    const filterKdlSec = document.getElementById("filterKdlSection");
    if (filterKdlSec) filterKdlSec.style.display = "none";
    const fullMapKdlSel = document.getElementById("fullMapKdlSelect");
    if (fullMapKdlSel && currentProfile.kdl) {
      fullMapKdlSel.value = currentProfile.kdl;
      fullMapKdlSel.disabled = true;
    }
  }

  if (canEditTerritory) {
    const auditBtn = document.getElementById("openAuditLogBtn");
    if (auditBtn) auditBtn.style.display = "inline-flex";
    listenAuditLogs();
  }

  const savedUi = loadSessionState("terita_mob_ui", null);
  if (savedUi) {
    if (hasTipe1Access && savedUi.activeKdlFilter) activeKdlFilter = savedUi.activeKdlFilter;
    if (typeof savedUi.printQuickFilter === "string") printQuickFilter = savedUi.printQuickFilter;
    if (typeof savedUi.tagQuickFilter === "string") tagQuickFilter = savedUi.tagQuickFilter;
    if (typeof savedUi.kategoriQuickFilter === "string") kategoriQuickFilter = savedUi.kategoriQuickFilter;
    if (typeof savedUi.statusQuickFilter === "string") statusQuickFilter = savedUi.statusQuickFilter;
    if (typeof savedUi.extraQuickFilter === "string") extraQuickFilter = savedUi.extraQuickFilter;
    if (typeof savedUi.sortQuickMode === "string") sortQuickMode = savedUi.sortQuickMode;
    const searchEl = document.getElementById("searchInput");
    if (searchEl && typeof savedUi.search === "string") searchEl.value = savedUi.search;
  }

  listenTerritories();
  initUpdatePasswordPrompt({
    currentProfile,
    currentUser: user,
    db,
    ref,
    update,
    updateCurrentUserPassword,
    emailToKey
  });

  if (currentProfile?.must_change_password !== true) {
    initFirstTimeTour(userKey, false);
  }

  const urlParams = new URLSearchParams(window.location.search);
  const pageParam = urlParams.get("page");
  const allowedBootPages = ["pageHome", "pageTerritories", "pageFullMap", "pageMembers", "pageBulk"];
  if (document.getElementById("pageKpw")) allowedBootPages.push("pageKpw");
  if (document.getElementById("pageLuarKota") && hasTipe1Access) allowedBootPages.push("pageLuarKota");
  if (document.getElementById("pageKelolaLuarKota") && hasBulkAccess) allowedBootPages.push("pageKelolaLuarKota");
  if (document.getElementById("pageImportMaps") && hasTipe1Access) allowedBootPages.push("pageImportMaps");
  uiReadyToPersist = true;
  if (urlParams.get("filter") === "due") {
    openFilteredList("ATTENTION");
  } else if (pageParam && allowedBootPages.includes(pageParam)) {
    switchPage(pageParam);
    try { history.replaceState({}, "", window.location.pathname); } catch (err) { /* abaikan */ }
  } else if (savedUi?.page && savedUi.page !== "pageHome" && document.getElementById(savedUi.page)) {
    switchPage(savedUi.page);
  } else {
    persistMobileUiState();
  }
});

function isMyTerritory(t) {
  if (hasTipe1Access) return true;
  return Boolean(currentProfile.kdl) && (t.kdl || "") === currentProfile.kdl;
}

// === KELOLA ANGGOTA ===
let membersUnsub = null;
function ensureMembers() {
  if (membersUnsub) return;
  membersUnsub = onValue(ref(db, "users"), (snap) => {
    allMembers = snap.val() || {};
    renderMembers();
    refreshNewMemberRoleOptions();
  });
}

function renderMembers() {
  const listEl = document.getElementById("memberList");
  if (!listEl) return;

  const membersArr = Object.values(allMembers)
    .map(normalizeMember)
    .sort((a, b) => {
      const nameA = (a.name || a.email.split("@")[0]).trim();
      const nameB = (b.name || b.email.split("@")[0]).trim();
      return nameA.localeCompare(nameB, "id", { sensitivity: "base" });
    });

  listEl.innerHTML = membersArr.map(m => {
    const displayName = m.name || m.email.split("@")[0];
    const headline = formatMemberHeadline(m);

    return `
      <div class="member-row" data-edit-email="${escapeHtml(m.email)}">
        <div class="member-avatar">${escapeHtml(getInitials(displayName))}</div>
        <div class="member-info">
          <div class="member-name-row">
            <span class="member-name">${escapeHtml(displayName)}</span>
          </div>
          <div class="member-headline">${escapeHtml(headline)}</div>
          <div class="member-email">${escapeHtml(m.email)}</div>
        </div>
        <svg class="ico ico-sm" style="color: var(--muted);" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
      </div>
    `;
  }).join("");
}

function syncRoleKdlOptions(kdlSelectEl, roleKdlSelectEl, excludeEmail = "") {
  const chosenKdl = kdlSelectEl.value;
  roleKdlSelectEl.disabled = !chosenKdl;
  if (!chosenKdl) {
    roleKdlSelectEl.value = "";
    return;
  }

  const leader = getKdlLeader(allMembers, chosenKdl, excludeEmail);
  const optPengawas = roleKdlSelectEl.querySelector('option[value="pengawas_kelompok"]');
  const optHamba = roleKdlSelectEl.querySelector('option[value="hamba_kelompok"]');

  if (leader) {
    const info = ` (Sudah diisi ${leader.name || leader.email})`;
    optPengawas.disabled = true;
    optPengawas.textContent = `Pengawas Kelompok${info}`;
    optHamba.disabled = true;
    optHamba.textContent = `Hamba Kelompok${info}`;
    if (isLeaderRoleKdl(roleKdlSelectEl.value)) roleKdlSelectEl.value = "";
  } else {
    optPengawas.disabled = false;
    optPengawas.textContent = "Pengawas Kelompok";
    optHamba.disabled = false;
    optHamba.textContent = "Hamba Kelompok";
  }
}

function refreshNewMemberRoleOptions() {
  const kdlSel = document.getElementById("newMemberKdl");
  const roleKdlSel = document.getElementById("newMemberRoleKdl");
  if (kdlSel && roleKdlSel) syncRoleKdlOptions(kdlSel, roleKdlSel, "");
}

document.getElementById("newMemberKdl")?.addEventListener("change", refreshNewMemberRoleOptions);

document.getElementById("openAddMemberBtn")?.addEventListener("click", () => {
  document.getElementById("newMemberEmail").value = "";
  document.getElementById("newMemberName").value = "";
  document.getElementById("newMemberRoleDaerah").value = "";
  document.getElementById("newMemberKdl").value = "";
  document.getElementById("newMemberRoleKdl").value = "";
  refreshNewMemberRoleOptions();
  document.getElementById("addMemberModal").style.display = "flex";
});

document.getElementById("closeAddMemberBtn")?.addEventListener("click", () => {
  document.getElementById("addMemberModal").style.display = "none";
});

document.getElementById("addMemberBtn")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const email = document.getElementById("newMemberEmail").value.trim().toLowerCase();
  const name = document.getElementById("newMemberName").value.trim();
  const authType = document.getElementById("newMemberAuthType")?.value || "google";
  const tempPassword = document.getElementById("newMemberPassword")?.value || "";
  const roleDaerah = document.getElementById("newMemberRoleDaerah").value;
  const kdl = document.getElementById("newMemberKdl").value;
  const roleKdl = kdl ? document.getElementById("newMemberRoleKdl").value : "";

  if (!email) return showToast("Masukkan alamat email anggota.", "warning");
  if (authType === "password" && tempPassword.length < 6) {
    return showToast("Password sementara minimal 6 karakter.", "warning");
  }
  if (!roleDaerah && !kdl) return showToast("Pilih minimal Peran Daerah atau Penempatan KDL.", "warning");
  if (kdl && isLeaderRoleKdl(roleKdl)) {
    const conflict = getKdlLeader(allMembers, kdl, email);
    if (conflict) return showAlert(`${kdl} sudah memiliki ${TIPE2_LABELS[conflict.role_kdl]} (${conflict.name || conflict.email}).`, "Posisi Sudah Terisi");
  }

  const finalName = name || email.split("@")[0];
  const newMemberData = {
    email,
    name: finalName,
    role_daerah: roleDaerah,
    kdl,
    role_kdl: roleKdl,
    auth_type: authType,
    must_change_password: authType === "password"
  };

  await withButtonLock(btn, async () => {
    let authInfo = { created: false, alreadyExists: false };
    if (authType === "password") {
      try {
        authInfo = await createMemberAuthAccount(email, tempPassword);
      } catch (err) {
        await showAlert(`Gagal membuat akun login Firebase (${err?.code || err?.message || "error"}).`, "Gagal Mendaftarkan Akun");
        return;
      }
    }

    await set(ref(db, `users/${emailToKey(email)}`), newMemberData);
    document.getElementById("addMemberModal").style.display = "none";

    if (authInfo.alreadyExists) {
      showToast(`Anggota ${finalName} disimpan (email sudah terdaftar di Firebase Auth).`, "info");
    } else {
      showToast(`Anggota ${finalName} berhasil ditambahkan.`, "success");
    }

    sendMemberWebhook(currentUser || auth?.currentUser, {
      action: "welcome_member",
      email,
      name: finalName,
      role_summary: formatMemberHeadline(normalizeMember(newMemberData)),
      auth_type: authType,
      temp_password: authType === "password" ? tempPassword : ""
    });
  });
});

window.openEditMemberModal = function (email) {
  if (!hasTipe1Access) return;
  const key = emailToKey(email);
  const raw = allMembers[key];
  if (!raw) return;

  const m = normalizeMember(raw);
  editingMemberEmail = m.email;
  const isSuper = m.email.toLowerCase() === SUPER_ADMIN;

  document.getElementById("editMemberEmailSub").textContent = m.email;
  document.getElementById("editMemberName").value = m.name || "";

  const roleDaerahField = document.getElementById("editRoleDaerahField");
  const roleDaerahSel = document.getElementById("editMemberRoleDaerah");
  roleDaerahSel.value = m.role_daerah || "";
  roleDaerahSel.disabled = isSuper;
  roleDaerahField.style.opacity = isSuper ? "0.65" : "1";

  const kdlSel = document.getElementById("editMemberKdl");
  const roleKdlSel = document.getElementById("editMemberRoleKdl");
  kdlSel.value = m.kdl || "";
  roleKdlSel.value = m.role_kdl || "";
  syncRoleKdlOptions(kdlSel, roleKdlSel, m.email);

  document.getElementById("deleteEditMemberBtn").style.display = isSuper ? "none" : "block";
  document.getElementById("editMemberModal").style.display = "flex";
};

document.getElementById("editMemberKdl")?.addEventListener("change", () => {
  syncRoleKdlOptions(document.getElementById("editMemberKdl"), document.getElementById("editMemberRoleKdl"), editingMemberEmail || "");
});

document.getElementById("closeEditMemberBtn")?.addEventListener("click", () => {
  document.getElementById("editMemberModal").style.display = "none";
  editingMemberEmail = null;
});

document.getElementById("saveEditMemberBtn")?.addEventListener("click", async (e) => {
  if (!hasTipe1Access || !editingMemberEmail) return;
  const btn = e.currentTarget;
  const isSuper = editingMemberEmail.toLowerCase() === SUPER_ADMIN;
  const name = document.getElementById("editMemberName").value.trim() || editingMemberEmail.split("@")[0];
  const roleDaerah = isSuper ? "hamba_daerah" : document.getElementById("editMemberRoleDaerah").value;
  const kdl = document.getElementById("editMemberKdl").value;
  const roleKdl = kdl ? document.getElementById("editMemberRoleKdl").value : "";

  if (!roleDaerah && !kdl) return showToast("Pilih minimal Peran Daerah atau Penempatan KDL.", "warning");
  if (kdl && isLeaderRoleKdl(roleKdl)) {
    const conflict = getKdlLeader(allMembers, kdl, editingMemberEmail);
    if (conflict) return showAlert(`${kdl} sudah memiliki ${TIPE2_LABELS[conflict.role_kdl]} (${conflict.name || conflict.email}).`, "Posisi Sudah Terisi");
  }

  await withButtonLock(btn, async () => {
    await update(ref(db, `users/${emailToKey(editingMemberEmail)}`), {
      name, role_daerah: roleDaerah, kdl, role_kdl: roleKdl, role: null
    });
    document.getElementById("editMemberModal").style.display = "none";
    editingMemberEmail = null;
    showToast("Data anggota diperbarui.", "success");
  });
});

document.getElementById("deleteEditMemberBtn")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (!hasTipe1Access || !editingMemberEmail || editingMemberEmail.toLowerCase() === SUPER_ADMIN) return;
  const targetEmail = editingMemberEmail;
  const ok = await showConfirm(`Hapus akses untuk ${targetEmail}?`, {
    title: "Hapus Anggota",
    confirmText: "Hapus Akses"
  });
  if (!ok) return;

  await withButtonLock(btn, async () => {
    await remove(ref(db, `users/${emailToKey(targetEmail)}`));
    sendMemberWebhook(currentUser || auth?.currentUser, {
      action: "delete_member",
      email: targetEmail
    });
    document.getElementById("editMemberModal").style.display = "none";
    editingMemberEmail = null;
    showToast("Akses anggota dihapus.", "info");
  }, "Menghapus...");
});

// === PETA DAERAH & BERANDA ===
function listenTerritories() {
  // Non-Tipe 1 hanya butuh peta di KDL-nya sendiri
  const source = (hasTipe1Access || !currentProfile?.kdl)
    ? ref(db, "territories")
    : query(ref(db, "territories"), orderByChild("kdl"), equalTo(currentProfile.kdl));
  onValue(source, (snap) => {
    allTerritories = snap.val() || {};
    populateServiceYearSelect(document.getElementById("s13YearSelect"), allTerritories);
    renderHomeOverview();
    renderNotifications();
    renderList();
    if (hasBulkAccess) renderBulkList();
    if (document.getElementById("pageFullMap")?.style.display === "block") {
      renderFullOverviewMap(false);
      if (fmSelectedId && document.getElementById("fmPreviewCard")?.style.display === "flex") {
        openFmPreview(fmSelectedId);
      }
    }
    if (selectedId && allTerritories[selectedId] && document.getElementById("detailModal").style.display === "flex") {
      renderHistoryList(allTerritories[selectedId]);
      progressLineCtrl.refreshFromData();
    }
  });
}

function renderHomeBottomWidgets() {
  const list = Object.values(allTerritories || {}).filter(t => isMyTerritory(t));
  const { activeItems, curYear, prevYear, thisYearCount, lastYearCount, allTimeCount, totalCount, pct } = computeHomeStats(list);

  const badgeEl = document.getElementById("homeActiveBadge");
  if (badgeEl) badgeEl.textContent = activeItems.length;

  const tyLbl = document.getElementById("homeStatThisYearLabel");
  const tyVal = document.getElementById("homeStatThisYearVal");
  const lyLbl = document.getElementById("homeStatLastYearLabel");
  const lyVal = document.getElementById("homeStatLastYearVal");
  const atVal = document.getElementById("homeStatAllTimeVal");
  if (tyLbl) tyLbl.textContent = `Dikerjakan ${curYear} (Jan–Des)`;
  if (tyVal) tyVal.textContent = `${thisYearCount} peta`;
  if (lyLbl) lyLbl.textContent = `Dikerjakan ${prevYear} (Jan–Des)`;
  if (lyVal) lyVal.textContent = `${lastYearCount} peta`;
  if (atVal) atVal.textContent = `${allTimeCount} peta`;

  const pctEl = document.getElementById("homeCoveragePct");
  const detailEl = document.getElementById("homeCoverageDetail");
  const barEl = document.getElementById("homeCoverageBar");
  if (pctEl) pctEl.textContent = `${pct}%`;
  if (detailEl) detailEl.textContent = `${allTimeCount} / ${totalCount} peta`;
  if (barEl) barEl.style.width = `${pct}%`;

  const container = document.getElementById("homeActiveList");
  if (!container) return;

  if (activeItems.length === 0) {
    container.innerHTML = `<div style="font-size: 0.8rem; color: var(--muted); padding: 0.5rem 0;">Belum ada peta yang sedang dikerjakan saat ini.</div>`;
    return;
  }

  container.innerHTML = activeItems.slice(0, 3).map(t => {
    const title = t.nama || t.kode || t.id || "Peta";
    const kdl = t.kdl || "-";
    const rawHolder = (t.pemegang || "").trim();
    const isKdlHolder = !rawHolder || rawHolder.toLowerCase() === kdl.toLowerCase() || /^kdl\b/i.test(rawHolder);
    const holder = isKdlHolder ? "Daerah Kelompok" : rawHolder;
    const dueTag = t.jatuh_tempo_audit ? ` • Tempo ${formatDateDDMMYYYY(t.jatuh_tempo_audit)}` : "";
    return `
      <div class="home-active-row" data-tid="${escapeHtml(t.id)}">
        <div style="min-width: 0; flex: 1;">
          <div class="home-active-title">${escapeHtml(title)}</div>
          <div class="home-active-sub">${escapeHtml(kdl)} • ${escapeHtml(holder)}${escapeHtml(dueTag)}</div>
        </div>
        <span class="home-active-pill">Aktif</span>
      </div>
    `;
  }).join("");
}

function renderHomeOverview() {
  renderHomeBottomWidgets();
  const list = Object.values(allTerritories);
  const mineList = list.filter(t => isMyTerritory(t));
  const workingCount = mineList.filter(t => isWorkedTerritory(t)).length;
  const availCount = mineList.length - workingCount;
  const dueCount = mineList.filter(t => isAuditDue(t)).length;
  const attentionCount = mineList.filter(t => isAuditAttention(t)).length;

  document.getElementById("ovTotal").textContent = mineList.length;
  document.getElementById("ovWork").textContent = workingCount;
  document.getElementById("ovAvail").textContent = availCount;

  const alertEl = document.getElementById("homeAuditAlert");
  if (attentionCount > 0) {
    alertEl.style.display = "flex";
    document.getElementById("alertDueCount").textContent = attentionCount;
    alertEl.classList.toggle("is-warning", dueCount === 0);
  } else {
    alertEl.style.display = "none";
  }

  const visibleKdls = hasTipe1Access ? KDL_LIST : [currentProfile.kdl];
  document.getElementById("breakdownTitle").textContent = hasTipe1Access ? "Sebaran per KDL" : "Ringkasan Wilayah";

  let html = visibleKdls.map(k => {
    const sub = list.filter(t => t.kdl === k);
    const worked = sub.filter(t => isWorkedTerritory(t)).length;
    const dkCount = sub.filter(t => Boolean(t.daerah_kelompok)).length;
    const pwCount = sub.filter(t => Boolean(t.kunjungan_pw)).length;
    const pct = sub.length > 0 ? Math.round((worked / sub.length) * 100) : 0;

    return `
      <div class="kdl-summary-row" data-kdl="${escapeHtml(k)}">
        <div class="kdl-row-top">
          <div class="kdl-title-inline">
            <strong>${escapeHtml(formatShortKdl(k))}</strong>
            <span class="dk-tag kdl-inline-tag" data-kdl="${escapeHtml(k)}" data-kdl-tag="DK">Kelompok: ${dkCount}</span>
            <span class="pw-tag kdl-inline-tag" data-kdl="${escapeHtml(k)}" data-kdl-tag="PW">KPW: ${pwCount}</span>
          </div>
          <span style="color:var(--muted); font-size:0.78rem; flex-shrink:0;">${worked} / ${sub.length} peta</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%;"></div></div>
      </div>`;
  }).join("");

  if (hasTipe1Access) {
    const unassigned = list.filter(t => !t.kdl).length;
    if (unassigned > 0) {
      html += `
        <div class="kdl-summary-row" data-kdl="UNASSIGNED">
          <div class="kdl-row-top">
            <span style="color:var(--warning); font-weight:600;">Belum Masuk KDL</span>
            <span style="color:var(--muted); font-size:0.78rem;">${unassigned} peta</span>
          </div>
        </div>`;
    }
  }
  document.getElementById("kdlBreakdown").innerHTML = html;
}

function getFilterState(includeSearch = true) {
  return {
    kdl: activeKdlFilter,
    print: printQuickFilter,
    status: statusQuickFilter,
    kategori: kategoriQuickFilter,
    tipe: tagQuickFilter,
    extra: extraQuickFilter,
    sort: sortQuickMode,
    search: includeSearch ? (document.getElementById("searchInput")?.value || "") : ""
  };
}

function updateFilterUI() {
  document.querySelectorAll("#filterKdlGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.kdl === activeKdlFilter);
  });
  document.querySelectorAll("#filterPrintGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.print === printQuickFilter);
  });
  document.querySelectorAll("#filterStatusGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.status === statusQuickFilter);
  });
  document.querySelectorAll("#filterKategoriGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.kategori === kategoriQuickFilter);
  });
  document.querySelectorAll("#filterTipeGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.tipe === tagQuickFilter);
  });
  document.querySelectorAll("#filterExtraGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.extra === extraQuickFilter);
  });
  document.querySelectorAll("#filterSortGroup .fchip").forEach(b => {
    b.classList.toggle("active", b.dataset.sort === sortQuickMode);
  });

  const activeTags = buildActiveFilterLabels(getFilterState(false));
  const triggerBtn = document.getElementById("openFilterModalBtn");
  const countBadge = document.getElementById("filterCountBadge");
  const stripEl = document.getElementById("activeFilterStrip");
  const tagsEl = document.getElementById("activeFilterTags");
  const applyBtn = document.getElementById("applyFilterBtn");

  if (applyBtn) {
    const previewCount = getVisibleTerritories().length;
    applyBtn.textContent = `Terapkan (${previewCount} Peta)`;
  }

  if (activeTags.length > 0) {
    triggerBtn?.classList.add("has-active");
    if (countBadge) {
      countBadge.textContent = activeTags.length;
      countBadge.style.display = "inline-flex";
    }
    if (stripEl && tagsEl) {
      tagsEl.innerHTML = activeTags.map(lbl => `<span class="af-tag">${escapeHtml(lbl)}</span>`).join("");
      stripEl.style.display = "flex";
    }
  } else {
    triggerBtn?.classList.remove("has-active");
    if (countBadge) countBadge.style.display = "none";
    if (stripEl) stripEl.style.display = "none";
  }
}

function getVisibleTerritories() {
  return filterTerritories(allTerritories, getFilterState(true), isMyTerritory);
}

function renderList() {
  persistMobileUiState();
  updateFilterUI();

  const search = (document.getElementById("searchInput")?.value || "").trim();
  const mineTotal = Object.values(allTerritories).filter(t => isMyTerritory(t)).length;
  const filtered = getVisibleTerritories();
  const summaryBar = document.getElementById("listSummaryBar");
  const summaryText = document.getElementById("listSummaryText");
  if (summaryBar && summaryText) {
    if (mineTotal > 0) {
      const printedInFiltered = filtered.filter(t => Boolean(t.sudah_dicetak)).length;
      summaryText.textContent = filtered.length === mineTotal
        ? `${mineTotal} peta • ${printedInFiltered} sudah dicetak`
        : `Menampilkan ${filtered.length} dari ${mineTotal} peta • ${printedInFiltered} dicetak`;
      summaryBar.style.display = "flex";
    } else {
      summaryBar.style.display = "none";
    }
  }

  const container = document.getElementById("territoryList");
  if (!container) return;

  if (filtered.length === 0) {
    container.innerHTML = `<div style="padding: 1.75rem; text-align: center; color: var(--muted); font-size: 0.84rem;">Tidak ada peta ditemukan.</div>`;
    return;
  }

  container.innerHTML = filtered.map(t => {
    const due = isAuditDue(t);
    const warn = isAuditWarning(t);
    const isWorking = Boolean(t.pemegang && t.pemegang.trim() !== "");
    const hasHistory = Boolean(t.riwayat && Object.keys(t.riwayat).length > 0);
    const selClass = (t.id === selectedId) ? "is-selected-desktop" : "";

    let badge = `<span class="badge b-avail">Kosong</span>`;
    if (due) badge = `<span class="badge b-due">Audit</span>`;
    else if (warn) badge = `<span class="badge b-warn">Segera Audit</span>`;
    else if (isWorking) badge = `<span class="badge b-work">Aktif</span>`;
    else if (hasHistory) badge = `<span class="badge b-done">Selesai</span>`;

    const subText = buildTerritoryListSubText(t, search);
    const stateClass = due ? "is-due" : (warn ? "is-warn" : "");

    return `
      <div class="list-item ${stateClass} ${selClass}" data-tid="${escapeHtml(t.id)}">
        <div class="item-left">
          <span class="item-num">#${escapeHtml(t.nomor)}</span>
          <div class="item-info">
            <div class="item-title-row">
              <div class="item-title">${escapeHtml(cleanTerritoryName(t))}</div>
              ${t.kunjungan_pw ? `<span class="pw-tag">Kunjungan PW</span>` : ""}
              ${t.daerah_kelompok ? `<span class="dk-tag">Daerah Kelompok</span>` : ""}
            </div>
            <div class="item-sub">${escapeHtml(subText)}</div>
          </div>
        </div>
        ${badge}
      </div>
    `;
  }).join("");
}

// === BULK EDITOR ===
function getBulkFilteredTerritories() {
  const kdlFilter = document.getElementById("bulkFilterKdl")?.value || "ALL";
  const printFilter = document.getElementById("bulkFilterPrint")?.value || "ALL";
  const search = (document.getElementById("bulkSearchInput")?.value || "").trim();

  return Object.values(allTerritories)
    .filter(t => {
      if (kdlFilter === "UNASSIGNED" && t.kdl) return false;
      if (kdlFilter.startsWith("KDL ") && t.kdl !== kdlFilter) return false;
      if (printFilter === "printed" && !t.sudah_dicetak) return false;
      if (printFilter === "unprinted" && t.sudah_dicetak) return false;
      if (search && !matchesTerritorySearch(t, search).matched) return false;
      return true;
    })
    .sort(sortByTerritoryNumber);
}

function updateBulkSelectionUI() {
  const count = selectedBulkIds.size;
  const countEl = document.getElementById("selectedCount");
  const badgeEl = document.getElementById("bulkSelectedBadge");
  const barEl = document.getElementById("bulkActionBar");

  if (countEl) countEl.textContent = count;
  if (badgeEl) badgeEl.textContent = `${count} dipilih`;

  const isBulkPageActive = document.getElementById("pageBulk")?.style.display === "block";
  if (barEl) barEl.style.display = (isBulkPageActive && count > 0) ? "flex" : "none";
}

function renderBulkList() {
  if (!hasBulkAccess) return;
  const container = document.getElementById("bulkTerritoryList");
  if (!container) return;

  const filtered = getBulkFilteredTerritories();
  if (filtered.length === 0) {
    container.innerHTML = `<div style="padding: 1.75rem; text-align: center; color: var(--muted); font-size: 0.84rem;">Tidak ada peta ditemukan.</div>`;
    return;
  }

  container.innerHTML = filtered.map(t => {
    const checked = selectedBulkIds.has(t.id) ? "checked" : "";
    const kdlLabel = formatShortKdl(t.kdl);
    const katLabel = t.kategori || "Umum";
    const idAttr = escapeHtml(t.id);

    return `
      <div class="list-item" data-bulk-id="${idAttr}">
        <input type="checkbox" class="bulk-check" style="display: block;" ${checked}>
        <div class="item-left">
          <span class="item-num">#${escapeHtml(t.nomor)}</span>
          <div class="item-info">
            <div class="item-title-row">
              <div class="item-title">${escapeHtml(cleanTerritoryName(t))}</div>
              ${t.kunjungan_pw ? `<span class="pw-tag">KPW</span>` : ""}
              ${t.daerah_kelompok ? `<span class="dk-tag">Kelompok</span>` : ""}
            </div>
            <div class="item-sub">${escapeHtml(kdlLabel)} • ${escapeHtml(katLabel)}${t.pemegang ? ` • ${escapeHtml(t.pemegang)}` : ""}</div>
          </div>
        </div>
        ${renderListPrintChip(t.sudah_dicetak)}
      </div>
    `;
  }).join("");

  updateBulkSelectionUI();
}

window.toggleBulkItem = function (id) {
  if (!hasBulkAccess) return;
  const nextChecked = !selectedBulkIds.has(id);
  if (nextChecked) selectedBulkIds.add(id);
  else selectedBulkIds.delete(id);

  const row = document.querySelector(`[data-bulk-id="${CSS.escape(id)}"]`);
  const checkbox = row?.querySelector("input.bulk-check");
  if (checkbox) checkbox.checked = nextChecked;
  updateBulkSelectionUI();
};

document.getElementById("selectRangeBtn")?.addEventListener("click", () => {
  if (!hasBulkAccess) return;
  const raw = document.getElementById("bulkRangeInput").value.trim();
  if (!raw) return;

  const targetNums = new Set();
  raw.split(",").forEach(part => {
    const clean = part.trim();
    if (clean.includes("-")) {
      const [startStr, endStr] = clean.split("-");
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (!isNaN(start) && !isNaN(end) && start <= end) {
        for (let i = start; i <= end; i++) targetNums.add(i);
      }
    } else {
      const single = parseInt(clean, 10);
      if (!isNaN(single)) targetNums.add(single);
    }
  });

  Object.values(allTerritories).forEach(t => {
    const num = parseInt(t.nomor, 10);
    if (!isNaN(num) && targetNums.has(num)) {
      selectedBulkIds.add(t.id);
    }
  });

  renderBulkList();
});

document.getElementById("bulkSelectAllBtn")?.addEventListener("click", () => {
  if (!hasBulkAccess) return;
  getBulkFilteredTerritories().forEach(t => selectedBulkIds.add(t.id));
  renderBulkList();
});

document.getElementById("bulkClearAllBtn")?.addEventListener("click", () => {
  selectedBulkIds.clear();
  document.getElementById("bulkRangeInput").value = "";
  renderBulkList();
});

document.getElementById("bulkFilterKdl")?.addEventListener("change", renderBulkList);
document.getElementById("bulkFilterPrint")?.addEventListener("change", renderBulkList);
document.getElementById("bulkSearchInput")?.addEventListener("input", debounce(renderBulkList, 150));

document.getElementById("applyBulkBtn")?.addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  if (!hasBulkAccess || selectedBulkIds.size === 0) return;
  const rawAction = document.getElementById("bulkTargetAction").value;
  const [actionType, actionVal] = rawAction.split(":");

  if (actionType === "reset") {
    const ok = await showConfirm(`Reset ${selectedBulkIds.size} peta terpilih menjadi Kosong / Tersedia?`, {
      title: "Reset Massal",
      confirmText: "Reset Peta"
    });
    if (!ok) return;
  }

  const count = selectedBulkIds.size;
  const resetSnapshots = {};
  if (actionType === "reset") {
    selectedBulkIds.forEach(id => {
      const t = allTerritories[id];
      if (!t) return;
      resetSnapshots[id] = {
        pemegang: t.pemegang || "",
        status: t.status || "Tersedia",
        tanggal_mulai: t.tanggal_mulai || "",
        jatuh_tempo_audit: t.jatuh_tempo_audit || "",
        audit_notified_at: t.audit_notified_at || "",
        audit_warned_at: t.audit_warned_at || "",
        catatan: t.catatan || ""
      };
    });
  }

  await withButtonLock(btn, async () => {
    const updates = {};
    selectedBulkIds.forEach(id => {
      if (actionType === "kdl") updates[`territories/${id}/kdl`] = actionVal;
      else if (actionType === "print") updates[`territories/${id}/sudah_dicetak`] = (actionVal === "true");
      else if (actionType === "pw") updates[`territories/${id}/kunjungan_pw`] = (actionVal === "true");
      else if (actionType === "dk") updates[`territories/${id}/daerah_kelompok`] = (actionVal === "true");
      else if (actionType === "cat") updates[`territories/${id}/kategori`] = actionVal;
      else if (actionType === "reset") {
        updates[`territories/${id}/pemegang`] = "";
        updates[`territories/${id}/status`] = "Tersedia";
        updates[`territories/${id}/tanggal_mulai`] = "";
        updates[`territories/${id}/jatuh_tempo_audit`] = "";
        updates[`territories/${id}/audit_notified_at`] = "";
        updates[`territories/${id}/audit_warned_at`] = "";
        updates[`territories/${id}/catatan`] = "";
      }
    });

    await update(ref(db), updates);
    const activityDetail = actionType === "print"
      ? (actionVal === "true" ? "Status Cetak: Sudah Dicetak" : "Status Cetak: Belum Dicetak")
      : `${actionType}: ${actionVal || "-"}`;
    recordActivity("Edit Massal", { id: "bulk", nomor: "-", nama: `${count} Peta` }, activityDetail);
    selectedBulkIds.clear();
    renderBulkList();

    if (actionType === "reset" && Object.keys(resetSnapshots).length > 0) {
      showUndoToast(`${count} peta direset menjadi Kosong.`, async () => {
        const undoUpdates = {};
        Object.entries(resetSnapshots).forEach(([tid, fields]) => {
          Object.entries(fields).forEach(([k, v]) => {
            undoUpdates[`territories/${tid}/${k}`] = v;
          });
        });
        await update(ref(db), undoUpdates);
        recordActivity("Batalkan Reset Massal", { id: "bulk", nomor: "-", nama: `${count} Peta` });
        showToast("Reset massal dibatalkan.", "info");
      });
    } else {
      showToast(`${count} peta berhasil diperbarui.`, "success");
    }
  }, "Menerapkan...");
});

// === NAVIGASI HALAMAN ===
function ensureImportMapsPage() {
  if (!importMapsPage && hasTipe1Access && document.getElementById("pageImportMaps")) {
    importMapsPage = createImportMapsPage({ profile: currentProfile, user: currentUser || auth.currentUser });
  }
  return importMapsPage;
}

function ensureKelolaLuarKotaPage() {
  if (!kelolaLuarKotaPage && hasBulkAccess && document.getElementById("pageKelolaLuarKota")) {
    kelolaLuarKotaPage = createKelolaLuarKotaPage({ profile: currentProfile, user: currentUser || auth.currentUser });
  }
  return kelolaLuarKotaPage;
}

function ensureLuarKotaPage() {
  if (!luarKotaPage && hasTipe1Access && document.getElementById("pageLuarKota")) {
    luarKotaPage = createLuarKotaPage({ profile: currentProfile, user: currentUser || auth.currentUser });
  }
  return luarKotaPage;
}

window.switchPage = function (pageId) {
  if (pageId === "pageMembers" && !hasTipe1Access) return;
  if (pageId === "pageKpw" && (!hasTipe1Access || !document.getElementById("pageKpw"))) return;
  if (pageId === "pageLuarKota" && (!hasTipe1Access || !document.getElementById("pageLuarKota"))) return;
  if (pageId === "pageKelolaLuarKota" && (!hasBulkAccess || !document.getElementById("pageKelolaLuarKota"))) return;
  if (pageId === "pageImportMaps" && (!hasTipe1Access || !document.getElementById("pageImportMaps"))) return;
  if (pageId === "pageBulk" && !hasBulkAccess) return;

  currentMobilePage = pageId;
  persistMobileUiState();

  ["pageHome", "pageTerritories", "pageFullMap", "pageMembers", "pageKpw", "pageLuarKota", "pageKelolaLuarKota", "pageImportMaps", "pageBulk"].forEach(p => {
    const el = document.getElementById(p);
    if (!el) return;
    if (p === pageId) {
      el.style.display = (p === "pageTerritories" && isDesktopViewport()) ? "grid" : "block";
    } else {
      el.style.display = "none";
    }
  });

  navbar.setActive(pageId);

  const titles = {
    pageHome: "Terita",
    pageTerritories: "Daftar Peta",
    pageFullMap: "Peta Sebaran",
    pageMembers: "Anggota",
    pageKpw: "Kunjungan Pengawas Wilayah",
    pageLuarKota: LUAR_KOTA_LABEL,
    pageKelolaLuarKota: `Kelola ${LUAR_KOTA_LABEL}`,
    pageImportMaps: "Alat Peta",
    pageBulk: "Bulk Editor"
  };
  document.getElementById("headerTitle").textContent = titles[pageId] || "Terita";

  if (pageId === "pageMembers") ensureMembers();
  if (pageId === "pageFullMap") {
    clearFailedKoordinat();
    if (luarKotaFeatureActive) ensureLuarKotaRecords();
    setTimeout(() => renderFullOverviewMap(!overviewRendered), 80);
  }
  if (pageId === "pageTerritories" && map && selectedId) {
    setTimeout(() => map.invalidateSize(), 80);
  }
  if (pageId === "pageBulk") renderBulkList();
  if (pageId !== "pageLuarKota" && luarKotaPage) luarKotaPage.pause();
  if (pageId === "pageLuarKota") {
    ensureLuarKotaPage();
    luarKotaPage?.refresh();
  }
  if (pageId === "pageKelolaLuarKota") {
    ensureKelolaLuarKotaPage();
    setTimeout(() => kelolaLuarKotaPage?.refresh(), 60);
  }
  if (pageId === "pageImportMaps") {
    ensureImportMapsPage();
    setTimeout(() => importMapsPage?.refresh(), 60);
  }
  updateBulkSelectionUI();
};

window.openFilteredList = function (filterVal, statusFilter = "", tipeFilter = "") {
  activeKdlFilter = "ALL";
  printQuickFilter = "";
  kategoriQuickFilter = "";
  tagQuickFilter = "";
  extraQuickFilter = "";
  statusQuickFilter = statusFilter;

  if (tipeFilter === "UMUM") kategoriQuickFilter = "Umum";
  else if (tipeFilter) tagQuickFilter = tipeFilter;

  if (filterVal === "DUE" || filterVal === "WARN" || filterVal === "ATTENTION") statusQuickFilter = filterVal;
  else if (filterVal === "UMUM") kategoriQuickFilter = "Umum";
  else if (filterVal === "PW" || filterVal === "DK") tagQuickFilter = filterVal;
  else if (filterVal === "UNASSIGNED" || filterVal.startsWith("KDL ")) activeKdlFilter = filterVal;

  switchPage("pageTerritories");
  renderList();
};

window.addEventListener("resize", () => {
  const terrPage = document.getElementById("pageTerritories");
  if (terrPage && terrPage.style.display !== "none") {
    terrPage.style.display = isDesktopViewport() ? "grid" : "block";
    const emptyEl = document.getElementById("desktopEmptyInspector");
    const detailModal = document.getElementById("detailModal");
    if (isDesktopViewport()) {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      if (emptyEl) emptyEl.style.display = (detailModal?.style.display === "flex") ? "none" : "flex";
    } else {
      if (emptyEl) emptyEl.style.display = "none";
    }
    if (map) map.invalidateSize();
  }
});

// Event Listener Modal Filter
document.getElementById("openFilterModalBtn")?.addEventListener("click", () => {
  updateFilterUI();
  document.getElementById("filterModal").style.display = "flex";
});

document.getElementById("closeFilterModalBtn")?.addEventListener("click", () => {
  document.getElementById("filterModal").style.display = "none";
});

document.querySelectorAll("#filterKdlGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    activeKdlFilter = btn.dataset.kdl;
    updateFilterUI();
  });
});

document.querySelectorAll("#filterPrintGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    printQuickFilter = btn.dataset.print;
    updateFilterUI();
  });
});

document.querySelectorAll("#filterStatusGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    statusQuickFilter = btn.dataset.status;
    updateFilterUI();
  });
});

document.querySelectorAll("#filterKategoriGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    kategoriQuickFilter = btn.dataset.kategori;
    updateFilterUI();
  });
});

document.querySelectorAll("#filterTipeGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    tagQuickFilter = btn.dataset.tipe;
    updateFilterUI();
  });
});

document.querySelectorAll("#filterExtraGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    extraQuickFilter = btn.dataset.extra;
    updateFilterUI();
  });
});

document.querySelectorAll("#filterSortGroup .fchip").forEach(btn => {
  btn.addEventListener("click", () => {
    sortQuickMode = btn.dataset.sort || "num_asc";
    updateFilterUI();
  });
});

document.getElementById("applyFilterBtn")?.addEventListener("click", () => {
  document.getElementById("filterModal").style.display = "none";
  renderList();
});

function resetAllFilters() {
  activeKdlFilter = "ALL";
  printQuickFilter = "";
  tagQuickFilter = "";
  kategoriQuickFilter = "";
  statusQuickFilter = "";
  extraQuickFilter = "";
  sortQuickMode = "num_asc";
  renderList();
}

document.getElementById("resetFilterModalBtn")?.addEventListener("click", () => {
  resetAllFilters();
  document.getElementById("filterModal").style.display = "none";
});

document.getElementById("resetFilterQuickBtn")?.addEventListener("click", resetAllFilters);

document.getElementById("membersBackBtn")?.addEventListener("click", () => switchPage("pageHome"));

// === PANEL DETAIL & EDITOR PETA ===
function syncMyMapsButton() {
  const myMapsInput = document.getElementById("fMyMapsUrl");
  const openMyMapsBtn = document.getElementById("openMyMapsBtn");
  const openMyMapsText = document.getElementById("openMyMapsText");
  const titleEl = document.getElementById("mNama");
  if (!myMapsInput || !openMyMapsBtn) return;

  const url = safeHttpUrl(myMapsInput.value);
  if (url) {
    openMyMapsBtn.href = url;
    openMyMapsBtn.style.display = "inline-flex";

    const titleLen = (titleEl?.textContent || "").trim().length;
    const isLongTitle = titleLen > 22;

    if (openMyMapsText) {
      openMyMapsText.style.display = isLongTitle ? "none" : "inline";
    }
    openMyMapsBtn.style.padding = isLongTitle ? "0" : "0 0.75rem";
    openMyMapsBtn.style.width = isLongTitle ? "34px" : "auto";
  } else {
    openMyMapsBtn.href = "#";
    openMyMapsBtn.style.display = "none";
  }
}

document.getElementById("fMyMapsUrl")?.addEventListener("input", syncMyMapsButton);
document.getElementById("fNamaDaerah")?.addEventListener("input", () => {
  const t = allTerritories[selectedId];
  const numPrefix = t?.nomor ? `#${t.nomor} — ` : "";
  const val = document.getElementById("fNamaDaerah").value.trim() || `Daerah ${t?.nomor || ""}`;
  document.getElementById("mNama").textContent = `${numPrefix}${val}`;
  syncMyMapsButton();
});

function closeModal() {
  progressLineCtrl.reset();
  document.getElementById("detailModal").style.display = "none";
  document.documentElement.style.overflow = "";
  document.body.style.overflow = "";
  const emptyEl = document.getElementById("desktopEmptyInspector");
  if (emptyEl && isDesktopViewport()) {
    emptyEl.style.display = "flex";
  }
  selectedId = null;
  renderList();
}

function renderHistoryList(t) {
  const histEl = document.getElementById("historyList");
  const toggleBtn = document.getElementById("toggleEditHistoryBtn");
  const summaryEl = document.getElementById("historySummaryText");
  const chevEl = document.getElementById("historyChevron");
  const drawerEl = document.getElementById("historyDrawer");
  const entries = t.riwayat ? Object.entries(t.riwayat).reverse() : [];

  if (entries.length === 0) {
    if (summaryEl) summaryEl.textContent = "Belum ada riwayat pengerjaan.";
    if (chevEl) chevEl.style.display = "none";
    if (drawerEl) drawerEl.style.display = "none";
    if (toggleBtn) toggleBtn.style.display = "none";
    if (histEl) histEl.innerHTML = "";
    return;
  }

  const [, latest] = entries[0];
  const latestDateLabel = formatDateDDMMYYYY(latest.tanggal_kembali || latest.tanggal_mulai);
  if (summaryEl) {
    summaryEl.textContent = `Riwayat (${entries.length}): Terakhir ${latest.pemegang} (${latestDateLabel})`;
  }
  if (chevEl) chevEl.style.display = "block";

  if (toggleBtn) {
    toggleBtn.style.display = hasTipe1Access ? "inline-flex" : "none";
    toggleBtn.textContent = editHistoryMode ? "Selesai Kelola" : "Kelola Riwayat";
  }

  histEl.innerHTML = entries.map(([histKey, r]) => {
    const safePemegang = escapeHtml(r.pemegang);
    return `
      <div class="hist-item">
        <div style="min-width: 0; flex: 1;">
          <strong>${safePemegang}</strong>
          <div style="color:var(--muted); font-size:0.7rem;">${escapeHtml(r.keterangan || "")}</div>
        </div>
        <div style="text-align:right; font-size:0.7rem; color:var(--muted); flex-shrink: 0;">
          ${escapeHtml(formatDateDDMMYYYY(r.tanggal_mulai))}<br>s/d ${escapeHtml(formatDateDDMMYYYY(r.tanggal_kembali))}
        </div>
        ${editHistoryMode ? `
          <button type="button" class="btn-sm btn-logout js-del-hist" data-hist-key="${escapeHtml(histKey)}" data-hist-holder="${escapeHtml(r.pemegang || "")}" style="padding: 0.2rem 0.45rem; margin-left: 0.35rem; font-size: 0.7rem;">
            Hapus
          </button>
        ` : ""}
      </div>
    `;
  }).join("");
}

document.getElementById("toggleHistoryBarBtn")?.addEventListener("click", () => {
  const drawer = document.getElementById("historyDrawer");
  const chev = document.getElementById("historyChevron");
  const hasItems = Boolean(document.getElementById("historyList")?.innerHTML.trim());
  if (!drawer || !hasItems) return;
  const isOpen = drawer.style.display === "block";
  drawer.style.display = isOpen ? "none" : "block";
  if (chev) chev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
});

document.getElementById("toggleEditHistoryBtn")?.addEventListener("click", () => {
  if (!selectedId || !allTerritories[selectedId]) return;
  editHistoryMode = !editHistoryMode;
  renderHistoryList(allTerritories[selectedId]);
});

window.deleteHistoryItem = async function (histKey, pemegangName) {
  if (!selectedId || !hasTipe1Access) return;
  const ok = await showConfirm(`Hapus permanen catatan riwayat atas nama "${pemegangName}"?`, {
    title: "Hapus Riwayat",
    confirmText: "Hapus"
  });
  if (!ok) return;
  const tSnap = allTerritories[selectedId];
  await remove(ref(db, `territories/${selectedId}/riwayat/${histKey}`));
  recordActivity("Hapus Riwayat", tSnap, pemegangName);
  showToast("Catatan riwayat dihapus.", "info");
};

// Accordion Edit Info & Atribut Peta
document.getElementById("toggleAttrBtn")?.addEventListener("click", () => {
  const body = document.getElementById("attrBody");
  const chev = document.getElementById("attrChevron");
  const isOpen = body.style.display === "block";
  body.style.display = isOpen ? "none" : "block";
  chev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
});

window.openDetail = function (id) {
  selectedId = id;
  editHistoryMode = false;
  progressLineCtrl.setTerritory(id);
  const t = allTerritories[id];
  if (!t) return;

  if (isDesktopViewport()) renderList();

  const kdlBadgeEl = document.getElementById("mKdlBadge");
  if (kdlBadgeEl) kdlBadgeEl.textContent = t.kdl || "Belum Masuk KDL";
  setPrintStatusPill(document.getElementById("mPrintStatusPill"), Boolean(t.sudah_dicetak), {
    clickable: hasBulkAccess
  });

  const numPrefix = t.nomor ? `#${t.nomor} — ` : "";
  document.getElementById("mNama").textContent = `${numPrefix}${cleanTerritoryName(t)}`;

  const viewFullBtn = document.getElementById("viewOnFullMapBtn");
  if (viewFullBtn) {
    viewFullBtn.style.display = hasKoordinat(t) ? "inline-flex" : "none";
  }

  const inpPemegang = document.getElementById("fPemegang");
  const inpTglMulai = document.getElementById("fTglMulai");
  const inpCatatan = document.getElementById("fCatatan");
  const inpCatatanTetap = document.getElementById("fCatatanTetap");
  const inpNamaDaerah = document.getElementById("fNamaDaerah");
  const selKategori = document.getElementById("fKategori");
  const selKdl = document.getElementById("fKdlPeta");
  const inpMyMaps = document.getElementById("fMyMapsUrl");
  const chkPw = document.getElementById("fKunjunganPw");
  const chkDk = document.getElementById("fDaerahKelompok");
  const chkPrint = document.getElementById("fSudahDicetak");
  const chkPrintWrap = document.getElementById("fSudahDicetakWrap");

  inpPemegang.value = t.pemegang || "";
  inpTglMulai.value = t.tanggal_mulai || "";
  inpCatatan.value = t.catatan || "";
  if (inpCatatanTetap) inpCatatanTetap.value = t.catatan_tetap || "";

  if (inpNamaDaerah) inpNamaDaerah.value = t.nama || "";
  if (selKategori) selKategori.value = t.kategori || "Umum";
  if (selKdl) selKdl.value = t.kdl || "";
  if (inpMyMaps) inpMyMaps.value = t.mymaps_url || "";
  if (chkPw) chkPw.checked = Boolean(t.kunjungan_pw);
  if (chkDk) chkDk.checked = Boolean(t.daerah_kelompok);
  if (chkPrint) chkPrint.checked = Boolean(t.sudah_dicetak);
  if (chkPrintWrap) chkPrintWrap.style.display = hasBulkAccess ? "flex" : "none";

  syncMyMapsButton();

  const attrBody = document.getElementById("attrBody");
  const attrChev = document.getElementById("attrChevron");
  if (attrBody) attrBody.style.display = "none";
  if (attrChev) attrChev.style.transform = "rotate(0deg)";

  const histDrawer = document.getElementById("historyDrawer");
  const histChev = document.getElementById("historyChevron");
  const finishBox = document.getElementById("finishConfirmBox");
  if (histDrawer) histDrawer.style.display = "none";
  if (histChev) histChev.style.transform = "rotate(0deg)";
  if (finishBox) finishBox.style.display = "none";

  const canEdit = canEditThisTerritory(t);
  inpPemegang.disabled = !canEdit;
  inpTglMulai.disabled = !canEdit;
  inpCatatan.disabled = !canEdit;
  if (inpCatatanTetap) inpCatatanTetap.disabled = !canEditTerritory;

  const attrPanel = document.getElementById("attrPanel");
  if (attrPanel) attrPanel.style.display = canEditTerritory ? "block" : "none";

  const fKdlField = document.getElementById("fKdlField");
  if (fKdlField) fKdlField.style.display = hasTipe1Access ? "block" : "none";

  const voNotice = document.getElementById("viewOnlyNotice");
  if (voNotice) voNotice.style.display = canEdit ? "none" : "flex";

  const saveBtn = document.getElementById("saveBtn");
  const primaryRow = document.getElementById("primaryActionRow");
  if (saveBtn) saveBtn.style.display = canEdit ? "inline-flex" : "none";
  if (primaryRow) primaryRow.style.gridTemplateColumns = canEdit ? "1fr 1fr" : "1fr";

  const hasHolder = t.pemegang && t.pemegang.trim() !== "";
  const holderActionRow = document.getElementById("holderActionRow");
  if (holderActionRow) {
    holderActionRow.style.display = (canEditTerritory && hasHolder) ? "grid" : "none";
  }

  refreshMobileDuePill();
  renderHistoryList(t);

  const emptyEl = document.getElementById("desktopEmptyInspector");
  if (emptyEl) emptyEl.style.display = "none";

  document.getElementById("detailModal").style.display = "flex";
  if (!isDesktopViewport()) {
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
  }

  setTimeout(() => {
    if (!map) {
      map = L.map("mapContainer", { preferCanvas: true }).setView([-6.89, 109.38], 13);
      attachMapLayerToggle(map, document.getElementById("mapContainer"));
    }
    map.invalidateSize();
    if (currentPolygon) { map.removeLayer(currentPolygon); currentPolygon = null; }
    progressLineCtrl.bindMap(map);
    if (!hasKoordinat(t)) return;
    const reqId = id;
    loadKoordinat(id, t).then((coords) => {
      if (!coords || !coords.length || selectedId !== reqId || !map) return;
      if (currentPolygon) map.removeLayer(currentPolygon);
      currentPolygon = L.polygon(coords, { color: "#2563eb", fillOpacity: 0.25, interactive: false }).addTo(map);
      map.fitBounds(currentPolygon.getBounds(), { padding: [20, 20] });
    });
  }, 150);
};

function refreshMobileDuePill() {
  const pillEl = document.getElementById("fDueInfo");
  if (!pillEl) return;
  const t = selectedId ? allTerritories[selectedId] : null;
  const pemegang = document.getElementById("fPemegang")?.value || "";
  const tglMulai = document.getElementById("fTglMulai")?.value || "";
  const info = getDueStatusInfo(pemegang, tglMulai, t);
  if (!info) {
    pillEl.style.display = "none";
    pillEl.className = "due-info-pill";
    pillEl.innerHTML = "";
    return;
  }
  const clockIco = `<svg class="ico ico-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
  pillEl.className = `due-info-pill is-${info.variant}`;
  pillEl.innerHTML = `${clockIco}<span>${escapeHtml(info.text)}</span>`;
  pillEl.style.display = "flex";
}

document.getElementById("fPemegang")?.addEventListener("input", refreshMobileDuePill);
document.getElementById("fTglMulai")?.addEventListener("input", refreshMobileDuePill);

function buildMobileSavePayload(t) {
  const pemegang = document.getElementById("fPemegang").value.trim();
  const tglMulai = document.getElementById("fTglMulai").value;
  const valCheck = validateTerritoryHolderAndDate(pemegang, tglMulai);
  if (!valCheck.ok) {
    showToast(valCheck.message, "warning", 4000);
    const focusId = valCheck.missingField === "date" ? "fTglMulai" : "fPemegang";
    document.getElementById(focusId)?.focus();
    return null;
  }

  let jatuhTempo = "";
  const isNewCycle = tglMulai !== t.tanggal_mulai || !t.jatuh_tempo_audit;

  if (pemegang && tglMulai) {
    jatuhTempo = isNewCycle ? addFourMonths(tglMulai) : t.jatuh_tempo_audit;
  }

  const payload = {
    pemegang,
    status: pemegang ? "Sedang Dikerjakan" : "Tersedia",
    tanggal_mulai: tglMulai,
    jatuh_tempo_audit: jatuhTempo,
    anomaly_notified_at: "",
    catatan: document.getElementById("fCatatan").value.trim()
  };

  if (canEditTerritory) {
    payload.nama = document.getElementById("fNamaDaerah")?.value.trim() || t.nama || "";
    payload.kategori = document.getElementById("fKategori")?.value || "Umum";
    payload.mymaps_url = safeHttpUrl(document.getElementById("fMyMapsUrl")?.value) || "";
    payload.kunjungan_pw = Boolean(document.getElementById("fKunjunganPw")?.checked);
    payload.daerah_kelompok = Boolean(document.getElementById("fDaerahKelompok")?.checked);
    payload.catatan_tetap = (document.getElementById("fCatatanTetap")?.value || "").trim();
  }

  if (!pemegang || isNewCycle) {
    payload.audit_notified_at = "";
    payload.audit_warned_at = "";
  }

  if (hasTipe1Access) {
    payload.kdl = document.getElementById("fKdlPeta")?.value || "";
  }
  if (hasBulkAccess) {
    payload.sudah_dicetak = Boolean(document.getElementById("fSudahDicetak")?.checked);
  }
  return payload;
}

document.getElementById("fSudahDicetak")?.addEventListener("change", (e) => {
  setPrintStatusPill(document.getElementById("mPrintStatusPill"), e.target.checked, {
    clickable: hasBulkAccess
  });
});

document.getElementById("mPrintStatusPill")?.addEventListener("click", () => {
  if (!hasBulkAccess) return;
  const body = document.getElementById("attrBody");
  const chev = document.getElementById("attrChevron");
  const wrap = document.getElementById("fSudahDicetakWrap");
  if (body && body.style.display !== "block") {
    body.style.display = "block";
    if (chev) chev.style.transform = "rotate(180deg)";
  }
  if (wrap) {
    wrap.scrollIntoView({ behavior: "smooth", block: "center" });
    wrap.classList.remove("attr-check-highlight");
    void wrap.offsetWidth;
    wrap.classList.add("attr-check-highlight");
  }
});

// === SIMPAN & KIRIM WA ===
document.getElementById("saveBtn")?.addEventListener("click", async (e) => {
  if (!selectedId || !canEditThisTerritory(allTerritories[selectedId])) return;
  const tSnap = allTerritories[selectedId];
  const payload = buildMobileSavePayload(tSnap);
  if (!payload) return;

  await withButtonLock(e.currentTarget, async () => {
    await update(ref(db, `territories/${selectedId}`), payload);
    recordActivity("Simpan Peta", tSnap, payload.pemegang ? `Pemegang: ${payload.pemegang}` : "Status Tersedia");
    closeModal();
    showToast("Perubahan berhasil disimpan.", "success");
  });
});

document.getElementById("shareWaBtn")?.addEventListener("click", async () => {
  if (!selectedId) return;
  const t = allTerritories[selectedId];
  if (!t) return;
  const shareCoords = hasKoordinat(t) ? (getCachedKoordinat(selectedId, t) || await loadKoordinat(selectedId, t)) : null;

  let savePromise = null;
  if (canEditThisTerritory(t)) {
    const payload = buildMobileSavePayload(t);
    if (!payload) return;
    const targetId = selectedId;
    savePromise = update(ref(db, `territories/${targetId}`), payload).then(() => {
      recordActivity("Simpan & Kirim WA", t, payload.pemegang ? `Pemegang: ${payload.pemegang}` : "Status Tersedia");
      showToast("Perubahan disimpan & membuka WhatsApp.", "success");
    });
  }

  const namaPeta = cleanTerritoryName(t);
  const pemegangVal = document.getElementById("fPemegang").value.trim();
  const tglMulaiVal = document.getElementById("fTglMulai").value;
  const catatanVal = document.getElementById("fCatatan").value.trim();
  const catatanTetapVal = (document.getElementById("fCatatanTetap")?.value || "").trim();
  const myMapsVal = safeHttpUrl(document.getElementById("fMyMapsUrl")?.value) || safeHttpUrl(t.mymaps_url);

  let mapsLink = "";
  if (myMapsVal) {
    mapsLink = `🗺️ Peta My Maps: ${myMapsVal}`;
  } else if (shareCoords && shareCoords.length > 0) {
    const center = L.polygon(shareCoords).getBounds().getCenter();
    mapsLink = `📍 Lokasi Maps: https://maps.google.com/?q=${center.lat.toFixed(6)},${center.lng.toFixed(6)}`;
  }

  const lines = [
    `*PETA DAERAH — ${namaPeta.toUpperCase()}*`,
    pemegangVal ? `• Pemegang: ${pemegangVal}` : `• Status: Tersedia`,
    tglMulaiVal ? `• Mulai: ${formatDateDDMMYYYY(tglMulaiVal)}` : null,
    catatanVal ? `• Catatan: ${catatanVal}` : null,
    catatanTetapVal ? `• Info Daerah: ${catatanTetapVal}` : null,
    mapsLink
  ].filter(Boolean);

  const waUrl = `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
  window.open(waUrl, "_blank");
  if (savePromise) savePromise.catch(() => showToast("Gagal menyimpan perubahan ke server.", "error"));
});

document.getElementById("auditContinueBtn")?.addEventListener("click", async (e) => {
  if (!selectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fPemegang").value.trim();
  if (!pemegang) return;
  const tSnap = allTerritories[selectedId];
  const today = getLocalDateStr(0);
  const tglMulaiIso = document.getElementById("fTglMulai").value || today;
  const baseDue = tSnap?.jatuh_tempo_audit || addFourMonths(tglMulaiIso);

  await withButtonLock(e.currentTarget, async () => {
    await push(ref(db, `territories/${selectedId}/riwayat`), {
      pemegang,
      tanggal_mulai: tglMulaiIso,
      keterangan: `Audit 4 Bln (${formatDateDDMMYYYY(baseDue)}): Lanjut`,
      tanggal_kembali: baseDue
    });
    await update(ref(db, `territories/${selectedId}`), {
      tanggal_mulai: baseDue,
      jatuh_tempo_audit: addFourMonths(baseDue),
      audit_notified_at: "",
      audit_warned_at: ""
    });
    recordActivity("Perpanjang 4 Bln", tSnap, `Pemegang: ${pemegang}`);
    closeModal();
    showToast("Masa pengerjaan diperpanjang 4 bulan.", "success");
  }, "Memperpanjang...");
});

// Buka konfirmasi tanggal selesai
document.getElementById("finishBtn")?.addEventListener("click", () => {
  if (!selectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fPemegang").value.trim();
  if (!pemegang) return;

  const today = getLocalDateStr(0);
  const inpSelesai = document.getElementById("fTglSelesai");
  inpSelesai.value = today;
  inpSelesai.max = today;

  document.getElementById("holderActionRow").style.display = "none";
  document.getElementById("finishConfirmBox").style.display = "block";
});

document.getElementById("setFinishYesterdayBtn")?.addEventListener("click", () => {
  document.getElementById("fTglSelesai").value = getLocalDateStr(-1);
});

document.getElementById("setFinishTodayBtn")?.addEventListener("click", () => {
  document.getElementById("fTglSelesai").value = getLocalDateStr(0);
});

document.getElementById("cancelFinishBtn")?.addEventListener("click", () => {
  document.getElementById("finishConfirmBox").style.display = "none";
  document.getElementById("holderActionRow").style.display = "grid";
});

document.getElementById("confirmFinishBtn")?.addEventListener("click", async (e) => {
  if (!selectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fPemegang").value.trim();
  if (!pemegang) return;

  const tglSelesai = document.getElementById("fTglSelesai").value || getLocalDateStr(0);
  const targetId = selectedId;
  const tBefore = allTerritories[targetId];
  const snapshotFields = {
    pemegang: tBefore?.pemegang || "",
    status: tBefore?.status || "Tersedia",
    tanggal_mulai: tBefore?.tanggal_mulai || "",
    jatuh_tempo_audit: tBefore?.jatuh_tempo_audit || "",
    audit_notified_at: tBefore?.audit_notified_at || "",
    audit_warned_at: tBefore?.audit_warned_at || "",
    catatan: tBefore?.catatan || ""
  };

  await withButtonLock(e.currentTarget, async () => {
    const pushedRef = await push(ref(db, `territories/${targetId}/riwayat`), {
      pemegang,
      tanggal_mulai: document.getElementById("fTglMulai").value || tglSelesai,
      keterangan: "Selesai & Dikembalikan",
      tanggal_kembali: tglSelesai
    });
    const pushedKey = pushedRef.key;
    await update(ref(db, `territories/${targetId}`), {
      pemegang: "",
      status: "Tersedia",
      tanggal_mulai: "",
      jatuh_tempo_audit: "",
      audit_notified_at: "",
      audit_warned_at: "",
      catatan: ""
    });
    recordActivity("Selesai & Kembali", tBefore, `Selesai oleh ${pemegang}`);
    document.getElementById("finishConfirmBox").style.display = "none";
    closeModal();

    showUndoToast(`Peta #${tBefore?.nomor || ""} dikembalikan.`, async () => {
      await update(ref(db, `territories/${targetId}`), snapshotFields);
      if (pushedKey) await remove(ref(db, `territories/${targetId}/riwayat/${pushedKey}`));
      recordActivity("Batalkan Selesai", tBefore, `Dikembalikan ke ${snapshotFields.pemegang}`);
      showToast("Pengembalian peta dibatalkan.", "info");
    });
  }, "Menyimpan...");
});

// === PETA SEBARAN KESELURUHAN ===
function syncOverviewLabels() {
  syncPolygonNumLabels(overviewMap, overviewLabelGroup, overviewLayers, allTerritories);
}

function getOverviewPolyStyle(t, isSelected) {
  return getFullMapPolygonStyle(t, {
    isSelected,
    colorMode: fullMapColorMode,
    isDark: document.documentElement.getAttribute("data-theme") === "dark"
  });
}

function syncOverviewModeUI() {
  document.querySelectorAll("#fullMapColorModeGroup .fm-mode-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.fmMode === fullMapColorMode);
  });
  syncFullMapLegend(document.getElementById("fullMapLegend"), fullMapColorMode, {
    hasTipe1Access,
    userKdl: currentProfile.kdl,
    showLuarKota: luarKotaFeatureActive && luarKotaEnabled,
    luarKotaLabel: LUAR_KOTA_LABEL
  });
}

function syncOverviewHighlight() {
  Object.entries(overviewLayers).forEach(([id, poly]) => {
    const t = allTerritories[id];
    if (!t) return;
    const isSelected = id === fmSelectedId;
    poly.setStyle(getOverviewPolyStyle(t, isSelected));
    if (isSelected) poly.bringToFront();
  });
}

function closeFmPreview() {
  fmSelectedId = null;
  const card = document.getElementById("fmPreviewCard");
  const stage = document.getElementById("fmStage");
  if (card) card.style.display = "none";
  stage?.classList.remove("has-preview");
  syncOverviewHighlight();
}

function openFmPreview(id) {
  const t = allTerritories[id];
  if (!t) {
    closeFmPreview();
    return;
  }
  fmSelectedId = id;
  syncOverviewHighlight();

  const due = isAuditDue(t);
  const warn = isAuditWarning(t);
  const isWorking = Boolean(t.pemegang && t.pemegang.trim() !== "");
  const hasHistory = Boolean(t.riwayat && Object.keys(t.riwayat).length > 0);

  const badgeEl = document.getElementById("fmPreviewBadge");
  if (badgeEl) {
    let cls = "b-avail";
    let lbl = "Kosong";
    if (due) { cls = "b-due"; lbl = "Audit"; }
    else if (warn) { cls = "b-warn"; lbl = "Segera Audit"; }
    else if (isWorking) { cls = "b-work"; lbl = "Aktif"; }
    else if (hasHistory) { cls = "b-done"; lbl = "Selesai"; }
    badgeEl.className = `badge ${cls}`;
    badgeEl.textContent = lbl;
  }

  const kdlEl = document.getElementById("fmPreviewKdl");
  if (kdlEl) kdlEl.textContent = formatShortKdl(t.kdl) || "Belum KDL";
  setPrintStatusPill(document.getElementById("fmPreviewPrintBadge"), Boolean(t.sudah_dicetak), {
    compact: true
  });

  const titleEl = document.getElementById("fmPreviewTitle");
  const numPrefix = t.nomor ? `#${t.nomor} — ` : "";
  if (titleEl) titleEl.textContent = `${numPrefix}${cleanTerritoryName(t)}`;

  const subEl = document.getElementById("fmPreviewSub");
  if (subEl) {
    if (isWorking) {
      const tempo = t.jatuh_tempo_audit ? ` • Tempo ${formatDateDDMMYYYY(t.jatuh_tempo_audit)}` : "";
      subEl.textContent = `${t.pemegang}${tempo}`;
    } else if (hasHistory) {
      const entries = Object.values(t.riwayat);
      subEl.textContent = `Terakhir: ${entries[entries.length - 1]?.pemegang || "-"}`;
    } else {
      subEl.textContent = `${t.kategori || "Umum"} • Tersedia untuk dikerjakan`;
    }
  }

  const mapsBtn = document.getElementById("fmPreviewMapsBtn");
  const mapsText = document.getElementById("fmPreviewMapsText");
  const hasMyMaps = Boolean(safeHttpUrl(t.mymaps_url));
  const hasCoords = hasKoordinat(t);
  if (mapsBtn) mapsBtn.style.display = (hasMyMaps || hasCoords) ? "inline-flex" : "none";
  if (mapsText) mapsText.textContent = hasMyMaps ? "My Maps" : "Google Maps";

  const card = document.getElementById("fmPreviewCard");
  const stage = document.getElementById("fmStage");
  if (card) card.style.display = "flex";
  stage?.classList.add("has-preview");
}

// === LUAR KOTA DI PETA SEBARAN (toggle default mati, tidak disimpan) ===
function syncLuarKotaToggleUI() {
  const btn = document.getElementById("fullMapLuarKotaBtn");
  if (!btn) return;
  btn.style.display = luarKotaFeatureActive ? "inline-flex" : "none";
  btn.classList.toggle("active", luarKotaEnabled);
  btn.setAttribute("aria-pressed", String(luarKotaEnabled));
  const textEl = document.getElementById("fullMapLuarKotaBtnText");
  if (textEl) textEl.textContent = LUAR_KOTA_LABEL;
}

function isFullMapOpen() {
  return document.getElementById("pageFullMap")?.style.display === "block";
}

function ensureLuarKotaRecords() {
  if (luarKotaUnsub || !luarKotaFeatureActive) return;
  luarKotaUnsub = onValue(
    ref(db, EVENTS_PATH),
    (s) => {
      const events = normalizeEvents(s.val());
      const event = events.find((ev) => ev.date === pickEventDate(events.map((ev) => ev.date)));
      luarKotaRecords = event ? event.daerah : [];
      if (isFullMapOpen()) {
        renderFullOverviewMap(false);
      }
    },
    () => { luarKotaRecords = []; }
  );
}

function initLuarKotaFeature() {
  if (luarKotaFlagsUnsub) return;
  luarKotaFlagsUnsub = onValue(
    ref(db, FEATURE_SETTINGS_PATH),
    (snap) => {
      const flags = snap.val() || {};
      const active = Boolean(flags[FEATURE_FLAG]);
      if (active === luarKotaFeatureActive) {
        if (active && isFullMapOpen()) ensureLuarKotaRecords();
        return;
      }
      luarKotaFeatureActive = active;
      if (!active) {
        luarKotaEnabled = false;
        if (luarKotaUnsub) { luarKotaUnsub(); luarKotaUnsub = null; }
        luarKotaRecords = [];
      } else if (isFullMapOpen()) {
        ensureLuarKotaRecords();
      }
      syncLuarKotaToggleUI();
      if (isFullMapOpen()) {
        renderFullOverviewMap(true);
      }
    },
    () => {
      // Rules belum memuat settings/fitur → fitur dianggap mati.
      luarKotaFeatureActive = false;
      luarKotaEnabled = false;
      if (luarKotaUnsub) { luarKotaUnsub(); luarKotaUnsub = null; }
      luarKotaRecords = [];
      syncLuarKotaToggleUI();
    }
  );
}

document.getElementById("fullMapLuarKotaBtn")?.addEventListener("click", () => {
  if (!luarKotaFeatureActive) return;
  luarKotaEnabled = !luarKotaEnabled;
  syncLuarKotaToggleUI();
  renderFullOverviewMap(true);
});

let koordinatSiapPromise = null;

function setFullMapLoading(show) {
  const el = document.getElementById("fullMapLoading");
  if (el) el.style.display = show ? "" : "none";
}

function ensureKoordinatSiap() {
  if (koordinatSiapPromise) return koordinatSiapPromise;
  if (koordinatTertunda(allTerritories, isMyTerritory).length === 0) return null;
  setFullMapLoading(true);
  koordinatSiapPromise = loadSemuaKoordinat(allTerritories, { canReadAll: hasTipe1Access })
    .catch(() => {})
    .then(() => {
      koordinatSiapPromise = null;
      setFullMapLoading(false);
      if (isFullMapOpen()) renderFullOverviewMap(false);
    });
  return koordinatSiapPromise;
}

function renderFullOverviewMap(shouldFit = true) {
  const container = document.getElementById("fullMapContainer");
  if (!container) return;
  ensureKoordinatSiap();

  if (!overviewMap) {
    overviewMap = L.map("fullMapContainer", { preferCanvas: true }).setView([-6.89, 109.25], 11);
    attachMapLayerToggle(overviewMap, container);
    overviewLabelGroup = L.layerGroup().addTo(overviewMap);
    overviewMap.on("zoomend", syncOverviewLabels);
    overviewMap.on("click", closeFmPreview);
    shouldFit = true;
  }
  overviewMap.invalidateSize();

  Object.values(overviewLayers).forEach(layer => overviewMap.removeLayer(layer));
  overviewLayers = {};
  luarKotaLayers.forEach(layer => overviewMap.removeLayer(layer));
  luarKotaLayers = [];

  const kdlFilter = document.getElementById("fullMapKdlSelect")?.value || "ALL";
  const statusFilter = document.getElementById("fullMapStatusSelect")?.value || "ALL";
  const printFilter = document.getElementById("fullMapPrintSelect")?.value || "ALL";
  const boundsList = [];

  syncOverviewModeUI();

  const scopeList = Object.values(allTerritories).filter(t => {
    if (!isMyTerritory(t)) return false;
    if (kdlFilter !== "ALL" && t.kdl !== kdlFilter) return false;
    return true;
  });
  const printedInScope = scopeList.filter(t => Boolean(t.sudah_dicetak)).length;
  const statsEl = document.getElementById("fullMapPrintStats");
  if (statsEl) {
    const pct = scopeList.length ? Math.round((printedInScope / scopeList.length) * 100) : 0;
    statsEl.textContent = `Dicetak: ${printedInScope} / ${scopeList.length} (${pct}%)`;
  }

  Object.values(allTerritories).forEach(t => {
    if (!isMyTerritory(t) || !hasKoordinat(t)) return;
    const koordinat = getCachedKoordinat(t.id, t);
    if (!koordinat || koordinat.length === 0) return;
    if (kdlFilter !== "ALL" && t.kdl !== kdlFilter) return;
    if (printFilter === "printed" && !t.sudah_dicetak) return;
    if (printFilter === "unprinted" && t.sudah_dicetak) return;

    const due = isAuditDue(t);
    const warn = isAuditWarning(t);
    const isWorking = Boolean(t.pemegang && t.pemegang.trim() !== "");
    const hasHistory = Boolean(t.riwayat && Object.keys(t.riwayat).length > 0);

    if (statusFilter === "avail" && (isWorking || hasHistory)) return;
    if (statusFilter === "work" && !isWorking) return;
    if (statusFilter === "WARN" && !warn) return;
    if (statusFilter === "DUE" && !due) return;
    if (statusFilter === "done" && (isWorking || !hasHistory)) return;

    let statusText = "Kosong";
    if (due) statusText = `Perlu Audit (${t.pemegang})`;
    else if (warn) statusText = `Segera Audit (${t.pemegang})`;
    else if (isWorking) statusText = `Aktif (${t.pemegang})`;
    else if (hasHistory) statusText = "Selesai";

    const printText = t.sudah_dicetak ? "Sudah Dicetak" : "Belum Dicetak";
    const isSelected = t.id === fmSelectedId;
    const poly = L.polygon(koordinat, getOverviewPolyStyle(t, isSelected)).addTo(overviewMap);

    poly.bindTooltip(`<strong>#${escapeHtml(t.nomor)} ${escapeHtml(cleanTerritoryName(t))}</strong><br>${escapeHtml(statusText)} • ${printText}`, { sticky: true });
    poly.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      openFmPreview(t.id);
    });

    overviewLayers[t.id] = poly;
    if (isSelected) poly.bringToFront();
    boundsList.push(poly.getBounds());
  });

  // Poligon Daerah Luar Kota — hanya muncul saat toggle Luar Kota dinyalakan.
  if (luarKotaFeatureActive && luarKotaEnabled) {
    luarKotaRecords.forEach(rec => {
      if (!rec.koordinat || rec.koordinat.length < 3) return;
      const poly = L.polygon(rec.koordinat, {
        color: LUAR_KOTA_COLORS.daerah,
        weight: 2.5,
        fillColor: LUAR_KOTA_COLORS.daerah,
        fillOpacity: LUAR_KOTA_COLORS.daerahFill
      }).addTo(overviewMap);
      poly.bindTooltip(escapeHtml(rec.nama), {
        permanent: true,
        direction: "center",
        className: "lk-poly-label",
        interactive: false
      });
      poly.bindPopup(
        `<strong>${escapeHtml(rec.nama)}</strong><br>Daerah ${escapeHtml(LUAR_KOTA_LABEL)}<br><a href="dashboard.html?page=pageLuarKota" style="color:var(--primary);font-weight:700;text-decoration:underline;">Buka halaman ${escapeHtml(LUAR_KOTA_LABEL)}</a>`
      );
      luarKotaLayers.push(poly);
      boundsList.push(poly.getBounds());
    });
  }

  if ((shouldFit || !overviewRendered) && boundsList.length > 0) {
    const group = new L.featureGroup([...Object.values(overviewLayers), ...luarKotaLayers]);
    overviewMap.fitBounds(group.getBounds(), { padding: [25, 25] });
    overviewRendered = true;
  }
  syncOverviewLabels();
}

async function searchAndFlyOverviewMap(showNotFound = false) {
  const q = (document.getElementById("fullMapSearchInput")?.value || "").trim();
  if (!q || !overviewMap) return;

  const match = findMapSearchMatch(allTerritories, q, isMyTerritory);
  if (!match) {
    if (showNotFound) showToast("Peta dengan kata kunci tersebut tidak ditemukan.", "info");
    return;
  }

  if (!overviewLayers[match.id] && hasKoordinat(match)) {
    await loadKoordinat(match.id, match);
  }

  if (!overviewLayers[match.id]) {
    const kdlEl = document.getElementById("fullMapKdlSelect");
    const statusEl = document.getElementById("fullMapStatusSelect");
    const printEl = document.getElementById("fullMapPrintSelect");
    if (kdlEl && !kdlEl.disabled) kdlEl.value = "ALL";
    if (statusEl) statusEl.value = "ALL";
    if (printEl) printEl.value = "ALL";
    renderFullOverviewMap(false);
  }

  const poly = overviewLayers[match.id];
  if (poly) {
    overviewMap.fitBounds(poly.getBounds(), { padding: [55, 55], maxZoom: 17 });
    overviewRendered = true;
    openFmPreview(match.id);
  }
}

document.getElementById("fmPreviewCloseBtn")?.addEventListener("click", closeFmPreview);
document.getElementById("fmPreviewDetailBtn")?.addEventListener("click", () => {
  if (fmSelectedId) openDetail(fmSelectedId);
});
document.getElementById("fmPreviewMapsBtn")?.addEventListener("click", async () => {
  if (!fmSelectedId) return;
  const t = allTerritories[fmSelectedId];
  if (!t) return;
  const myMapsUrl = safeHttpUrl(t.mymaps_url);
  if (myMapsUrl) {
    window.open(myMapsUrl, "_blank", "noopener");
    return;
  }
  const coords = hasKoordinat(t) ? await loadKoordinat(fmSelectedId, t) : null;
  if (coords && coords.length > 0) {
    const center = L.polygon(coords).getBounds().getCenter();
    window.open(`https://maps.google.com/?q=${center.lat.toFixed(6)},${center.lng.toFixed(6)}`, "_blank", "noopener");
  }
});

document.getElementById("viewOnFullMapBtn")?.addEventListener("click", async () => {
  const targetId = selectedId;
  if (!targetId) return;
  const t = allTerritories[targetId];
  closeModal();
  switchPage("pageFullMap");
  if (!t || !hasKoordinat(t)) return;
  const coords = await loadKoordinat(targetId, t);
  setTimeout(() => {
    if (overviewMap) {
      if (!overviewLayers[targetId]) {
        const kdlEl = document.getElementById("fullMapKdlSelect");
        const statusEl = document.getElementById("fullMapStatusSelect");
        const printEl = document.getElementById("fullMapPrintSelect");
        if (kdlEl && !kdlEl.disabled) kdlEl.value = "ALL";
        if (statusEl) statusEl.value = "ALL";
        if (printEl) printEl.value = "ALL";
        renderFullOverviewMap(false);
      }
      const poly = overviewLayers[targetId] || (coords && coords.length ? L.polygon(coords) : null);
      if (poly) {
        overviewMap.fitBounds(poly.getBounds(), { padding: [55, 55], maxZoom: 17 });
        overviewRendered = true;
      }
    }
    openFmPreview(targetId);
  }, 140);
});

const fullMapSearchInput = document.getElementById("fullMapSearchInput");
fullMapSearchInput?.addEventListener("input", debounce(() => searchAndFlyOverviewMap(false), 260));
fullMapSearchInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    searchAndFlyOverviewMap(true);
  }
});

document.getElementById("fullMapKdlSelect")?.addEventListener("change", () => renderFullOverviewMap(true));
document.getElementById("fullMapStatusSelect")?.addEventListener("change", () => renderFullOverviewMap(true));
document.getElementById("fullMapPrintSelect")?.addEventListener("change", () => renderFullOverviewMap(true));
document.querySelectorAll("#fullMapColorModeGroup .fm-mode-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    fullMapColorMode = btn.dataset.fmMode === "print" ? "print" : "status";
    localStorage.setItem("terita_fm_color_mode", fullMapColorMode);
    syncOverviewModeUI();
    syncOverviewHighlight();
  });
});

// === S-13 LOGS & PDF ===
document.getElementById("toggleS13LogBtn")?.addEventListener("click", () => {
  const listEl = document.getElementById("s13LogList");
  const chevEl = document.getElementById("s13LogChevron");
  const hasLogs = Boolean(listEl && listEl.innerHTML.trim() !== "");
  if (!hasLogs) return;

  const isOpen = listEl.style.display === "flex";
  listEl.style.display = isOpen ? "none" : "flex";
  if (chevEl) chevEl.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
});

function listenS13Logs() {
  if (!hasTipe1Access) return;
  onValue(query(ref(db, "s13_logs"), limitToLast(5)), (snap) => {
    const raw = snap.val() || {};
    const logs = Object.values(raw).sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
    const lastBarText = document.getElementById("s13LastLogText");
    const logListEl = document.getElementById("s13LogList");
    const chevEl = document.getElementById("s13LogChevron");
    if (!lastBarText || !logListEl) return;

    if (logs.length === 0) {
      lastBarText.textContent = "Belum ada riwayat generate S-13.";
      logListEl.innerHTML = "";
      logListEl.style.display = "none";
      if (chevEl) chevEl.style.display = "none";
      return;
    }

    const latest = logs[0];
    lastBarText.textContent = `Log Generate: ${latest.nama} pada ${formatIndoTimestamp(latest.timestamp)}`;
    if (chevEl) chevEl.style.display = "block";

    logListEl.innerHTML = logs.slice(0, 5).map(item => `
      <div class="hist-item">
        <div style="min-width: 0; flex: 1;">
          <strong>${escapeHtml(item.nama)}</strong> <span class="role-tag" style="margin-left: 0.25rem;">${escapeHtml(item.role_label)}</span>
          <div style="color: var(--muted); font-size: 0.7rem; margin-top: 0.1rem;">Tahun Dinas ${escapeHtml(item.tahun_dinas)} • ${escapeHtml(item.kdl === "ALL" || !item.kdl ? "Semua KDL" : item.kdl)}</div>
        </div>
        <div style="text-align: right; font-size: 0.7rem; color: var(--muted); flex-shrink: 0;">
          ${escapeHtml(formatIndoTimestamp(item.timestamp))}
        </div>
      </div>
    `).join("");
  });
}

document.getElementById("openS13ModalBtn")?.addEventListener("click", () => {
  if (!hasTipe1Access) return;
  populateServiceYearSelect(document.getElementById("s13YearSelect"), allTerritories);
  document.getElementById("s13Modal").style.display = "flex";
});
document.getElementById("closeS13ModalBtn")?.addEventListener("click", () => {
  document.getElementById("s13Modal").style.display = "none";
});
document.getElementById("downloadS13Btn")?.addEventListener("click", async (e) => {
  if (!hasTipe1Access) return;
  const year = parseInt(document.getElementById("s13YearSelect").value, 10);
  const kdlFilter = document.getElementById("s13KdlSelect")?.value || "ALL";

  await withButtonLock(e.currentTarget, async () => {
    generateS13Pdf(allTerritories, year, kdlFilter);

    const actorName = currentProfile.name || currentUser.email.split("@")[0];
    const actorRole = TIPE1_LABELS[currentProfile.role_daerah] || "Hamba Daerah";
    await push(ref(db, "s13_logs"), {
      nama: actorName,
      email: currentUser.email.toLowerCase(),
      role_label: actorRole,
      tahun_dinas: year,
      kdl: kdlFilter,
      timestamp: new Date().toISOString()
    });

    document.getElementById("s13Modal").style.display = "none";
    showToast(`PDF S-13 (${kdlFilter === "ALL" ? "Semua KDL" : kdlFilter}) berhasil dibuat.`, "success");
  }, "Menyusun PDF...");
});

// === LOG AKTIVITAS (AUDIT TRAIL) ===
let latestAuditLogs = [];

function renderAuditLogs() {
  const listEl = document.getElementById("auditLogList");
  if (!listEl) return;

  const filtered = hasTipe1Access
    ? latestAuditLogs
    : latestAuditLogs.filter(item => {
        const t = item.territory_id ? allTerritories[item.territory_id] : null;
        return !t || isMyTerritory(t);
      });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div style="padding: 1.5rem 1rem; text-align: center; color: var(--muted); font-size: 0.82rem;">Belum ada catatan aktivitas terbaru.</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(item => `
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
  if (!canEditTerritory) return;
  if (auditLogUnsub) {
    auditLogUnsub();
    auditLogUnsub = null;
  }
  const q = query(ref(db, "audit_logs"), limitToLast(50));
  auditLogUnsub = onValue(q, (snap) => {
    latestAuditLogs = Object.values(snap.val() || {})
      .sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
    renderAuditLogs();
  });
}

document.getElementById("openAuditLogBtn")?.addEventListener("click", () => {
  if (!canEditTerritory) return;
  renderAuditLogs();
  const modal = document.getElementById("auditLogModal");
  if (modal) modal.style.display = "flex";
});
document.getElementById("closeAuditLogBtn")?.addEventListener("click", () => {
  const modal = document.getElementById("auditLogModal");
  if (modal) modal.style.display = "none";
});

// === NOTIFIKASI IN-APP ===
function getNotifSummaryCounts() {
  const list = Object.values(allTerritories);
  const mineList = list.filter(t => isMyTerritory(t));
  return {
    dueCount: mineList.filter(t => isAuditDue(t)).length,
    warnCount: mineList.filter(t => isAuditWarning(t)).length,
    anomalyCount: list.filter(t => isIncompleteTerritoryData(t) && canReceiveAnomalyNotifForTerritory(currentProfile, t)).length
  };
}

function renderNotifications() {
  const list = Object.values(allTerritories);
  const mineList = list.filter(t => isMyTerritory(t));
  const dueCards = mineList.filter(t => isAuditDue(t)).sort(sortByTerritoryNumber);
  const warnCards = mineList.filter(t => isAuditWarning(t)).sort(sortByTerritoryNumber);
  const anomalyCards = list
    .filter(t => isIncompleteTerritoryData(t) && canReceiveAnomalyNotifForTerritory(currentProfile, t))
    .sort(sortByTerritoryNumber);
  const unassignedCount = hasTipe1Access ? list.filter(t => !t.kdl).length : 0;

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
  html += anomalyCards.map(t => `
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

  html += dueCards.map(t => `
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

  html += warnCards.map(t => `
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

window.closeNotifModal = function () {
  const modal = document.getElementById("notifModal");
  if (modal) modal.style.display = "none";
};

document.getElementById("notifBellBtn")?.addEventListener("click", () => {
  renderNotifications();
  const modal = document.getElementById("notifModal");
  if (modal) modal.style.display = "flex";
});

document.getElementById("closeNotifModalBtn")?.addEventListener("click", closeNotifModal);

document.getElementById("notifViewAllDueBtn")?.addEventListener("click", () => {
  closeNotifModal();
  openFilteredList("ATTENTION");
});

document.getElementById("homeGoTerritoriesBtn")?.addEventListener("click", () => {
  statusQuickFilter = "work";
  renderList();
  switchPage("pageTerritories");
});
document.getElementById("homeQuickManageBtn")?.addEventListener("click", () => switchPage("pageTerritories"));
document.getElementById("homeQuickMapBtn")?.addEventListener("click", () => switchPage("pageFullMap"));

document.getElementById("searchInput")?.addEventListener("input", debounce(renderList, 150));
document.getElementById("closeModalBtn")?.addEventListener("click", closeModal);
// === MENU PROFIL & EDIT PROFIL (toggle dropdown & logout dipegang js/navbar.js) ===
const profileMenuBtn = document.getElementById("profileMenuBtn");
const profileDropdown = document.getElementById("profileDropdown");
const profileModal = document.getElementById("profileModal");
const profileForm = document.getElementById("profileForm");

function loadProfileUI() {
  const user = currentUser || auth?.currentUser;
  const profileName = currentProfile?.name || "";
  const displayName = profileName || user?.email?.split("@")[0] || "Pengguna Terita";
  const email = user?.email || "-";

  const avatarEl = document.getElementById("profileAvatarInitials");
  if (avatarEl) avatarEl.textContent = getInitials(displayName);

  const nameEl = document.getElementById("profileDropdownName");
  if (nameEl) nameEl.textContent = displayName;

  const emailEl = document.getElementById("profileDropdownEmail");
  if (emailEl) emailEl.textContent = email;
}

document.getElementById("openProfileModalBtn")?.addEventListener("click", () => {
  profileDropdown?.classList.remove("open");
  const user = currentUser || auth?.currentUser;
  const profileName = currentProfile?.name || "";
  document.getElementById("profileInputName").value = profileName || user?.email?.split("@")[0] || "";
  document.getElementById("profileSaveMsg").style.display = "none";
  if (profileModal) profileModal.style.display = "flex";
});

function closeProfileModal() {
  if (profileModal) profileModal.style.display = "none";
}
document.getElementById("closeProfileModalBtn")?.addEventListener("click", closeProfileModal);
document.getElementById("cancelProfileModalBtn")?.addEventListener("click", closeProfileModal);

profileForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const newName = document.getElementById("profileInputName").value.trim();
  if (!newName) return;

  if (currentProfile) currentProfile.name = newName;
  const greetingEl = document.getElementById("greetingName");
  if (greetingEl) greetingEl.textContent = newName;

  const user = currentUser || auth?.currentUser;
  const submitBtn = profileForm.querySelector('button[type="submit"]');
  await withButtonLock(submitBtn, async () => {
    if (user?.email) {
      const userKey = emailToKey(user.email.toLowerCase());
      await set(ref(db, `users/${userKey}/name`), newName);
    }
    loadProfileUI();
    closeProfileModal();
    showToast("Nama profil berhasil diperbarui.", "success");
  });
});

// === TEMA GELAP / TERANG ===
// Tombol & penerapan tema dipegang js/navbar.js; di sini cukup sinkronkan warna peta.
window.addEventListener("terita:themechange", () => {
  if (document.getElementById("pageFullMap")?.style.display === "block") {
    syncOverviewHighlight();
  }
});
