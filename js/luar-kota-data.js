// ============================================================
// LAPISAN DATA LUAR KOTA + BAGIAN (Firebase)
// Dipisah dari view supaya halaman yang sama bisa dipakai oleh
// preview mock lokal (tanpa login / tanpa menyentuh Firebase).
// ============================================================

import { db, auth } from "./firebase-config.js";
import {
  ref,
  onValue,
  get,
  set,
  update,
  push,
  remove
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";
import { buildActivityEntry } from "./core.js";
import {
  FEATURE_FLAG,
  FEATURE_SETTINGS_PATH,
  EVENTS_PATH
} from "./luar-kota-core.js";
import {
  bagianPath,
  bagianItemPath,
  pickNextBagianColor
} from "./luar-kota-bagian-core.js";
import { normalizeMymapsUrl } from "./luar-kota-core.js";

export function createFirebaseLuarKotaDataSource({ getContext } = {}) {
  const emailOf = () => String(auth.currentUser?.email || getContext?.()?.email || "").toLowerCase();
  const nameOf = () => getContext?.()?.name || auth.currentUser?.displayName || emailOf().split("@")[0] || "Pengguna";

  function logActivity(action, detail, territoryName = "") {
    try {
      const entry = buildActivityEntry({
        actorName: nameOf(),
        actorEmail: emailOf(),
        action,
        territory: { id: territoryName || action, nomor: "", nama: territoryName || "Luar Kota" },
        detail
      });
      return push(ref(db, "audit_logs"), entry).catch(() => {});
    } catch (_) {
      return Promise.resolve();
    }
  }

  return {
    isFirebase: true,

    subscribeFlags(cb, errCb) {
      return onValue(
        ref(db, FEATURE_SETTINGS_PATH),
        (snap) => {
          cb(snap.val() || {});
        },
        (err) => errCb && errCb(err)
      );
    },

    subscribeEvents(cb, errCb) {
      return onValue(
        ref(db, EVENTS_PATH),
        (snap) => cb(snap.val() || {}),
        (err) => errCb && errCb(err)
      );
    },

    async fetchMemberNames() {
      try {
        const snap = await get(ref(db, "users"));
        const val = snap.val() || {};
        const names = [];
        for (const m of Object.values(val)) {
          const name = String(m?.name || "").trim();
          if (name) names.push(name);
        }
        return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "id"));
      } catch (_) {
        return [];
      }
    },

    // Tulis hanya ke leaf petugas & diperbarui_* agar cocok dengan .write per-leaf untuk semua Tipe 1.
    async setBagianPetugas(date, bagianId, petugas) {
      const clean = String(petugas || "").trim();
      const nowIso = new Date().toISOString();
      const base = `${bagianItemPath(date, bagianId)}`;
      await update(ref(db), {
        [`${base}/petugas`]: clean,
        [`${base}/diperbarui_oleh`]: emailOf(),
        [`${base}/diperbarui_pada`]: nowIso
      });
      logActivity(
        clean ? "Tugaskan Bagian Luar Kota" : "Kosongkan Petugas Bagian",
        clean ? `Petugas bagian diatur ke ${clean}` : "Petugas bagian dikosongkan",
        clean || `Bagian ${bagianId}`
      );
    },

    async setBagianMymapsUrl(date, bagianId, mymapsUrl) {
      const clean = normalizeMymapsUrl(mymapsUrl) || "";
      const nowIso = new Date().toISOString();
      const base = `${bagianItemPath(date, bagianId)}`;
      await update(ref(db), {
        [`${base}/mymaps_url`]: clean,
        [`${base}/diperbarui_oleh`]: emailOf(),
        [`${base}/diperbarui_pada`]: nowIso
      });
      logActivity(
        clean ? "Simpan Link My Maps Bagian" : "Hapus Link My Maps Bagian",
        clean ? `Link My Maps bagian: ${clean}` : "Link My Maps bagian dikosongkan",
        clean || `Bagian ${bagianId}`
      );
    },

    async createBagian(date, { daerah_id = "", petugas = "", koordinat = [], warna = "", mymaps_url = "" } = {}, existingCount = 0) {
      const nowIso = new Date().toISOString();
      const key = push(ref(db, bagianPath(date))).key;
      const payload = {
        daerah_id: String(daerah_id || ""),
        petugas: String(petugas || "").trim(),
        koordinat: (koordinat || []).map((p) => [Number(p[0]), Number(p[1])]),
        warna: warna || pickNextBagianColor(Array.from({ length: existingCount })),
        mymaps_url: normalizeMymapsUrl(mymaps_url) || "",
        dibuat_oleh: emailOf(),
        dibuat_pada: nowIso,
        diperbarui_oleh: emailOf(),
        diperbarui_pada: nowIso
      };
      await set(ref(db, bagianItemPath(date, key)), payload);
      logActivity("Tambah Bagian Luar Kota", `${payload.koordinat.length} titik poligon${payload.petugas ? `; petugas ${payload.petugas}` : ""}`, payload.petugas || key);
      return key;
    },

    async deleteBagian(date, bagianId, bagianMeta = null) {
      await remove(ref(db, bagianItemPath(date, bagianId)));
      logActivity("Hapus Bagian Luar Kota", `Bagian ${bagianId} dihapus`, bagianMeta?.petugas || bagianId);
    },

    // Import / salin beberapa bagian dalam satu update multi-path atomik.
    async importBagianBatch(date, items = [], { existingCount = 0 } = {}) {
      if (!items.length) return 0;
      const nowIso = new Date().toISOString();
      const updates = {};
      items.forEach((item, i) => {
        const key = push(ref(db, bagianPath(date))).key;
        updates[bagianItemPath(date, key)] = {
          daerah_id: String(item.daerah_id || ""),
          petugas: String(item.petugas || "").trim(),
          koordinat: (item.koordinat || []).map((p) => [Number(p[0]), Number(p[1])]),
          warna: item.warna || pickNextBagianColor(new Array(existingCount + i)),
          mymaps_url: normalizeMymapsUrl(item.mymaps_url) || "",
          dibuat_oleh: emailOf(),
          dibuat_pada: nowIso,
          diperbarui_oleh: emailOf(),
          diperbarui_pada: nowIso
        };
      });
      await update(ref(db), updates);
      logActivity("Import/Salin Bagian Luar Kota", `${items.length} bagian ditambahkan`, `${items.length} bagian`);
      return items.length;
    }
  };
}
