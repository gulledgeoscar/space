import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import {
  BOUNDS, CENTER, QUICK_TOWNS, SERVICES, TOWNS, VIEWBOX,
  clientKind, isDoneToday, loadClients, matchesFilter, newId, normalizeClient,
  parseBackup, saveClients, shortAddress, todayKey, townFromAddress,
} from './data.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isPhone = () => window.matchMedia('(max-width: 720px)').matches;
const NOMINATIM = 'https://nominatim.openstreetmap.org';

let storage = null;
try { storage = window.localStorage; } catch { storage = null; }

const state = {
  clients: loadClients(storage),
  filter: 'all',
  query: '',
  selected: null,
  editing: null, // client id being edited, or 'new'
  draft: null, // { lat, lng, addrAuto }
};

/* ---------------- map ---------------- */
const map = L.map('map', { zoomControl: false, maxBounds: L.latLngBounds(BOUNDS).pad(0.6), minZoom: 10 }).setView(CENTER, 12);
L.control.zoom({ position: 'bottomright' }).addTo(map);
// Road maps in order of preference. OpenStreetMap's servers refuse some requests
// (no Referer, blocked networks), so fall back to Esri's street map when they do.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ROAD_MAPS = [
  { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
  { url: `${ESRI}/World_Street_Map/MapServer/tile/{z}/{y}/{x}`, attribution: 'Tiles &copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors' },
];
const tileOpts = { maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin' };
let roadIdx = 0;
let streets = null;
let anyTileLoaded = false;

function mapBanner(text) {
  let el = document.getElementById('mapBanner');
  if (!text) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'mapBanner';
    el.className = 'map-banner';
    el.setAttribute('role', 'alert');
    document.body.append(el);
  }
  el.textContent = text;
}

function useRoadMap(i) {
  const onMap = !streets || map.hasLayer(streets);
  streets?.remove();
  roadIdx = i;
  let errors = 0;
  let loaded = 0;
  streets = L.tileLayer(ROAD_MAPS[i].url, { ...tileOpts, attribution: ROAD_MAPS[i].attribution });
  streets.on('tileload', () => { loaded += 1; anyTileLoaded = true; mapBanner(''); });
  streets.on('tileerror', () => {
    errors += 1;
    if (loaded > 0 || errors < 3) return;
    if (roadIdx + 1 < ROAD_MAPS.length) useRoadMap(roadIdx + 1);
    else if (!anyTileLoaded) mapBanner('The map pictures couldn’t load. Check your internet connection, then reload the page.');
  });
  if (onMap) streets.addTo(map);
}
useRoadMap(0);
setTimeout(() => {
  if (!anyTileLoaded) mapBanner('The map is slow to load. Check your internet connection, then reload the page.');
}, 12000);

