import {
  escapeHtml,
  formatShortKdl,
  matchesTerritorySearch,
  normalizeProgressLines,
  canEditTerritoryProgressLines
} from "./core.js";

function ensureToastStack() {
  let stack = document.getElementById("teritaToastStack");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "teritaToastStack";
    stack.className = "terita-toast-stack";
    document.body.appendChild(stack);
  }
  return stack;
}

export function showToast(message, type = "info", duration = 2800, action = null) {
  const stack = ensureToastStack();
  const item = document.createElement("div");
  item.className = `terita-toast is-${type}`;

  const icons = {
    success: `<svg class="ico ico-sm" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>`,
    warning: `<svg class="ico ico-sm" viewBox="0 0 24 24"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    error: `<svg class="ico ico-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
    info: `<svg class="ico ico-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`
  };

  item.innerHTML = `
    <span class="terita-toast-icon">${icons[type] || icons.info}</span>
    <span class="terita-toast-msg">${escapeHtml(message)}</span>
  `;

  if (action?.label && typeof action.onClick === "function") {
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "terita-toast-action";
    actionBtn.textContent = action.label;
    actionBtn.addEventListener("click", () => {
      action.onClick();
      item.remove();
    });
    item.appendChild(actionBtn);
  }

  stack.appendChild(item);

  if (duration > 0) {
    setTimeout(() => {
      item.classList.add("is-leaving");
      setTimeout(() => item.remove(), 220);
    }, duration);
  }
  return item;
}

