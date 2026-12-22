export const TIPE1_LABELS = {
  hamba_daerah: "Hamba Daerah",
  asisten_hamba_daerah: "Asisten Hamba Daerah",
  pengawas_dinas: "Pengawas Dinas",
  koordinator_badan_penatua: "Koordinator Badan Penatua"
};

export const TIPE2_LABELS = {
  pengawas_kelompok: "Pengawas Kelompok",
  hamba_kelompok: "Hamba Kelompok",
  asisten_pengawas_kelompok: "Asisten Pengawas Kelompok"
};

export const KDL_LIST = ["KDL Pemalang", "KDL Tegal Timur", "KDL Tegal Barat"];

export const WELCOME_WEBHOOK_URL =
  "https://script.google.com/macros/s/AKfycbxeji_4ZmGkSH5EbISAvxnMbVc6VsflMx3HaMpmv_R2GAnT1z67RyZ-S3NXZxFb3H8aMQ/exec";

export async function sendMemberWebhook(user, payload = {}) {
  if (!WELCOME_WEBHOOK_URL || !WELCOME_WEBHOOK_URL.startsWith("https://")) return;
  let idToken = "";
  try {
    if (user && typeof user.getIdToken === "function") {
      idToken = await user.getIdToken();
    }
  } catch {}
  if (!idToken) return;
  return fetch(WELCOME_WEBHOOK_URL, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({
      ...payload,
      id_token: idToken
    })
  }).catch(() => {});
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeHttpUrl(url) {
  const clean = String(url ?? "").trim();
  return /^https?:\/\//i.test(clean) ? clean : "";
}

export function emailToKey(email) {
  return String(email || "").toLowerCase().trim().replace(/\./g, ",");
}