const satellite = L.layerGroup([
  L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { ...tileOpts, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }),
  L.tileLayer(`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, tileOpts),
]);


const markers = new Map();
let draftMarker = null;
let meMarker = null;

const GLYPH = {
  yard: '<path class="g" d="M11 21c0-6.5 4.6-10.5 12-10.5 0 7-4.3 11.5-11 11.5M11.5 21.5l5.5-5.5"/>',
  snow: '<path class="g" d="M17 9v14M11 12.5l12 7M11 19.5l12-7"/>',
  other: '<circle cx="17" cy="16" r="2.6" fill="currentColor"/>',
  done: '<path class="g" d="M11.5 16.5l3.8 3.7 7.2-7.7" stroke-width="3"/>',
  draft: '<path class="g" d="M17 11v10M12 16h10" stroke-width="3"/>',
};
GLYPH.both = GLYPH.yard;
const FILL = { yard: '#2e7d4f', snow: '#2b78c5', other: '#8b6b3d', draft: '#f2b134' };
const GLYPH_COLOR = { yard: '#2e7d4f', snow: '#2b78c5', other: '#8b6b3d', both: '#2b78c5', draft: '#1c2620' };

function pinIcon(kind, done, extra = '') {
  const fill = kind === 'both' ? 'url(#pin-both)' : FILL[kind];
  const html = `<svg viewBox="0 0 34 44"><defs><linearGradient id="pin-both"><stop offset="50%" stop-color="#2e7d4f"/><stop offset="50%" stop-color="#2b78c5"/></linearGradient></defs>
    <path d="M17 1C8.2 1 1 8 1 16.6 1 28 17 43 17 43S33 28 33 16.6C33 8 25.8 1 17 1z" fill="${fill}" stroke="#fff" stroke-width="2"/>
    <circle cx="17" cy="16" r="9" fill="${done ? '#f2b134' : '#fff'}"/>
    <g style="color:${done ? '#1c2620' : GLYPH_COLOR[kind]}">${done ? GLYPH.done : GLYPH[kind]}</g></svg>`;
  return L.divIcon({ className: `pin ${done ? 'done' : ''} ${extra}`, html, iconSize: [34, 44], iconAnchor: [17, 43], popupAnchor: [0, -38] });
}

/** Height the phone's bottom sheet is heading to (it may still be animating). */
function sheetHeight() {
  if (!isPhone()) return 0;
  const mode = $('panel').dataset.sheet;
  if (mode === 'open') return window.innerHeight * 0.74;
  if (mode === 'form') return window.innerHeight * 0.62;
  return 214;
}

/** Fly to a point, keeping it clear of the phone's bottom sheet. */
function focusOn(lat, lng, zoom = Math.max(map.getZoom(), 16)) {
  let target = L.latLng(lat, lng);
  if (isPhone()) {
    const sheet = sheetHeight();
    const p = map.project(target, zoom).add([0, sheet / 2 - 20]);
    target = map.unproject(p, zoom);
  }
  map.flyTo(target, zoom, { duration: 0.6 });
}

const svcLabel = Object.fromEntries(SERVICES.map((s) => [s.id, s]));
const tagsHtml = (c) => c.services.map((id) => `<span class="tag ${svcLabel[id].kind === 'yard' ? '' : svcLabel[id].kind}">${esc(svcLabel[id].label)}</span>`).join('');
const directionsUrl = (c) => `https://www.google.com/maps/dir/?api=1&destination=${c.lat.toFixed(6)},${c.lng.toFixed(6)}`;
const title = (c) => c.name || c.address || 'Unnamed client';

const ICON = {
  car: '<svg viewBox="0 0 24 24"><path d="M5 16V11l2-5h10l2 5v5M3 16h18M7 16v2.5M17 16v2.5"/><circle cx="8" cy="13" r=".5"/><circle cx="16" cy="13" r=".5"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M6 3h3l2 5-2.5 1.5a11 11 0 006 6L16 13l5 2v3a2 2 0 01-2 2A16 16 0 014 5a2 2 0 012-2z"/></svg>',
};

function popupHtml(c) {
  const done = isDoneToday(c);
  return `<div class="pop"><b>${esc(title(c))}</b><small>${esc(c.address || c.town)}</small>
    <div class="tags">${tagsHtml(c)}</div>
    <div class="links">
      <button type="button" data-act="done" data-id="${esc(c.id)}">${ICON.check}${done ? 'Undo done' : 'Done today'}</button>
      <a href="${directionsUrl(c)}" target="_blank" rel="noopener">${ICON.car}Directions</a>
      <button type="button" data-act="edit" data-id="${esc(c.id)}">${ICON.edit}Edit</button>
    </div></div>`;
}

function syncMarkers() {
  const visible = new Set(visibleClients().map((c) => c.id));
  for (const [id, m] of markers) {
    if (!state.clients.some((c) => c.id === id)) { m.remove(); markers.delete(id); }
  }
  for (const c of state.clients) {
    let m = markers.get(c.id);
    const icon = pinIcon(clientKind(c.services), isDoneToday(c));
    if (!m) {
      m = L.marker([c.lat, c.lng], { icon, title: title(c), riseOnHover: true });
      m.on('click', () => select(c.id, false));
      m.bindPopup('', { autoPanPaddingTopLeft: [10, 70], minWidth: 240, maxWidth: 260 });
      markers.set(c.id, m);
    } else {
      m.setLatLng([c.lat, c.lng]).setIcon(icon);
    }
    m.setPopupContent(popupHtml(c));
    const show = visible.has(c.id) && state.editing !== c.id;
    if (show && !map.hasLayer(m)) m.addTo(map);
    if (!show && map.hasLayer(m)) m.remove();
  }
}

/* ---------------- list ---------------- */
function visibleClients() {
  const q = state.query.trim().toLowerCase();
  return state.clients.filter((c) => matchesFilter(c, state.filter)
    && (!q || [c.name, c.address, c.town, c.notes, c.phone].join(' ').toLowerCase().includes(q)));
}

function renderToday() {
  const list = state.clients.filter((c) => matchesFilter(c, state.filter));
  if (!list.length) { $('today').innerHTML = ''; return; }
  const done = list.filter((c) => isDoneToday(c)).length;
  const pct = Math.round((done / list.length) * 100);
  const msg = done === list.length ? '<b>Everyone done for today.</b>' : `Today: <b>${done} of ${list.length}</b> done`;
  $('today').innerHTML = `${msg}<div class="bar"><i style="width:${pct}%"></i></div>`;
}

function renderList() {
  renderToday();
  const list = visibleClients();
  const el = $('list');
  if (!state.clients.length) {
    el.innerHTML = `<div class="empty"><svg viewBox="0 0 34 44"><path d="M17 1C8.2 1 1 8 1 16.6 1 28 17 43 17 43S33 28 33 16.6C33 8 25.8 1 17 1z" fill="#e3f1e7"/><circle cx="17" cy="16" r="7" fill="#2e7d4f"/></svg>
      <b>No clients yet</b>Tap <b style="display:inline">Add a client</b>, type their address, and a pin drops on the map.</div>`;
    return;
  }
  if (!list.length) {
    el.innerHTML = '<div class="empty"><b>Nobody matches</b>Try another name or street, or pick “Everyone”.</div>';
    return;
  }
  const groups = new Map();
  for (const c of [...list].sort((a, b) => a.town.localeCompare(b.town) || title(a).localeCompare(title(b)))) {
    if (!groups.has(c.town)) groups.set(c.town, []);
    groups.get(c.town).push(c);
  }
  el.innerHTML = [...groups].map(([town, cs]) => `<div class="group"><h3><span>${esc(town)}</span><span>${cs.length}</span></h3>
    ${cs.map((c) => {
      const done = isDoneToday(c);
      const sel = state.selected === c.id;
      return `<div class="card ${sel ? 'sel' : ''} ${done ? 'done' : ''}" data-id="${esc(c.id)}">
        <div class="card-main">
          <button type="button" class="who" data-act="select" data-id="${esc(c.id)}" aria-expanded="${sel}">
            <i class="dot ${clientKind(c.services)}"></i>
            <span><b>${esc(title(c))}</b><small>${esc(c.name ? c.address : c.town)}</small></span>
          </button>
          <button type="button" class="check" data-act="done" data-id="${esc(c.id)}" aria-pressed="${done}" aria-label="Done today: ${esc(title(c))}">${ICON.check}</button>
        </div>
        ${sel ? `<div class="more">
          ${c.services.length ? `<div class="tags">${tagsHtml(c)}</div>` : ''}
          ${c.phone ? `<p class="phone">${esc(c.phone)}</p>` : ''}
          ${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
          <div class="links">
            <a href="${directionsUrl(c)}" target="_blank" rel="noopener">${ICON.car}Directions</a>
            ${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${ICON.phone}Call</a>` : ''}
            <button type="button" data-act="edit" data-id="${esc(c.id)}">${ICON.edit}Edit</button>
          </div></div>` : ''}
      </div>`;
    }).join('')}</div>`).join('');
}

function render() {
  renderList();
  syncMarkers();
}

function persist() {
  if (!saveClients(storage, state.clients)) toast('Could not save in this browser. Download a backup to keep your clients.');
}

function select(id, fly = true) {
  state.selected = state.selected === id && fly ? null : id;
  renderList();
  const c = state.clients.find((x) => x.id === id);
  if (c && state.selected) {
    if (fly) focusOn(c.lat, c.lng);
    const m = markers.get(id);
    if (m && map.hasLayer(m)) setTimeout(() => m.openPopup(), fly ? 650 : 0);
    document.querySelector(`.card[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function toggleDone(id) {
  const c = state.clients.find((x) => x.id === id);
  if (!c) return;
  c.doneOn = isDoneToday(c) ? '' : todayKey();
  persist();
  render();
  const m = markers.get(id);
  if (m?.isPopupOpen()) m.setPopupContent(popupHtml(c));
}

/* ---------------- toast ---------------- */
let toastTimer = 0;
function toast(msg, action) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  if (action) t.querySelector('button').onclick = () => { action.run(); t.classList.remove('show'); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 3200);
}

/* ---------------- add / edit form ---------------- */
$('svc').innerHTML = SERVICES.map((s) => `<label><input type="checkbox" name="svc" value="${s.id}"><span class="${s.kind}">${esc(s.label)}</span></label>`).join('');
$('townList').innerHTML = TOWNS.map((t) => `<option value="${esc(t.name)}">`).join('');

function setSheet(mode) { $('panel').dataset.sheet = mode; }

function openForm(id = null) {
  const c = id ? state.clients.find((x) => x.id === id) : null;
  state.editing = c ? c.id : 'new';
  map.closePopup();
  $('formTitle').textContent = c ? `Edit ${title(c)}` : 'Add a client';
  $('f-addr').value = c?.address || '';
  $('f-name').value = c?.name || '';
  $('f-phone').value = c?.phone || '';
  $('f-town').value = c?.town || '';
  $('f-notes').value = c?.notes || '';
  for (const box of document.querySelectorAll('#svc input')) box.checked = !!c?.services.includes(box.value);
  $('delBtn').hidden = !c;
  $('formErr').textContent = '';
  hideSugg();
  state.draft = null;
  if (draftMarker) { draftMarker.remove(); draftMarker = null; }
  if (c) placeDraft(c.lat, c.lng, { fly: true, keepAddr: true });
  else pinMsg('');
  $('listView').hidden = true;
  $('formView').hidden = false;
  $('formView').scrollTop = 0;
  setSheet('form');
  syncMarkers();
  if (!c && !isPhone()) $('f-addr').focus();
}

function closeForm() {
  state.editing = null;
  state.draft = null;
  if (draftMarker) { draftMarker.remove(); draftMarker = null; }
  hideSugg();
  $('formView').hidden = true;
  $('listView').hidden = false;
  setSheet('peek');
  render();
}

function pinMsg(text, warn = false) {
  $('pinMsg').textContent = text;
  $('pinMsg').classList.toggle('warn', warn);
}

function placeDraft(lat, lng, { fly = false, keepAddr = false, approx = false } = {}) {
  state.draft = { lat, lng };
  if (!draftMarker) {
    draftMarker = L.marker([lat, lng], { icon: pinIcon('draft', false, 'draft'), draggable: true, zIndexOffset: 1000 }).addTo(map);
    draftMarker.on('dragend', () => {
      const p = draftMarker.getLatLng();
      state.draft = { lat: p.lat, lng: p.lng };
      pinMsg('Pin moved. Save when it sits on the right driveway.');
    });
  } else {
    draftMarker.setLatLng([lat, lng]);
  }
  if (fly) focusOn(lat, lng, 17);
  pinMsg(approx
    ? 'That lands on the street, not the house. Drag the yellow pin onto the right driveway.'
    : 'Pin placed. Drag it if it isn’t quite on the driveway.', approx);
  if (!keepAddr && !$('f-addr').value.trim()) reverseLookup(lat, lng);
  else if (!$('f-town').value.trim()) $('f-town').value = townFromAddress(null, lat, lng);
}

async function reverseLookup(lat, lng) {
  try {
    const r = await fetch(`${NOMINATIM}/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`);
    const data = await r.json();
    if (!state.draft || state.draft.lat !== lat) return;
    if (!$('f-addr').value.trim() && data?.address) $('f-addr').value = shortAddress(data);
    if (!$('f-town').value.trim()) $('f-town').value = townFromAddress(data?.address, lat, lng);
  } catch {
    if (!$('f-town').value.trim()) $('f-town').value = townFromAddress(null, lat, lng);
  }
}

/* address suggestions */
let searchTimer = 0;
let searchAbort = null;
let suggs = [];
let suggIdx = -1;

function hideSugg() { $('sugg').hidden = true; suggs = []; suggIdx = -1; }

function showSuggNote(text) {
  $('sugg').innerHTML = `<li class="note">${esc(text)}</li>`;
  $('sugg').hidden = false;
}

async function searchAddress(q) {
  searchAbort?.abort();
  searchAbort = new AbortController();
  const base = `${NOMINATIM}/search?format=jsonv2&addressdetails=1&limit=6&countrycodes=us&q=${encodeURIComponent(q)}`;
  try {
    let res = await (await fetch(`${base}&viewbox=${VIEWBOX}&bounded=1`, { signal: searchAbort.signal })).json();
    if (!res.length) res = await (await fetch(`${base}&viewbox=${VIEWBOX}`, { signal: searchAbort.signal })).json();
    suggs = res;
    suggIdx = -1;
    if (!res.length) { showSuggNote('No match. Try just the street and town, or tap the map instead.'); return; }
    $('sugg').innerHTML = res.map((r, i) => {
      const line = shortAddress(r);
      const sub = String(r.display_name || '').split(',').slice(1, 4).join(',');
      return `<li role="option" data-i="${i}" aria-selected="false">${esc(line)}<small>${esc(sub)}</small></li>`;
    }).join('');
    $('sugg').hidden = false;
  } catch (e) {
    if (e.name !== 'AbortError') showSuggNote('Address lookup is offline. Tap the map to drop the pin instead.');
  }
}

function pickSugg(i) {
  const r = suggs[i];
  if (!r) return;
  const lat = Number(r.lat);
  const lng = Number(r.lon);
  $('f-addr').value = shortAddress(r);
  $('f-town').value = townFromAddress(r.address, lat, lng);
  hideSugg();
  placeDraft(lat, lng, { fly: true, keepAddr: true, approx: !r.address?.house_number });
}

$('f-addr').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('f-addr').value.trim();
  if (q.length < 4) { hideSugg(); return; }
  showSuggNote('Looking…');
  searchTimer = setTimeout(() => searchAddress(q), 550);
});
$('f-addr').addEventListener('keydown', (e) => {
  if ($('sugg').hidden || !suggs.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    suggIdx = (suggIdx + (e.key === 'ArrowDown' ? 1 : -1) + suggs.length) % suggs.length;
    $('sugg').querySelectorAll('li').forEach((li, i) => li.setAttribute('aria-selected', String(i === suggIdx)));
  } else if (e.key === 'Enter' && suggIdx >= 0) {
    e.preventDefault();
    pickSugg(suggIdx);
  } else if (e.key === 'Escape') hideSugg();
});
$('sugg').addEventListener('mousedown', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) { e.preventDefault(); pickSugg(Number(li.dataset.i)); }
});
$('f-addr').addEventListener('blur', () => setTimeout(hideSugg, 150));