function openDialog({ title, message, confirmText = "Oke", cancelText = null, danger = false }) {
  return new Promise((resolve) => {
    let backdrop = document.getElementById("teritaDialogBackdrop");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.id = "teritaDialogBackdrop";
      backdrop.className = "terita-dialog-backdrop";
      document.body.appendChild(backdrop);
    }

    backdrop.innerHTML = `
      <div class="terita-dialog-card" role="dialog" aria-modal="true">
        <h3 class="terita-dialog-title">${escapeHtml(title)}</h3>
        <p class="terita-dialog-message">${escapeHtml(message)}</p>
        <div class="terita-dialog-actions">
          ${cancelText ? `<button type="button" class="btn-sm terita-dialog-cancel">${escapeHtml(cancelText)}</button>` : ""}
          <button type="button" class="btn-sm terita-dialog-confirm ${danger ? "is-danger" : "is-primary"}">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;
    backdrop.style.display = "flex";

    const close = (result) => {
      backdrop.style.display = "none";
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };

    const onKey = (e) => {
      if (e.key === "Escape") close(false);
    };
    document.addEventListener("keydown", onKey);

    backdrop.querySelector(".terita-dialog-confirm")?.addEventListener("click", () => close(true));
    backdrop.querySelector(".terita-dialog-cancel")?.addEventListener("click", () => close(false));
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(false);
    }, { once: true });
  });
}

export function showAlert(message, title = "Perhatian") {
  return openDialog({ title, message, confirmText: "Mengerti", cancelText: null });
}

export function showConfirm(message, { title = "Konfirmasi", confirmText = "Ya, Lanjutkan", cancelText = "Batal", danger = true } = {}) {
  return openDialog({ title, message, confirmText, cancelText, danger });
}

export function hideBootSkeleton() {
  const skel = document.getElementById("appBootSkeleton");
  if (!skel) return;
  skel.classList.add("is-hidden");
  setTimeout(() => { skel.style.display = "none"; }, 220);
}

export function initNetworkStatusPill() {
  const pill = document.getElementById("netStatusPill");
  const updateState = (announceReconnect = false) => {
    const online = navigator.onLine !== false;
    if (pill) {
      pill.style.display = online ? "none" : "inline-flex";
    }
    if (!online) {
      showToast("Koneksi terputus — perubahan menunggu online.", "warning", 3500);
    } else if (announceReconnect) {
      showToast("Kembali online.", "success", 2000);
    }
  };
  window.addEventListener("online", () => updateState(true));
  window.addEventListener("offline", () => updateState(false));
  if (!navigator.onLine) updateState(false);
}

const SW_UPDATE_POLL_MS = 3 * 60 * 1000;
const SW_UPDATE_MIN_GAP_MS = 30 * 1000;
const SW_UPDATE_FIRST_DELAY_MS = 1500;

function initServiceWorkerUpdates() {
  if (!("serviceWorker" in navigator)) return;

  let registration = null;
  let lastCheckAt = 0;
  let promptShown = false;
  let reloadRequested = false;
  let reloading = false;
  const trackedWorkers = new WeakSet();

  const reloadNow = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };

  const promptUpdate = (worker) => {
    if (promptShown) return;
    promptShown = true;
    const target = worker || registration?.waiting || null;
    showToast("Versi baru Terita tersedia.", "info", 0, {
      label: "Muat Ulang",
      onClick: () => {
        reloadRequested = true;
        const waiting = target && (target.state === "installed" || target.state === "activating")
          ? target
          : registration?.waiting;
        if (waiting) {
          waiting.postMessage({ type: "SKIP_WAITING" });
          setTimeout(reloadNow, 700);
        } else {
          reloadNow();
        }
      }
    });
  };

  const trackWorker = (worker) => {
    if (!worker || trackedWorkers.has(worker)) return;
    trackedWorkers.add(worker);
    const onStateChange = () => {
      if (worker.state === "installed" && navigator.serviceWorker.controller) {
        promptUpdate(worker);
      }
    };
    onStateChange();
    worker.addEventListener("statechange", onStateChange);
  };

  const checkForUpdate = async (force = false) => {
    if (!registration) return;
    const now = Date.now();
    if (!force && now - lastCheckAt < SW_UPDATE_MIN_GAP_MS) return;
    lastCheckAt = now;
    try {
      await registration.update();
    } catch {}
    if (registration.waiting && navigator.serviceWorker.controller) {
      promptUpdate(registration.waiting);
    }
    if (registration.installing) trackWorker(registration.installing);
  };

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloadRequested) reloadNow();
  });

  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
    registration = reg;
    reg.addEventListener("updatefound", () => trackWorker(reg.installing));
    if (reg.installing) trackWorker(reg.installing);
    if (reg.waiting && navigator.serviceWorker.controller) promptUpdate(reg.waiting);
    setTimeout(() => checkForUpdate(true), SW_UPDATE_FIRST_DELAY_MS);
  }).catch(() => {});

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") checkForUpdate();
  });
  window.addEventListener("focus", () => checkForUpdate());
  window.addEventListener("online", () => checkForUpdate());
  setInterval(() => {
    if (document.visibilityState === "visible") checkForUpdate();
  }, SW_UPDATE_POLL_MS);
}

export function registerPwa({ installBtnId = "installPwaBtn" } = {}) {
  initServiceWorkerUpdates();

  let deferredPrompt = null;
  const installBtn = document.getElementById(installBtnId);
  if (!installBtn) return;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBtn.style.display = "inline-flex";
  });

  installBtn.addEventListener("click", async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBtn.style.display = "none";
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    installBtn.style.display = "none";
    showToast("Terita berhasil dipasang di perangkat!", "success");
  });
}

export function initModalDismissals(onEscapeExtra = null) {
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        backdrop.style.display = "none";
      }
    });
  });

  const profileModal = document.getElementById("profileModal");
  if (profileModal) {
    profileModal.addEventListener("click", (e) => {
      if (e.target === profileModal) profileModal.style.display = "none";
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop, #profileModal").forEach((el) => {
        if (el.style.display === "flex") el.style.display = "none";
      });
      document.getElementById("profileDropdown")?.classList.remove("open");
      if (typeof onEscapeExtra === "function") onEscapeExtra();
    }
  });
}

export function generateTempPassword(length = 8) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function bindMemberAuthTypeControls() {
  const emailEl = document.getElementById("newMemberEmail");
  const authTypeEl = document.getElementById("newMemberAuthType");
  const passWrap = document.getElementById("newMemberPasswordWrap");
  const passEl = document.getElementById("newMemberPassword");
  const genBtn = document.getElementById("genTempPassBtn");
  if (!authTypeEl || !passWrap) return;

  let manualChoice = false;

  const syncPassVisibility = () => {
    const isPassword = authTypeEl.value === "password";
    passWrap.style.display = isPassword ? "block" : "none";
    if (!isPassword && passEl) passEl.value = "";
  };

  authTypeEl.addEventListener("change", () => {
    manualChoice = true;
    syncPassVisibility();
  });

  emailEl?.addEventListener("input", () => {
    if (manualChoice) return;
    const val = emailEl.value.trim().toLowerCase();
    if (!val.includes("@")) return;
    const isGoogle = /@(gmail\.com|googlemail\.com)$/i.test(val);
    authTypeEl.value = isGoogle ? "google" : "password";
    syncPassVisibility();
  });

  genBtn?.addEventListener("click", () => {
    if (passEl) passEl.value = generateTempPassword(8);
  });

  document.getElementById("openAddMemberBtn")?.addEventListener("click", () => {
    manualChoice = false;
    authTypeEl.value = "google";
    syncPassVisibility();
  });
}

export function initUpdatePasswordPrompt({ currentProfile, currentUser, db, ref, update, updateCurrentUserPassword, emailToKey }) {
  const modal = document.getElementById("updatePasswordModal");
  const form = document.getElementById("updatePasswordForm");
  const curWrap = document.getElementById("updCurrentPasswordWrap");
  const curInput = document.getElementById("updCurrentPassword");
  const newInput = document.getElementById("updNewPassword");
  const confInput = document.getElementById("updConfirmPassword");
  if (!modal || !form) return;

  const closeModal = () => {
    modal.style.display = "none";
  };

  document.getElementById("laterUpdatePasswordBtn")?.addEventListener("click", closeModal);
  document.getElementById("closeUpdatePasswordBtn")?.addEventListener("click", closeModal);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const newPass = newInput.value;
    const confPass = confInput.value;
    const curPass = curInput?.value || "";

    if (newPass.length < 6) {
      showToast("Password minimal 6 karakter.", "warning");
      return;
    }
    if (newPass !== confPass) {
      showToast("Konfirmasi password tidak cocok.", "warning");
      return;
    }

    const submitBtn = document.getElementById("saveUpdatePasswordBtn");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
    }
    try {
      await updateCurrentUserPassword(newPass, curPass);
      const userKey = emailToKey((currentUser?.email || "").toLowerCase());
      if (userKey) {
        await update(ref(db, `users/${userKey}`), { must_change_password: false });
      }
      if (currentProfile) currentProfile.must_change_password = false;
      closeModal();
      showToast("Password berhasil diperbarui.", "success");
    } catch (err) {
      if (err?.code === "auth/requires-recent-login") {
        if (curWrap) curWrap.style.display = "block";
        curInput?.focus();
        showToast("Masukkan password sementara Anda saat ini untuk konfirmasi.", "warning");
      } else if (err?.code === "auth/wrong-password" || err?.code === "auth/invalid-credential") {
        showToast("Password saat ini salah.", "error");
      } else {
        showToast("Gagal memperbarui password (" + (err?.code || "error") + ").", "error");
      }
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Simpan Password";
      }
    }
  });

  if (currentProfile?.must_change_password === true) {
    if (curWrap) curWrap.style.display = "none";
    if (curInput) curInput.value = "";
    newInput.value = "";
    confInput.value = "";
    modal.style.display = "flex";
  }
}

export function showUndoToast(message, onUndo, duration = 5500) {
  return showToast(message, "info", duration, {
    label: "Urungkan",
    onClick: onUndo
  });
}

export function attachHolderAutocomplete(inputEl, getSuggestions) {
  if (!inputEl || inputEl.dataset.acBound === "1") return;
  inputEl.dataset.acBound = "1";
  const parent = inputEl.parentElement;
  if (parent) parent.style.position = "relative";

  const listEl = document.createElement("div");
  listEl.className = "holder-ac-dropdown";
  parent?.appendChild(listEl);

  const render = () => {
    if (inputEl.disabled) {
      listEl.style.display = "none";
      return;
    }
    const q = inputEl.value.trim().toLowerCase();
    const items = (getSuggestions() || [])
      .filter((name) => !q || name.toLowerCase().includes(q))
      .slice(0, 8);

    if (items.length === 0 || (items.length === 1 && items[0].toLowerCase() === q)) {
      listEl.style.display = "none";
      return;
    }

    listEl.innerHTML = items
      .map((name) => `<button type="button" class="holder-ac-item" data-val="${escapeHtml(name)}">${escapeHtml(name)}</button>`)
      .join("");
    listEl.style.display = "block";
  };

  listEl.addEventListener("mousedown", (e) => {
    const btn = e.target.closest(".holder-ac-item");
    if (!btn) return;
    e.preventDefault();
    inputEl.value = btn.dataset.val || "";
    listEl.style.display = "none";
    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
  });

  inputEl.addEventListener("focus", render);
  inputEl.addEventListener("input", render);
  inputEl.addEventListener("blur", () => {
    setTimeout(() => { listEl.style.display = "none"; }, 140);
  });
}

export function attachMapLayerToggle(mapInstance, containerEl) {
  if (!mapInstance || !containerEl) return null;

  const osmLayer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OSM"
  });
  const satLayer = L.tileLayer(
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { attribution: "© Esri" }
  );

  let mode = localStorage.getItem("terita_map_mode") === "satellite" ? "satellite" : "street";
  if (mode === "satellite") {
    satLayer.addTo(mapInstance);
    containerEl.setAttribute("data-map-mode", "satellite");
  } else {
    osmLayer.addTo(mapInstance);
    containerEl.setAttribute("data-map-mode", "street");
  }

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "map-layer-btn";
  const syncLabel = () => {
    btn.innerHTML = mode === "satellite"
      ? `<svg class="ico ico-sm" viewBox="0 0 24 24"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/></svg><span>Peta Jalan</span>`
      : `<svg class="ico ico-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg><span>Satelit</span>`;
  };
  syncLabel();

  L.DomEvent.disableClickPropagation(btn);
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (mode === "street") {
      mapInstance.removeLayer(osmLayer);
      satLayer.addTo(mapInstance);
      mode = "satellite";
    } else {
      mapInstance.removeLayer(satLayer);
      osmLayer.addTo(mapInstance);
      mode = "street";
    }
    containerEl.setAttribute("data-map-mode", mode);
    localStorage.setItem("terita_map_mode", mode);
    syncLabel();
  });

  containerEl.appendChild(btn);
  return btn;
}

