// ============================================================
// LUAR KOTA — modul inti BAGIAN (tanpa Firebase, bisa diuji di Node)
// Bagian = sub-poligon di dalam sebuah daerah pada event tertanggal.
// Label utama bagian di peta adalah NAMA PETUGAS yang ditugaskan.
// Path penyimpanan: luar_kota_events/{tanggal}/bagian/{idBagian}
// ============================================================

import { EVENTS_PATH, normalizeMymapsUrl, googleMapsPointUrl } from "./luar-kota-core.js";

export const BAGIAN_PALETTE = [
  "#2563eb", // biru Terita
  "#7c3aed", // ungu
  "#0d9488", // teal
  "#db2777", // magenta
  "#4f46e5", // indigo
  "#0891b2", // cyan
  "#059669", // zamrud
  "#9333ea"  // ungu terang
];

export const BAGIAN_UNASSIGNED_COLOR = "#ea580c";
export const MAX_PETUGAS_LENGTH = 120;
export const MAX_BAGIAN_POINTS = 2000;
export const MIN_POLYGON_POINTS = 3;

export const TIPE1_ASSIGN_ROLES = [
  "hamba_daerah",
  "asisten_hamba_daerah",
  "pengawas_dinas",
  "koordinator_badan_penatua"
];

export const BAGIAN_SHAPE_ROLES = ["hamba_daerah", "asisten_hamba_daerah"];
export const SUPER_ADMIN_EMAIL = "edenpemalang@gmail.com";

export function bagianPath(date) {
  return `${EVENTS_PATH}/${date}/bagian`;
}

export function bagianItemPath(date, idBagian) {
  return `${bagianPath(date)}/${idBagian}`;
}

export function isTipe1Assigner(profile, email = "") {
  const mail = String(email || profile?.email || "").toLowerCase();
  if (mail === SUPER_ADMIN_EMAIL) return true;
  return TIPE1_ASSIGN_ROLES.includes(profile?.role_daerah || "");
}

export function canManageBagianShape(profile, email = "") {
  const mail = String(email || profile?.email || "").toLowerCase();
  if (mail === SUPER_ADMIN_EMAIL) return true;
  return BAGIAN_SHAPE_ROLES.includes(profile?.role_daerah || "");
}

// ---------- geometri ----------

export function cleanRing(ring = [], maxPoints = MAX_BAGIAN_POINTS) {
  const out = [];
  for (const pair of ring || []) {
    const lat = Number(Array.isArray(pair) ? pair[0] : pair?.lat);
    const lng = Number(Array.isArray(pair) ? pair[1] : pair?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
    const rounded = [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
    const last = out[out.length - 1];
    if (last && last[0] === rounded[0] && last[1] === rounded[1]) continue;
    out.push(rounded);
    if (out.length >= maxPoints) break;
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-8 && Math.abs(first[1] - last[1]) < 1e-8) out.pop();
  }
  return out;
}

export function pointInPolygon(lat, lng, ring = []) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || !Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = Number(ring[i][0]);
    const xi = Number(ring[i][1]);
    const yj = Number(ring[j][0]);
    const xj = Number(ring[j][1]);
    const intersects = (yi > la) !== (yj > la) && ln < ((xj - xi) * (la - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

// Centroid shoelace (lebih akurat untuk label daripada rata-rata titik pada poligon L).
export function polygonCentroid(ring = []) {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % ring.length];
    const lat1 = Number(p1[0]);
    const lng1 = Number(p1[1]);
    const lat2 = Number(p2[0]);
    const lng2 = Number(p2[1]);
    const cross = lng1 * lat2 - lng2 * lat1;
    area += cross;
    cx += (lng1 + lng2) * cross;
    cy += (lat1 + lat2) * cross;
  }
  area *= 0.5;
  if (Math.abs(area) < 1e-12) {
    let sl = 0;
    let sn = 0;
    for (const p of ring) { sl += Number(p[0]); sn += Number(p[1]); }
    return { lat: sl / ring.length, lng: sn / ring.length };
  }
  const center = { lat: cy / (6 * area), lng: cx / (6 * area) };
  if (!pointInPolygon(center.lat, center.lng, ring)) {
    // Bentuk berlekuk: cari titik rata-rata yang jatuh di dalam poligon.
    let lat = 0;
    let lng = 0;
    for (const p of ring) { lat += Number(p[0]); lng += Number(p[1]); }
    const avg = { lat: lat / ring.length, lng: lng / ring.length };
    if (pointInPolygon(avg.lat, avg.lng, ring)) return avg;
    return { lat: ring[0][0], lng: ring[0][1] };
  }
  return center;
}

export function ringSignature(ring = []) {
  return cleanRing(ring).map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(";");
}

// ---------- normalisasi & penugasan ke daerah induk ----------

export function normalizeBagianRecord(key, raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const koordinat = cleanRing(Array.isArray(r.koordinat) ? r.koordinat : []);
  if (koordinat.length < MIN_POLYGON_POINTS) return null;
  const petugas = String(r.petugas || "").trim().slice(0, MAX_PETUGAS_LENGTH);
  return {
    id: String(key),
    daerah_id: String(r.daerah_id || ""),
    petugas,
    koordinat,
    warna: /^#[0-9a-fA-F]{6}$/.test(r.warna || "") ? r.warna : "",
    mymaps_url: normalizeMymapsUrl(r.mymaps_url) || String(r.mymaps_url || "").trim().slice(0, 500),
    dibuat_oleh: String(r.dibuat_oleh || ""),
    dibuat_pada: String(r.dibuat_pada || ""),
    diperbarui_oleh: String(r.diperbarui_oleh || ""),
    diperbarui_pada: String(r.diperbarui_pada || "")
  };
}

export function normalizeBagianMap(raw) {
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw)
    .map(([key, val]) => normalizeBagianRecord(key, val))
    .filter(Boolean)
    .sort((a, b) => (a.dibuat_pada || "").localeCompare(b.dibuat_pada || "") || a.id.localeCompare(b.id));
}

