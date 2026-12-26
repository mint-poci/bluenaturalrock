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
  parseDDMMYYYYToISO,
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
  findMapSearchMatch,
  matchesTerritorySearch,
  hasKoordinat,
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

let activeKdlFilter = "ALL";
let printQuickFilter = "";
let tagQuickFilter = "";
let kategoriQuickFilter = "";
let statusQuickFilter = "";
let extraQuickFilter = "";
let sortQuickMode = "num_asc";
let fullMapColorMode = localStorage.getItem("terita_fm_color_mode") === "print" ? "print" : "status";
let currentDesktopPage = "pageHome";
let uiReadyToPersist = false;
let auditLogUnsub = null;

let selectedId = null;
let editHistoryMode = false;
let editingMemberEmail = null;
let selectedBulkIds = new Set();

let map = null;
let currentPolygon = null;

// State untuk Peta Sebaran & Floating Editor
let fullMap = null;
let fullMapLayerGroup = null;
let fullMapLabelGroup = null;
let fullMapPolygons = {};
let fullMapInitialFitted = false;
let fmSelectedId = null;
let fmEditHistoryMode = false;
let fmToastTimer = null;

// Luar Kota di Peta Sebaran (toggle tidak disimpan — selalu mulai mati)
let luarKotaEnabled = false;
let luarKotaFeatureActive = false;
let luarKotaRecords = [];
let luarKotaFlagsUnsub = null;
let luarKotaUnsub = null;
let fullMapLuarKotaGroup = null;

