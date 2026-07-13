/* ======================================================================
   DOCK DIRECTORY
   ----------------------------------------------------------------------
   Replace with your real dock locations. Each rental code the front
   desk hands out should map to one of these entries. Add as many docks
   as you operate.
   Get lat/lng for your dock by right-clicking the spot on Google Maps
   and copying the coordinates shown at the top of the menu.
   ====================================================================== */
const DOCKS = {
  "THNC": { name: "Toronto Harbour Nautical Centre", lat: 43.63850975681608, lng: -79.38665602815479, address: "275 Queens Quay West" },
  "MARINA": { name: "Fuel Dock", lat: 43.62377709940784, lng: -79.38134649984295, address: "Fuel Dock Toronto Island Marina" }
  /* Add one entry per additional dock you operate, e.g.:
  "DOCK2": { name: "Second Location Name", lat: 0.0000, lng: 0.0000, address: "Street address" }
  */
};

/* ----- Company settings ----- */
const OFFICE_PHONE_TEL = "+14162033000";     // used by the Call office button (tel: link)
const OFFICE_PHONE_DISPLAY = "416-203-3000";
const MAX_DISTANCE_M = 1852;                  // 1 nautical mile boundary
const AVERAGE_SPEED_KMH = 10;                 // used only for the "time to return" estimate — adjust to your fleet's typical cruising speed

/* ======================================================================
   RESTRICTED ZONES
   ----------------------------------------------------------------------
   Any area boats should stay out of — shipping channels, swimming areas,
   private docks, shallow water, etc. Each zone is a list of [lat, lng]
   points tracing its outline (at least 3 points). Get points the same
   way as dock coordinates: right-click each corner on Google Maps and
   copy the coordinates shown.
   The example below is a placeholder — replace it with your real zone(s),
   or add more by copying the block and giving it a new name.
   ====================================================================== */
const RESTRICTED_ZONES = [
  {
    name: "Airport Keep-Out Zone",
    points: [
      [43.632951, -79.390326],
      [43.633781, -79.385792],
      [43.631595, -79.383887],
      [43.629275, -79.389473]
    ]
  },
  {
    name: "Airport Keep-Out Zone",
    points: [
      [43.628651, -79.403810],
      [43.627118, -79.408648],
      [43.625444, -79.407800],
      [43.622256, -79.401972],
      [43.623891, -79.398784]
    ]
  } /*,
  {
    name: "to test",
    points: [
      [43.638838448492706, -79.38826331269259],
      [43.63983209277991, -79.38538202271972],
      [43.63656230480505, -79.38863531023873],
      [43.63707628026778, -79.38344087197783]
    ]
  }*/
];

let map, dockMarker, userMarker, dockLatLng, watchId, hasCenteredOnce = false;
let routeLine = null;
let gridLayer = null;
let gridEnabled = false;
let zonesLayer = null;
let currentZoneName = null;

const els = {
  access: document.getElementById('access'),
  tracking: document.getElementById('tracking'),
  codeInput: document.getElementById('codeInput'),
  goBtn: document.getElementById('goBtn'),
  accessError: document.getElementById('accessError'),
  dockNameLabel: document.getElementById('dockNameLabel'),
  dockCodeLabel: document.getElementById('dockCodeLabel'),
  bearingVal: document.getElementById('bearingVal'),
  distVal: document.getElementById('distVal'),
  statusPill: document.getElementById('statusPill'),
  needle: document.getElementById('needle'),
  exitBtn: document.getElementById('exitBtn'),
  recenterBtn: document.getElementById('recenterBtn'),
  gridToggleBtn: document.getElementById('gridToggleBtn'),
  zoneWarning: document.getElementById('zoneWarning'),
  zoneWarningText: document.getElementById('zoneWarningText'),
  etaVal: document.getElementById('etaVal'),
  coordsVal: document.getElementById('coordsVal'),
  hud: document.getElementById('hud'),
  callBtn: document.getElementById('callBtn'),
  staffToggle: document.getElementById('staffToggle'),
  staffPanel: document.getElementById('staffPanel'),
  staffCode: document.getElementById('staffCode'),
  qrCanvasWrap: document.getElementById('qrCanvasWrap')
};

els.callBtn.setAttribute('href', 'tel:' + OFFICE_PHONE_TEL);

function renderDockList(){
  const list = document.getElementById('dockList');
  list.innerHTML = '';
  Object.keys(DOCKS).forEach(code=>{
    const dock = DOCKS[code];
    const li = document.createElement('li');
    li.innerHTML = '<span class="dock-list-code">' + code + '</span><span class="dock-list-name">' + dock.name + '</span>';
    li.style.cursor = 'pointer';
    li.addEventListener('click', ()=>{
      els.codeInput.value = code;
      els.codeInput.focus();
    });
    list.appendChild(li);
  });
}
renderDockList();

