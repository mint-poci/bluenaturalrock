// ============================================================
// Cache koordinat poligon peta (hemat kuota unduhan RTDB)
// - Poligon disimpan di node terpisah: territory_koordinat/{id}
// - Metadata territories/{id} hanya menyimpan penanda koordinat_versi
// - Cache: memori + IndexedDB, divalidasi dengan versi dari metadata
// - Data lama (koordinat masih menempel di territories/{id}) tetap didukung
// ============================================================

import { db } from "./firebase-config.js";
import { ref, get } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { hasKoordinat } from "./core.js";

const DB_NAME = "terita-cache";
const DB_VERSION = 1;
const STORE = "koordinat";
const PATH = "territory_koordinat";

const mem = new Map();        // id -> { versi, koordinat }
const inflight = new Map();   // "id@versi" -> Promise
const failed = new Set();     // "id@versi" yang gagal/tidak ada

let dbPromise = null;
let idbLoaded = false;
let idbLoadPromise = null;

// === INDEXEDDB ===
function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(STORE)) idb.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(id) {
  const idb = await openDb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

async function idbGetAll() {
  const idb = await openDb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch (_) {
      resolve([]);
    }
  });
}

function idbPut(record) {
  openDb().then((idb) => {
    if (!idb) return;
    try {
      const tx = idb.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(record);
    } catch (_) {}
  }).catch(() => {});
}

function ensureIdbLoaded() {
  if (idbLoaded) return Promise.resolve();
  if (!idbLoadPromise) {
    idbLoadPromise = idbGetAll().then((rows) => {
      for (const rec of rows || []) {
        if (rec && rec.id && Array.isArray(rec.koordinat) && rec.koordinat.length > 0 && !mem.has(rec.id)) {
          mem.set(rec.id, { versi: String(rec.versi || ""), koordinat: rec.koordinat });
        }
      }
      idbLoaded = true;
    }).catch(() => { idbLoaded = true; });
  }
  return idbLoadPromise;
}

// === UTIL ===
function versiOf(t) {
  return String((t && t.koordinat_versi) || "");
}

function legacyKoordinat(t) {
  const k = t && t.koordinat;
  return (Array.isArray(k) && k.length > 0) ? k : null;
}

function normalizeKoordinat(raw) {
  if (!raw) return null;
  let list = raw;
  if (!Array.isArray(list)) {
    if (typeof list !== "object") return null;
    list = Object.keys(list)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => list[k]);
  }
  const out = [];
  for (const pt of list) {
    if (!pt || typeof pt !== "object") continue;
    const lat = Number(pt[0]);
    const lng = Number(pt[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    out.push([lat, lng]);
  }
  return out.length > 0 ? out : null;
}

// === API ===
// Koordinat yang sudah ada di memori (sinkron). Null bila belum/tidak cocok versi.
export function getCachedKoordinat(id, t) {
  const legacy = legacyKoordinat(t);
  if (legacy) return legacy;
  const rec = mem.get(id);
  if (!rec) return null;
  if (rec.versi !== versiOf(t)) return null;
  return rec.koordinat;
}

// Daftar id yang masih perlu diunduh (belum ada di cache & belum pernah gagal)
export function koordinatTertunda(territories = {}, filterFn = null) {
  const out = [];
  for (const [id, t] of Object.entries(territories || {})) {
    if (!t || !hasKoordinat(t)) continue;
    if (filterFn && !filterFn(t)) continue;
    if (legacyKoordinat(t)) continue;
    if (getCachedKoordinat(id, t)) continue;
    if (failed.has(`${id}@${versiOf(t)}`)) continue;
    out.push(id);
  }
  return out;
}

export function clearFailedKoordinat() {
  failed.clear();
}

// Simpan hasil impor baru ke cache supaya tidak perlu diunduh lagi
export function simpanCacheKoordinat(id, versi, koordinat) {
  const v = String(versi || "");
  const data = normalizeKoordinat(koordinat);
  if (!id || !v || !data) return;
  mem.set(id, { versi: v, koordinat: data });
  idbPut({ id, versi: v, koordinat: data });
}

// Muat koordinat 1 peta (cache memori -> IndexedDB -> jaringan)
export function loadKoordinat(id, t, { force = false } = {}) {
  const legacy = legacyKoordinat(t);
  if (legacy) return Promise.resolve(legacy);

  const versi = versiOf(t);
  if (!versi) return Promise.resolve(null);

  const key = `${id}@${versi}`;
  if (!force) {
    const hit = getCachedKoordinat(id, t);
    if (hit) return Promise.resolve(hit);
    if (failed.has(key)) return Promise.resolve(null);
  }
  if (inflight.has(key)) return inflight.get(key);

  const p = (async () => {
    const rec = await idbGet(id);
    if (rec && String(rec.versi || "") === versi && Array.isArray(rec.koordinat) && rec.koordinat.length > 0) {
      mem.set(id, { versi, koordinat: rec.koordinat });
      failed.delete(key);
      return rec.koordinat;
    }
    try {
      const snap = await get(ref(db, `${PATH}/${id}`));
      const koordinat = normalizeKoordinat(snap.val());
      if (koordinat) {
        mem.set(id, { versi, koordinat });
        idbPut({ id, versi, koordinat });
        failed.delete(key);
        return koordinat;
      }
    } catch (_) {}
    failed.add(key);
    return null;
  })().finally(() => inflight.delete(key));

  inflight.set(key, p);
  return p;
}

// Muat semua koordinat untuk daftar territories (dipakai Peta Sebaran)
export async function loadSemuaKoordinat(territories = {}, { canReadAll = false } = {}) {
  await ensureIdbLoaded();

  const missing = [];
  for (const [id, t] of Object.entries(territories || {})) {
    if (!t || !hasKoordinat(t)) continue;
    if (legacyKoordinat(t)) continue;
    if (getCachedKoordinat(id, t)) continue;
    const versi = versiOf(t);
    if (failed.has(`${id}@${versi}`)) continue;
    missing.push([id, t]);
  }
  if (missing.length === 0) return;

  // Banyak yang kosong sekaligus & boleh baca semua → satu kali get node induk
  if (canReadAll && missing.length >= 4) {
    try {
      const snap = await get(ref(db, PATH));
      const all = snap.val() || {};
      for (const [id, t] of missing) {
        const versi = versiOf(t);
        const koordinat = normalizeKoordinat(all[id]);
        if (koordinat) {
          mem.set(id, { versi, koordinat });
          idbPut({ id, versi, koordinat });
          failed.delete(`${id}@${versi}`);
        } else {
          failed.add(`${id}@${versi}`);
        }
      }
    } catch (_) {
      for (const [id, t] of missing) failed.add(`${id}@${versiOf(t)}`);
    }
    return;
  }

  await Promise.all(missing.map(([id, t]) => loadKoordinat(id, t)));
}