const navbar = initNavbar({
  variant: "desktop",
  mode: "app",
  active: "pageHome",
  onNavigate: (pageId) => window.switchPage?.(pageId)
});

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
bindMemberAuthTypeControls();
const holderSuggestions = () => {
  ensureMembers();
  return collectHolderSuggestions(allMembers, allTerritories);
};
attachHolderAutocomplete(document.getElementById("fPemegang"), holderSuggestions);
attachHolderAutocomplete(document.getElementById("fmPemegang"), holderSuggestions);
initBrowserNotifSupport(() => getNotifSummaryCounts());
bindDelegatedLists({
  onEditMember: (email) => window.openEditMemberModal(email),
  onOpenHomeActive: (tid) => { window.switchPage("pageTerritories"); window.openDetail(tid); },
  onOpenKdlFilter: (kdl, tipe) => window.openFilteredList(kdl, "", tipe),
  onOpenTerritory: (tid) => window.openDetail(tid),
  onDeleteHistory: (histKey, holder) => window.deleteHistoryItem(histKey, holder),
  onDeleteFmHistory: (histKey, holder) => window.deleteFmHistoryItem(histKey, holder),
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

function persistDesktopUiState() {
  if (!uiReadyToPersist) return;
  saveSessionState("terita_desk_ui", {
    page: currentDesktopPage,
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

// === DATE INPUT DD/MM/YYYY ===
function bindDDMMInput(textId, nativeId, btnId) {
  const textEl = document.getElementById(textId);
  const nativeEl = document.getElementById(nativeId);
  const btnEl = document.getElementById(btnId);
  if (!textEl || !nativeEl || !btnEl) return;

  textEl.addEventListener("input", () => {
    const digits = textEl.value.replace(/\D/g, "").slice(0, 8);
    let formatted = digits;
    if (digits.length > 4) formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
    else if (digits.length > 2) formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    textEl.value = formatted;

    const iso = parseDDMMYYYYToISO(formatted);
    if (iso) nativeEl.value = iso;
    else if (!formatted) nativeEl.value = "";
  });

  btnEl.addEventListener("click", () => {
    if (textEl.disabled) return;
    const iso = parseDDMMYYYYToISO(textEl.value);
    if (iso) nativeEl.value = iso;
    if (typeof nativeEl.showPicker === "function") nativeEl.showPicker();
    else nativeEl.click();
  });

  nativeEl.addEventListener("change", () => {
    textEl.value = nativeEl.value ? formatDateDDMMYYYY(nativeEl.value) : "";
  });
}

function setDDMMValue(textId, nativeId, isoDate) {
  const textEl = document.getElementById(textId);
  const nativeEl = document.getElementById(nativeId);
  if (textEl) textEl.value = isoDate ? formatDateDDMMYYYY(isoDate) : "";
  if (nativeEl) nativeEl.value = isoDate || "";
}

function setDDMMDisabled(textId, btnId, disabled) {
  const textEl = document.getElementById(textId);
  const btnEl = document.getElementById(btnId);
  if (textEl) textEl.disabled = disabled;
  if (btnEl) btnEl.disabled = disabled;
}

function setDDMMMax(nativeId, maxIso) {
  const nativeEl = document.getElementById(nativeId);
  if (nativeEl) nativeEl.max = maxIso || "";
}

bindDDMMInput("fTglMulai", "fTglMulaiNative", "fTglMulaiPickerBtn");
bindDDMMInput("fTglSelesai", "fTglSelesaiNative", "fTglSelesaiPickerBtn");
bindDDMMInput("fmTglMulai", "fmTglMulaiNative", "fmTglMulaiPickerBtn");
bindDDMMInput("fmTglSelesai", "fmTglSelesaiNative", "fmTglSelesaiPickerBtn");

// === AUTH ===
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
    document.getElementById("filterKdlSection").style.display = "none";
    const fmKdl = document.getElementById("fullMapKdlSelect");
    if (fmKdl && currentProfile.kdl) {
      fmKdl.value = currentProfile.kdl;
      fmKdl.disabled = true;
    }
  }

  if (canEditTerritory) {
    const auditBtn = document.getElementById("openAuditLogBtn");
    if (auditBtn) auditBtn.style.display = "inline-flex";
    listenAuditLogs();
  }

  const savedUi = loadSessionState("terita_desk_ui", null);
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
    initFirstTimeTour(userKey, true);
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
  } else if (savedUi?.page && savedUi.page !== "pageHome") {
    switchPage(savedUi.page);
  } else {
    persistDesktopUiState();
  }
});

function isMyTerritory(t) {
  if (hasTipe1Access) return true;
  return Boolean(currentProfile.kdl) && (t.kdl || "") === currentProfile.kdl;
}

// === ANGGOTA ===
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
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "id", { sensitivity: "base" }));

  listEl.innerHTML = membersArr.map(m => {
    const displayName = m.name || m.email.split("@")[0];
    return `
      <div class="member-row" data-edit-email="${escapeHtml(m.email)}">
        <div class="member-avatar">${escapeHtml(getInitials(displayName))}</div>
        <div class="member-info">
          <div class="member-name">${escapeHtml(displayName)}</div>
          <div class="member-headline">${escapeHtml(formatMemberHeadline(m))}</div>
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

  await withButtonLock(e.currentTarget, async () => {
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
  const raw = allMembers[emailToKey(email)];
  if (!raw) return;
  const m = normalizeMember(raw);
  editingMemberEmail = m.email;
  const isSuper = m.email.toLowerCase() === SUPER_ADMIN;

  document.getElementById("editMemberEmailSub").textContent = m.email;
  document.getElementById("editMemberName").value = m.name || "";
  const roleDaerahSel = document.getElementById("editMemberRoleDaerah");
  roleDaerahSel.value = m.role_daerah || "";
  roleDaerahSel.disabled = isSuper;
  document.getElementById("editRoleDaerahField").style.opacity = isSuper ? "0.65" : "1";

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

  await withButtonLock(e.currentTarget, async () => {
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

    if (document.getElementById("pageFullMap").style.display === "block") {
      renderFullMap(false);
      if (fmSelectedId && allTerritories[fmSelectedId] && document.getElementById("fmFloatingCard").style.display === "block") {
        renderFmHistoryList(allTerritories[fmSelectedId]);
        setPrintStatusPill(document.getElementById("fmPrintStatusPill"), Boolean(allTerritories[fmSelectedId].sudah_dicetak), {
          compact: true,
          clickable: hasBulkAccess
        });
      }
    }

    if (selectedId && allTerritories[selectedId] && document.getElementById("detailCard").style.display === "block") {
      renderHistoryList(allTerritories[selectedId]);
      setPrintStatusPill(document.getElementById("mPrintStatusPill"), Boolean(allTerritories[selectedId].sudah_dicetak), {
        clickable: hasBulkAccess
      });
      progressLineCtrl.refreshFromData();
    }
  });
}

function renderHomeBottomWidgets() {
  const allList = Object.values(allTerritories || {});
  const list = allList.filter(t => isMyTerritory(t));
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
    container.innerHTML = `<div style="font-size: 0.82rem; color: var(--muted); padding: 0.75rem 0;">Belum ada peta yang sedang dikerjakan saat ini.</div>`;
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
        <div style="min-width:0;">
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
  const attentionCount = mineList.filter(t => isAuditAttention(t)).length;

  document.getElementById("ovTotal").textContent = mineList.length;
  document.getElementById("ovWork").textContent = workingCount;
  document.getElementById("ovAvail").textContent = availCount;

  const alertEl = document.getElementById("homeAuditAlert");
  if (attentionCount > 0) {
    alertEl.style.display = "flex";
    document.getElementById("alertDueCount").textContent = attentionCount;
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
            <span class="dk-tag" data-kdl="${escapeHtml(k)}" data-kdl-tag="DK">Kelompok: ${dkCount}</span>
            <span class="pw-tag" data-kdl="${escapeHtml(k)}" data-kdl-tag="PW">KPW: ${pwCount}</span>
          </div>
          <span style="color:var(--muted); font-size:0.8rem;">${worked} / ${sub.length} peta</span>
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
            <span style="color:var(--muted); font-size:0.8rem;">${unassigned} peta</span>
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
  document.querySelectorAll("#filterKdlGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.kdl === activeKdlFilter));
  document.querySelectorAll("#filterPrintGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.print === printQuickFilter));
  document.querySelectorAll("#filterStatusGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.status === statusQuickFilter));
  document.querySelectorAll("#filterKategoriGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.kategori === kategoriQuickFilter));
  document.querySelectorAll("#filterTipeGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.tipe === tagQuickFilter));
  document.querySelectorAll("#filterExtraGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.extra === extraQuickFilter));
  document.querySelectorAll("#filterSortGroup .fchip").forEach(b => b.classList.toggle("active", b.dataset.sort === sortQuickMode));

  const activeTags = buildActiveFilterLabels(getFilterState(false));
  const triggerBtn = document.getElementById("openFilterModalBtn");
  const countBadge = document.getElementById("filterCountBadge");
  const stripEl = document.getElementById("activeFilterStrip");
  const tagsEl = document.getElementById("activeFilterTags");
  const applyBtn = document.getElementById("applyFilterBtn");

  if (applyBtn) {
    applyBtn.textContent = `Terapkan (${getVisibleTerritories().length} Peta)`;
  }

  if (activeTags.length > 0) {
    triggerBtn.classList.add("has-active");
    countBadge.textContent = activeTags.length;
    countBadge.style.display = "inline-flex";
    tagsEl.innerHTML = activeTags.map(lbl => `<span class="af-tag">${escapeHtml(lbl)}</span>`).join("");
    stripEl.style.display = "flex";
  } else {
    triggerBtn.classList.remove("has-active");
    countBadge.style.display = "none";
    stripEl.style.display = "none";
  }
}

function getVisibleTerritories() {
  return filterTerritories(allTerritories, getFilterState(true), isMyTerritory);
}

function renderList() {
  persistDesktopUiState();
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
    container.innerHTML = `<div style="padding: 2rem; text-align: center; color: var(--muted); font-size: 0.85rem;">Tidak ada peta ditemukan.</div>`;
    return;
  }

  container.innerHTML = filtered.map(t => {
    const due = isAuditDue(t);
    const warn = isAuditWarning(t);
    const isWorking = Boolean(t.pemegang && t.pemegang.trim() !== "");
    const hasHistory = Boolean(t.riwayat && Object.keys(t.riwayat).length > 0);
    const isSelected = t.id === selectedId;

    let badge = `<span class="badge b-avail">Kosong</span>`;
    if (due) badge = `<span class="badge b-due">Audit</span>`;
    else if (warn) badge = `<span class="badge b-warn">Segera Audit</span>`;
    else if (isWorking) badge = `<span class="badge b-work">Aktif</span>`;
    else if (hasHistory) badge = `<span class="badge b-done">Selesai</span>`;

    const subText = buildTerritoryListSubText(t, search);
    const stateClass = due ? "is-due" : (warn ? "is-warn" : "");

    return `
      <div class="list-item ${stateClass} ${isSelected ? "is-selected" : ""}" data-tid="${escapeHtml(t.id)}">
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

// === INSPECTOR / DETAIL PETA KANAN ===
function closeDetailPanel() {
  progressLineCtrl.reset();
  selectedId = null;
  document.getElementById("detailCard").style.display = "none";
  document.getElementById("emptyInspector").style.display = "flex";
  renderList();
}

document.getElementById("closeDetailBtn")?.addEventListener("click", closeDetailPanel);

function renderHistoryList(t) {
  const histEl = document.getElementById("historyList");
  const toggleBtn = document.getElementById("toggleEditHistoryBtn");
  const summaryEl = document.getElementById("historySummaryText");
  const chevEl = document.getElementById("historyChevron");
  const drawerEl = document.getElementById("historyDrawer");
  const entries = t.riwayat ? Object.entries(t.riwayat).reverse() : [];

  if (entries.length === 0) {
    summaryEl.textContent = "Belum ada riwayat pengerjaan.";
    chevEl.style.display = "none";
    drawerEl.style.display = "none";
    toggleBtn.style.display = "none";
    histEl.innerHTML = "";
    return;
  }

  const [, latest] = entries[0];
  const latestDateLabel = formatDateDDMMYYYY(latest.tanggal_kembali || latest.tanggal_mulai) || "-";
  summaryEl.textContent = `Riwayat (${entries.length}): Terakhir ${latest.pemegang} (${latestDateLabel})`;
  chevEl.style.display = "block";
  toggleBtn.style.display = hasTipe1Access ? "inline-flex" : "none";
  toggleBtn.textContent = editHistoryMode ? "Selesai Kelola" : "Kelola Riwayat";

  histEl.innerHTML = entries.map(([histKey, r]) => {
    return `
      <div class="hist-item">
        <div style="min-width: 0; flex: 1;">
          <strong>${escapeHtml(r.pemegang)}</strong>
          <div style="color:var(--muted); font-size:0.72rem;">${escapeHtml(r.keterangan || "")}</div>
        </div>
        <div style="text-align:right; font-size:0.72rem; color:var(--muted); flex-shrink: 0;">
          ${escapeHtml(formatDateDDMMYYYY(r.tanggal_mulai) || "-")}<br>s/d ${escapeHtml(formatDateDDMMYYYY(r.tanggal_kembali) || "-")}
        </div>
        ${editHistoryMode ? `
          <button type="button" class="btn-sm btn-logout js-del-hist" data-hist-key="${escapeHtml(histKey)}" data-hist-holder="${escapeHtml(r.pemegang || "")}" style="padding: 0.25rem 0.5rem; margin-left: 0.35rem; font-size: 0.72rem;">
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
  if (!document.getElementById("historyList").innerHTML.trim()) return;
  const isOpen = drawer.style.display === "block";
  drawer.style.display = isOpen ? "none" : "block";
  chev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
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

  renderList();
  document.getElementById("emptyInspector").style.display = "none";
  document.getElementById("detailCard").style.display = "block";

  document.getElementById("mKdlBadge").textContent = t.kdl || "Belum Masuk KDL";
  setPrintStatusPill(document.getElementById("mPrintStatusPill"), Boolean(t.sudah_dicetak), {
    clickable: hasBulkAccess
  });
  const numPrefix = t.nomor ? `#${t.nomor} — ` : "";
  document.getElementById("mNama").textContent = `${numPrefix}${cleanTerritoryName(t)}`;

  const openMyMapsBtn = document.getElementById("openMyMapsBtn");
  const openMyMapsText = document.getElementById("openMyMapsText");
  const hasMyMaps = Boolean(safeHttpUrl(t.mymaps_url));
  const hasCoords = hasKoordinat(t);
  if (hasMyMaps || hasCoords) {
    openMyMapsBtn.style.display = "inline-flex";
    openMyMapsText.textContent = hasMyMaps ? "Buka My Maps" : "Buka Maps";
  } else {
    openMyMapsBtn.style.display = "none";
  }

  const inpPemegang = document.getElementById("fPemegang");
  const inpCatatan = document.getElementById("fCatatan");
  const inpCatatanTetap = document.getElementById("fCatatanTetap");

  inpPemegang.value = t.pemegang || "";
  setDDMMValue("fTglMulai", "fTglMulaiNative", t.tanggal_mulai || "");
  inpCatatan.value = t.catatan || "";
  if (inpCatatanTetap) inpCatatanTetap.value = t.catatan_tetap || "";

  document.getElementById("fNamaDaerah").value = t.nama || "";
  document.getElementById("fKategori").value = t.kategori || "Umum";
  document.getElementById("fKdlPeta").value = t.kdl || "";
  document.getElementById("fMyMapsUrl").value = t.mymaps_url || "";
  document.getElementById("fKunjunganPw").checked = Boolean(t.kunjungan_pw);
  document.getElementById("fDaerahKelompok").checked = Boolean(t.daerah_kelompok);
  const fPrintChk = document.getElementById("fSudahDicetak");
  const fPrintWrap = document.getElementById("fSudahDicetakWrap");
  if (fPrintChk) fPrintChk.checked = Boolean(t.sudah_dicetak);
  if (fPrintWrap) fPrintWrap.style.display = hasBulkAccess ? "flex" : "none";

  document.getElementById("attrBody").style.display = "none";
  document.getElementById("attrChevron").style.transform = "rotate(0deg)";
  document.getElementById("historyDrawer").style.display = "none";
  document.getElementById("finishConfirmBox").style.display = "none";
  document.getElementById("historyChevron").style.transform = "rotate(0deg)";

  const canEdit = canEditThisTerritory(t);
  inpPemegang.disabled = !canEdit;
  setDDMMDisabled("fTglMulai", "fTglMulaiPickerBtn", !canEdit);
  inpCatatan.disabled = !canEdit;
  if (inpCatatanTetap) inpCatatanTetap.disabled = !canEditTerritory;

  document.getElementById("attrPanel").style.display = canEditTerritory ? "block" : "none";
  document.getElementById("fKdlField").style.display = hasTipe1Access ? "block" : "none";

  document.getElementById("viewOnlyNotice").style.display = canEdit ? "none" : "flex";
  document.getElementById("saveBtn").style.display = canEdit ? "inline-flex" : "none";
  document.getElementById("primaryActionRow").style.gridTemplateColumns = canEdit ? "1fr 1fr" : "1fr";

  const hasHolder = t.pemegang && t.pemegang.trim() !== "";
  document.getElementById("holderActionRow").style.display = (canEditTerritory && hasHolder) ? "grid" : "none";

  refreshDetailDuePill();
  renderHistoryList(t);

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
      map.fitBounds(currentPolygon.getBounds(), { padding: [24, 24] });
    });
  }, 80);
};

