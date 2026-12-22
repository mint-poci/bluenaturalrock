// ============================================================
// NAVBAR BERSAMA TERITA
// Satu sumber markup + perilaku navbar untuk:
//   - dashboard.html (mobile app)  -> variant: "mobile"
//   - desktop.html   (desktop app) -> variant: "desktop"
//   - halaman alat (import-mymaps, luar-kota, kelola-luar-kota) -> variant: "tool"
//
// Tab fitur (Luar Kota, dan nanti KPW) muncul otomatis kalau:
//   1) user Tipe 1, 2) saklar settings/fitur/<flag> bernilai true,
//   3) (khusus tab in-app seperti KPW) section halamannya ada di DOM.
// ============================================================

import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { ref, onValue, get } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { auth, db, SUPER_ADMIN } from "./firebase-config.js";
import { TIPE1_LABELS, emailToKey, getInitials, escapeHtml } from "./core.js";
import { LUAR_KOTA_LABEL, FEATURE_FLAG, FEATURE_SETTINGS_PATH, EDIT_ROLES } from "./luar-kota-core.js";
import { initToolExtras } from "./tool-extras.js";

const THEME_KEY = "theme";
const MOON_SVG = `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`;
const SUN_SVG = `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>`;

const ICONS = {
  home: `<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>`,
  map: `<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>`,
  pin: `<circle cx="12" cy="10" r="3"/><path d="M12 21.7C17.3 17 20 13 20 10a8 8 0 1 0-16 0c0 3 2.7 6.9 8 11.7z"/>`,
  flag: `<path d="M5 22V4"/><polygon points="5 4 16 4 14 8 16 12 5 12"/>`,
  check: `<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>`,
  calendar: `<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><path d="M9 16l2 2 4-4"/>`,
  users: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>`,
  mapTool: `<path d="M9 20l-5.447-2.724A1 1 0 0 1 3 16.382V5.618a1 1 0 0 1 1.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0 0 21 18.382V7.618a1 1 0 0 0-.553-.894L15 4m0 13V4m0 0L9 7"/>`,
  sliders: `<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>`,
  user: `<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>`,
  logout: `<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>`,
  desktop: `<rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>`,
  mobile: `<rect x="5" y="2" width="14" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>`,
  clock: `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`,
  bell: `<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>`
};

const BASE_TABS = [
  { id: "pageHome", label: "Beranda", labelDesktop: "Beranda", icon: ICONS.home },
  { id: "pageTerritories", label: "Daftar", labelDesktop: "Daftar Peta", icon: ICONS.map },
  { id: "pageFullMap", label: "Sebaran", labelDesktop: "Peta Sebaran", icon: ICONS.pin }
];

// Tab yang menyala mengikuti saklar settings/fitur/<flag>.
// defaultOn dipakai kalau flag belum pernah ditulis: Luar Kota default mati,
// sedangkan KPW default tampil (sesuai perilaku branch Fitur-KPW yang belum
// punya saklar) begitu section #pageKpw ada di halaman.
const FEATURE_TABS = [
  {
    id: "pageLuarKota",
    flag: FEATURE_FLAG,
    defaultOn: false,
    label: LUAR_KOTA_LABEL,
    labelDesktop: LUAR_KOTA_LABEL,
    inApp: true,
    requireSection: true,
    showOnTool: true,
    icon: ICONS.flag
  },
  // Slot KPW: otomatis tampil setelah halaman KPW (#pageKpw) ada di app.
  // Bisa dimatikan lewat settings/fitur/kpw = false bila nanti diperlukan.
  {
    id: "pageKpw",
    flag: "kpw",
    defaultOn: true,
    label: "KPW",
    labelDesktop: "KPW",
    inApp: true,
    requireSection: true,
    icon: ICONS.calendar
  }
];

const BULK_TAB = { id: "pageBulk", label: "Bulk", labelDesktop: "Bulk Editor", icon: ICONS.check };

function appUrlFor(pageId) {
  const wide = Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 0) >= 1024;
  const target = wide ? "desktop.html" : "dashboard.html";
  if (!pageId || pageId === "pageHome") return target;
  return `${target}?page=${encodeURIComponent(pageId)}`;
}

function applyStoredTheme() {
  const saved = localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", saved);
  return saved;
}

function syncThemeIcon() {
  const iconEl = document.getElementById("themeIcon");
  if (!iconEl) return;
  iconEl.innerHTML = document.documentElement.getAttribute("data-theme") === "dark" ? SUN_SVG : MOON_SVG;
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function showItem(id, visible) {
  const el = document.getElementById(id);
  if (!el) return;
  el.style.display = visible ? "flex" : "none";
}

function profileHtml(variant) {
  const chevron = variant === "desktop"
    ? `<svg class="ico ico-sm" viewBox="0 0 24 24" style="width:14px;height:14px;opacity:0.7;"><polyline points="6 9 12 15 18 9"/></svg>`
    : "";
  return `
  <div class="profile-menu-wrap" id="profileMenuWrap">
    <button class="profile-avatar-btn" id="profileMenuBtn" type="button" aria-label="Menu Profil" title="Profil & Akun">
      <span class="profile-avatar-circle" id="profileAvatarInitials">U</span>
      ${chevron}
    </button>
    <div class="profile-dropdown" id="profileDropdown">
      <div class="profile-dropdown-header">
        <div class="profile-dropdown-name" id="profileDropdownName">Pengguna Terita</div>
        <div class="profile-dropdown-sub" id="profileDropdownEmail">-</div>
      </div>
      <button class="profile-dropdown-item" id="openProfileModalBtn" type="button">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.user}</svg>
        <span>Edit Profil</span>
      </button>
      <button class="profile-dropdown-item" id="openMembersBtn" data-nav-page="pageMembers" type="button" style="display: none;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.users}</svg>
        <span>Anggota</span>
      </button>
      <a class="profile-dropdown-item" id="openImportToolMenu" href="import-mymaps.html" style="display: none; text-decoration: none;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.mapTool}</svg>
        <span>Alat Peta</span>
      </a>
      <a class="profile-dropdown-item" id="openKelolaLuarKotaMenu" href="kelola-luar-kota.html" style="display: none; text-decoration: none;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.sliders}</svg>
        <span id="openKelolaLuarKotaText">Kelola ${escapeHtml(LUAR_KOTA_LABEL)}</span>
      </a>
      <div class="profile-dropdown-divider"></div>
      <button class="profile-dropdown-item danger" id="logoutBtn" data-nav-logout type="button">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.logout}</svg>
        <span>Keluar</span>
      </button>
    </div>
  </div>`;
}

function themeButtonHtml() {
  return `<button class="btn-icon" id="themeToggle" type="button" aria-label="Ganti Tema">
    <svg class="ico ico-sm" id="themeIcon" viewBox="0 0 24 24">${MOON_SVG}</svg>
  </button>`;
}

function mobileTopNavHtml() {
  return `
  <nav class="top-nav" id="appTopNav">
    <div class="brand">
      <svg class="ico" viewBox="0 0 24 24">${ICONS.map}</svg>
      <span id="headerTitle">Terita</span>
    </div>
    <div class="nav-actions">
      <span class="net-pill" id="netStatusPill"><span class="net-pill-dot"></span>Offline</span>
      <button class="btn-sm" id="switchDesktopBtn" type="button" style="display: none; background: rgba(37, 99, 235, 0.12); color: var(--primary); border-color: rgba(37, 99, 235, 0.25);">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.desktop}</svg>
        <span>Desktop</span>
      </button>
      <button class="btn-sm btn-install" id="installPwaBtn" type="button">Install</button>
      <button class="btn-icon" id="openAuditLogBtn" type="button" aria-label="Log Aktivitas" title="Log Aktivitas" style="display: none;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.clock}</svg>
      </button>
      <button class="btn-icon" id="notifBellBtn" type="button" aria-label="Notifikasi" style="position: relative;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.bell}</svg>
        <span id="notifBadgeCount" style="display: none; position: absolute; top: -4px; right: -4px; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 999px; background: #ef4444; color: #fff; font-size: 0.65rem; font-weight: 700; align-items: center; justify-content: center; line-height: 1; border: 2px solid var(--card);">0</span>
      </button>
      ${themeButtonHtml()}
      ${profileHtml("mobile")}
    </div>
  </nav>`;
}

function desktopTopNavHtml(variant) {
  const isTool = variant === "tool";
  const brand = isTool
    ? `<a class="brand" href="${appUrlFor("pageHome")}" style="text-decoration: none; color: inherit;">`
    : `<div class="brand">`;
  const brandClose = isTool ? `</a>` : `</div>`;
  return `
  <nav class="top-nav" id="appTopNav">
    <div class="nav-left">
      ${brand}
        <svg class="ico" viewBox="0 0 24 24">${ICONS.map}</svg>
        <span>Terita</span>
      ${brandClose}
      <div class="desktop-tabs" id="navDesktopTabs"></div>
    </div>
    <div class="nav-actions">
      <span class="net-pill" id="netStatusPill"><span class="net-pill-dot"></span>Offline</span>
      <button class="btn-sm btn-install" id="installPwaBtn" type="button">Install</button>
      <button class="btn-sm" id="switchMobileBtn" type="button" title="Beralih ke Tampilan Mobile">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.mobile}</svg>
        <span>Mobile</span>
      </button>
      <button class="btn-icon" id="openAuditLogBtn" type="button" aria-label="Log Aktivitas" title="Log Aktivitas" style="display: none;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.clock}</svg>
      </button>
      <button class="btn-icon" id="notifBellBtn" type="button" aria-label="Notifikasi" style="position: relative;">
        <svg class="ico ico-sm" viewBox="0 0 24 24">${ICONS.bell}</svg>
        <span id="notifBadgeCount" class="notif-badge">0</span>
      </button>
      ${themeButtonHtml()}
      ${profileHtml("desktop")}
    </div>
  </nav>`;
}

export function initNavbar(options = {}) {
  const mount = document.getElementById("appNavbar");
  const state = {
    variant: options.variant || "tool", // "mobile" | "desktop" | "tool"
    mode: options.mode || (options.variant === "tool" ? "tool" : "app"),
    active: options.active || null,
    title: options.title || "",
    onNavigate: typeof options.onNavigate === "function" ? options.onNavigate : null,
    appUrl: typeof options.appUrl === "function" ? options.appUrl : appUrlFor,
    visible: true,
    user: null,
    profile: null,
    isTipe1: false,
    hasBulk: false,
    isEditor: false,
    flags: {},
    flagsUnsub: null
  };

  applyStoredTheme();
  if (!mount) {
    return { setActive() {}, setVisible() {}, refresh() {}, state };
  }

  const isTool = state.variant === "tool";
  const isMobileVariant = state.variant === "mobile";
  const isMobileViewport = () => Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 0) < 1024;
  let toolMobile = isTool && isMobileViewport();
  let bottomEl = null;
  let desktopTabsEl = null;

  // --- Markup awal (sinkron) supaya tombol seperti installPwaBtn & themeToggle langsung ada ---
  // Halaman alat merender markup yang sama persis dengan app: mobileTopNavHtml saat sempit,
  // desktopTopNavHtml saat lebar (sama seperti dashboard/desktop).
  function renderShell() {
    const useMobileNav = isMobileVariant || (isTool && toolMobile);
    const shell = useMobileNav
      ? `${mobileTopNavHtml()}<nav class="bottom-nav" id="appBottomNav"></nav>`
      : `${desktopTopNavHtml(state.variant)}${isTool ? `<nav class="bottom-nav" id="appBottomNav"></nav>` : ""}`;
    mount.innerHTML = shell;
    mount.style.display = state.visible ? "" : "none";
    bottomEl = document.getElementById("appBottomNav");
    desktopTabsEl = document.getElementById("navDesktopTabs");
    if (useMobileNav) setText("headerTitle", state.title || "Terita");
    syncThemeIcon();
    updateProfileUI();
    applyProfileItems();
    renderTabs();
    updateSwitchDesktopBtn();
  }

  function closeProfile() {
    document.getElementById("profileDropdown")?.classList.remove("open");
  }

  function getVisibleTabs() {
    const tabs = BASE_TABS.slice();
    if (state.isTipe1) {
      for (const ft of FEATURE_TABS) {
        if (ft.requireSection && !(state.mode === "tool" && ft.showOnTool) && !document.getElementById(ft.id)) continue;
        const flagValue = state.flags ? state.flags[ft.flag] : undefined;
        const enabled = flagValue === undefined ? Boolean(ft.defaultOn) : Boolean(flagValue);
        if (!enabled) continue;
        tabs.push(ft);
      }
    }
    if (state.hasBulk) tabs.push(BULK_TAB);
    return tabs;
  }

  function tabButtonHtml(tab, kind) {
    const isBottom = kind === "bottom";
    const label = isBottom ? tab.label : (tab.labelDesktop || tab.label);
    const cls = isBottom ? "bnav-btn" : "dtab-btn";
    const active = state.active === tab.id ? " active" : "";
    return `<button type="button" class="${cls}${active}" data-nav-tab="${escapeHtml(tab.id)}"${tab.href ? ` data-href="${escapeHtml(tab.href)}"` : ""}>
      <svg class="ico${isBottom ? "" : " ico-sm"}" viewBox="0 0 24 24">${tab.icon}</svg>
      <span>${escapeHtml(label)}</span>
    </button>`;
  }

  function renderTabs() {
    const tabs = getVisibleTabs();
    if (bottomEl) bottomEl.innerHTML = tabs.map((t) => tabButtonHtml(t, "bottom")).join("");
    if (desktopTabsEl) desktopTabsEl.innerHTML = tabs.map((t) => tabButtonHtml(t, "desktop")).join("");
  }

  function applyProfileItems() {
    showItem("openMembersBtn", state.isTipe1);
    showItem("openImportToolMenu", state.isTipe1);
    showItem("openKelolaLuarKotaMenu", state.isEditor);
    const kelolaText = document.getElementById("openKelolaLuarKotaText");
    if (kelolaText) kelolaText.textContent = `Kelola ${LUAR_KOTA_LABEL}`;
  }

  function updateProfileUI() {
    const user = state.user;
    const profile = state.profile || {};
    const displayName = profile.name || (user?.email ? String(user.email).split("@")[0] : "Pengguna Terita");
    const email = user?.email || "-";
    setText("profileAvatarInitials", getInitials(displayName));
    setText("profileDropdownName", displayName);
    setText("profileDropdownEmail", email);
  }

  function updateSwitchDesktopBtn() {
    const btn = document.getElementById("switchDesktopBtn");
    if (!btn) return;
    const width = Math.max(window.innerWidth || 0, document.documentElement.clientWidth || 0);
    btn.style.display = width >= 1024 ? "inline-flex" : "none";
  }

  renderShell();

  function toggleTheme() {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
    syncThemeIcon();
    window.dispatchEvent(new CustomEvent("terita:themechange", { detail: { theme: next } }));
  }

  function handleTabClick(btn) {
    const id = btn.dataset.navTab;
    const href = btn.dataset.href || "";
    if (href) {
      if (window.location.pathname.endsWith("/" + href) || window.location.pathname.endsWith(href)) return;
      window.location.href = href;
      return;
    }
    if (state.mode !== "tool" && state.onNavigate) {
      state.onNavigate(id);
      return;
    }
    window.location.href = state.appUrl(id);
  }

  // --- Delegasi event (cukup satu listener) ---
  mount.addEventListener("click", (e) => {
    const samePageLink = e.target.closest(".profile-dropdown a[href]");
    if (samePageLink) {
      const href = samePageLink.getAttribute("href") || "";
      if (href && (window.location.pathname.endsWith("/" + href) || window.location.pathname.endsWith(href))) {
        e.preventDefault();
        closeProfile();
        return;
      }
    }
    const tab = e.target.closest("[data-nav-tab]");
    if (tab) {
      handleTabClick(tab);
      return;
    }
    const profileBtn = e.target.closest("#profileMenuBtn");
    if (profileBtn) {
      e.stopPropagation();
      document.getElementById("profileDropdown")?.classList.toggle("open");
      return;
    }
    const navPage = e.target.closest("[data-nav-page]");
    if (navPage) {
      closeProfile();
      const page = navPage.dataset.navPage;
      if (state.mode !== "tool" && state.onNavigate) state.onNavigate(page);
      else window.location.href = state.appUrl(page);
      return;
    }
    const logoutBtn = e.target.closest("[data-nav-logout]");
    if (logoutBtn) {
      e.preventDefault();
      signOut(auth).then(() => { window.location.href = "index.html"; }).catch(() => {});
      return;
    }
    if (e.target.closest("#themeToggle")) {
      toggleTheme();
      return;
    }
    if (e.target.closest("#switchDesktopBtn")) {
      sessionStorage.removeItem("forceMode");
      sessionStorage.setItem("forceMode", "desktop");
      window.location.replace("desktop.html" + window.location.search);
      return;
    }
    if (e.target.closest(".profile-dropdown a")) closeProfile();
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#profileMenuWrap")) closeProfile();
  });

  let resizeTimer = null;
  window.addEventListener("resize", () => {
    if (isMobileVariant) updateSwitchDesktopBtn();
    if (!isTool) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const nextMobile = isMobileViewport();
      if (nextMobile !== toolMobile) {
        toolMobile = nextMobile;
        renderShell();
      } else {
        updateSwitchDesktopBtn();
      }
    }, 120);
  });

  // --- Auth + profil + saklar fitur ---
  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      state.user = null;
      state.profile = null;
      document.dispatchEvent(new CustomEvent("terita:navbar-auth", { detail: { user: null, profile: null, isTipe1: false } }));
      return;
    }
    state.user = user;
    const email = String(user.email || "").toLowerCase();
    const isSuper = email === SUPER_ADMIN;
    let profile = null;
    try {
      const snap = await get(ref(db, `users/${emailToKey(email)}`));
      profile = snap.exists() ? (snap.val() || {}) : null;
    } catch (err) {
      profile = null;
    }
    if (!profile && !isSuper) {
      // Akun belum terdaftar: biarkan halaman masing-masing yang menangani.
      state.profile = null;
      return;
    }
    state.profile = profile || { email, name: "Eden" };
    const roleDaerah = state.profile.role_daerah || "";
    state.isTipe1 = isSuper || Boolean(TIPE1_LABELS[roleDaerah]);
    state.hasBulk = isSuper || EDIT_ROLES.includes(roleDaerah);
    state.isEditor = isSuper || EDIT_ROLES.includes(roleDaerah);

    updateProfileUI();
    applyProfileItems();
    renderTabs();
    document.dispatchEvent(new CustomEvent("terita:navbar-auth", { detail: { user: state.user, profile: state.profile, isTipe1: state.isTipe1 } }));

    if (state.isTipe1) {
      if (state.flagsUnsub) state.flagsUnsub();
      state.flagsUnsub = onValue(
        ref(db, FEATURE_SETTINGS_PATH),
        (snap) => {
          state.flags = snap.val() || {};
          renderTabs();
        },
        () => {
          // Rules belum memuat settings/fitur → anggap semua fitur mati.
          state.flags = {};
          renderTabs();
        }
      );
    } else {
      state.flags = {};
      renderTabs();
    }
  });

  const api = {
    state,
    setActive(pageId) {
      state.active = pageId;
      renderTabs();
    },
    setVisible(visible) {
      state.visible = Boolean(visible);
      mount.style.display = state.visible ? "" : "none";
    },
    refresh() {
      updateProfileUI();
      applyProfileItems();
      renderTabs();
    }
  };

  if (isTool) initToolExtras({ navbar: api });

  return api;
}
