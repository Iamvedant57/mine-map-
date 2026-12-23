// CRAFTMAP Application Controller
// Seamlessly connects the High-Graphics 3D Minecraft Voxel Engine and
// the True Pixelated 2D Slippy-Tile Minecraft Cartographic Map.

import { PRESETS, SCALES } from './config.js';
import { formatCoord, clamp } from './geo.js';
import { ensureVectorTemplate } from './data.js';
import { MinecraftMap2D } from './map2d.js';
import { MinecraftWorld3D } from './world3d.js';

const $ = (id) => document.getElementById(id);

const state = {
  mode: '3d', // '3d' | '2d'
  lat: 19.38,
  lon: 73.55,
  placeName: 'MAHARASHTRA',
  scaleId: 'region',
  zoom2d: 8,
  exaggeration: 1.25,
  showTrees: true,
  showBuildings: true,
  showClouds: true,
  showLabels: true,
  flyMode: false,
  selected2DPoint: null,
};

// Bootstrap OpenFreeMap TileJSON early
ensureVectorTemplate();

// Initialize both engines
const canvas3d = $('world3d-canvas');
const canvas2d = $('map2d-canvas');
const labels3d = $('labels-3d');

const setLoader = (text) => {
  const el = $('loader');
  const txt = $('loader-text');
  if (text) {
    txt.textContent = text;
    el.hidden = false;
  } else {
    el.hidden = true;
  }
};

const world3d = new MinecraftWorld3D(canvas3d, labels3d, {
  lat: state.lat,
  lon: state.lon,
  scaleId: state.scaleId,
  onLoadProgress: setLoader,
  onHoverBlock: (info) => {
    $('coords-line').textContent = formatCoord(info.lat, info.lon);
    $('meta-line').textContent = `${info.block} • ${info.biome} • ${info.elevM}m (MC Y:${info.mcY})`;
  },
  onStats: (s) => {
    $('stats-line').textContent =
      `Elev ${s.minElev}m–${s.maxElev}m • ${s.trees} trees • ${s.buildings} build voxels`;
  },
});

const map2d = new MinecraftMap2D(canvas2d, {
  lat: state.lat,
  lon: state.lon,
  zoom: state.zoom2d,
  style: 'biome',
  blockRes: 64,
  onHover: (info) => {
    if (state.mode !== '2d') return;
    $('coords-line').textContent = formatCoord(info.lat, info.lon);
    if (info.biome) {
      $('meta-line').textContent = `${info.biome} • ${info.elevM}m (MC Y:${info.mcY})`;
    }
  },
  onViewChange: (v) => {
    state.lat = v.lat;
    state.lon = v.lon;
    state.zoom2d = v.zoom;
    if (state.mode === '2d') {
      $('zoom-badge').textContent = `Z ${v.zoom.toFixed(1)}`;
    }
  },
  onSelectPoint: (ll) => {
    state.selected2DPoint = ll;
    $('coords-line').textContent = formatCoord(ll.lat, ll.lon);
    $('meta-line').textContent = 'Pin placed! Click "OPEN SPOT IN 3D" to inspect';
  },
});

// Build bottom Minecraft hotbar with real-world preset destinations
const hotbar = $('hotbar');
for (const p of PRESETS) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'slot' + (p.id === 'maharashtra' ? ' active' : '');
  btn.dataset.preset = p.id;
  btn.title = p.hint;
  btn.innerHTML = `<span class="slot-ico">${p.icon}</span><span>${p.short}</span>`;
  btn.onclick = () => jumpToPreset(p);
  hotbar.appendChild(btn);
}

function updateActivePresetUI(id) {
  for (const el of hotbar.querySelectorAll('.slot')) {
    el.classList.toggle('active', el.dataset.preset === id);
  }
}

function updateScaleButtonsUI(scaleId) {
  for (const b of document.querySelectorAll('.scale-btn')) {
    b.classList.toggle('active', b.dataset.scale === scaleId);
  }
}

function updateHeaderUI() {
  $('place-title').textContent = state.placeName.toUpperCase();
  $('coords-line').textContent = formatCoord(state.lat, state.lon);
  $('zoom-badge').textContent =
    state.mode === '3d' ? (SCALES[state.scaleId]?.label || 'REGION') : `Z ${state.zoom2d.toFixed(1)}`;
}

// Switch between 3D VOXEL WORLD and 2D PIXELATED MINECRAFT MAP
function setMode(mode) {
  if (state.mode === mode) return;
  state.mode = mode;

  const is3D = mode === '3d';
  canvas3d.hidden = !is3D;
  canvas2d.hidden = is3D;
  $('controls-3d').hidden = !is3D;
  $('controls-2d').hidden = is3D;
  $('mode-3d').classList.toggle('active', is3D);
  $('mode-2d').classList.toggle('active', !is3D);
  $('mode-3d').setAttribute('aria-selected', String(is3D));
  $('mode-2d').setAttribute('aria-selected', String(!is3D));

  if (is3D) {
    map2d.setActive(false);
    world3d.setActive(true);
    setLoader('');
  } else {
    world3d.setActive(false);
    const targetZoom = SCALES[state.scaleId]?.zoom2d || 8;
    state.zoom2d = targetZoom;
    map2d.setActive(true);
    map2d.setView(state.lat, state.lon, targetZoom);
    $('meta-line').textContent = 'Scroll to zoom • Drag to pan • Click to pin';
    $('stats-line').textContent = 'Real Earth pixels • DEM slope shading + OSM rivers & forests';
  }
  updateHeaderUI();
}