document.getElementById("openMyMapsBtn")?.addEventListener("click", async () => {
  if (!selectedId) return;
  const t = allTerritories[selectedId];
  if (!t) return;

  const myMapsUrl = safeHttpUrl(document.getElementById("fMyMapsUrl")?.value) || safeHttpUrl(t.mymaps_url);
  if (myMapsUrl) {
    window.open(myMapsUrl, "_blank", "noopener");
    return;
  }
  const coords = hasKoordinat(t) ? await loadKoordinat(selectedId, t) : null;
  if (coords && coords.length > 0) {
    const center = L.polygon(coords).getBounds().getCenter();
    window.open(`https://maps.google.com/?q=${center.lat.toFixed(6)},${center.lng.toFixed(6)}`, "_blank", "noopener");
  }
});

document.getElementById("viewOnFullMapBtn")?.addEventListener("click", async () => {
  const targetId = selectedId;
  const t = allTerritories[targetId];
  switchPage("pageFullMap");
  if (!targetId || !t || !hasKoordinat(t)) return;
  const coords = await loadKoordinat(targetId, t);
  setTimeout(() => {
    if (fullMap) {
      if (!fullMapPolygons[targetId]) {
        const kdlEl = document.getElementById("fullMapKdlSelect");
        const statusEl = document.getElementById("fullMapStatusSelect");
        const printEl = document.getElementById("fullMapPrintSelect");
        if (kdlEl && !kdlEl.disabled) kdlEl.value = "ALL";
        if (statusEl) statusEl.value = "ALL";
        if (printEl) printEl.value = "ALL";
        renderFullMap(false);
      }
      const bounds = fullMapPolygons[targetId]?.getBounds() || (coords && coords.length ? L.polygon(coords).getBounds() : null);
      if (bounds) {
        fullMap.fitBounds(bounds, { padding: [60, 60], maxZoom: 17 });
        fullMapInitialFitted = true;
      }
    }
    openFmFloatingEditor(targetId);
  }, 120);
});