export function initBrowserNotifSupport(getSummaryFn) {
  const enableBtn = document.getElementById("enableBrowserNotifBtn");
  if (!enableBtn || !("Notification" in window)) return;

  const syncBtn = () => {
    enableBtn.style.display = Notification.permission === "default" ? "inline-flex" : "none";
  };
  syncBtn();

  enableBtn.addEventListener("click", async () => {
    try {
      const perm = await Notification.requestPermission();
      syncBtn();
      if (perm === "granted") {
        showToast("Notifikasi browser diaktifkan.", "success");
        maybeNotifyDueToday(getSummaryFn());
      } else {
        showToast("Izin notifikasi tidak diberikan.", "info");
      }
    } catch {}
  });
}

export function maybeNotifyDueToday({ dueCount = 0, warnCount = 0, anomalyCount = 0 } = {}) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (dueCount + warnCount + anomalyCount === 0) return;

  const today = new Date().toISOString().slice(0, 10);
  if (localStorage.getItem("terita_browser_notif_date") === today) return;
  localStorage.setItem("terita_browser_notif_date", today);

  const parts = [];
  if (anomalyCount > 0) parts.push(`${anomalyCount} data kartu perlu diperbaiki`);
  if (dueCount > 0) parts.push(`${dueCount} perlu audit`);
  if (warnCount > 0) parts.push(`${warnCount} segera jatuh tempo`);

  try {
    new Notification("Pengingat Peta Terita", {
      body: `Ada ${parts.join(" dan ")}. Ketuk untuk cek.`,
      icon: "icons/icon-192.png"
    });
  } catch {}
}

