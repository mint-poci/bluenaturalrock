// ============================================================
// LUAR KOTA — modul inti (tanpa Firebase, bisa diuji di Node)
// Label tampilan, parser KML My Maps, dan pembentuk pesan WhatsApp.
// ============================================================

// >>> GANTI NAMA FITUR CUKUP DI SINI (label tampilan; key database tetap) <<<
export const LUAR_KOTA_LABEL = "Luar Kota";

export const FEATURE_FLAG = "luar_kota";
export const FEATURE_SETTINGS_PATH = "settings/fitur";
export const EVENTS_PATH = "luar_kota_events";

export const MAX_POLYGON_POINTS = 2000;
export const MAX_NAME_LENGTH = 120;
export const MAX_POINT_NAME_LENGTH = 80;

export const LUAR_KOTA_COLORS = {
  daerah: "#2563eb",
  daerahFill: 0.22,
  parkir: "#0ea5e9",
  pdl: "#f97316"
};

// Samakan dengan SUPER_ADMIN di firebase-config.js (tidak diimpor agar file ini bebas Firebase).
export const SUPER_ADMIN_EMAIL = "edenpemalang@gmail.com";

export const EDIT_ROLES = ["hamba_daerah", "asisten_hamba_daerah"];

// ---------- event (satu event = satu tanggal) ----------

export function eventPath(date) {
  return `${EVENTS_PATH}/${date}`;
}

export function eventPdlPath(date) {
  return `${EVENTS_PATH}/${date}/pdl`;
}

export function eventDaerahPath(date) {
  return `${EVENTS_PATH}/${date}/daerah`;
}

export function daerahItemPath(date, id) {
  return `${EVENTS_PATH}/${date}/daerah/${id}`;
}