function renderDuePill(pillEl, pemegang, tglMulaiIso, existingTerritory) {
  if (!pillEl) return;
  const info = getDueStatusInfo(pemegang, tglMulaiIso, existingTerritory);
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

function refreshDetailDuePill() {
  const t = selectedId ? allTerritories[selectedId] : null;
  const pemegang = document.getElementById("fPemegang")?.value || "";
  const iso = parseDDMMYYYYToISO(document.getElementById("fTglMulai")?.value);
  renderDuePill(document.getElementById("fDueInfo"), pemegang, iso || "", t);
}

function refreshFmDuePill() {
  const t = fmSelectedId ? allTerritories[fmSelectedId] : null;
  const pemegang = document.getElementById("fmPemegang")?.value || "";
  const iso = parseDDMMYYYYToISO(document.getElementById("fmTglMulai")?.value);
  renderDuePill(document.getElementById("fmDueInfo"), pemegang, iso || "", t);
}

["fPemegang", "fTglMulai"].forEach(id => document.getElementById(id)?.addEventListener("input", refreshDetailDuePill));
document.getElementById("fTglMulaiNative")?.addEventListener("change", refreshDetailDuePill);
["fmPemegang", "fmTglMulai"].forEach(id => document.getElementById(id)?.addEventListener("input", refreshFmDuePill));
document.getElementById("fmTglMulaiNative")?.addEventListener("change", refreshFmDuePill);

function buildPanelPayload(prefix, t) {
  const pemegang = document.getElementById(`${prefix}Pemegang`).value.trim();
  const rawMulai = document.getElementById(`${prefix}TglMulai`).value;
  const tglMulai = parseDDMMYYYYToISO(rawMulai);
  if (rawMulai.trim() && tglMulai === null) {
    showToast("Format tanggal Mulai harus dd/mm/yyyy (contoh: 28/11/2026).", "warning");
    document.getElementById(`${prefix}TglMulai`)?.focus();
    return null;
  }

  const valCheck = validateTerritoryHolderAndDate(pemegang, tglMulai);
  if (!valCheck.ok) {
    showToast(valCheck.message, "warning", 4000);
    const focusId = valCheck.missingField === "date" ? `${prefix}TglMulai` : `${prefix}Pemegang`;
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
    catatan: document.getElementById(`${prefix}Catatan`).value.trim()
  };

  if (canEditTerritory) {
    payload.nama = document.getElementById(`${prefix}NamaDaerah`).value.trim() || t.nama || "";
    payload.kategori = document.getElementById(`${prefix}Kategori`).value;
    payload.mymaps_url = safeHttpUrl(document.getElementById(`${prefix}MyMapsUrl`).value) || "";
    payload.kunjungan_pw = document.getElementById(`${prefix}KunjunganPw`).checked;
    payload.daerah_kelompok = document.getElementById(`${prefix}DaerahKelompok`).checked;
    payload.catatan_tetap = (document.getElementById(`${prefix}CatatanTetap`)?.value || "").trim();
  }

  if (!pemegang || isNewCycle) {
    payload.audit_notified_at = "";
    payload.audit_warned_at = "";
  }
  if (hasTipe1Access) payload.kdl = document.getElementById(`${prefix}KdlPeta`).value;
  if (hasBulkAccess) {
    payload.sudah_dicetak = Boolean(document.getElementById(`${prefix}SudahDicetak`)?.checked);
  }
  return payload;
}

function bindPrintPillJump(pillId, bodyId, chevId, wrapId, chkId) {
  document.getElementById(chkId)?.addEventListener("change", (e) => {
    setPrintStatusPill(document.getElementById(pillId), e.target.checked, {
      compact: pillId === "fmPrintStatusPill",
      clickable: hasBulkAccess
    });
  });

  document.getElementById(pillId)?.addEventListener("click", () => {
    if (!hasBulkAccess) return;
    const body = document.getElementById(bodyId);
    const chev = document.getElementById(chevId);
    const wrap = document.getElementById(wrapId);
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
}

bindPrintPillJump("mPrintStatusPill", "attrBody", "attrChevron", "fSudahDicetakWrap", "fSudahDicetak");
bindPrintPillJump("fmPrintStatusPill", "fmAttrBody", "fmAttrChevron", "fmSudahDicetakWrap", "fmSudahDicetak");

document.getElementById("saveBtn")?.addEventListener("click", async (e) => {
  if (!selectedId || !canEditThisTerritory(allTerritories[selectedId])) return;
  const tSnap = allTerritories[selectedId];
  const payload = buildPanelPayload("f", tSnap);
  if (!payload) return;

  await withButtonLock(e.currentTarget, async () => {
    await update(ref(db, `territories/${selectedId}`), payload);
    recordActivity("Simpan Peta", tSnap, payload.pemegang ? `Pemegang: ${payload.pemegang}` : "Status Tersedia");
    openDetail(selectedId);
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
    const payload = buildPanelPayload("f", t);
    if (!payload) return;
    const targetId = selectedId;
    savePromise = update(ref(db, `territories/${targetId}`), payload).then(() => {
      recordActivity("Simpan & Kirim WA", t, payload.pemegang ? `Pemegang: ${payload.pemegang}` : "Status Tersedia");
      if (selectedId === targetId) openDetail(targetId);
      showToast("Perubahan disimpan & membuka WhatsApp.", "success");
    });
  }

  const namaPeta = cleanTerritoryName(t);
  const pemegangVal = document.getElementById("fPemegang").value.trim();
  const tglMulaiVal = parseDDMMYYYYToISO(document.getElementById("fTglMulai").value) || document.getElementById("fTglMulai").value.trim();
  const catatanVal = document.getElementById("fCatatan").value.trim();
  const catatanTetapVal = (document.getElementById("fCatatanTetap")?.value || "").trim();
  const myMapsVal = safeHttpUrl(document.getElementById("fMyMapsUrl").value) || safeHttpUrl(t.mymaps_url);

  let mapsLink = "";
  if (myMapsVal) mapsLink = `🗺️ Peta My Maps: ${myMapsVal}`;
  else if (shareCoords && shareCoords.length > 0) {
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

  window.open(`https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`, "_blank");
  if (savePromise) savePromise.catch(() => showToast("Gagal menyimpan perubahan ke server.", "error"));
});

document.getElementById("auditContinueBtn")?.addEventListener("click", async (e) => {
  if (!selectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fPemegang").value.trim();
  if (!pemegang) return;
  const tSnap = allTerritories[selectedId];
  const today = getLocalDateStr(0);
  const tglMulaiIso = parseDDMMYYYYToISO(document.getElementById("fTglMulai").value) || today;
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
    openDetail(selectedId);
    showToast("Masa pengerjaan diperpanjang 4 bulan.", "success");
  }, "Memperpanjang...");
});

document.getElementById("finishBtn")?.addEventListener("click", () => {
  if (!selectedId || !canEditTerritory) return;
  const today = getLocalDateStr(0);
  setDDMMValue("fTglSelesai", "fTglSelesaiNative", today);
  setDDMMMax("fTglSelesaiNative", today);
  document.getElementById("holderActionRow").style.display = "none";
  document.getElementById("finishConfirmBox").style.display = "block";
});

document.getElementById("setFinishYesterdayBtn")?.addEventListener("click", () => {
  setDDMMValue("fTglSelesai", "fTglSelesaiNative", getLocalDateStr(-1));
});
document.getElementById("setFinishTodayBtn")?.addEventListener("click", () => {
  setDDMMValue("fTglSelesai", "fTglSelesaiNative", getLocalDateStr(0));
});
document.getElementById("cancelFinishBtn")?.addEventListener("click", () => {
  document.getElementById("finishConfirmBox").style.display = "none";
  document.getElementById("holderActionRow").style.display = "grid";
});

document.getElementById("confirmFinishBtn")?.addEventListener("click", async (e) => {
  if (!selectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fPemegang").value.trim();
  if (!pemegang) return;

  const rawSelesai = document.getElementById("fTglSelesai").value;
  const parsedSelesai = parseDDMMYYYYToISO(rawSelesai);
  if (rawSelesai.trim() && parsedSelesai === null) {
    showToast("Format tanggal Selesai harus dd/mm/yyyy (contoh: 28/11/2026).", "warning");
    return;
  }
  const tglSelesai = parsedSelesai || getLocalDateStr(0);
  const tglMulaiIso = parseDDMMYYYYToISO(document.getElementById("fTglMulai").value) || tglSelesai;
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
      tanggal_mulai: tglMulaiIso,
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
    if (selectedId === targetId) openDetail(targetId);

    showUndoToast(`Peta #${tBefore?.nomor || ""} dikembalikan.`, async () => {
      await update(ref(db, `territories/${targetId}`), snapshotFields);
      if (pushedKey) await remove(ref(db, `territories/${targetId}/riwayat/${pushedKey}`));
      recordActivity("Batalkan Selesai", tBefore, `Dikembalikan ke ${snapshotFields.pemegang}`);
      if (selectedId === targetId) openDetail(targetId);
      showToast("Pengembalian peta dibatalkan.", "info");
    });
  }, "Menyimpan...");
});

// === PETA SEBARAN FULLSCREEN + FLOATING EDITOR ===
function showFmToast(msg) {
  const toast = document.getElementById("fmSaveToast");
  const textEl = document.getElementById("fmSaveToastText");
  if (!toast || !textEl) return showToast(msg, "success");
  textEl.textContent = msg;
  toast.style.display = "flex";
  clearTimeout(fmToastTimer);
  fmToastTimer = setTimeout(() => {
    toast.style.display = "none";
  }, 2400);
}

function getPolygonStyle(t, isSelected) {
  return getFullMapPolygonStyle(t, {
    isSelected,
    colorMode: fullMapColorMode,
    isDark: document.documentElement.getAttribute("data-theme") === "dark"
  });
}

function syncFullMapModeUI() {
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

function highlightFullMapSelection() {
  Object.entries(fullMapPolygons).forEach(([id, poly]) => {
    const t = allTerritories[id];
    const isSelected = id === fmSelectedId;
    if (t) {
      poly.setStyle(getPolygonStyle(t, isSelected));
    } else {
      poly.setStyle({ weight: isSelected ? 4 : 2, fillOpacity: isSelected ? 0.42 : 0.25 });
    }
    if (isSelected) poly.bringToFront();
  });
}

function closeFmFloatingEditor() {
  fmSelectedId = null;
  document.getElementById("fmFloatingCard").style.display = "none";
  highlightFullMapSelection();
}

document.getElementById("fmCloseBtn")?.addEventListener("click", closeFmFloatingEditor);

function renderFmHistoryList(t) {
  const histEl = document.getElementById("fmHistoryList");
  const toggleBtn = document.getElementById("fmToggleEditHistoryBtn");
  const summaryEl = document.getElementById("fmHistorySummaryText");
  const chevEl = document.getElementById("fmHistoryChevron");
  const drawerEl = document.getElementById("fmHistoryDrawer");
  const entries = t.riwayat ? Object.entries(t.riwayat).reverse() : [];

  if (entries.length === 0) {
    summaryEl.textContent = "Belum ada riwayat pengerjaan.";
    chevEl.style.display = "none";
    drawerEl.style.display = "none";
    toggleBtn.style.display = "none";
    histEl.innerHTML = "";
    return;
  }

  const [, latest] = entries[0];
  const latestDateLabel = formatDateDDMMYYYY(latest.tanggal_kembali || latest.tanggal_mulai) || "-";
  summaryEl.textContent = `Riwayat (${entries.length}): Terakhir ${latest.pemegang} (${latestDateLabel})`;
  chevEl.style.display = "block";
  toggleBtn.style.display = hasTipe1Access ? "inline-flex" : "none";
  toggleBtn.textContent = fmEditHistoryMode ? "Selesai Kelola" : "Kelola Riwayat";

  histEl.innerHTML = entries.map(([histKey, r]) => {
    return `
      <div class="hist-item">
        <div style="min-width: 0; flex: 1;">
          <strong>${escapeHtml(r.pemegang)}</strong>
          <div style="color:var(--muted); font-size:0.72rem;">${escapeHtml(r.keterangan || "")}</div>
        </div>
        <div style="text-align:right; font-size:0.72rem; color:var(--muted); flex-shrink: 0;">
          ${escapeHtml(formatDateDDMMYYYY(r.tanggal_mulai) || "-")}<br>s/d ${escapeHtml(formatDateDDMMYYYY(r.tanggal_kembali) || "-")}
        </div>
        ${fmEditHistoryMode ? `
          <button type="button" class="btn-sm btn-logout js-del-hist" data-hist-key="${escapeHtml(histKey)}" data-hist-holder="${escapeHtml(r.pemegang || "")}" style="padding: 0.25rem 0.5rem; margin-left: 0.35rem; font-size: 0.72rem;">
            Hapus
          </button>
        ` : ""}
      </div>
    `;
  }).join("");
}

document.getElementById("fmToggleHistoryBarBtn")?.addEventListener("click", () => {
  const drawer = document.getElementById("fmHistoryDrawer");
  const chev = document.getElementById("fmHistoryChevron");
  if (!document.getElementById("fmHistoryList").innerHTML.trim()) return;
  const isOpen = drawer.style.display === "block";
  drawer.style.display = isOpen ? "none" : "block";
  chev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
});

document.getElementById("fmToggleEditHistoryBtn")?.addEventListener("click", () => {
  if (!fmSelectedId || !allTerritories[fmSelectedId]) return;
  fmEditHistoryMode = !fmEditHistoryMode;
  renderFmHistoryList(allTerritories[fmSelectedId]);
});

window.deleteFmHistoryItem = async function (histKey, pemegangName) {
  if (!fmSelectedId || !hasTipe1Access) return;
  const ok = await showConfirm(`Hapus permanen catatan riwayat atas nama "${pemegangName}"?`, {
    title: "Hapus Riwayat",
    confirmText: "Hapus"
  });
  if (!ok) return;
  const tSnap = allTerritories[fmSelectedId];
  await remove(ref(db, `territories/${fmSelectedId}/riwayat/${histKey}`));
  recordActivity("Hapus Riwayat", tSnap, pemegangName);
  showToast("Catatan riwayat dihapus.", "info");
};

document.getElementById("fmToggleAttrBtn")?.addEventListener("click", () => {
  const body = document.getElementById("fmAttrBody");
  const chev = document.getElementById("fmAttrChevron");
  const isOpen = body.style.display === "block";
  body.style.display = isOpen ? "none" : "block";
  chev.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
});

window.openFmFloatingEditor = function (id, preserveToast = false) {
  fmSelectedId = id;
  fmEditHistoryMode = false;
  const t = allTerritories[id];
  if (!t) return;

  highlightFullMapSelection();

  const card = document.getElementById("fmFloatingCard");
  card.style.display = "block";
  if (!preserveToast) {
    document.getElementById("fmSaveToast").style.display = "none";
  }

  document.getElementById("fmKdlBadge").textContent = t.kdl || "Belum Masuk KDL";
  setPrintStatusPill(document.getElementById("fmPrintStatusPill"), Boolean(t.sudah_dicetak), {
    compact: true,
    clickable: hasBulkAccess
  });
  const numPrefix = t.nomor ? `#${t.nomor} — ` : "";
  document.getElementById("fmNama").textContent = `${numPrefix}${cleanTerritoryName(t)}`;

  const openMyMapsBtn = document.getElementById("fmOpenMyMapsBtn");
  const openMyMapsText = document.getElementById("fmOpenMyMapsText");
  const hasMyMaps = Boolean(safeHttpUrl(t.mymaps_url));
  const hasCoords = hasKoordinat(t);
  if (hasMyMaps || hasCoords) {
    openMyMapsBtn.style.display = "inline-flex";
    openMyMapsText.textContent = hasMyMaps ? "My Maps" : "Maps";
  } else {
    openMyMapsBtn.style.display = "none";
  }

  const inpPemegang = document.getElementById("fmPemegang");
  const inpCatatan = document.getElementById("fmCatatan");
  const inpCatatanTetap = document.getElementById("fmCatatanTetap");

  inpPemegang.value = t.pemegang || "";
  setDDMMValue("fmTglMulai", "fmTglMulaiNative", t.tanggal_mulai || "");
  inpCatatan.value = t.catatan || "";
  if (inpCatatanTetap) inpCatatanTetap.value = t.catatan_tetap || "";

  document.getElementById("fmNamaDaerah").value = t.nama || "";
  document.getElementById("fmKategori").value = t.kategori || "Umum";
  document.getElementById("fmKdlPeta").value = t.kdl || "";
  document.getElementById("fmMyMapsUrl").value = t.mymaps_url || "";
  document.getElementById("fmKunjunganPw").checked = Boolean(t.kunjungan_pw);
  document.getElementById("fmDaerahKelompok").checked = Boolean(t.daerah_kelompok);
  const fmPrintChk = document.getElementById("fmSudahDicetak");
  const fmPrintWrap = document.getElementById("fmSudahDicetakWrap");
  if (fmPrintChk) fmPrintChk.checked = Boolean(t.sudah_dicetak);
  if (fmPrintWrap) fmPrintWrap.style.display = hasBulkAccess ? "flex" : "none";

  document.getElementById("fmAttrBody").style.display = "none";
  document.getElementById("fmAttrChevron").style.transform = "rotate(0deg)";
  document.getElementById("fmHistoryDrawer").style.display = "none";
  document.getElementById("fmFinishConfirmBox").style.display = "none";
  document.getElementById("fmHistoryChevron").style.transform = "rotate(0deg)";

  const canEdit = canEditThisTerritory(t);
  inpPemegang.disabled = !canEdit;
  setDDMMDisabled("fmTglMulai", "fmTglMulaiPickerBtn", !canEdit);
  inpCatatan.disabled = !canEdit;
  if (inpCatatanTetap) inpCatatanTetap.disabled = !canEditTerritory;

  document.getElementById("fmAttrPanel").style.display = canEditTerritory ? "block" : "none";
  document.getElementById("fmKdlField").style.display = hasTipe1Access ? "block" : "none";

  document.getElementById("fmViewOnlyNotice").style.display = canEdit ? "none" : "flex";
  document.getElementById("fmSaveBtn").style.display = canEdit ? "inline-flex" : "none";
  document.getElementById("fmPrimaryActionRow").style.gridTemplateColumns = canEdit ? "1fr 1fr" : "1fr";

  const hasHolder = t.pemegang && t.pemegang.trim() !== "";
  document.getElementById("fmHolderActionRow").style.display = (canEditTerritory && hasHolder) ? "grid" : "none";

  refreshFmDuePill();
  renderFmHistoryList(t);
};

document.getElementById("fmOpenMyMapsBtn")?.addEventListener("click", async () => {
  if (!fmSelectedId) return;
  const t = allTerritories[fmSelectedId];
  if (!t) return;

  const myMapsUrl = safeHttpUrl(document.getElementById("fmMyMapsUrl")?.value) || safeHttpUrl(t.mymaps_url);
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

document.getElementById("fmSaveBtn")?.addEventListener("click", async (e) => {
  if (!fmSelectedId || !canEditThisTerritory(allTerritories[fmSelectedId])) return;
  const tSnap = allTerritories[fmSelectedId];
  const payload = buildPanelPayload("fm", tSnap);
  if (!payload) return;

  await withButtonLock(e.currentTarget, async () => {
    await update(ref(db, `territories/${fmSelectedId}`), payload);
    recordActivity("Simpan Peta", tSnap, payload.pemegang ? `Pemegang: ${payload.pemegang}` : "Status Tersedia");
    openFmFloatingEditor(fmSelectedId, true);
    showFmToast("Perubahan berhasil disimpan.");
  });
});

document.getElementById("fmShareWaBtn")?.addEventListener("click", async () => {
  if (!fmSelectedId) return;
  const t = allTerritories[fmSelectedId];
  if (!t) return;
  const shareCoords = hasKoordinat(t) ? (getCachedKoordinat(fmSelectedId, t) || await loadKoordinat(fmSelectedId, t)) : null;

  let savePromise = null;
  if (canEditThisTerritory(t)) {
    const payload = buildPanelPayload("fm", t);
    if (!payload) return;
    const targetId = fmSelectedId;
    savePromise = update(ref(db, `territories/${targetId}`), payload).then(() => {
      recordActivity("Simpan & Kirim WA", t, payload.pemegang ? `Pemegang: ${payload.pemegang}` : "Status Tersedia");
      if (fmSelectedId === targetId) openFmFloatingEditor(targetId, true);
      showFmToast("Perubahan disimpan & membuka WhatsApp.");
    });
  }

  const namaPeta = cleanTerritoryName(t);
  const pemegangVal = document.getElementById("fmPemegang").value.trim();
  const tglMulaiVal = parseDDMMYYYYToISO(document.getElementById("fmTglMulai").value) || document.getElementById("fmTglMulai").value.trim();
  const catatanVal = document.getElementById("fmCatatan").value.trim();
  const catatanTetapVal = (document.getElementById("fmCatatanTetap")?.value || "").trim();
  const myMapsVal = safeHttpUrl(document.getElementById("fmMyMapsUrl").value) || safeHttpUrl(t.mymaps_url);

  let mapsLink = "";
  if (myMapsVal) mapsLink = `🗺️ Peta My Maps: ${myMapsVal}`;
  else if (shareCoords && shareCoords.length > 0) {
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

  window.open(`https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`, "_blank");
  if (savePromise) savePromise.catch(() => showToast("Gagal menyimpan perubahan ke server.", "error"));
});

document.getElementById("fmAuditContinueBtn")?.addEventListener("click", async (e) => {
  if (!fmSelectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fmPemegang").value.trim();
  if (!pemegang) return;
  const tSnap = allTerritories[fmSelectedId];
  const today = getLocalDateStr(0);
  const tglMulaiIso = parseDDMMYYYYToISO(document.getElementById("fmTglMulai").value) || today;
  const baseDue = tSnap?.jatuh_tempo_audit || addFourMonths(tglMulaiIso);

  await withButtonLock(e.currentTarget, async () => {
    await push(ref(db, `territories/${fmSelectedId}/riwayat`), {
      pemegang,
      tanggal_mulai: tglMulaiIso,
      keterangan: `Audit 4 Bln (${formatDateDDMMYYYY(baseDue)}): Lanjut`,
      tanggal_kembali: baseDue
    });
    await update(ref(db, `territories/${fmSelectedId}`), {
      tanggal_mulai: baseDue,
      jatuh_tempo_audit: addFourMonths(baseDue),
      audit_notified_at: "",
      audit_warned_at: ""
    });
    recordActivity("Perpanjang 4 Bln", tSnap, `Pemegang: ${pemegang}`);
    openFmFloatingEditor(fmSelectedId, true);
    showFmToast("Masa pengerjaan diperpanjang 4 bulan.");
  }, "Memperpanjang...");
});

document.getElementById("fmFinishBtn")?.addEventListener("click", () => {
  if (!fmSelectedId || !canEditTerritory) return;
  const today = getLocalDateStr(0);
  setDDMMValue("fmTglSelesai", "fmTglSelesaiNative", today);
  setDDMMMax("fmTglSelesaiNative", today);
  document.getElementById("fmHolderActionRow").style.display = "none";
  document.getElementById("fmFinishConfirmBox").style.display = "block";
});

document.getElementById("fmSetFinishYesterdayBtn")?.addEventListener("click", () => {
  setDDMMValue("fmTglSelesai", "fmTglSelesaiNative", getLocalDateStr(-1));
});
document.getElementById("fmSetFinishTodayBtn")?.addEventListener("click", () => {
  setDDMMValue("fmTglSelesai", "fmTglSelesaiNative", getLocalDateStr(0));
});
document.getElementById("fmCancelFinishBtn")?.addEventListener("click", () => {
  document.getElementById("fmFinishConfirmBox").style.display = "none";
  document.getElementById("fmHolderActionRow").style.display = "grid";
});

document.getElementById("fmConfirmFinishBtn")?.addEventListener("click", async (e) => {
  if (!fmSelectedId || !canEditTerritory) return;
  const pemegang = document.getElementById("fmPemegang").value.trim();
  if (!pemegang) return;

  const rawSelesai = document.getElementById("fmTglSelesai").value;
  const parsedSelesai = parseDDMMYYYYToISO(rawSelesai);
  if (rawSelesai.trim() && parsedSelesai === null) {
    showToast("Format tanggal Selesai harus dd/mm/yyyy (contoh: 28/11/2026).", "warning");
    return;
  }
  const tglSelesai = parsedSelesai || getLocalDateStr(0);
  const tglMulaiIso = parseDDMMYYYYToISO(document.getElementById("fmTglMulai").value) || tglSelesai;
  const targetId = fmSelectedId;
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
      tanggal_mulai: tglMulaiIso,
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
    document.getElementById("fmFinishConfirmBox").style.display = "none";
    if (fmSelectedId === targetId) openFmFloatingEditor(targetId, true);

    showUndoToast(`Peta #${tBefore?.nomor || ""} dikembalikan.`, async () => {
      await update(ref(db, `territories/${targetId}`), snapshotFields);
      if (pushedKey) await remove(ref(db, `territories/${targetId}/riwayat/${pushedKey}`));
      recordActivity("Batalkan Selesai", tBefore, `Dikembalikan ke ${snapshotFields.pemegang}`);
      if (fmSelectedId === targetId) openFmFloatingEditor(targetId, true);
      showToast("Pengembalian peta dibatalkan.", "info");
    });
  }, "Menyimpan...");
});

function syncFullMapLabels() {
  syncPolygonNumLabels(fullMap, fullMapLabelGroup, fullMapPolygons, allTerritories);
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
        renderFullMap(false);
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
        renderFullMap(true);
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
  renderFullMap(true);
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
      if (isFullMapOpen()) renderFullMap(false);
    });
  return koordinatSiapPromise;
}

function renderFullMap(shouldRefit = false) {
  ensureKoordinatSiap();
  if (!fullMap) {
    fullMap = L.map("fullMapCanvas", { preferCanvas: true }).setView([-6.89, 109.25], 11);
    attachMapLayerToggle(fullMap, document.getElementById("fullMapCanvas"));
    fullMapLayerGroup = L.layerGroup().addTo(fullMap);
    fullMapLabelGroup = L.layerGroup().addTo(fullMap);
    fullMapLuarKotaGroup = L.layerGroup().addTo(fullMap);
    fullMap.on("zoomend", syncFullMapLabels);
    shouldRefit = true;
  }
  fullMap.invalidateSize();
  fullMapLayerGroup.clearLayers();
  fullMapLuarKotaGroup?.clearLayers();
  fullMapPolygons = {};

  const kdlFilter = document.getElementById("fullMapKdlSelect").value;
  const statusFilter = document.getElementById("fullMapStatusSelect").value;
  const printFilter = document.getElementById("fullMapPrintSelect")?.value || "ALL";
  const boundsList = [];

  syncFullMapModeUI();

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

    let statusLabel = "Kosong";
    if (due) statusLabel = `Perlu Audit (${t.pemegang})`;
    else if (warn) statusLabel = `Segera Audit (${t.pemegang})`;
    else if (isWorking) statusLabel = `Aktif (${t.pemegang})`;
    else if (hasHistory) statusLabel = "Selesai";

    const printLabel = t.sudah_dicetak ? "Sudah Dicetak" : "Belum Dicetak";
    const isSelected = t.id === fmSelectedId;
    const poly = L.polygon(koordinat, getPolygonStyle(t, isSelected));

    poly.bindTooltip(`<strong>#${escapeHtml(t.nomor)} ${escapeHtml(cleanTerritoryName(t))}</strong><br>${escapeHtml(statusLabel)} • ${printLabel}`, { sticky: true });
    poly.on("click", (e) => {
      L.DomEvent.stopPropagation(e);
      openFmFloatingEditor(t.id);
    });

    poly.addTo(fullMapLayerGroup);
    fullMapPolygons[t.id] = poly;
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
      });
      poly.bindTooltip(escapeHtml(rec.nama), {
        permanent: true,
        direction: "center",
        className: "lk-poly-label",
        interactive: false
      });
      poly.bindPopup(
        `<strong>${escapeHtml(rec.nama)}</strong><br>Daerah ${escapeHtml(LUAR_KOTA_LABEL)}<br><a href="desktop.html?page=pageLuarKota" style="color:var(--primary);font-weight:700;text-decoration:underline;">Buka halaman ${escapeHtml(LUAR_KOTA_LABEL)}</a>`
      );
      poly.addTo(fullMapLuarKotaGroup);
      boundsList.push(poly.getBounds());
    });
  }

  if ((shouldRefit || !fullMapInitialFitted) && boundsList.length > 0) {
    const groupBounds = boundsList.reduce((acc, b) => acc.extend(b), L.latLngBounds(boundsList[0]));
    fullMap.fitBounds(groupBounds, { padding: [30, 30] });
    fullMapInitialFitted = true;
  }
  syncFullMapLabels();
}