export function initFirstTimeTour(userKey, isDesktop = false) {
  if (!userKey) return;
  const storageKey = `terita_tour_v1_${userKey}`;
  if (localStorage.getItem(storageKey) === "1") return;

  const steps = [
    {
      title: "1. Cari & Filter Daerah Cepat",
      body: isDesktop
        ? "Buka tab Daftar Peta atau tekan Ctrl+K untuk mencari nomor daerah, nama jalan, atau pemegang dalam sekejap."
        : "Buka menu Daftar Peta di bawah, lalu pakai kotak cari dan Filter untuk menemukan peta berdasarkan KDL atau status."
    },
    {
      title: "2. Cek Batas Wilayah & Info Tetap",
      body: "Ketuk kartu daerah untuk melihat poligon peta (bisa ganti tampilan Peta Jalan / Satelit) serta membaca Info Tetap Daerah dari lapangan."
    },
    {
      title: "3. Simpan Otomatis Saat Kirim WA",
      body: "Isi pemegang & tanggal mulai — jatuh tempo 4 bulan dihitung otomatis. Klik Kirim WA untuk langsung menyimpan sekaligus mengirim detail ke WhatsApp."
    }
  ];

  let stepIdx = 0;
  const backdrop = document.createElement("div");
  backdrop.className = "terita-dialog-backdrop";
  backdrop.style.display = "flex";
  backdrop.style.zIndex = "9550";

  const render = () => {
    const s = steps[stepIdx];
    const isLast = stepIdx === steps.length - 1;
    backdrop.innerHTML = `
      <div class="terita-dialog-card" role="dialog" aria-modal="true">
        <div class="tour-step-dots">
          ${steps.map((_, idx) => `<span class="tour-dot ${idx === stepIdx ? "active" : ""}"></span>`).join("")}
        </div>
        <h3 class="terita-dialog-title">${escapeHtml(s.title)}</h3>
        <p class="terita-dialog-message">${escapeHtml(s.body)}</p>
        <div class="terita-dialog-actions" style="justify-content: space-between;">
          <button type="button" class="btn-sm tour-skip-btn" style="color: var(--muted);">Lewati</button>
          <button type="button" class="btn-sm terita-dialog-confirm is-primary tour-next-btn">${isLast ? "Selesai" : "Lanjut →"}</button>
        </div>
      </div>
    `;
  };

  const finish = () => {
    localStorage.setItem(storageKey, "1");
    backdrop.remove();
  };

  backdrop.addEventListener("click", (e) => {
    if (e.target.closest(".tour-skip-btn") || e.target === backdrop) {
      finish();
    } else if (e.target.closest(".tour-next-btn")) {
      if (stepIdx < steps.length - 1) {
        stepIdx++;
        render();
      } else {
        finish();
      }
    }
  });

  render();
  document.body.appendChild(backdrop);
}

export function syncPolygonNumLabels(mapInstance, labelGroup, polygonsMap, allTerritories, minZoom = 15) {
  if (!mapInstance || !labelGroup || typeof L === "undefined") return;
  labelGroup.clearLayers();
  if (mapInstance.getZoom() < minZoom) return;

  Object.entries(polygonsMap || {}).forEach(([id, poly]) => {
    const t = allTerritories?.[id];
    if (!t || !t.nomor) return;
    L.marker(poly.getBounds().getCenter(), {
      interactive: false,
      icon: L.divIcon({
        className: "poly-label-anchor",
        iconSize: [0, 0],
        html: `<div class="poly-num-label" style="display: inline-block; transform: translate(-50%, -50%);">#${escapeHtml(t.nomor)}</div>`
      })
    }).addTo(labelGroup);
  });
}