function locate(onFound) {
  if (!navigator.geolocation) { toast('This browser can’t share your location.'); return; }
  toast('Finding you…');
  navigator.geolocation.getCurrentPosition(
    (p) => onFound(p.coords.latitude, p.coords.longitude),
    () => toast('Couldn’t get your location. Check location permission.'),
    { enableHighAccuracy: true, timeout: 12000 },
  );
}

$('hereBtn').addEventListener('click', () => locate((lat, lng) => {
  $('f-addr').value = '';
  placeDraft(lat, lng, { fly: true });
  toast('Pin dropped where you’re standing.');
}));

map.on('click', (e) => {
  if (!state.editing) return;
  placeDraft(e.latlng.lat, e.latlng.lng);
});

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('f-name').value.trim();
  const address = $('f-addr').value.trim();
  if (!state.draft) {
    $('formErr').textContent = 'Pick an address from the list, or tap the map, so the pin has a spot.';
    return;
  }
  if (!name && !address) {
    $('formErr').textContent = 'Give the client a name or an address.';
    return;
  }
  const services = [...document.querySelectorAll('#svc input:checked')].map((b) => b.value);
  const prev = state.clients.find((c) => c.id === state.editing);
  const client = normalizeClient({
    ...prev,
    id: prev?.id || newId(),
    name,
    address,
    phone: $('f-phone').value.trim(),
    town: $('f-town').value.trim(),
    notes: $('f-notes').value.trim(),
    services,
    lat: state.draft.lat,
    lng: state.draft.lng,
  });
  if (prev) Object.assign(prev, client);
  else state.clients.push(client);
  persist();
  state.selected = client.id;
  closeForm();
  toast(prev ? 'Saved.' : `${title(client)} is on the map.`);
});