export function getLocalDateStr(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function shiftDateStr(dateStr, offsetDays) {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d + offsetDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function formatDateDDMMYYYY(dateStr) {
  if (!dateStr) return "";
  const clean = String(dateStr).trim().split("T")[0];
  const parts = clean.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function parseDDMMYYYYToISO(val) {
  const clean = String(val || "").trim();
  if (!clean) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const match = clean.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatIndoTimestamp(isoStr) {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return isoStr;
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).replace(".", ":");
}

export function getTimeGreeting() {
  const h = new Date().getHours();
  if (h < 11) return "Selamat pagi,";
  if (h < 15) return "Selamat siang,";
  if (h < 18) return "Selamat sore,";
  return "Selamat malam,";
}

export function normalizeMember(m) {
  let roleDaerah = m?.role_daerah || "";
  if (!roleDaerah && m?.role) {
    if (m.role === "hamba_daerah") roleDaerah = "hamba_daerah";
    else if (m.role === "asisten") roleDaerah = "asisten_hamba_daerah";
  }
  const kdl = KDL_LIST.includes(m?.kdl) ? m.kdl : "";
  const roleKdl = kdl ? (m?.role_kdl || "") : "";
  return { ...m, role_daerah: roleDaerah, kdl, role_kdl: roleKdl };
}

export function isLeaderRoleKdl(roleKdl) {
  return roleKdl === "pengawas_kelompok" || roleKdl === "hamba_kelompok";
}

export function getKdlLeader(allMembers, kdl, excludeEmail = "") {
  if (!kdl) return null;
  const targetEmail = excludeEmail.toLowerCase().trim();
  for (const raw of Object.values(allMembers || {})) {
    const m = normalizeMember(raw);
    if ((m.email || "").toLowerCase().trim() === targetEmail) continue;
    if (m.kdl === kdl && isLeaderRoleKdl(m.role_kdl)) return m;
  }
  return null;
}

export function cleanTerritoryName(t) {
  return String(t?.nama ?? "").trim() || `Daerah ${t?.nomor || ""}`;
}

export function formatShortKdl(kdl) {
  return (kdl || "Belum diatur").replace(/^KDL\s+/i, "");
}

export function getInitials(name) {
  const clean = (name || "?").trim();
  if (!clean) return "U";
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function formatMemberHeadline(m) {
  const roles = [];
  if (TIPE1_LABELS[m.role_daerah]) roles.push(TIPE1_LABELS[m.role_daerah]);
  if (m.kdl && TIPE2_LABELS[m.role_kdl]) roles.push(TIPE2_LABELS[m.role_kdl]);
  const roleStr = roles.join(" | ");
  if (roleStr && m.kdl) return `${roleStr} • ${formatShortKdl(m.kdl)}`;
  if (roleStr) return roleStr;
  if (m.kdl) return `Anggota • ${formatShortKdl(m.kdl)}`;
  return "Belum diatur";
}

// Siklus Audit 4 Bulan + Pengingat Awal 3,5 Bulan (H-14 sebelum jatuh tempo)
export function addFourMonths(dateStr) {
  if (!dateStr) return "";
  const [y, m, day] = dateStr.split("-").map(Number);
  const d = new Date(y, m - 1 + 4, day);
  if (d.getDate() !== day) d.setDate(0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function isAuditDue(t) {
  if (!t?.pemegang || !t?.jatuh_tempo_audit) return false;
  return t.jatuh_tempo_audit <= getLocalDateStr(0);
}

export function isAuditWarning(t) {
  if (!t?.pemegang || !t?.jatuh_tempo_audit) return false;
  if (isAuditDue(t)) return false;
  const today = getLocalDateStr(0);
  const warnStart = shiftDateStr(t.jatuh_tempo_audit, -14);
  return today >= warnStart && today < t.jatuh_tempo_audit;
}

export function isAuditAttention(t) {
  return isAuditDue(t) || isAuditWarning(t);
}

export function getDueStatusInfo(pemegang, tglMulaiIso, existingTerritory = null) {
  const hasHolder = Boolean(String(pemegang || "").trim());
  if (!hasHolder) return null;

  let dueIso = "";
  if (existingTerritory && tglMulaiIso && tglMulaiIso === existingTerritory.tanggal_mulai && existingTerritory.jatuh_tempo_audit) {
    dueIso = existingTerritory.jatuh_tempo_audit;
  } else if (tglMulaiIso && /^\d{4}-\d{2}-\d{2}$/.test(tglMulaiIso)) {
    dueIso = addFourMonths(tglMulaiIso);
  } else if (existingTerritory?.jatuh_tempo_audit) {
    dueIso = existingTerritory.jatuh_tempo_audit;
  }

  if (!dueIso || !/^\d{4}-\d{2}-\d{2}$/.test(dueIso)) return null;

  const [dy, dm, dd] = dueIso.split("-").map(Number);
  const dueDate = new Date(dy, dm - 1, dd);
  const todayStr = getLocalDateStr(0);
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const todayDate = new Date(ty, tm - 1, td);
  const diffDays = Math.round((dueDate - todayDate) / 86400000);
  const label = formatDateDDMMYYYY(dueIso);

  if (diffDays < 0) {
    return { dueIso, variant: "due", text: `Kadaluarsa: ${label} (lewat ${Math.abs(diffDays)} hari)` };
  }
  if (diffDays === 0) {
    return { dueIso, variant: "due", text: `Jatuh tempo hari ini (${label})` };
  }
  if (diffDays <= 14) {
    return { dueIso, variant: "warn", text: `Segera jatuh tempo: ${label} (${diffDays} hari lagi)` };
  }
  return { dueIso, variant: "ok", text: `Berlaku s/d ${label} (${diffDays} hari lagi)` };
}

export function isWorkedTerritory(t) {
  const hasActiveHolder = Boolean(t?.pemegang && t.pemegang.trim() !== "");
  const hasHistory = Boolean(t?.riwayat && Object.keys(t.riwayat).length > 0);
  return hasActiveHolder || hasHistory;
}

export function sortByTerritoryNumber(a, b) {
  const numA = parseInt(a?.nomor, 10);
  const numB = parseInt(b?.nomor, 10);
  if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
  return String(a?.nomor ?? "").localeCompare(String(b?.nomor ?? ""), "id", { numeric: true });
}

export function getCurrentServiceYear() {
  const now = new Date();
  // Tahun dinas berjalan: 1 Sept - 31 Agt -> Sept-Des masuk tahun dinas tahun berikutnya
  return now.getMonth() >= 8 ? now.getFullYear() + 1 : now.getFullYear();
}

export function populateServiceYearSelect(selectEl, allTerritories = {}) {
  if (!selectEl) return;
  const currentSY = getCurrentServiceYear();
  const years = new Set([currentSY - 1, currentSY, currentSY + 1]);

  Object.values(allTerritories || {}).forEach((t) => {
    const checkDate = (iso) => {
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
      const [y, m] = iso.split("-").map(Number);
      const sy = m >= 9 ? y + 1 : y;
      if (sy >= 2020 && sy <= currentSY + 2) years.add(sy);
    };
    checkDate(t.tanggal_mulai);
    if (t.riwayat) {
      Object.values(t.riwayat).forEach((r) => {
        checkDate(r?.tanggal_mulai);
        checkDate(r?.tanggal_kembali);
      });
    }
  });

  const sorted = Array.from(years).sort((a, b) => a - b);
  const prevValue = selectEl.value;
  selectEl.innerHTML = sorted
    .map((y) => {
      const label = `Tahun Dinas ${y} (1 Sept ${y - 1} – 31 Agt ${y})`;
      return `<option value="${y}">${label}</option>`;
    })
    .join("");

  if (prevValue && sorted.includes(Number(prevValue))) {
    selectEl.value = prevValue;
  } else {
    selectEl.value = String(currentSY);
  }
}

export function debounce(fn, wait = 150) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

export async function withButtonLock(btn, asyncFn, loadingLabel = "Menyimpan...") {
  if (!btn || btn.dataset.busy === "1") return;
  btn.dataset.busy = "1";
  const wasDisabled = btn.disabled;
  const origHtml = btn.innerHTML;
  btn.disabled = true;
  if (loadingLabel) btn.textContent = loadingLabel;
  try {
    return await asyncFn();
  } finally {
    btn.disabled = wasDisabled;
    btn.innerHTML = origHtml;
    delete btn.dataset.busy;
  }
}

export function collectHolderSuggestions(allMembers = {}, allTerritories = {}) {
  const map = new Map();
  const addName = (raw) => {
    const clean = String(raw || "").trim();
    if (!clean || clean.length < 2) return;
    if (/^kdl\s+/i.test(clean)) return;
    const key = clean.toLowerCase();
    if (!map.has(key)) map.set(key, clean);
  };
  Object.values(allMembers || {}).forEach((m) => addName(m?.name));
  Object.values(allTerritories || {}).forEach((t) => {
    addName(t?.pemegang);
    if (t?.riwayat) {
      Object.values(t.riwayat).forEach((r) => addName(r?.pemegang));
    }
  });
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
}

export function saveSessionState(key, val) {
  try {
    sessionStorage.setItem(key, JSON.stringify(val));
  } catch {}
}

export function loadSessionState(key, fallback = null) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function buildActivityEntry({ actorName, actorEmail, action, territory, detail = "" }) {
  return {
    actor_name: actorName || "Pengguna",
    actor_email: (actorEmail || "").toLowerCase(),
    action,
    territory_id: territory?.id || "",
    territory_nomor: territory?.nomor ?? "",
    territory_nama: cleanTerritoryName(territory || {}),
    detail,
    timestamp: new Date().toISOString()
  };
}

export function computeHomeStats(list = []) {
  const activeItems = list
    .filter((t) => Boolean(t.pemegang && t.pemegang.trim() !== ""))
    .sort((a, b) => {
      const da = String(a.tanggal_mulai || a.tgl_mulai || a.tgl_keluar || a.tgl_pinjam || "");
      const dbStr = String(b.tanggal_mulai || b.tgl_mulai || b.tgl_keluar || b.tgl_pinjam || "");
      return dbStr.localeCompare(da);
    });

  const curYear = new Date().getFullYear();
  const prevYear = curYear - 1;
  let thisYearCount = 0;
  let lastYearCount = 0;
  let allTimeCount = 0;

  const extractYear = (val) => {
    if (!val) return null;
    const m = String(val).match(/\b(20\d{2})\b/);
    return m ? parseInt(m[1], 10) : null;
  };

  list.forEach((t) => {
    const entries = t.riwayat ? Object.values(t.riwayat) : [];
    const years = new Set();
    entries.forEach((e) => {
      const startY = extractYear(e?.tanggal_mulai || e?.tgl_mulai || e?.tgl_pinjam);
      const endY = extractYear(e?.tanggal_kembali || e?.tgl_selesai || e?.tanggal_mulai);
      if (startY && endY && endY >= startY) {
        for (let y = startY; y <= endY; y++) years.add(y);
      } else {
        if (startY) years.add(startY);
        if (endY) years.add(endY);
      }
    });

    const isActiveNow = Boolean(t.pemegang && t.pemegang.trim() !== "");
    if (isActiveNow) {
      const activeStartY = extractYear(t.tanggal_mulai || t.tgl_mulai || t.tgl_keluar || t.tgl_pinjam) || curYear;
      for (let y = activeStartY; y <= curYear; y++) years.add(y);
    }

    if (years.has(curYear)) thisYearCount++;
    if (years.has(prevYear)) lastYearCount++;
    if (entries.length > 0 || isActiveNow) allTimeCount++;
  });

  const totalCount = list.length;
  const pct = totalCount ? ((allTimeCount / totalCount) * 100).toFixed(2) : "0.00";
  return { activeItems, curYear, prevYear, thisYearCount, lastYearCount, allTimeCount, totalCount, pct };
}

export function getTerritoryHistoryHolders(t) {
  if (!t?.riwayat) return [];
  const list = [];
  const seen = new Set();
  Object.values(t.riwayat).forEach((r) => {
    const name = String(r?.pemegang || "").trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      list.push(name);
    }
  });
  return list;
}

export function matchesTerritorySearch(t, rawQuery = "") {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) {
    return { matched: true, matchedHistoryNames: [], matchedViaHistoryOnly: false };
  }

  const activeHay = `#${t?.nomor || ""} ${t?.nomor || ""} ${cleanTerritoryName(t)} ${t?.pemegang || ""} ${t?.kdl || ""} ${t?.kategori || ""}`.toLowerCase();
  const activeMatch = activeHay.includes(q);
  const activeHolderMatch = String(t?.pemegang || "").toLowerCase().includes(q);

  const historyNames = getTerritoryHistoryHolders(t);
  const matchedHistoryNames = historyNames.filter((name) => name.toLowerCase().includes(q));
  const matched = activeMatch || matchedHistoryNames.length > 0;
  const matchedViaHistoryOnly = !activeHolderMatch && matchedHistoryNames.length > 0;

  return { matched, matchedHistoryNames, matchedViaHistoryOnly };
}

// Peta punya poligon? (data baru: penanda koordinat_versi; data lama: koordinat menempel)
export function hasKoordinat(t) {
  if (!t) return false;
  if (Array.isArray(t.koordinat) && t.koordinat.length > 0) return true;
  return Boolean(t.koordinat_versi);
}

export function findMapSearchMatch(allTerritories = {}, rawQuery = "", filterFn = null) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return null;
  const candidates = Object.values(allTerritories || {}).filter(
    (t) => hasKoordinat(t) && (!filterFn || filterFn(t))
  );
  const exactNum = candidates.find((t) => String(t.nomor || "").toLowerCase() === q);
  if (exactNum) return exactNum;

  const activeMatch = candidates.find((t) => {
    const hay = `#${t.nomor || ""} ${t.nomor || ""} ${cleanTerritoryName(t)} ${t.pemegang || ""}`.toLowerCase();
    return hay.includes(q);
  });
  if (activeMatch) return activeMatch;

  return candidates.find((t) =>
    getTerritoryHistoryHolders(t).some((name) => name.toLowerCase().includes(q))
  ) || null;
}

export function filterTerritories(allTerritories = {}, filterState = {}, isMyTerritoryFn = null) {
  const {
    kdl = "ALL",
    print = "",
    status = "",
    kategori = "",
    tipe = "",
    extra = "",
    sort = "num_asc",
    search = ""
  } = filterState || {};

  const list = Object.values(allTerritories || {}).filter((t) => !isMyTerritoryFn || isMyTerritoryFn(t));
  const q = String(search || "").trim();

  const filtered = list.filter((t) => {
    if (kdl === "UNASSIGNED" && t.kdl) return false;
    if (kdl.startsWith("KDL ") && t.kdl !== kdl) return false;

    const isPrinted = Boolean(t.sudah_dicetak);
    if (print === "printed" && !isPrinted) return false;
    if (print === "unprinted" && isPrinted) return false;

    const kat = t.kategori || "Umum";
    if (kategori && kat !== kategori) return false;

    if (tipe === "UMUM" && kat !== "Umum") return false;
    if (tipe === "DK" && !t.daerah_kelompok) return false;
    if (tipe === "PW" && !t.kunjungan_pw) return false;
    if (tipe === "REGULER" && (t.daerah_kelompok || t.kunjungan_pw)) return false;

    const isWorking = Boolean(t.pemegang && t.pemegang.trim() !== "");
    const hasHistory = Boolean(t.riwayat && Object.keys(t.riwayat).length > 0);
    if (status === "work" && !isWorking) return false;
    if (status === "WARN" && !isAuditWarning(t)) return false;
    if (status === "DUE" && !isAuditDue(t)) return false;
    if (status === "ATTENTION" && !isAuditAttention(t)) return false;
    if (status === "done" && (isWorking || !hasHistory)) return false;
    if (status === "avail" && (isWorking || hasHistory)) return false;

    if (extra === "HAS_MYMAPS" && !safeHttpUrl(t.mymaps_url)) return false;
    if (extra === "NO_MYMAPS" && safeHttpUrl(t.mymaps_url)) return false;
    if (extra === "HAS_INFO_TETAP" && !String(t.catatan_tetap || "").trim()) return false;
    if (extra === "HAS_CATATAN" && !String(t.catatan || "").trim()) return false;
    if (extra === "ANOMALY" && !isIncompleteTerritoryData(t)) return false;

    if (q) {
      const m = matchesTerritorySearch(t, q);
      if (!m.matched) return false;
    }

    return true;
  });

  filtered.sort((a, b) => {
    if (sort === "num_desc") return sortByTerritoryNumber(b, a);
    if (sort === "name_asc") {
      const cmp = cleanTerritoryName(a).localeCompare(cleanTerritoryName(b), "id", { sensitivity: "base" });
      return cmp !== 0 ? cmp : sortByTerritoryNumber(a, b);
    }
    if (sort === "due_asc") {
      const da = a.pemegang && a.jatuh_tempo_audit ? a.jatuh_tempo_audit : "9999-12-31";
      const dbStr = b.pemegang && b.jatuh_tempo_audit ? b.jatuh_tempo_audit : "9999-12-31";
      if (da !== dbStr) return da.localeCompare(dbStr);
    }
    return sortByTerritoryNumber(a, b);
  });

  return filtered;
}

export function buildActiveFilterLabels(filterState = {}) {
  const {
    kdl = "ALL",
    print = "",
    status = "",
    kategori = "",
    tipe = "",
    extra = "",
    sort = "num_asc"
  } = filterState || {};

  const labels = [];
  if (kdl === "UNASSIGNED") labels.push("Belum Masuk KDL");
  else if (kdl !== "ALL") labels.push(formatShortKdl(kdl));

  if (print === "printed") labels.push("Sudah Dicetak");
  else if (print === "unprinted") labels.push("Belum Dicetak");

  if (status === "work") labels.push("Aktif");
  else if (status === "WARN") labels.push("Segera Audit");
  else if (status === "DUE") labels.push("Perlu Audit");
  else if (status === "ATTENTION") labels.push("Butuh Perhatian");
  else if (status === "done") labels.push("Selesai");
  else if (status === "avail") labels.push("Kosong");

  if (kategori) labels.push(kategori);

  if (tipe === "UMUM") labels.push("Umum");
  else if (tipe === "DK") labels.push("Kelompok");
  else if (tipe === "PW") labels.push("KPW");
  else if (tipe === "REGULER") labels.push("Reguler");

  if (extra === "HAS_MYMAPS") labels.push("Ada My Maps");
  else if (extra === "NO_MYMAPS") labels.push("Belum Ada My Maps");
  else if (extra === "HAS_INFO_TETAP") labels.push("Ada Info Tetap");
  else if (extra === "HAS_CATATAN") labels.push("Ada Catatan");
  else if (extra === "ANOMALY") labels.push("Data Kurang");

  if (sort === "num_desc") labels.push("Urut #905→1");
  else if (sort === "name_asc") labels.push("Urut A–Z");
  else if (sort === "due_asc") labels.push("Urut Jatuh Tempo");

  return labels;
}

export function getFullMapPolygonStyle(t, { isSelected = false, colorMode = "status", isDark = false } = {}) {
  const isPrinted = Boolean(t?.sudah_dicetak);

  if (colorMode === "print") {
    if (isPrinted) {
      let palette = { color: isDark ? "#a78bfa" : "#5b21b6", fillColor: "#8b5cf6" };
      if (t?.kdl === "KDL Pemalang") {
        palette = { color: isDark ? "#34d399" : "#047857", fillColor: "#10b981" };
      } else if (t?.kdl === "KDL Tegal Timur") {
        palette = { color: isDark ? "#22d3ee" : "#0e7490", fillColor: "#06b6d4" };
      } else if (t?.kdl === "KDL Tegal Barat") {
        palette = { color: isDark ? "#60a5fa" : "#1d4ed8", fillColor: "#3b82f6" };
      }
      return {
        color: isSelected ? (isDark ? "#f8fafc" : "#0f172a") : palette.color,
        fillColor: palette.fillColor,
        weight: isSelected ? 4 : 2,
        fillOpacity: isSelected ? 0.56 : 0.38,
        dashArray: null
      };
    }

    return {
      color: isSelected ? (isDark ? "#f8fafc" : "#0f172a") : (isDark ? "#fb923c" : "#ea580c"),
      fillColor: "#f97316",
      weight: isSelected ? 3.8 : 1.7,
      fillOpacity: isSelected ? 0.44 : 0.22,
      dashArray: isSelected ? null : "5, 4"
    };
  }

  const due = isAuditDue(t);
  const warn = isAuditWarning(t);
  const isWorking = Boolean(t?.pemegang && t.pemegang.trim() !== "");
  const hasHistory = Boolean(t?.riwayat && Object.keys(t.riwayat).length > 0);
  const isEmpty = !due && !warn && !isWorking && !hasHistory;

  let color = "#94a3b8";
  if (due) color = "#ef4444";
  else if (warn) color = "#f59e0b";
  else if (isWorking) color = "#2563eb";
  else if (hasHistory) color = "#10b981";

  return {
    color: isSelected ? (isDark ? "#f8fafc" : "#0f172a") : (isEmpty ? "#78716c" : color),
    fillColor: isEmpty ? "#d6d3d1" : color,
    weight: isSelected ? 4 : (isEmpty ? 1.3 : 2),
    fillOpacity: isSelected ? 0.44 : (isEmpty ? (isPrinted ? 0.2 : 0.14) : (isPrinted ? 0.3 : 0.23)),
    dashArray: (!isPrinted && !isSelected) ? "5, 4" : null
  };
}

export function validateTerritoryHolderAndDate(pemegang, tglMulaiIso) {
  const hasHolder = Boolean(String(pemegang || "").trim());
  const hasDate = Boolean(String(tglMulaiIso || "").trim());
  if (hasHolder && !hasDate) {
    return {
      ok: false,
      missingField: "date",
      message: "Tanggal Mulai wajib diisi jika Pemegang sudah diisi."
    };
  }
  if (!hasHolder && hasDate) {
    return {
      ok: false,
      missingField: "holder",
      message: "Pemegang / Yang Mengerjakan wajib diisi jika Tanggal Mulai terisi (atau kosongkan keduanya agar Tersedia)."
    };
  }
  return { ok: true, missingField: null, message: "" };
}

export function isIncompleteTerritoryData(t) {
  if (!t) return false;
  const hasHolder = Boolean(String(t.pemegang || "").trim());
  const hasStart = Boolean(String(t.tanggal_mulai || "").trim());
  const hasDue = Boolean(String(t.jatuh_tempo_audit || "").trim());
  return (hasHolder && (!hasStart || !hasDue)) || (!hasHolder && (hasStart || hasDue));
}

export function describeTerritoryAnomaly(t) {
  const hasHolder = Boolean(String(t?.pemegang || "").trim());
  const hasStart = Boolean(String(t?.tanggal_mulai || "").trim());
  if (hasHolder && !hasStart) {
    return `${t.pemegang} (${formatShortKdl(t.kdl)}) • Tanggal mulai kosong — segera lengkapi`;
  }
  if (!hasHolder && hasStart) {
    return `${formatShortKdl(t.kdl)} • Tanggal mulai terisi tanpa pemegang — segera perbaiki`;
  }
  return `${t?.pemegang || "-"} (${formatShortKdl(t?.kdl)}) • Jatuh tempo belum tercatat — simpan ulang kartu`;
}

export function canReceiveAnomalyNotifForTerritory(profile, territory) {
  if (!profile || !territory) return false;
  const isHambaOrAsisten =
    profile.role_daerah === "hamba_daerah" ||
    profile.role_daerah === "asisten_hamba_daerah";
  if (!isHambaOrAsisten) return false;
  if (profile.kdl) {
    return Boolean(territory.kdl) && profile.kdl === territory.kdl;
  }
  return true;
}

export function normalizeProgressLines(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : Object.values(raw);
  return list
    .map((line) => {
      const pts = Array.isArray(line) ? line : Object.values(line || {});
      return pts
        .map((pt) => {
          if (Array.isArray(pt) && pt.length >= 2) {
            const lat = Number(pt[0]);
            const lng = Number(pt[1]);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
              return [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
            }
          }
          return null;
        })
        .filter(Boolean);
    })
    .filter((pts) => pts.length >= 2);
}

export function canEditTerritoryProgressLines(profile) {
  if (!profile) return false;
  return (
    profile.role_daerah === "hamba_daerah" ||
    profile.role_daerah === "asisten_hamba_daerah"
  );
}