function jumpToPreset(p) {
  state.lat = p.lat;
  state.lon = p.lon;
  state.placeName = p.name;
  state.scaleId = p.scale;
  state.zoom2d = p.zoom2d;
  world3d.setCustomPin(p.id === 'sinnar' ? 'SINNAR' : null);
  updateActivePresetUI(p.id);
  updateScaleButtonsUI(p.scale);
  updateHeaderUI();

  if (state.mode === '3d') {
    world3d.loadLocation(p.lat, p.lon, p.scale, { exaggeration: state.exaggeration });
  } else {
    map2d.selectedPin = { lat: p.lat, lon: p.lon };
    map2d.setView(p.lat, p.lon, p.zoom2d);
  }
}

// Wire top controls
$('mode-3d').onclick = () => setMode('3d');
$('mode-2d').onclick = () => setMode('2d');
$('toggle-panel').onclick = () => $('side-panel').classList.toggle('open');

// Wire 3D scale buttons
for (const b of document.querySelectorAll('.scale-btn')) {
  b.onclick = () => {
    state.scaleId = b.dataset.scale;
    updateScaleButtonsUI(state.scaleId);
    updateHeaderUI();
    world3d.loadLocation(state.lat, state.lon, state.scaleId, { exaggeration: state.exaggeration });
  };
}

// Wire Lighting / Shader presets
for (const b of document.querySelectorAll('.light-btn')) {
  b.onclick = () => {
    for (const x of document.querySelectorAll('.light-btn')) x.classList.remove('active');
    b.classList.add('active');
    world3d.setLighting(b.dataset.light);
  };
}

// Relief Exaggeration slider
const exagSlider = $('exag-slider');
exagSlider.addEventListener('input', () => {
  state.exaggeration = parseFloat(exagSlider.value);
  $('exag-val').textContent = state.exaggeration.toFixed(2) + '×';
});
exagSlider.addEventListener('change', () => {
  world3d.loadLocation(state.lat, state.lon, state.scaleId, {
    exaggeration: state.exaggeration,
    reframe: false,
  });
});

// 3D Layer toggles
$('opt-trees').onclick = () => {
  state.showTrees = !state.showTrees;
  $('opt-trees').classList.toggle('active', state.showTrees);
  world3d.loadLocation(state.lat, state.lon, state.scaleId, {
    showTrees: state.showTrees,
    reframe: false,
  });
};
$('opt-builds').onclick = () => {
  state.showBuildings = !state.showBuildings;
  $('opt-builds').classList.toggle('active', state.showBuildings);
  world3d.loadLocation(state.lat, state.lon, state.scaleId, {
    showBuildings: state.showBuildings,
    reframe: false,
  });
};
$('opt-clouds').onclick = () => {
  state.showClouds = !state.showClouds;
  $('opt-clouds').classList.toggle('active', state.showClouds);
  world3d.setClouds(state.showClouds);
};
$('opt-labels-3d').onclick = () => {
  state.showLabels = !state.showLabels;
  $('opt-labels-3d').classList.toggle('active', state.showLabels);
  $('opt-labels-2d').classList.toggle('active', state.showLabels);
  $('opt-labels-2d').textContent = state.showLabels ? 'LABELS ON' : 'LABELS OFF';
  world3d.setLabels(state.showLabels);
  map2d.setLabels(state.showLabels);
};
$('opt-fly').onclick = () => {
  state.flyMode = !state.flyMode;
  $('opt-fly').classList.toggle('active', state.flyMode);
  world3d.setFlyMode(state.flyMode);
};

// 2D Map Controls
for (const b of document.querySelectorAll('.style2d-btn')) {
  b.onclick = () => {
    for (const x of document.querySelectorAll('.style2d-btn')) x.classList.remove('active');
    b.classList.add('active');
    map2d.setStyle(b.dataset.style2d);
  };
}
for (const b of document.querySelectorAll('.res-btn')) {
  b.onclick = () => {
    for (const x of document.querySelectorAll('.res-btn')) x.classList.remove('active');
    b.classList.add('active');
    map2d.setBlockRes(Number(b.dataset.res));
  };
}
$('opt-labels-2d').onclick = () => {
  state.showLabels = !state.showLabels;
  $('opt-labels-2d').classList.toggle('active', state.showLabels);
  $('opt-labels-2d').textContent = state.showLabels ? 'LABELS ON' : 'LABELS OFF';
  $('opt-labels-3d').classList.toggle('active', state.showLabels);
  map2d.setLabels(state.showLabels);
  world3d.setLabels(state.showLabels);
};
$('open-3d-btn').onclick = () => {
  const pt = state.selected2DPoint || { lat: state.lat, lon: state.lon };
  state.lat = pt.lat;
  state.lon = pt.lon;
  // Choose matching 3D scale from current 2D zoom
  const sc =
    state.zoom2d >= 13.5 ? 'close' :
    state.zoom2d >= 11.5 ? 'city' :
    state.zoom2d >= 9 ? 'district' :
    state.zoom2d >= 6.5 ? 'region' : 'world';
  state.scaleId = sc;
  updateScaleButtonsUI(sc);
  setMode('3d');
  world3d.loadLocation(state.lat, state.lon, state.scaleId, { exaggeration: state.exaggeration });
};