$('cancelBtn').addEventListener('click', closeForm);
$('backBtn').addEventListener('click', closeForm);
$('delBtn').addEventListener('click', () => {
  const i = state.clients.findIndex((c) => c.id === state.editing);
  if (i < 0) return;
  const [gone] = state.clients.splice(i, 1);
  persist();
  closeForm();
  toast(`Deleted ${title(gone)}.`, {
    label: 'Undo',
    run: () => { state.clients.splice(i, 0, gone); persist(); render(); },
  });
});

/* ---------------- list & panel events ---------------- */
$('addBtn').addEventListener('click', () => openForm());

// Capture phase: Leaflet stops click propagation inside popups.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  if (act === 'select') select(id);
  else if (act === 'done') toggleDone(id);
  else if (act === 'edit') openForm(id);
}, true);

$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-f]');
  if (!b) return;
  state.filter = b.dataset.f;
  for (const x of $('filters').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
  try { storage?.setItem('uv-yards-filter', state.filter); } catch { /* ignore */ }
  render();
});

$('q').addEventListener('input', () => {
  state.query = $('q').value;
  render();
  if (isPhone() && state.query) setSheet('open');
});

$('grab').addEventListener('click', () => {
  const p = $('panel');
  if (p.dataset.sheet === 'form') return;
  setSheet(p.dataset.sheet === 'open' ? 'peek' : 'open');
});
$('q').addEventListener('focus', () => { if (isPhone()) setSheet('open'); });