export function bindDelegatedLists({
  onEditMember,
  onOpenHomeActive,
  onOpenKdlFilter,
  onOpenTerritory,
  onDeleteHistory,
  onDeleteFmHistory,
  onToggleBulk,
  onOpenNotifUnassigned,
  onOpenNotifTerritory
} = {}) {
  document.getElementById("memberList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-edit-email]");
    if (row && onEditMember) onEditMember(row.dataset.editEmail);
  });

  document.getElementById("homeActiveList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-tid]");
    if (row && onOpenHomeActive) onOpenHomeActive(row.dataset.tid);
  });

  document.getElementById("kdlBreakdown")?.addEventListener("click", (e) => {
    const tag = e.target.closest("[data-kdl-tag]");
    if (tag && onOpenKdlFilter) {
      onOpenKdlFilter(tag.dataset.kdl || "", tag.dataset.kdlTag || "");
      return;
    }
    const row = e.target.closest("[data-kdl]");
    if (row && onOpenKdlFilter) onOpenKdlFilter(row.dataset.kdl || "", "");
  });

  document.getElementById("territoryList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-tid]");
    if (row && onOpenTerritory) onOpenTerritory(row.dataset.tid);
  });

  document.getElementById("historyList")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".js-del-hist");
    if (btn && onDeleteHistory) onDeleteHistory(btn.dataset.histKey, btn.dataset.histHolder || "");
  });

  document.getElementById("fmHistoryList")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".js-del-hist");
    if (btn && onDeleteFmHistory) onDeleteFmHistory(btn.dataset.histKey, btn.dataset.histHolder || "");
  });

  document.getElementById("bulkTerritoryList")?.addEventListener("click", (e) => {
    const row = e.target.closest("[data-bulk-id]");
    if (row && onToggleBulk) onToggleBulk(row.dataset.bulkId);
  });

  document.getElementById("notifListContainer")?.addEventListener("click", (e) => {
    const item = e.target.closest("[data-notif-action], [data-tid]");
    if (!item) return;
    if (item.dataset.notifAction === "unassigned" && onOpenNotifUnassigned) {
      onOpenNotifUnassigned();
    } else if (item.dataset.tid && onOpenNotifTerritory) {
      onOpenNotifTerritory(item.dataset.tid);
    }
  });
}

const PRINTER_SVG = `<svg class="ico ico-print" viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>`;

export function setPrintStatusPill(el, isPrinted, { compact = false, clickable = false } = {}) {
  if (!el) return;
  const printed = Boolean(isPrinted);
  if (printed) {
    el.style.display = "none";
    return;
  }
  el.style.display = "inline-flex";
  el.classList.remove("is-printed");
  el.classList.add("is-unprinted");
  el.classList.toggle("is-interactive", Boolean(clickable));
  const label = compact ? "Belum Cetak" : "Belum Dicetak";
  el.innerHTML = `${PRINTER_SVG}<span>${label}</span>`;
  el.title = clickable
    ? "Kartu Belum Dicetak — klik untuk tandai di Atribut Peta"
    : "Kartu daerah belum dicetak";
}

export function renderListPrintChip(isPrinted) {
  const printed = Boolean(isPrinted);
  const cls = printed ? "is-printed" : "is-unprinted";
  const label = printed ? "Dicetak" : "Belum Cetak";
  const title = printed ? "Kartu sudah dicetak" : "Kartu belum dicetak";
  return `<span class="print-chip ${cls}" title="${title}">${PRINTER_SVG}<span>${label}</span></span>`;
}

export function buildTerritoryListSubText(t, searchQuery = "") {
  const kdlLabel = formatShortKdl(t.kdl);
  const katLabel = t.kategori || "Umum";
  const isWorking = Boolean(t.pemegang && t.pemegang.trim() !== "");
  const hasHistory = Boolean(t.riwayat && Object.keys(t.riwayat).length > 0);

  let subText = `${kdlLabel} • ${katLabel}`;
  let displayedName = "";
  if (isWorking) {
    displayedName = String(t.pemegang).trim();
    subText = `${displayedName} • ${kdlLabel}`;
  } else if (hasHistory) {
    const entries = Object.values(t.riwayat);
    const last = entries[entries.length - 1];
    displayedName = String(last?.pemegang || "").trim();
    subText = `Terakhir: ${displayedName || "-"} • ${kdlLabel}`;
  }

  const q = String(searchQuery || "").trim();
  if (q) {
    const match = matchesTerritorySearch(t, q);
    const extraNames = match.matchedHistoryNames.filter(
      (name) => name.toLowerCase() !== displayedName.toLowerCase()
    );
    if (extraNames.length > 0) {
      const shown = extraNames.slice(0, 2).join(", ");
      const suffix = extraNames.length > 2 ? ` +${extraNames.length - 2}` : "";
      subText += ` • Pernah: ${shown}${suffix}`;
    }
  }
  return subText;
}