export function bagianParentDaerah(bagian, daerahList = []) {
  if (!bagian) return null;
  const byId = daerahList.find((d) => d.id === bagian.daerah_id) || null;
  if (byId) {
    const c = polygonCentroid(bagian.koordinat);
    if (c && byId.koordinat?.length >= 3 && pointInPolygon(c.lat, c.lng, byId.koordinat)) return byId;
    // Jika pusat tidak masuk poligon daerah manapun, tetap gunakan induk tersimpan.
    const otherContains = daerahList.some((d) => d.koordinat?.length >= 3 && pointInPolygon(c?.lat, c?.lng, d.koordinat));
    if (!otherContains) return byId;
  }
  const c = polygonCentroid(bagian.koordinat);
  if (!c) return byId;
  const containing = daerahList.find((d) => d.koordinat?.length >= 3 && pointInPolygon(c.lat, c.lng, d.koordinat));
  return containing || byId || null;
}

export function bagianColorHex(bagian, fallbackIndex = 0) {
  if (bagian?.warna && /^#[0-9a-fA-F]{6}$/.test(bagian.warna)) return bagian.warna;
  return BAGIAN_PALETTE[fallbackIndex % BAGIAN_PALETTE.length];
}

export function pickNextBagianColor(existingBagian = []) {
  return BAGIAN_PALETTE[existingBagian.length % BAGIAN_PALETTE.length];
}

export function sortedEventBagian(bagianList = [], daerahList = []) {
  return [...bagianList].sort((a, b) => {
    const da = bagianParentDaerah(a, daerahList);
    const db = bagianParentDaerah(b, daerahList);
    const na = da ? da.nama : "\uffff";
    const nb = db ? db.nama : "\uffff";
    const cmpDaerah = na.localeCompare(nb, "id", { sensitivity: "base" });
    if (cmpDaerah !== 0) return cmpDaerah;
    const cmpPetugas = (a.petugas || "zzzz").localeCompare(b.petugas || "zzzz", "id", { sensitivity: "base" });
    return cmpPetugas !== 0 ? cmpPetugas : (a.dibuat_pada || "").localeCompare(b.dibuat_pada || "");
  });
}

// Menghitung daerah induk efektif tiap bagian untuk penyimpanan hasil gambar/import.
export function inferDaerahIdForPolygon(koordinat, daerahList = [], preferredDaerahId = "") {
  const c = polygonCentroid(koordinat);
  const containing = c ? daerahList.find((d) => d.koordinat?.length >= 3 && pointInPolygon(c.lat, c.lng, d.koordinat)) : null;
  if (containing) return containing.id;
  if (preferredDaerahId && daerahList.some((d) => d.id === preferredDaerahId)) return preferredDaerahId;
  return daerahList[0]?.id || "";
}

// ---------- parser KML khusus lapisan bagian ----------

function localNameOf(el) {
  return String((el && (el.localName || el.tagName)) || "").toLowerCase();
}

function childByLocalName(el, name) {
  if (!el) return null;
  for (const c of Array.from(el.children || [])) {
    if (localNameOf(c) === name.toLowerCase()) return c;
  }
  return null;
}

function childText(el, name) {
  const c = childByLocalName(el, name);
  return c ? String(c.textContent || "").trim() : "";
}

function parseCoordinateText(text) {
  const out = [];
  for (const token of String(text || "").trim().split(/\s+/).filter(Boolean)) {
    const parts = token.split(",");
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) out.push([lat, lng]);
  }
  return out;
}