/* ---------------- map top tools ---------------- */
$('towns').innerHTML = QUICK_TOWNS.map((n) => `<button type="button" data-town="${esc(n)}">${esc(n === 'White River Junction' ? 'White River Jct' : n)}</button>`).join('');
$('towns').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-town]');
  const t = b && TOWNS.find((x) => x.name === b.dataset.town);
  if (t) focusOn(t.lat, t.lng, t.zoom);
});

$('layerBtn').addEventListener('click', () => {
  const sat = map.hasLayer(satellite);
  if (sat) { satellite.remove(); streets.addTo(map); } else { streets.remove(); satellite.addTo(map); }
  $('layerBtn').setAttribute('aria-pressed', String(!sat));
  $('layerBtn').textContent = sat ? 'Satellite' : 'Road map';
});

function fitAll() {
  const list = visibleClients();
  if (!list.length) { map.flyTo(CENTER, 12); return; }
  const b = L.latLngBounds(list.map((c) => [c.lat, c.lng]));
  const bottom = isPhone() ? sheetHeight() + 20 : 40;
  map.flyToBounds(b, { paddingTopLeft: [40, 110], paddingBottomRight: [40, bottom], maxZoom: 16, duration: 0.6 });
}
$('fitBtn').addEventListener('click', fitAll);