async function searchAndFlyFullMap(showNotFound = false) {
  const q = (document.getElementById("fullMapSearchInput")?.value || "").trim();
  if (!q || !fullMap) return;

  const match = findMapSearchMatch(allTerritories, q, isMyTerritory);
  if (!match) {
    if (showNotFound) showToast("Peta dengan kata kunci tersebut tidak ditemukan.", "info");
    return;
  }

  if (!fullMapPolygons[match.id] && hasKoordinat(match)) {
    await loadKoordinat(match.id, match);
  }

  if (!fullMapPolygons[match.id]) {
    const kdlEl = document.getElementById("fullMapKdlSelect");
    const statusEl = document.getElementById("fullMapStatusSelect");
    const printEl = document.getElementById("fullMapPrintSelect");
    if (kdlEl && !kdlEl.disabled) kdlEl.value = "ALL";
    if (statusEl) statusEl.value = "ALL";
    if (printEl) printEl.value = "ALL";
    renderFullMap(false);
  }

  const poly = fullMapPolygons[match.id];
  if (poly) {
    fullMap.fitBounds(poly.getBounds(), { padding: [70, 70], maxZoom: 17 });
    fullMapInitialFitted = true;
    openFmFloatingEditor(match.id);
  }
}

const fullMapSearchInput = document.getElementById("fullMapSearchInput");
fullMapSearchInput?.addEventListener("input", debounce(() => searchAndFlyFullMap(false), 260));
fullMapSearchInput?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    searchAndFlyFullMap(true);
  }
});