function showScreen(id){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

function toRad(d){ return d * Math.PI / 180; }
function toDeg(r){ return r * 180 / Math.PI; }

function haversineMeters(lat1, lon1, lat2, lon2){
  const R = 6371000;
  const dLat = toRad(lat2-lat1);
  const dLon = toRad(lon2-lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function bearingDeg(lat1, lon1, lat2, lon2){
  const y = Math.sin(toRad(lon2-lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1))*Math.sin(toRad(lat2)) -
            Math.sin(toRad(lat1))*Math.cos(toRad(lat2))*Math.cos(toRad(lon2-lon1));
  return (toDeg(Math.atan2(y,x)) + 360) % 360;
}

function isInsideZone(lat, lng, points){
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++){
    const yi = points[i][0], xi = points[i][1];
    const yj = points[j][0], xj = points[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) &&
      (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function checkRestrictedZones(lat, lng){
  const hit = RESTRICTED_ZONES.find(zone => isInsideZone(lat, lng, zone.points));

  if (hit){
    if (currentZoneName !== hit.name){
      currentZoneName = hit.name;
      els.zoneWarningText.textContent = 'You\'ve entered a restricted area (' + hit.name + ') — please head back to open water.';
    }
    els.zoneWarning.classList.add('show');
  } else {
    currentZoneName = null;
    els.zoneWarning.classList.remove('show');
  }
}

function formatDistance(m){
  if (m < 1000) return Math.round(m) + ' m';
  return (m/1000).toFixed(2) + ' km';
}

function formatEta(distMeters){
  const hours = (distMeters / 1000) / AVERAGE_SPEED_KMH;
  const totalMinutes = Math.round(hours * 60);
  if (totalMinutes < 1) return '< 1 min';
  if (totalMinutes < 60) return totalMinutes + ' min';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h + 'h ' + m + 'm';
}

const boatIcon = L.divIcon({
  className: '',
  html: '<div style="width:18px;height:18px;border-radius:50%;background:#1B6B72;border:3px solid #F2ECD8;box-shadow:0 2px 8px rgba(0,0,0,0.4);"></div>',
  iconSize: [18,18],
  iconAnchor: [9,9]
});

const dockIcon = L.divIcon({
  className: '',
  html: '<div style="width:26px;height:26px;display:flex;align-items:center;justify-content:center;background:#0B2545;border-radius:50% 50% 50% 0;transform:rotate(45deg);box-shadow:0 3px 10px rgba(0,0,0,0.45);"><span style="transform:rotate(-45deg);color:#C9A64D;font-size:13px;font-weight:bold;">&#9875;</span></div>',
  iconSize: [26,26],
  iconAnchor: [13,26]
});

function initMap(dock){
  if (map){
    map.remove();
    map = null;
  }
  dockMarker = null;
  userMarker = null;
  routeLine = null;
  gridLayer = null;

  map = L.map('map', { zoomControl:false }).setView([dock.lat, dock.lng], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  dockLatLng = [dock.lat, dock.lng];
  dockMarker = L.marker(dockLatLng, {icon: dockIcon}).addTo(map);

  zonesLayer = L.layerGroup().addTo(map);
  RESTRICTED_ZONES.forEach(zone=>{
    L.polygon(zone.points, {
      color: '#E2583E',
      weight: 2,
      fillColor: '#E2583E',
      fillOpacity: 0.25
    }).addTo(zonesLayer).bindTooltip(zone.name, { permanent: false, direction: 'center' });
  });
  currentZoneName = null;
  els.zoneWarning.classList.remove('show');

  map.on('moveend zoomend', drawChartGrid);
  if (gridEnabled) drawChartGrid();
}

/* ---------- Nautical chart grid overlay ---------- */
function gridStepForZoom(zoom){
  if (zoom >= 17) return 0.0005;
  if (zoom >= 15) return 0.001;
  if (zoom >= 13) return 0.005;
  if (zoom >= 11) return 0.01;
  if (zoom >= 9)  return 0.05;
  return 0.1;
}

function drawChartGrid(){
  if (!map || !gridEnabled) return;

  if (!gridLayer){
    gridLayer = L.layerGroup().addTo(map);
  }
  gridLayer.clearLayers();

  const bounds = map.getBounds();
  const step = gridStepForZoom(map.getZoom());
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const south = bounds.getSouth();
  const north = bounds.getNorth();
  const west = bounds.getWest();
  const east = bounds.getEast();

  const lineStyle = { color: '#C9A64D', weight: 1, opacity: 0.45, interactive: false };

  function coordLabel(text, extraClass){
    return L.divIcon({
      className: 'grid-label ' + (extraClass || ''),
      html: text,
      iconSize: [0, 0]
    });
  }

  const startLat = Math.ceil(south / step) * step;
  for (let lat = startLat; lat <= north; lat += step){
    L.polyline([[lat, west], [lat, east]], lineStyle).addTo(gridLayer);
    L.marker([lat, west], {
      icon: coordLabel(lat.toFixed(decimals), 'grid-label-lat'),
      interactive: false
    }).addTo(gridLayer);
  }

  const startLng = Math.ceil(west / step) * step;
  for (let lng = startLng; lng <= east; lng += step){
    L.polyline([[south, lng], [north, lng]], lineStyle).addTo(gridLayer);
    L.marker([south, lng], {
      icon: coordLabel(lng.toFixed(decimals), 'grid-label-lng'),
      interactive: false
    }).addTo(gridLayer);
  }
}

function startTracking(code){
  const dock = DOCKS[code];
  els.dockNameLabel.textContent = dock.name;
  els.dockCodeLabel.textContent = code + ' · ' + dock.address;
  showScreen('tracking');

  if (watchId){
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  setTimeout(()=>{
    initMap(dock);

    if (!('geolocation' in navigator)){
      els.statusPill.textContent = 'Location not available on this device';
      els.statusPill.className = 'pill-warn';
      return;
    }

    watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 10000
    });
  }, 30);
}

function onPosition(pos){
  if (!map) return;

  const { latitude, longitude } = pos.coords;
  const userLatLng = [latitude, longitude];

  if (!userMarker){
    userMarker = L.marker(userLatLng, {icon: boatIcon}).addTo(map);
    map.fitBounds([userLatLng, dockLatLng], { padding: [70,70] });
    hasCenteredOnce = true;
  } else {
    userMarker.setLatLng(userLatLng);
  }

  if (!routeLine){
    routeLine = L.polyline([userLatLng, dockLatLng], {
      color: '#C9A64D',
      weight: 3,
      dashArray: '8, 8',
      opacity: 0.9
    }).addTo(map);
  } else {
    routeLine.setLatLngs([userLatLng, dockLatLng]);
  }

  const dist = haversineMeters(latitude, longitude, dockLatLng[0], dockLatLng[1]);
  const bearing = bearingDeg(latitude, longitude, dockLatLng[0], dockLatLng[1]);

  els.distVal.textContent = formatDistance(dist);
  els.bearingVal.textContent = Math.round(bearing) + '\u00B0';
  els.etaVal.textContent = formatEta(dist);
  els.coordsVal.textContent = latitude.toFixed(5) + ', ' + longitude.toFixed(5);
  checkRestrictedZones(latitude, longitude);
  els.needle.style.transform = 'rotate(' + bearing + 'deg)';

  if (dist > MAX_DISTANCE_M){
    els.hud.classList.add('warn');
    els.statusPill.textContent = 'Beyond boundary';
    els.statusPill.className = 'pill-warn';
    routeLine.setStyle({ color: '#E2583E' });
  } else {
    els.hud.classList.remove('warn');
    els.statusPill.textContent = 'Live';
    els.statusPill.className = 'pill-ok';
    routeLine.setStyle({ color: '#C9A64D' });
  }
}

function onPositionError(err){
  els.statusPill.textContent = 'Turn on location to see your position';
  els.statusPill.className = 'pill-warn';
}

els.goBtn.addEventListener('click', ()=>{
  const code = els.codeInput.value.trim().toUpperCase();
  if (DOCKS[code]){
    els.accessError.style.display = 'none';
    startTracking(code);
  } else {
    els.accessError.style.display = 'block';
  }
});

els.codeInput.addEventListener('keydown', (e)=>{
  if (e.key === 'Enter') els.goBtn.click();
});

els.exitBtn.addEventListener('click', ()=>{
  if (watchId) navigator.geolocation.clearWatch(watchId);
  userMarker = null;
  routeLine = null;
  hasCenteredOnce = false;
  currentZoneName = null;
  els.zoneWarning.classList.remove('show');
  els.codeInput.value = '';
  showScreen('access');
});

els.recenterBtn.addEventListener('click', ()=>{
  if (map && userMarker) map.setView(userMarker.getLatLng(), 16);
});

els.gridToggleBtn.addEventListener('click', ()=>{
  gridEnabled = !gridEnabled;
  els.gridToggleBtn.classList.toggle('active', gridEnabled);
  if (gridEnabled){
    drawChartGrid();
  } else if (gridLayer){
    gridLayer.clearLayers();
  }
});

/* ---------- Staff QR code generator ---------- */
let qrInstance = null;

function renderQr(code){
  els.qrCanvasWrap.innerHTML = '';
  if (!code) return;
  const url = window.location.origin + window.location.pathname + '?code=' + encodeURIComponent(code);
  qrInstance = new QRCode(els.qrCanvasWrap, {
    text: url,
    width: 150,
    height: 150,
    colorDark: '#0B2545',
    colorLight: '#F2ECD8'
  });
}

els.staffToggle.addEventListener('click', ()=>{
  const open = els.staffPanel.style.display === 'block';
  els.staffPanel.style.display = open ? 'none' : 'block';
  els.staffToggle.textContent = open ? 'Staff: generate a QR code for a boat' : 'Hide staff panel';
});

els.staffCode.addEventListener('input', ()=>{
  renderQr(els.staffCode.value.trim().toUpperCase());
});

/* ---------- Auto-start when a customer scans a boat's QR code ---------- */
(function checkUrlForCode(){
  const params = new URLSearchParams(window.location.search);
  const urlCode = (params.get('code') || '').trim().toUpperCase();
  if (urlCode && DOCKS[urlCode]){
    startTracking(urlCode);
  }
})();