$('locBtn').addEventListener('click', () => locate((lat, lng) => {
  if (!meMarker) meMarker = L.marker([lat, lng], { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18] }), interactive: false, zIndexOffset: 900 }).addTo(map);
  else meMarker.setLatLng([lat, lng]);
  focusOn(lat, lng, 16);
}));

/* ---------------- backup menu ---------------- */
function setMenu(open) {
  $('menu').hidden = !open;
  $('menuBtn').setAttribute('aria-expanded', String(open));
}
$('menuBtn').addEventListener('click', (e) => { e.stopPropagation(); setMenu($('menu').hidden); });
document.addEventListener('click', (e) => { if (!$('menu').hidden && !e.target.closest('#menu')) setMenu(false); });

$('exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 1, saved: new Date().toString(), clients: state.clients }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `valley-yards-backup-${todayKey()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  setMenu(false);
  toast(`Backup of ${state.clients.length} clients downloaded.`);
});

$('importInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const incoming = parseBackup(await file.text());
    const byId = new Map(state.clients.map((c) => [c.id, c]));
    for (const c of incoming) byId.set(c.id, c);
    state.clients = [...byId.values()];
    persist();
    render();
    fitAll();
    toast(`Restored ${incoming.length} clients.`);
  } catch (err) {
    toast(err.message || 'That file could not be read.');
  }
  setMenu(false);
});

$('copyBtn').addEventListener('click', async () => {
  const text = [...state.clients]
    .sort((a, b) => a.town.localeCompare(b.town) || title(a).localeCompare(title(b)))
    .map((c) => `${title(c)}: ${c.address || ''} (${c.town})${c.phone ? `, ${c.phone}` : ''}${c.services.length ? ` [${c.services.map((s) => svcLabel[s].label).join(', ')}]` : ''}`)
    .join('\n');
  try {
    await navigator.clipboard.writeText(text);
    toast('Client list copied.');
  } catch {
    toast('Copy was blocked by the browser.');
  }
  setMenu(false);
});

/* ---------------- start ---------------- */
try {
  const f = storage?.getItem('uv-yards-filter');
  if (f && ['all', 'yard', 'snow'].includes(f)) $('filters').querySelector(`[data-f="${f}"]`).click();
} catch { /* ignore */ }
render();
if (state.clients.length) fitAll();
// Re-render after midnight so "done today" marks clear on their own.
let shownDay = todayKey();
setInterval(() => {
  if (todayKey() !== shownDay && !state.editing) { shownDay = todayKey(); render(); }
}, 60_000);