export function syncFullMapLegend(legendEl, colorMode = "status", { hasTipe1Access = true, userKdl = "", showLuarKota = false, luarKotaLabel = "Luar Kota" } = {}) {
  if (!legendEl) return;
  const luarKotaLegend = showLuarKota
    ? `<span class="legend-luar-kota"><i style="background: #2563eb;"></i> ${escapeHtml(luarKotaLabel)}</span>`
    : "";
  if (colorMode === "print") {
    if (hasTipe1Access) {
      legendEl.innerHTML = `
        <span><i style="background: #10b981;"></i> Pemalang (Dicetak)</span>
        <span><i style="background: #06b6d4;"></i> Tegal Timur (Dicetak)</span>
        <span><i style="background: #3b82f6;"></i> Tegal Barat (Dicetak)</span>
        <span><i class="is-dashed" style="background: #f97316;"></i> Belum Dicetak</span>
        ${luarKotaLegend}
      `;
    } else {
      let kdlColor = "#10b981";
      if (userKdl === "KDL Tegal Timur") kdlColor = "#06b6d4";
      else if (userKdl === "KDL Tegal Barat") kdlColor = "#3b82f6";
      legendEl.innerHTML = `
        <span><i style="background: ${kdlColor};"></i> Sudah Dicetak</span>
        <span><i class="is-dashed" style="background: #f97316;"></i> Belum Dicetak</span>
        ${luarKotaLegend}
      `;
    }
    return;
  }

  legendEl.innerHTML = `
    <span><i style="background: #94a3b8;"></i> Kosong</span>
    <span><i style="background: #2563eb;"></i> Aktif</span>
    <span><i style="background: #f59e0b;"></i> Segera</span>
    <span><i style="background: #10b981;"></i> Selesai</span>
    <span><i style="background: #ef4444;"></i> Audit</span>
    <span class="legend-hint"><i class="is-dashed-outline"></i> Belum dicetak</span>
    ${luarKotaLegend}
  `;
}

const MAX_PROGRESS_LINES = 20;
const MAX_POINTS_PER_LINE = 200;

function extractLineData(line) {
  if (Array.isArray(line)) {
    return { points: line, color: "#ef4444" };
  }
  return {
    points: Array.isArray(line?.points) ? line.points : [],
    color: line?.color || "#ef4444"
  };
}