function collectPolygonsFromGeometry(el, acc = []) {
  for (const c of Array.from(el.children || [])) {
    const ln = localNameOf(c);
    if (ln === "polygon") {
      const outer = childByLocalName(c, "outerBoundaryIs");
      const ring = outer ? childByLocalName(outer, "linearRing") : childByLocalName(c, "linearRing");
      const coordNode = (ring && childByLocalName(ring, "coordinates")) || c.getElementsByTagName("coordinates")[0];
      const coords = cleanRing(parseCoordinateText(coordNode ? coordNode.textContent : ""));
      if (coords.length >= MIN_POLYGON_POINTS) acc.push(coords);
    } else if (ln === "point" || ln === "linestring") {
      // Titik dan garis bukan bagian area.
    } else if (ln !== "placemark" && c.children && c.children.length) {
      collectPolygonsFromGeometry(c, acc);
    }
  }
  return acc;
}

/**
 * Mengambil SEMUA poligon di KML (termasuk di folder apa pun namanya),
 * sebagai calon bagian. <name> placemark dijadikan tebakan awal nama petugas.
 */
export function parseBagianKml(xmlText, { parseXml = null } = {}) {
  const errors = [];
  const warnings = [];
  const items = [];
  const raw = String(xmlText || "").trim();
  if (!raw) {
    errors.push("Isi KML kosong.");
    return { ok: false, errors, warnings, docName: "", items };
  }

  let xml = null;
  try {
    if (typeof parseXml === "function") {
      xml = parseXml(raw);
    } else if (typeof DOMParser !== "undefined") {
      xml = new DOMParser().parseFromString(raw, "text/xml");
    } else {
      errors.push("Parser KML membutuhkan browser.");
      return { ok: false, errors, warnings, docName: "", items };
    }
  } catch (_) {
    errors.push("File KML tidak bisa dibaca.");
    return { ok: false, errors, warnings, docName: "", items };
  }

  const parserError = xml?.getElementsByTagName?.("parsererror")?.[0];
  if (!xml?.documentElement || parserError) {
    errors.push("Isi bukan KML yang valid.");
    return { ok: false, errors, warnings, docName: "", items };
  }

  const root = xml.documentElement;
  const docEl = childByLocalName(root, "document") || root;
  const docName = childText(docEl, "name").slice(0, 120);
  let skippedNonPolygon = 0;

  const walk = (node) => {
    for (const c of Array.from(node.children || [])) {
      const ln = localNameOf(c);
      if (ln === "placemark") {
        const namaKml = childText(c, "name").slice(0, MAX_PETUGAS_LENGTH);
        const rings = collectPolygonsFromGeometry(c, []);
        if (rings.length === 0) {
          skippedNonPolygon += 1;
        } else {
          rings.forEach((ring, idx) => {
            items.push({
              tempId: `kml_${items.length + 1}`,
              petugas: rings.length > 1 ? `${namaKml || "Petugas"} ${idx + 1}`.slice(0, MAX_PETUGAS_LENGTH) : namaKml,
              koordinat: ring
            });
          });
        }
      } else if (ln !== "style" && ln !== "schema") {
        if (c.children && c.children.length) walk(c);
      }
    }
  };
  walk(root);

  if (skippedNonPolygon > 0) {
    warnings.push(`${skippedNonPolygon} placemark titik/garis diabaikan (hanya poligon yang diambil sebagai bagian).`);
  }
  if (items.length === 0 && errors.length === 0) {
    errors.push("Tidak ditemukan poligon di KML tersebut. Pastikan My Maps berisi poligon area bagian.");
  }
  return { ok: errors.length === 0, errors, warnings, docName, items };
}