// Right Floating Tools
$('btn-plus').onclick = () => {
  if (state.mode === '3d') world3d.zoomBy(0.78);
  else map2d.zoomBy(1);
};
$('btn-minus').onclick = () => {
  if (state.mode === '3d') world3d.zoomBy(1.26);
  else map2d.zoomBy(-1);
};
$('btn-reset').onclick = () => {
  if (state.mode === '3d') world3d.resetCamera();
  else map2d.setView(state.lat, state.lon, SCALES[state.scaleId]?.zoom2d || 8);
};
$('btn-locate').onclick = () => {
  if (!navigator.geolocation) {
    setLoader('Geolocation not supported');
    setTimeout(() => setLoader(''), 2000);
    return;
  }
  setLoader('Finding your coordinates…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.lat = pos.coords.latitude;
      state.lon = pos.coords.longitude;
      state.placeName = 'MY LOCATION';
      state.scaleId = 'city';
      state.zoom2d = 13;
      world3d.setCustomPin('MY LOCATION');
      updateActivePresetUI('');
      updateScaleButtonsUI('city');
      updateHeaderUI();
      if (state.mode === '3d') {
        world3d.loadLocation(state.lat, state.lon, 'city', { exaggeration: state.exaggeration });
      } else {
        map2d.selectedPin = { lat: state.lat, lon: state.lon };
        map2d.setView(state.lat, state.lon, 13);
        setLoader('');
      }
    },
    () => {
      setLoader('Location permission denied');
      setTimeout(() => setLoader(''), 2200);
    }
  );
};
$('btn-snap').onclick = () => {
  const dataUrl = state.mode === '3d' ? world3d.capturePNG() : map2d.capturePNG();
  const a = document.createElement('a');
  const slug = state.placeName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.download = `craftmap-${slug}-${state.mode}.png`;
  a.href = dataUrl;
  a.click();
};

// Worldwide Nominatim Search
$('search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('query').value.trim();
  if (!q) return;
  const btn = $('find-btn');
  btn.disabled = true;
  btn.textContent = '…';
  setLoader(`Searching "${q}"…`);

  try {
    const r = await fetch(
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' + encodeURIComponent(q),
      { headers: { 'Accept-Language': 'en' } }
    );
    if (!r.ok) throw new Error('Search unavailable');
    const results = await r.json();
    if (!results?.length) {
      setLoader('Place not found — try another name');
      setTimeout(() => setLoader(''), 2200);
      return;
    }

    const hit = results[0];
    const lat = Number(hit.lat);
    const lon = Number(hit.lon);
    const shortName = hit.display_name.split(',')[0].trim();
    const type = hit.addresstype || hit.type || '';

    // Pick smart zoom/scale based on place type
    let scale = 'city';
    let z2 = 13;
    if (['country', 'continent'].includes(type)) { scale = 'world'; z2 = 5; }
    else if (['state', 'region', 'province'].includes(type)) { scale = 'region'; z2 = 7; }
    else if (['county', 'state_district'].includes(type)) { scale = 'district'; z2 = 10; }
    else if (['peak', 'mountain', 'volcano'].includes(type)) { scale = 'district'; z2 = 10; }
    else if (['suburb', 'neighbourhood', 'village'].includes(type)) { scale = 'close'; z2 = 14; }

    state.lat = lat;
    state.lon = lon;
    state.placeName = shortName;
    state.scaleId = scale;
    state.zoom2d = z2;
    world3d.setCustomPin(shortName.toUpperCase());
    updateActivePresetUI('');
    updateScaleButtonsUI(scale);
    updateHeaderUI();

    if (state.mode === '3d') {
      await world3d.loadLocation(lat, lon, scale, { exaggeration: state.exaggeration });
    } else {
      map2d.selectedPin = { lat, lon };
      map2d.setView(lat, lon, z2);
      setLoader('');
    }
  } catch (err) {
    setLoader('Search failed. Please try again.');
    setTimeout(() => setLoader(''), 2400);
  } finally {
    btn.disabled = false;
    btn.textContent = 'EXPLORE';
  }
});

// Resize listener
window.addEventListener('resize', () => {
  world3d.resize();
  map2d.resize();
});

// Initial boot: Maharashtra (Arabian Sea, Mumbai, Western Ghats, Sinnar & Nashik!)
updateHeaderUI();
world3d.loadLocation(state.lat, state.lon, state.scaleId, { exaggeration: state.exaggeration });
