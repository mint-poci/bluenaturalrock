import { escapeHtml } from "./core.js";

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

export function registerPwa({ installBtnId = "installPwaBtn" } = {}) {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener("statechange", () => {
          if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
            showToast("Pembaruan Terita tersedia.", "info", 0, {
              label: "Muat Ulang",
              onClick: () => {
                newWorker.postMessage({ type: "SKIP_WAITING" });
                window.location.reload();
              }
            });
          }
        });
      });
    }).catch(() => {});
  }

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