// ---------- pesan WhatsApp penugasan ----------

export function buildBagianWaMessage({ petugas = "", daerahNama = "", eventLabel = "", koordinat = [] } = {}) {
  const c = polygonCentroid(koordinat);
  if (!c) return "";
  const la = Number(c.lat.toFixed(6));
  const ln = Number(c.lng.toFixed(6));
  const pointUrl = `https://maps.google.com/?q=${la},${ln}`;
  const routeUrl = `https://www.google.com/maps/dir/?api=1&destination=${la},${ln}`;
  const cleanPetugas = String(petugas || "").trim() || "(belum diisi)";
  const lines = [
    "*PENUGASAN BAGIAN LUAR KOTA*",
    `👤 Petugas: *${cleanPetugas}*`
  ];
  if (daerahNama) lines.push(`📍 Daerah: ${daerahNama}`);
  if (eventLabel) lines.push(`🗓️ Jadwal: ${eventLabel}`);
  lines.push(`🗺️ Area bagian: ${pointUrl}`, `🧭 Rute: ${routeUrl}`);
  return lines.join("\n");
}

export function buildBagianWaUrl(message) {
  return `https://wa.me/?text=${encodeURIComponent(String(message || ""))}`;
}

// ---------- salin bagian antar event ----------

/**
 * Menyalin bagian dari event lain ke event target:
 * - daerah induk dicocokkan ulang berdasarkan NAMA daerah (prioritas), lalu posisi centroid.
 * - bentuk yang sudah persis ada di target dilewati supaya tidak dobel.
 */
export function planCopyBagian(sourceBagian = [], sourceDaerah = [], targetDaerah = [], targetExistingBagian = [], { includePetugas = true } = {}) {
  const existingSigs = new Set(targetExistingBagian.map((b) => ringSignature(b.koordinat)));
  const out = [];
  for (const src of sourceBagian || []) {
    if (!src?.koordinat || src.koordinat.length < MIN_POLYGON_POINTS) continue;
    const sig = ringSignature(src.koordinat);
    if (existingSigs.has(sig)) continue;
    const srcParent = bagianParentDaerah(src, sourceDaerah);
    let targetParentId = "";
    if (srcParent) {
      const byName = targetDaerah.find((d) => d.nama.trim().toLowerCase() === srcParent.nama.trim().toLowerCase());
      if (byName) targetParentId = byName.id;
    }
    if (!targetParentId) {
      targetParentId = inferDaerahIdForPolygon(src.koordinat, targetDaerah, "");
    }
    existingSigs.add(sig);
    out.push({
      daerah_id: targetParentId,
      petugas: includePetugas ? (src.petugas || "") : "",
      koordinat: src.koordinat.map((p) => [p[0], p[1]]),
      warna: src.warna || "",
      mymaps_url: normalizeMymapsUrl(src.mymaps_url) || ""
    });
  }
  return out;
}

// ---------- My Maps per bagian & Ekspor KML ----------

/**
 * Menambahkan parameter ll (tengah peta) & z (zoom) ke URL My Maps viewer
 * supaya ketika dibuka posisinya langsung mengarah ke area bagian.
 */