document.getElementById("fullMapKdlSelect")?.addEventListener("change", () => renderFullMap(true));
document.getElementById("fullMapStatusSelect")?.addEventListener("change", () => renderFullMap(true));
document.getElementById("fullMapPrintSelect")?.addEventListener("change", () => renderFullMap(true));
document.querySelectorAll("#fullMapColorModeGroup .fm-mode-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    fullMapColorMode = btn.dataset.fmMode === "print" ? "print" : "status";
    localStorage.setItem("terita_fm_color_mode", fullMapColorMode);
    syncFullMapModeUI();
    highlightFullMapSelection();
  });
});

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
  document.getElementById("selectedCount").textContent = count;
  document.getElementById("bulkSelectedBadge").textContent = `${count} dipilih`;
  const isBulkActive = document.getElementById("pageBulk").style.display === "block";
  document.getElementById("bulkActionBar").style.display = (isBulkActive && count > 0) ? "flex" : "none";
}

function renderBulkList() {
  if (!hasBulkAccess) return;
  const container = document.getElementById("bulkTerritoryList");
  const filtered = getBulkFilteredTerritories();
  if (filtered.length === 0) {
    container.innerHTML = `<div style="padding: 2rem; text-align: center; color: var(--muted);">Tidak ada peta ditemukan.</div>`;
    return;
  }
  container.innerHTML = filtered.map(t => {
    const checked = selectedBulkIds.has(t.id) ? "checked" : "";
    const idAttr = escapeHtml(t.id);
    return `
      <div class="list-item" data-bulk-id="${idAttr}">
        <input type="checkbox" class="bulk-check" ${checked}>
        <div class="item-left">
          <span class="item-num">#${escapeHtml(t.nomor)}</span>
          <div class="item-info">
            <div class="item-title-row">
              <div class="item-title">${escapeHtml(cleanTerritoryName(t))}</div>
              ${t.kunjungan_pw ? `<span class="pw-tag">KPW</span>` : ""}
              ${t.daerah_kelompok ? `<span class="dk-tag">Kelompok</span>` : ""}
            </div>
            <div class="item-sub">${escapeHtml(formatShortKdl(t.kdl))} • ${escapeHtml(t.kategori || "Umum")}${t.pemegang ? ` • ${escapeHtml(t.pemegang)}` : ""}</div>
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
  const raw = document.getElementById("bulkRangeInput").value.trim();
  if (!raw) return;
  const targetNums = new Set();
  raw.split(",").forEach(part => {
    const clean = part.trim();
    if (clean.includes("-")) {
      const [s, e] = clean.split("-").map(Number);
      if (!isNaN(s) && !isNaN(e) && s <= e) for (let i = s; i <= e; i++) targetNums.add(i);
    } else {
      const n = Number(clean);
      if (!isNaN(n)) targetNums.add(n);
    }
  });
  Object.values(allTerritories).forEach(t => {
    if (targetNums.has(parseInt(t.nomor, 10))) selectedBulkIds.add(t.id);
  });
  renderBulkList();
});

document.getElementById("bulkSelectAllBtn")?.addEventListener("click", () => {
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
  const [actionType, actionVal] = document.getElementById("bulkTargetAction").value.split(":");
  if (actionType === "reset") {
    const ok = await showConfirm(`Reset ${selectedBulkIds.size} peta terpilih menjadi Kosong?`, {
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

// === NAVIGASI HALAMAN & SHORTCUT ===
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

  currentDesktopPage = pageId;
  persistDesktopUiState();

  ["pageHome", "pageTerritories", "pageFullMap", "pageMembers", "pageKpw", "pageLuarKota", "pageKelolaLuarKota", "pageImportMaps", "pageBulk"].forEach(p => {
    const el = document.getElementById(p);
    if (el) el.style.display = (p === pageId) ? "block" : "none";
  });

  navbar.setActive(pageId);

  if (pageId === "pageBulk") renderBulkList();
  if (pageId === "pageMembers") ensureMembers();
  if (pageId === "pageFullMap") {
    clearFailedKoordinat();
    if (luarKotaFeatureActive) ensureLuarKotaRecords();
    setTimeout(() => renderFullMap(false), 60);
  }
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

document.getElementById("membersBackBtn")?.addEventListener("click", () => switchPage("pageHome"));

document.getElementById("switchMobileBtn")?.addEventListener("click", () => {
  sessionStorage.removeItem("forceMode");
  sessionStorage.setItem("forceMode", "mobile");
  window.location.replace("dashboard.html" + window.location.search);
});

document.getElementById("homeGoTerritoriesBtn")?.addEventListener("click", () => {
  statusQuickFilter = "work";
  renderList();
  switchPage("pageTerritories");
});
document.getElementById("homeQuickManageBtn")?.addEventListener("click", () => switchPage("pageTerritories"));
document.getElementById("homeQuickMapBtn")?.addEventListener("click", () => switchPage("pageFullMap"));

// Filter Modal
document.getElementById("openFilterModalBtn")?.addEventListener("click", () => {
  updateFilterUI();
  document.getElementById("filterModal").style.display = "flex";
});
document.getElementById("closeFilterModalBtn")?.addEventListener("click", () => {
  document.getElementById("filterModal").style.display = "none";
});
document.querySelectorAll("#filterKdlGroup .fchip").forEach(b => b.addEventListener("click", () => { activeKdlFilter = b.dataset.kdl; updateFilterUI(); }));
document.querySelectorAll("#filterPrintGroup .fchip").forEach(b => b.addEventListener("click", () => { printQuickFilter = b.dataset.print; updateFilterUI(); }));
document.querySelectorAll("#filterStatusGroup .fchip").forEach(b => b.addEventListener("click", () => { statusQuickFilter = b.dataset.status; updateFilterUI(); }));
document.querySelectorAll("#filterKategoriGroup .fchip").forEach(b => b.addEventListener("click", () => { kategoriQuickFilter = b.dataset.kategori; updateFilterUI(); }));
document.querySelectorAll("#filterTipeGroup .fchip").forEach(b => b.addEventListener("click", () => { tagQuickFilter = b.dataset.tipe; updateFilterUI(); }));
document.querySelectorAll("#filterExtraGroup .fchip").forEach(b => b.addEventListener("click", () => { extraQuickFilter = b.dataset.extra; updateFilterUI(); }));
document.querySelectorAll("#filterSortGroup .fchip").forEach(b => b.addEventListener("click", () => { sortQuickMode = b.dataset.sort || "num_asc"; updateFilterUI(); }));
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
document.getElementById("resetFilterModalBtn")?.addEventListener("click", () => { resetAllFilters(); document.getElementById("filterModal").style.display = "none"; });
document.getElementById("resetFilterQuickBtn")?.addEventListener("click", resetAllFilters);

document.getElementById("searchInput")?.addEventListener("input", debounce(renderList, 150));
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

// Keyboard shortcuts: Esc untuk menutup modal/panel, Ctrl+K atau '/' untuk fokus pencarian
initModalDismissals(() => {
  if (document.getElementById("fmFloatingCard")?.style.display === "block") {
    closeFmFloatingEditor();
  }
});

document.addEventListener("keydown", (e) => {
  const isTyping = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    switchPage("pageTerritories");
    setTimeout(() => document.getElementById("searchInput")?.focus(), 40);
  } else if (e.key === "/" && !isTyping) {
    const terrPage = document.getElementById("pageTerritories");
    if (terrPage && terrPage.style.display !== "none") {
      e.preventDefault();
      document.getElementById("searchInput")?.focus();
    }
  }
});

// === TEMA GELAP / TERANG ===
// Tombol & penerapan tema dipegang js/navbar.js; di sini cukup sinkronkan warna peta.
window.addEventListener("terita:themechange", () => {
  if (document.getElementById("pageFullMap")?.style.display === "block") {
    highlightFullMapSelection();
  }
});

// === S-13 LOGS & EXPORT ===
document.getElementById("toggleS13LogBtn")?.addEventListener("click", () => {
  const listEl = document.getElementById("s13LogList");
  const chevEl = document.getElementById("s13LogChevron");
  if (!listEl.innerHTML.trim()) return;
  const isOpen = listEl.style.display === "flex";
  listEl.style.display = isOpen ? "none" : "flex";
  chevEl.style.transform = isOpen ? "rotate(0deg)" : "rotate(180deg)";
});

function listenS13Logs() {
  if (!hasTipe1Access) return;
  onValue(query(ref(db, "s13_logs"), limitToLast(5)), (snap) => {
    const logs = Object.values(snap.val() || {}).sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));
    const lastBarText = document.getElementById("s13LastLogText");
    const logListEl = document.getElementById("s13LogList");
    const chevEl = document.getElementById("s13LogChevron");

    if (logs.length === 0) {
      lastBarText.textContent = "Belum ada riwayat generate S-13.";
      logListEl.innerHTML = "";
      logListEl.style.display = "none";
      chevEl.style.display = "none";
      return;
    }

    const latest = logs[0];
    lastBarText.textContent = `Log Generate: ${latest.nama} pada ${formatIndoTimestamp(latest.timestamp)}`;
    chevEl.style.display = "block";
    logListEl.innerHTML = logs.slice(0, 5).map(item => `
      <div class="hist-item">
        <div style="min-width: 0; flex: 1;">
          <strong>${escapeHtml(item.nama)}</strong> <span class="role-tag" style="margin-left: 0.25rem;">${escapeHtml(item.role_label)}</span>
          <div style="color: var(--muted); font-size: 0.72rem; margin-top: 0.12rem;">Tahun Dinas ${escapeHtml(item.tahun_dinas)} • ${escapeHtml(item.kdl === "ALL" || !item.kdl ? "Semua KDL" : item.kdl)}</div>
        </div>
        <div style="text-align: right; font-size: 0.72rem; color: var(--muted);">${escapeHtml(formatIndoTimestamp(item.timestamp))}</div>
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
    await push(ref(db, "s13_logs"), {
      nama: currentProfile.name || currentUser.email.split("@")[0],
      email: currentUser.email.toLowerCase(),
      role_label: TIPE1_LABELS[currentProfile.role_daerah] || "Hamba Daerah",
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
    listEl.innerHTML = `<div style="padding: 1.5rem 1rem; text-align: center; color: var(--muted); font-size: 0.84rem;">Belum ada catatan aktivitas terbaru.</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(item => `
    <div class="hist-item">
      <div style="min-width: 0; flex: 1;">
        <strong>${escapeHtml(item.actor_name || "Pengguna")}</strong>
        <span class="role-tag" style="margin-left: 0.25rem;">${escapeHtml(item.action || "Update")}</span>
        <div style="font-size: 0.78rem; color: var(--text); margin-top: 0.18rem;">
          ${item.territory_nomor && item.territory_nomor !== "-" ? `#${escapeHtml(item.territory_nomor)} ` : ""}${escapeHtml(item.territory_nama || "-")}${item.detail ? ` • ${escapeHtml(item.detail)}` : ""}
        </div>
      </div>
      <div style="text-align: right; font-size: 0.72rem; color: var(--muted); flex-shrink: 0;">${escapeHtml(formatIndoTimestamp(item.timestamp))}</div>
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
  document.getElementById("auditLogModal").style.display = "flex";
});
document.getElementById("closeAuditLogBtn")?.addEventListener("click", () => {
  document.getElementById("auditLogModal").style.display = "none";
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
  if (totalNotif > 0) {
    badgeEl.textContent = totalNotif > 99 ? "99+" : totalNotif;
    badgeEl.style.display = "flex";
  } else {
    badgeEl.style.display = "none";
  }

  const container = document.getElementById("notifListContainer");
  const subtitleEl = document.getElementById("notifSubtitle");
  const viewAllBtn = document.getElementById("notifViewAllDueBtn");

  if (totalNotif === 0) {
    subtitleEl.textContent = "Semua kartu terpantau aman";
    viewAllBtn.style.display = "none";
    container.innerHTML = `<div style="padding: 1.75rem 1rem; text-align: center; color: var(--muted); font-size: 0.84rem;">Belum ada notifikasi penting saat ini.</div>`;
    return;
  }

  subtitleEl.textContent = `${totalNotif} pemberitahuan perlu ditindaklanjuti`;
  viewAllBtn.style.display = (dueCards.length + warnCards.length) > 0 ? "flex" : "none";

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
          <div class="item-sub">Ada ${unassignedCount} peta belum diatur wilayah KDL-nya. Klik untuk cek.</div>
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
  document.getElementById("notifModal").style.display = "none";
};
document.getElementById("notifBellBtn")?.addEventListener("click", () => {
  renderNotifications();
  document.getElementById("notifModal").style.display = "flex";
});
document.getElementById("closeNotifModalBtn")?.addEventListener("click", closeNotifModal);
document.getElementById("notifViewAllDueBtn")?.addEventListener("click", () => {
  closeNotifModal();
  openFilteredList("ATTENTION");
});