export function isValidDateKey(value) {
  const s = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function todayKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isPastDateKey(dateKey, today = todayKey()) {
  return isValidDateKey(dateKey) && dateKey < today;
}

// Event terdekat: hari ini bila ada, lalu event mendatang terdekat, lalu event lewat terakhir.
export function pickEventDate(dates, today = todayKey()) {
  const list = [...new Set((dates || []).filter(isValidDateKey))].sort();
  if (list.length === 0) return "";
  if (list.includes(today)) return today;
  const future = list.find((d) => d > today);
  return future || list[list.length - 1];
}

export function formatEventDate(dateKey, { weekday = true } = {}) {
  if (!isValidDateKey(dateKey)) return String(dateKey || "");
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  try {
    return dt.toLocaleDateString("id-ID", {
      ...(weekday ? { weekday: "long" } : {}),
      day: "numeric",
      month: "long",
      year: "numeric"
    });
  } catch (_) {
    return dateKey;
  }
}

// ---------- util umum ----------

export function isLuarKotaEditor(profile, email = "") {
  const mail = String(email || profile?.email || "").toLowerCase();
  if (mail === SUPER_ADMIN_EMAIL) return true;
  return EDIT_ROLES.includes(profile?.role_daerah || "");
}

export function normalizeMymapsUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const midMatch = s.match(/[?&]mid=([A-Za-z0-9_-]+)/);
  if (midMatch) return `https://www.google.com/maps/d/viewer?mid=${midMatch[1]}`;
  if (/^https?:\/\//i.test(s)) return s;
  return "";
}

export function extractMymapsMid(url) {
  const m = String(url || "").match(/[?&]mid=([A-Za-z0-9_-]+)/);
  return m ? m[1] : "";
}

export function buildKmlFetchUrl(mid) {
  return `https://www.google.com/maps/d/kml?forcekml=1&mid=${mid}`;
}

export function googleMapsPointUrl(lat, lng) {
  return `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

export function googleMapsDirectionsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

export function centroidOfPolygon(koordinat = []) {
  if (!Array.isArray(koordinat) || koordinat.length === 0) return null;
  let lat = 0;
  let lng = 0;
  let n = 0;
  for (const pair of koordinat) {
    const a = Number(Array.isArray(pair) ? pair[0] : pair?.lat);
    const b = Number(Array.isArray(pair) ? pair[1] : pair?.lng);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    lat += a;
    lng += b;
    n++;
  }
  if (!n) return null;
  return { lat: lat / n, lng: lng / n };
}

export function formatCoord(lat, lng) {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "-";
  return `${a.toFixed(6)}, ${b.toFixed(6)}`;
}

// Ubah objek push-key { key: {nama,lat,lng} } menjadi array + id.
export function pointsToArray(raw) {
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw)
    .filter(([, v]) => v && typeof v === "object")
    .map(([id, v]) => ({
      id,
      nama: String(v.nama || "").trim() || "Tanpa nama",
      lat: Number(v.lat),
      lng: Number(v.lng)
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

export function normalizePdl(raw) {
  if (!raw || typeof raw !== "object") return null;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    nama: String(raw.nama || "").trim() || "Titik Kumpul",
    lat,
    lng
  };
}

export function normalizeDaerahRecord(key, raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const koordinat = Array.isArray(r.koordinat)
    ? r.koordinat
        .map((pair) => (Array.isArray(pair) ? [Number(pair[0]), Number(pair[1])] : null))
        .filter((pair) => pair && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
    : [];
  return {
    id: key,
    nama: String(r.nama || "").trim() || "Tanpa nama",
    mymaps_url: normalizeMymapsUrl(r.mymaps_url) || String(r.mymaps_url || ""),
    koordinat,
    parkir: pointsToArray(r.parkir),
    dibuat_oleh: r.dibuat_oleh || "",
    dibuat_pada: r.dibuat_pada || "",
    diperbarui_oleh: r.diperbarui_oleh || "",
    diperbarui_pada: r.diperbarui_pada || ""
  };
}

export function normalizeLuarKotaEvent(dateKey, raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const daerahRaw = r.daerah && typeof r.daerah === "object" ? r.daerah : {};
  const daerah = Object.entries(daerahRaw)
    .filter(([, val]) => val && typeof val === "object")
    .map(([key, val]) => normalizeDaerahRecord(key, val));
  return {
    date: dateKey,
    pdl: normalizePdl(r.pdl),
    daerah,
    dibuat_oleh: r.dibuat_oleh || "",
    dibuat_pada: r.dibuat_pada || ""
  };
}

export function normalizeEvents(raw) {
  if (!raw || typeof raw !== "object") return [];
  return Object.entries(raw)
    .filter(([key, val]) => isValidDateKey(key) && val && typeof val === "object")
    .map(([key, val]) => normalizeLuarKotaEvent(key, val))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- parser KML ----------

function localNameOf(el) {
  return String((el && (el.localName || el.tagName)) || "").toLowerCase();
}

function childByLocalName(el, name) {
  if (!el) return null;
  const target = name.toLowerCase();
  for (const c of Array.from(el.children || [])) {
    if (localNameOf(c) === target) return c;
  }
  return null;
}

function childText(el, name) {
  const c = childByLocalName(el, name);
  return c ? String(c.textContent || "").trim() : "";
}

function parseCoordinateText(text) {
  const out = [];
  const tokens = String(text || "").trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const parts = token.split(",");
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      out.push([lat, lng]);
    }
  }
  return out;
}

function collectGeometries(el, acc = []) {
  for (const c of Array.from(el.children || [])) {
    const ln = localNameOf(c);
    if (ln === "point") {
      const coordNode = c.getElementsByTagName("coordinates")[0] || childByLocalName(c, "coordinates");
      const coords = parseCoordinateText(coordNode ? coordNode.textContent : "");
      if (coords.length) acc.push({ type: "point", coords: [coords[0]] });
    } else if (ln === "polygon") {
      const outer = childByLocalName(c, "outerBoundaryIs");
      const ring = outer ? childByLocalName(outer, "linearRing") : childByLocalName(c, "linearRing");
      const coordNode = (ring && childByLocalName(ring, "coordinates")) || c.getElementsByTagName("coordinates")[0];
      const coords = parseCoordinateText(coordNode ? coordNode.textContent : "");
      if (coords.length) acc.push({ type: "polygon", coords });
    } else if (ln === "multigeometry") {
      collectGeometries(c, acc);
    } else if (ln === "linestring" || ln === "linearring") {
      // Garis bukan poligon area — tandai supaya bisa diberi peringatan.
      if (ln === "linestring") acc.push({ type: "line", coords: [] });
    } else if (ln === "placemark") {
      // Jangan masuk ke placemark lain.
    } else if (c.children && c.children.length) {
      collectGeometries(c, acc);
    }
  }
  return acc;
}

function classifyFolderName(name) {
  const s = String(name || "").toLowerCase();
  if (!s) return null;
  if (s.includes("daerah") || s.includes("wilayah") || s.includes("area")) return "daerah";
  if (s.includes("parkir")) return "parkir";
  if (s.includes("pdl") || s.includes("titik kumpul")) return "pdl";
  return null;
}

function classifyFolderChain(chain) {
  for (let i = chain.length - 1; i >= 0; i--) {
    const cat = classifyFolderName(chain[i]);
    if (cat) return cat;
  }
  return null;
}

function cleanRing(ring) {
  const out = [];
  for (const pair of ring) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - pair[0]) < 1e-9 && Math.abs(last[1] - pair[1]) < 1e-9) continue;
    out.push([pair[0], pair[1]]);
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) out.pop();
  }
  return out;
}

function defaultPointName(prefix, index) {
  return `${prefix} ${index + 1}`;
}

/**
 * Parse teks KML hasil unduhan My Maps.
 * @returns {{ ok:boolean, errors:string[], warnings:string[], nama:string, mymaps_url:string,
 *   koordinat:number[][], parkir:{nama:string,lat:number,lng:number}[], pdl:{nama:string,lat:number,lng:number}|null }}
 */
export function parseKmlText(xmlText, { sourceUrl = "", fallbackName = "Daerah Luar Kota" } = {}) {
  const errors = [];
  const warnings = [];
  const result = {
    ok: false,
    errors,
    warnings,
    nama: fallbackName,
    mymaps_url: normalizeMymapsUrl(sourceUrl) || "",
    koordinat: [],
    parkir: [],
    pdl: null
  };

  const raw = String(xmlText || "").trim();
  if (!raw) {
    errors.push("Isi KML kosong.");
    return result;
  }
  if (typeof DOMParser === "undefined") {
    errors.push("Parser KML hanya bisa dijalankan di browser.");
    return result;
  }

  let xml;
  try {
    xml = new DOMParser().parseFromString(raw, "text/xml");
  } catch (err) {
    errors.push("File KML tidak bisa dibaca.");
    return result;
  }
  const parserError = xml.getElementsByTagName("parsererror")[0];
  if (parserError || !xml.documentElement) {
    errors.push("Isi bukan KML yang valid.");
    return result;
  }

  const kmlRoot = xml.documentElement;
  const docEl = childByLocalName(kmlRoot, "document") || kmlRoot;
  const docName = childText(docEl, "name");
  if (docName) result.nama = docName.slice(0, MAX_NAME_LENGTH);

  const polygons = [];
  const parkirRaw = [];
  const pdlRaw = [];

  const processPlacemark = (pm, folderChain) => {
    const name = childText(pm, "name");
    const geometries = collectGeometries(pm);
    let category = classifyFolderChain(folderChain);
    const isRootLevel = folderChain.length === 0;

    if (!category && !isRootLevel) {
      warnings.push(`Folder "${folderChain[folderChain.length - 1]}" tidak dikenali — "${name || "tanpa nama"}" dilewati.`);
      return;
    }
    if (!category && isRootLevel) {
      // Fallback: tebak dari bentuk & nama placemark.
      const hasPolygon = geometries.some((g) => g.type === "polygon");
      if (hasPolygon) category = "daerah";
      else if (geometries.some((g) => g.type === "point")) {
        if (/pdl|titik\s*kumpul/i.test(name)) category = "pdl";
        else if (/parkir/i.test(name)) category = "parkir";
        else {
          warnings.push(`Titik "${name || "tanpa nama"}" di luar folder dikenali dilewati.`);
          return;
        }
      } else {
        return;
      }
    }

    if (geometries.length === 0) {
      warnings.push(`"${name || "tanpa nama"}" tidak berisi titik atau poligon — dilewati.`);
      return;
    }

    for (const geo of geometries) {
      if (category === "daerah") {
        if (geo.type === "polygon") {
          polygons.push({ name, ring: cleanRing(geo.coords) });
        } else {
          warnings.push(`"${name || "tanpa nama"}" di folder Daerah bukan poligon — dilewati.`);
        }
      } else if (category === "parkir" || category === "pdl") {
        if (geo.type === "point") {
          const [lat, lng] = geo.coords[0];
          const entry = { nama: name.slice(0, MAX_POINT_NAME_LENGTH), lat, lng };
          if (category === "parkir") parkirRaw.push(entry);
          else pdlRaw.push(entry);
        } else {
          warnings.push(`"${name || "tanpa nama"}" di folder ${category === "parkir" ? "Parkir" : "Titik Kumpul"} bukan titik — dilewati.`);
        }
      }
    }
  };

  const walk = (el, folderChain) => {
    for (const child of Array.from(el.children || [])) {
      const ln = localNameOf(child);
      if (ln === "folder") {
        const fname = childText(child, "name");
        walk(child, folderChain.concat(fname || "(tanpa nama)"));
      } else if (ln === "placemark") {
        processPlacemark(child, folderChain);
      } else if (ln === "document" || ln === "kml") {
        walk(child, folderChain);
      }
    }
  };
  walk(docEl, []);

  // Validasi poligon daerah: harus tepat satu.
  if (polygons.length === 0) {
    errors.push('Folder "Daerah" tidak ditemukan atau belum berisi poligon.');
  } else if (polygons.length > 1) {
    errors.push(`Ditemukan ${polygons.length} poligon di folder Daerah. Satu link My Maps hanya boleh berisi satu daerah.`);
  } else {
    const ring = polygons[0].ring;
    if (ring.length < 3) {
      errors.push("Poligon daerah minimal harus punya 3 titik sudut.");
    } else if (ring.length > MAX_POLYGON_POINTS) {
      errors.push(`Poligon daerah terlalu rumit (${ring.length} titik, maksimal ${MAX_POLYGON_POINTS}). Sederhanakan dulu di My Maps.`);
    } else {
      result.koordinat = ring;
    }
  }

  // Validasi PDL: hanya boleh satu titik.
  if (pdlRaw.length > 1) {
    errors.push(`Folder Titik Kumpul hanya boleh berisi satu titik (ditemukan ${pdlRaw.length}).`);
  } else if (pdlRaw.length === 1) {
    const p = pdlRaw[0];
    result.pdl = {
      nama: (p.nama || "Titik Kumpul").slice(0, MAX_POINT_NAME_LENGTH),
      lat: p.lat,
      lng: p.lng
    };
  }

  // Parkir: boleh banyak.
  result.parkir = parkirRaw.map((p, idx) => ({
    nama: (p.nama || defaultPointName("Parkir", idx)).slice(0, MAX_POINT_NAME_LENGTH),
    lat: p.lat,
    lng: p.lng
  }));

  result.nama = String(result.nama || fallbackName).trim().slice(0, MAX_NAME_LENGTH) || fallbackName;
  if (!result.mymaps_url) {
    warnings.push("Link My Maps tidak terbaca dari sumber ini; isi manual bila perlu.");
  }
  result.ok = errors.length === 0;
  return result;
}

// ---------- fetch KML dari Google My Maps ----------

export async function fetchKmlByMid(mid) {
  const directUrl = buildKmlFetchUrl(mid);
  // Google mengizinkan CORS untuk endpoint KML; proxy hanya cadangan.
  const candidates = [
    directUrl,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`
  ];
  let lastErr = null;
  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      if (text.includes("<kml")) return text;
      lastErr = new Error("Isi bukan KML (pastikan peta My Maps bisa dibuka siapa saja yang punya link)");
    } catch (err) {
      lastErr = new Error("Gagal terhubung ke Google (periksa koneksi internet)");
    }
  }
  throw lastErr || new Error("Gagal mengambil KML dari My Maps");
}