export function mymapsUrlWithCenter(url, lat, lng, zoom = 16) {
  const norm = normalizeMymapsUrl(url);
  if (!norm || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return norm;
  try {
    const u = new URL(norm);
    if (!u.searchParams.get("mid")) return norm;
    u.searchParams.set("ll", `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`);
    u.searchParams.set("z", String(zoom));
    return u.toString();
  } catch (_) {
    return norm;
  }
}

/**
 * Isi pesan WhatsApp saat tombol paperplane bagian ditekan:
 * - Jika mymaps_url bagian sudah diisi: MURNI link My Maps bagian itu saja.
 * - Jika belum diisi: fallback ke link My Maps daerah induk yang diarahkan ke area bagian
 *   (dengan catatan kecil bahwa link khusus bagian belum diatur), atau link titik Google Maps
 *   bila daerah induk juga belum punya My Maps.
 */
export function buildBagianMymapsWaText(bagian, parentDaerah = null) {
  const ownUrl = normalizeMymapsUrl(bagian?.mymaps_url);
  if (ownUrl) return ownUrl;
  const c = polygonCentroid(bagian?.koordinat || []);
  if (!c) return normalizeMymapsUrl(parentDaerah?.mymaps_url) || "";
  const parentUrl = normalizeMymapsUrl(parentDaerah?.mymaps_url);
  const note = "Link khusus bagian belum diatur. Sementara ini link daerah induk di area bagian:";
  if (parentUrl) {
    const centered = mymapsUrlWithCenter(parentUrl, c.lat, c.lng, 16);
    return `${note}\n${centered}`;
  }
  return `${note}\n${googleMapsPointUrl(c.lat, c.lng)}`;
}

function xmlEscape(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function kmlColorAabbggrr(hex, alphaHex = "66") {
  const m = String(hex || "").replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(m)) return `${alphaHex}ff0000`;
  const rr = m.slice(0, 2);
  const gg = m.slice(2, 4);
  const bb = m.slice(4, 6);
  return `${alphaHex}${bb}${gg}${rr}`.toLowerCase();
}

/**
 * Menghasilkan berkas .kml berisi SATU poligon bagian (warna sesuai bagian)
 * agar bisa langsung di-import manual ke file Google My Maps baru oleh pengguna.
 */
export function buildBagianSingleKml({ petugas = "", daerahNama = "", koordinat = [], colorHex = "#2563eb" } = {}) {
  const ring = cleanRing(koordinat);
  if (ring.length < MIN_POLYGON_POINTS) return "";
  const closed = ring.slice();
  const first = closed[0];
  const last = closed[closed.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) closed.push([first[0], first[1]]);
  const coordsText = closed.map((p) => `${p[1]},${p[0]},0`).join(" ");
  const label = String(petugas || "").trim() || "Bagian (belum ditugaskan)";
  const desc = daerahNama ? `Daerah induk: ${daerahNama}` : "Bagian Luar Kota Terita";
  const styleId = "styleBagian";
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    "<Document>",
    `<name>${xmlEscape(label)}</name>`,
    "<Style id=\"" + styleId + "\">",
    `<LineStyle><color>${kmlColorAabbggrr(colorHex, "ff")}</color><width>3</width></LineStyle>`,
    `<PolyStyle><color>${kmlColorAabbggrr(colorHex, "66")}</color></PolyStyle>`,
    "</Style>",
    "<Placemark>",
    `<name>${xmlEscape(label)}</name>`,
    `<description>${xmlEscape(desc)}</description>`,
    `<styleUrl>#${styleId}</styleUrl>`,
    "<Polygon>",
    "<outerBoundaryIs><LinearRing>",
    `<coordinates>${coordsText}</coordinates>`,
    "</LinearRing></outerBoundaryIs>",
    "</Polygon>",
    "</Placemark>",
    "</Document>",
    "</kml>"
  ].join("\n");
}

// === SAKLAR REVERT TAMPILAN LAMA ===
// Ubah BAGIAN_FEATURE_DEFAULT menjadi false untuk mematikan seluruh fitur bagian
// dari kode (UI & layout kembali persis seperti sebelum fitur bagian) tanpa menghapus data.
// Bisa juga diatur per-browser lewat localStorage "terita_lk_bagian_off" = "1" atau URL ?bagian=0.
export const BAGIAN_FEATURE_DEFAULT = true;
export const BAGIAN_OFF_STORAGE_KEY = "terita_lk_bagian_off";

export function isBagianFeatureEnabled({ locationSearch = null, storage = null } = {}) {
  try {
    const search = locationSearch !== null
      ? locationSearch
      : (typeof window !== "undefined" ? window.location.search : "");
    const q = new URLSearchParams(search || "").get("bagian");
    if (q === "0" || q === "off" || q === "lama") return false;
    if (q === "1" || q === "on") return true;
  } catch (_) { /* abaikan URL tidak valid */ }
  try {
    const s = storage !== null
      ? storage
      : (typeof localStorage !== "undefined" ? localStorage : null);
    if (s && s.getItem(BAGIAN_OFF_STORAGE_KEY) === "1") return false;
  } catch (_) { /* localStorage mungkin diblokir */ }
  return BAGIAN_FEATURE_DEFAULT !== false;
}
