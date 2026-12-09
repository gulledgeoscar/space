// Pure data helpers for the Upper Valley yard & snow map (no DOM, testable in node).

export const STORAGE_KEY = 'uv-yards-v1';

// Map view: the Upper Valley around the Connecticut River.
export const CENTER = [43.645, -72.3];
export const BOUNDS = [[43.47, -72.66], [43.8, -71.95]];
// Nominatim viewbox: left,top,right,bottom.
export const VIEWBOX = '-72.75,43.85,-71.9,43.42';

export const TOWNS = [
  { name: 'Hanover', state: 'NH', lat: 43.7022, lng: -72.2896, zoom: 14 },
  { name: 'Lebanon', state: 'NH', lat: 43.6423, lng: -72.2518, zoom: 14 },
  { name: 'West Lebanon', state: 'NH', lat: 43.6448, lng: -72.3104, zoom: 14 },
  { name: 'White River Junction', state: 'VT', lat: 43.649, lng: -72.3193, zoom: 15 },
  { name: 'Quechee', state: 'VT', lat: 43.6462, lng: -72.4185, zoom: 14 },
  { name: 'Woodstock', state: 'VT', lat: 43.6242, lng: -72.5185, zoom: 14 },
  { name: 'Enfield', state: 'NH', lat: 43.6406, lng: -72.144, zoom: 14 },
  { name: 'Mascoma Lake', state: 'NH', lat: 43.6265, lng: -72.181, zoom: 13 },
  { name: 'Norwich', state: 'VT', lat: 43.7153, lng: -72.3079, zoom: 14 },
  { name: 'Wilder', state: 'VT', lat: 43.6726, lng: -72.3087, zoom: 15 },
  { name: 'Hartford', state: 'VT', lat: 43.6609, lng: -72.3387, zoom: 15 },
  { name: 'Hartland', state: 'VT', lat: 43.5426, lng: -72.3998, zoom: 14 },
  { name: 'Canaan', state: 'NH', lat: 43.6467, lng: -72.0103, zoom: 14 },
  { name: 'Plainfield', state: 'NH', lat: 43.534, lng: -72.357, zoom: 14 },
];

// The towns shown as quick-jump chips (the ones asked for first).
export const QUICK_TOWNS = ['Hanover', 'Lebanon', 'White River Junction', 'Quechee', 'Woodstock', 'Enfield', 'Mascoma Lake', 'Norwich', 'West Lebanon'];

export const SERVICES = [
  { id: 'mowing', label: 'Mowing', kind: 'yard' },
  { id: 'landscaping', label: 'Landscaping', kind: 'yard' },
  { id: 'cleanup', label: 'Leaf cleanup', kind: 'yard' },
  { id: 'shoveling', label: 'Shoveling', kind: 'snow' },
  { id: 'plowing', label: 'Plowing', kind: 'snow' },
  { id: 'other', label: 'Other', kind: 'other' },
];

const SERVICE_KIND = Object.fromEntries(SERVICES.map((s) => [s.id, s.kind]));

/** 'yard', 'snow', 'both' or 'other' for a client's list of service ids. */
export function clientKind(services = []) {
  const yard = services.some((s) => SERVICE_KIND[s] === 'yard');
  const snow = services.some((s) => SERVICE_KIND[s] === 'snow');
  if (yard && snow) return 'both';
  if (yard) return 'yard';
  if (snow) return 'snow';
  return 'other';
}

/** Whether a client shows under a filter: 'all', 'yard' or 'snow'. */
export function matchesFilter(client, filter) {
  if (filter === 'all') return true;
  const k = clientKind(client.services);
  return k === filter || k === 'both';
}

/** Local calendar date as YYYY-MM-DD (never UTC). */
export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isDoneToday(client, now = new Date()) {
  return client.doneOn === todayKey(now);
}

function distKm(aLat, aLng, bLat, bLng) {
  const R = 6371;
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r;
  const dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Closest named town to a point (a fallback when the address lookup gives none). */
export function nearestTown(lat, lng) {
  let best = TOWNS[0];
  let bestD = Infinity;
  for (const t of TOWNS) {
    const d = distKm(lat, lng, t.lat, t.lng);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best.name;
}

/** Town name from a Nominatim address object: the village (Quechee, Wilder) beats the town (Hartford). */
export function townFromAddress(addr, lat, lng) {
  const a = addr || {};
  return a.village || a.hamlet || a.town || a.city || a.municipality || nearestTown(lat, lng);
}

/** "12 Main Street, Hanover" from a Nominatim result with addressdetails. */
export function shortAddress(result) {
  const a = result.address || {};
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const place = a.village || a.hamlet || a.town || a.city || '';
  const state = a.state === 'Vermont' ? 'VT' : a.state === 'New Hampshire' ? 'NH' : a.state || '';
  const parts = [street || result.name, place, state].filter(Boolean);
  const out = [...new Set(parts)].join(', ');
  return out || String(result.display_name || '').split(',').slice(0, 3).join(',');
}

let idSeq = 0;
export function newId() {
  idSeq += 1;
  return `c${Date.now().toString(36)}${idSeq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Clean one stored or imported client; null if it has no usable position. */
export function normalizeClient(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const lat = Number(raw.lat);
  const lng = Number(raw.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const known = new Set(SERVICES.map((s) => s.id));
  return {
    id: str(raw.id, 64) || newId(),
    name: str(raw.name, 120),
    address: str(raw.address, 200),
    town: str(raw.town, 80) || nearestTown(lat, lng),
    phone: str(raw.phone, 40),
    notes: str(raw.notes),
    services: Array.isArray(raw.services) ? raw.services.filter((s) => known.has(s)) : [],
    lat,
    lng,
    doneOn: str(raw.doneOn, 10),
    created: Number(raw.created) || Date.now(),
  };
}

/** Parse a backup file's text: either an array of clients or { clients: [...] }. */
export function parseBackup(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data && Array.isArray(data.clients) ? data.clients : null;
  if (!list) throw new Error('This file is not a client backup.');
  return list.map(normalizeClient).filter(Boolean);
}

export function loadClients(storage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return [];
    return parseBackup(raw);
  } catch {
    return [];
  }
}

export function saveClients(storage, clients) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ version: 1, clients }));
    return true;
  } catch {
    return false;
  }
}