export function createProgressLineController({
  getMap,
  getMapContainer,
  getTerritory,
  getProfile,
  onSaveLines,
  onRecordActivity
}) {
  let mapInstance = null;
  let savedLayerGroup = null;
  let draftLayerGroup = null;
  let currentTid = null;
  let isDrawing = false;
  let isDeleteMode = false;
  let draftPoints = [];
  let isSaving = false;
  let clickBound = false;

  const els = () => ({
    toolbar: document.getElementById("progressLinesToolbar"),
    idleRow: document.getElementById("plIdleControls"),
    drawRow: document.getElementById("plDrawControls"),
    delRow: document.getElementById("plDeleteControls"),
    drawBtn: document.getElementById("plDrawBtn"),
    delModeBtn: document.getElementById("plDeleteModeBtn"),
    countLabel: document.getElementById("plCountLabel"),
    drawHint: document.getElementById("plDrawHint"),
    undoBtn: document.getElementById("plUndoBtn"),
    saveBtn: document.getElementById("plSaveBtn"),
    cancelBtn: document.getElementById("plCancelBtn"),
    delChips: document.getElementById("plDeleteLineChips"),
    delLastBtn: document.getElementById("plDeleteLastBtn"),
    delCancelBtn: document.getElementById("plDeleteCancelBtn"),
    legend: document.getElementById("progressLinesLegend"),
    legendText: document.getElementById("progressLinesLegendText")
  });

  function canEdit() {
    return canEditTerritoryProgressLines(getProfile?.());
  }

  function getSavedLines() {
    const t = currentTid ? getTerritory?.(currentTid) : null;
    return normalizeProgressLines(t?.progress_lines);
  }

  function ensureLayers() {
    const map = mapInstance || getMap?.();
    if (!map || typeof L === "undefined") return null;
    mapInstance = map;
    if (!savedLayerGroup) savedLayerGroup = L.layerGroup().addTo(map);
    if (!draftLayerGroup) draftLayerGroup = L.layerGroup().addTo(map);
    if (!clickBound) {
      map.on("click", handleMapClick);
      clickBound = true;
    }
    return map;
  }

  function setMapInteractionMode(drawing) {
    const map = mapInstance || getMap?.();
    const container = getMapContainer?.();
    if (container) container.classList.toggle("is-drawing-progress", drawing);
    if (!map) return;
    if (drawing) {
      map.doubleClickZoom?.disable();
      map.boxZoom?.disable();
    } else {
      map.doubleClickZoom?.enable();
      map.boxZoom?.enable();
    }
  }

  function clearDraftLayers() {
    draftLayerGroup?.clearLayers();
  }

  function renderDraft() {
    ensureLayers();
    clearDraftLayers();
    if (!isDrawing || !draftLayerGroup) return;

    if (draftPoints.length >= 2) {
      L.polyline(draftPoints, {
        color: "#ef4444",
        weight: 3.5,
        opacity: 0.9,
        dashArray: "8, 6",
        interactive: false
      }).addTo(draftLayerGroup);
    }

    draftPoints.forEach((pt, idx) => {
      const isEdge = idx === 0 || idx === draftPoints.length - 1;
      L.circleMarker(pt, {
        radius: isEdge ? 5.5 : 4,
        color: "#ffffff",
        weight: 2,
        fillColor: idx === 0 ? "#2563eb" : "#ef4444",
        fillOpacity: 1,
        interactive: false
      }).addTo(draftLayerGroup);
    });
  }

  function renderSavedLines() {
    ensureLayers();
    savedLayerGroup?.clearLayers();
    const lines = getSavedLines();
    if (!savedLayerGroup) return;

    lines.forEach((rawLine, idx) => {
      const { points, color } = extractLineData(rawLine);
      if (points.length < 2) return;
      const poly = L.polyline(points, {
        color: color || "#ef4444",
        weight: isDeleteMode ? 4.5 : 3.5,
        opacity: 0.9,
        dashArray: "8, 6",
        interactive: isDeleteMode
      }).addTo(savedLayerGroup);

      if (isDeleteMode) {
        poly.bindTooltip(`Hapus Garis #${idx + 1}`, { sticky: true });
        poly.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          confirmAndDeleteLine(idx);
        });
      }
    });
  }

  function syncUI() {
    const ui = els();
    const lines = getSavedLines();
    const editable = canEdit();

    if (ui.legend) {
      if (lines.length > 0) {
        ui.legend.style.display = "flex";
        if (ui.legendText) {
          ui.legendText.textContent = `Garis putus-putus menandakan jalur/area sudah dikerjakan (${lines.length} garis)`;
        }
      } else {
        ui.legend.style.display = "none";
      }
    }

    if (!ui.toolbar) return;
    if (!editable || !currentTid) {
      ui.toolbar.style.display = "none";
      return;
    }

    ui.toolbar.style.display = "flex";
    if (ui.idleRow) ui.idleRow.style.display = (!isDrawing && !isDeleteMode) ? "flex" : "none";
    if (ui.drawRow) ui.drawRow.style.display = isDrawing ? "flex" : "none";
    if (ui.delRow) ui.delRow.style.display = isDeleteMode ? "flex" : "none";

    if (ui.countLabel) {
      ui.countLabel.textContent = lines.length > 0 ? `${lines.length}/${MAX_PROGRESS_LINES} garis` : "";
      ui.countLabel.style.display = lines.length > 0 ? "inline-flex" : "none";
    }
    if (ui.drawBtn) {
      ui.drawBtn.disabled = isSaving || lines.length >= MAX_PROGRESS_LINES;
      ui.drawBtn.title = lines.length >= MAX_PROGRESS_LINES
        ? `Maksimal ${MAX_PROGRESS_LINES} garis per wilayah`
        : "Gambar garis progres baru pada peta";
    }
    if (ui.delModeBtn) {
      ui.delModeBtn.disabled = isSaving || lines.length === 0;
    }

    if (isDrawing) {
      if (ui.drawHint) {
        ui.drawHint.textContent = draftPoints.length < 2
          ? `Ketuk peta untuk tambah titik (${draftPoints.length}/2 min, maks ${MAX_POINTS_PER_LINE})`
          : `${draftPoints.length}/${MAX_POINTS_PER_LINE} titik siap disimpan`;
      }
      if (ui.undoBtn) ui.undoBtn.disabled = isSaving || draftPoints.length === 0;
      if (ui.saveBtn) ui.saveBtn.disabled = isSaving || draftPoints.length < 2;
    }

    if (isDeleteMode && ui.delChips) {
      ui.delChips.innerHTML = lines
        .map((_, idx) => `<button type="button" class="pl-del-chip" data-pl-del-idx="${idx}">Garis #${idx + 1}</button>`)
        .join("");
      if (ui.delLastBtn) ui.delLastBtn.disabled = isSaving || lines.length === 0;
    }
  }

  function handleMapClick(e) {
    if (!isDrawing || !canEdit() || !currentTid || isSaving) return;
    if (draftPoints.length >= MAX_POINTS_PER_LINE) {
      showToast(`Maksimal ${MAX_POINTS_PER_LINE} titik per garis.`, "warning");
      return;
    }
    const lat = Number(e.latlng.lat.toFixed(6));
    const lng = Number(e.latlng.lng.toFixed(6));
    draftPoints.push([lat, lng]);
    renderDraft();
    syncUI();
  }

  async function saveCurrentDrawing() {
    if (!isDrawing || !canEdit() || !currentTid || isSaving) return;
    if (draftPoints.length < 2) {
      showToast("Tambahkan minimal 2 titik pada peta.", "warning");
      return;
    }
    const existing = getSavedLines().map((l) => extractLineData(l).points);
    if (existing.length >= MAX_PROGRESS_LINES) {
      showToast(`Maksimal ${MAX_PROGRESS_LINES} garis per wilayah.`, "warning");
      return;
    }

    const nextLines = [...existing, draftPoints.slice(0, MAX_POINTS_PER_LINE)];
    const targetTid = currentTid;
    const territorySnap = getTerritory?.(targetTid);
    const pointCount = draftPoints.length;

    isSaving = true;
    syncUI();
    try {
      await onSaveLines?.(targetTid, nextLines);
      await onRecordActivity?.("Tambah Garis Progres", territorySnap, `${pointCount} titik (total ${nextLines.length} garis)`);
      isDrawing = false;
      draftPoints = [];
      setMapInteractionMode(false);
      clearDraftLayers();
      renderSavedLines();
      showToast("Garis progres berhasil disimpan.", "success");
    } catch {
      showToast("Gagal menyimpan garis progres.", "error");
    } finally {
      isSaving = false;
      syncUI();
    }
  }

  async function confirmAndDeleteLine(index) {
    if (!canEdit() || !currentTid || isSaving) return;
    const existing = getSavedLines().map((l) => extractLineData(l).points);
    if (index < 0 || index >= existing.length) return;

    const ok = await showConfirm(`Hapus Garis Progres #${index + 1} pada wilayah ini?`, {
      title: "Hapus Garis Progres",
      confirmText: "Hapus Garis"
    });
    if (!ok) return;

    const targetTid = currentTid;
    const territorySnap = getTerritory?.(targetTid);
    const nextLines = existing.filter((_, i) => i !== index);

    isSaving = true;
    syncUI();
    try {
      await onSaveLines?.(targetTid, nextLines.length > 0 ? nextLines : null);
      await onRecordActivity?.("Hapus Garis Progres", territorySnap, `Garis #${index + 1} dihapus (sisa ${nextLines.length})`);
      isDeleteMode = false;
      renderSavedLines();
      showToast("Garis progres dihapus.", "info");
    } catch {
      showToast("Gagal menghapus garis progres.", "error");
    } finally {
      isSaving = false;
      syncUI();
    }
  }

  function bindToolbarEvents() {
    const ui = els();
    if (!ui.toolbar || ui.toolbar.dataset.plBound === "1") return;
    ui.toolbar.dataset.plBound = "1";

    ui.drawBtn?.addEventListener("click", () => {
      if (!canEdit() || !currentTid) return;
      if (getSavedLines().length >= MAX_PROGRESS_LINES) {
        showToast(`Maksimal ${MAX_PROGRESS_LINES} garis per wilayah.`, "warning");
        return;
      }
      isDeleteMode = false;
      isDrawing = true;
      draftPoints = [];
      setMapInteractionMode(true);
      renderSavedLines();
      renderDraft();
      syncUI();
    });

    ui.undoBtn?.addEventListener("click", () => {
      if (!isDrawing || draftPoints.length === 0) return;
      draftPoints.pop();
      renderDraft();
      syncUI();
    });

    ui.saveBtn?.addEventListener("click", saveCurrentDrawing);

    ui.cancelBtn?.addEventListener("click", () => {
      isDrawing = false;
      draftPoints = [];
      setMapInteractionMode(false);
      clearDraftLayers();
      syncUI();
    });

    ui.delModeBtn?.addEventListener("click", () => {
      if (!canEdit() || !currentTid) return;
      const lines = getSavedLines();
      if (lines.length === 0) return;
      if (lines.length === 1) {
        confirmAndDeleteLine(0);
        return;
      }
      isDrawing = false;
      draftPoints = [];
      setMapInteractionMode(false);
      clearDraftLayers();
      isDeleteMode = true;
      renderSavedLines();
      syncUI();
    });

    ui.delChips?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pl-del-idx]");
      if (!btn) return;
      const idx = parseInt(btn.dataset.plDelIdx, 10);
      if (!isNaN(idx)) confirmAndDeleteLine(idx);
    });

    ui.delLastBtn?.addEventListener("click", () => {
      const lines = getSavedLines();
      if (lines.length > 0) confirmAndDeleteLine(lines.length - 1);
    });

    ui.delCancelBtn?.addEventListener("click", () => {
      isDeleteMode = false;
      renderSavedLines();
      syncUI();
    });
  }

  return {
    setTerritory(tid) {
      bindToolbarEvents();
      currentTid = tid || null;
      isDrawing = false;
      isDeleteMode = false;
      draftPoints = [];
      setMapInteractionMode(false);
      clearDraftLayers();
      if (mapInstance) renderSavedLines();
      syncUI();
    },
    bindMap(map) {
      if (map) mapInstance = map;
      bindToolbarEvents();
      ensureLayers();
      renderSavedLines();
      if (isDrawing) renderDraft();
      syncUI();
    },
    refreshFromData() {
      if (!currentTid) return;
      if (!isDrawing && !isDeleteMode) {
        if (mapInstance) renderSavedLines();
      }
      syncUI();
    },
    reset() {
      currentTid = null;
      isDrawing = false;
      isDeleteMode = false;
      draftPoints = [];
      setMapInteractionMode(false);
      clearDraftLayers();
      savedLayerGroup?.clearLayers();
      syncUI();
    }
  };
}