export async function fetchKmlFromLink(rawLink) {
  const normalized = normalizeMymapsUrl(rawLink);
  if (!normalized) {
    throw new Error("Link My Maps tidak valid. Tempel link yang mengandung parameter mid=...");
  }
  const mid = extractMymapsMid(normalized);
  if (!mid) {
    throw new Error("Link My Maps tidak mengandung mid=... sehingga KML tidak bisa diambil otomatis.");
  }
  const text = await fetchKmlByMid(mid);
  return { normalizedUrl: normalized, mid, text };
}

// ---------- pembentuk pesan WhatsApp ----------

function daerahLinkFor(entry) {
  const url = normalizeMymapsUrl(entry.mymaps_url);
  if (url) return url;
  const center = centroidOfPolygon(entry.koordinat);
  if (center) return googleMapsPointUrl(center.lat, center.lng);
  return "";
}

/**
 * Susun pesan WA hanya dari item yang dipilih.
 * @param {object} opts
 * @param {Array<{nama:string, mymaps_url:string, koordinat:number[][], parkir?:Array, pdl?:object|null}>} opts.entries
 * @param {boolean} opts.includeDaerah
 * @param {boolean} opts.includePdl
 * @param {boolean} opts.includeParkir
 */
export function buildWhatsAppMessage({ entries = [], includeDaerah = false, includePdl = false, includeParkir = false } = {}) {
  const list = (entries || []).filter((e) => e && typeof e === "object");
  if (list.length === 0) return "";
  const headerLabel = `DAERAH ${LUAR_KOTA_LABEL.toUpperCase()}`;
  const pdlEntry = list.find((e) => e.pdl && Number.isFinite(Number(e.pdl.lat)) && Number.isFinite(Number(e.pdl.lng)));

  if (list.length === 1) {
    const e = list[0];
    const lines = [`*${headerLabel} — ${String(e.nama || "").toUpperCase()}*`];
    if (includeDaerah) {
      const link = daerahLinkFor(e);
      if (link) lines.push(`🗺️ Peta My Maps: ${link}`);
    }
    if (includeParkir) {
      for (const p of e.parkir || []) {
        lines.push(`🅿️ Parkir: ${p.nama} — ${googleMapsPointUrl(p.lat, p.lng)}`);
      }
    }
    if (includePdl && pdlEntry) {
      lines.push(`📍 Titik Kumpul: ${pdlEntry.pdl.nama} — ${googleMapsPointUrl(pdlEntry.pdl.lat, pdlEntry.pdl.lng)}`);
    }
    return lines.length > 1 ? lines.join("\n") : "";
  }

  const out = [`*${headerLabel}*`];
  for (const e of list) {
    const block = [];
    if (includeDaerah) {
      const link = daerahLinkFor(e);
      if (link) block.push(`🗺️ Peta My Maps: ${link}`);
    }
    if (includeParkir) {
      for (const p of e.parkir || []) {
        block.push(`🅿️ Parkir: ${p.nama} — ${googleMapsPointUrl(p.lat, p.lng)}`);
      }
    }
    if (block.length === 0) continue;
    out.push("", `*${String(e.nama || "").toUpperCase()}*`, ...block);
  }
  if (includePdl && pdlEntry) {
    out.push("", `📍 Titik Kumpul: ${pdlEntry.pdl.nama} — ${googleMapsPointUrl(pdlEntry.pdl.lat, pdlEntry.pdl.lng)}`);
  }
  return out.length > 1 ? out.join("\n") : "";
}

export function buildPointWhatsAppMessage({ kind = "parkir", nama = "", lat, lng, daerahNama = "" } = {}) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return "";
  const pointUrl = googleMapsPointUrl(la, ln);
  const cleanNama = String(nama || "").trim() || (kind === "pdl" ? "Titik Kumpul" : "Titik Parkir");
  if (kind === "pdl") {
    return [
      `*TITIK KUMPUL ${LUAR_KOTA_LABEL.toUpperCase()}*`,
      `📍 ${cleanNama}`,
      `🗺️ ${pointUrl}`
    ].join("\n");
  }
  const header = daerahNama
    ? `*PARKIR — ${String(daerahNama).toUpperCase()}*`
    : `*TITIK PARKIR ${LUAR_KOTA_LABEL.toUpperCase()}*`;
  return [
    header,
    `🅿️ ${cleanNama}`,
    `🗺️ ${pointUrl}`
  ].join("\n");
}

export function buildWhatsAppUrl(message) {
  return `https://wa.me/?text=${encodeURIComponent(String(message || ""))}`;
}
