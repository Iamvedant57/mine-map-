// Real-World Geographic Data Pipeline for CRAFTMAP
// Combines:
//   1. AWS Terrarium DEM (real elevation in meters, global, z=0..15)
//   2. OpenFreeMap Planet Vector Tiles (exact water, rivers, forests, sand, ice, urban, roads, buildings, places)
//   3. ESRI World Imagery (cloud-free satellite RGB hints for accurate deserts/savannas/forests/snow globally)

import Pbf from 'https://esm.sh/pbf@4.0.1';
import { VectorTile } from 'https://esm.sh/@mapbox/vector-tile@2.0.3';
import { BIOME, BLOCK } from './config.js';
import { clamp, hash2D, lonToWorldX, latToWorldY, TILE_PX } from './geo.js';

const DEM_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const IMG_URL = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

// Dynamic OpenFreeMap TileJSON URL template
let vectorTileTemplate = 'https://tiles.openfreemap.org/planet/20261220_080001_pt/{z}/{x}/{y}.pbf';
let tileJsonPromise = null;

export function ensureVectorTemplate() {
  if (tileJsonPromise) return tileJsonPromise;
  tileJsonPromise = fetch('https://tiles.openfreemap.org/planet')
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (j?.tiles?.[0]) vectorTileTemplate = j.tiles[0];
      return vectorTileTemplate;
    })
    .catch(() => vectorTileTemplate);
  return tileJsonPromise;
}

// Simple LRU Map cache
class LRUCache {
  constructor(max = 180) {
    this.max = max;
    this.map = new Map();
  }
  get(key) {
    if (!this.map.has(key)) return undefined;
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }
  set(key, val) {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, val);
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }
}

const demCache = new LRUCache(200);
const imgCache = new LRUCache(200);
const vecCache = new LRUCache(200);
const pending = new Map();

function dedupFetch(key, cache, fn) {
  const hit = cache.get(key);
  if (hit !== undefined) return Promise.resolve(hit);
  if (pending.has(key)) return pending.get(key);
  const p = fn()
    .then((val) => {
      cache.set(key, val);
      pending.delete(key);
      return val;
    })
    .catch((err) => {
      pending.delete(key);
      // Cache null briefly to avoid hammering failing tiles
      return null;
    });
  pending.set(key, p);
  return p;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed: ' + url));
    img.src = url;
  });
}

function wrapTileX(x, z) {
  const n = 1 << z;
  return ((x % n) + n) % n;
}

// Fetch & decode Terrarium elevation tile -> Float32Array(256*256) in meters
export function getDemTile(z, x, y) {
  const maxZ = Math.min(z, 15);
  const wx = wrapTileX(x, maxZ);
  if (y < 0 || y >= (1 << maxZ)) return Promise.resolve(null);
  const key = `dem:${maxZ}/${wx}/${y}`;
  return dedupFetch(key, demCache, async () => {
    const img = await loadImage(DEM_URL(maxZ, wx, y));
    const c = document.createElement('canvas');
    c.width = TILE_PX;
    c.height = TILE_PX;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, TILE_PX, TILE_PX);
    const data = ctx.getImageData(0, 0, TILE_PX, TILE_PX).data;
    const elev = new Float32Array(TILE_PX * TILE_PX);
    for (let i = 0, p = 0; i < elev.length; i++, p += 4) {
      elev[i] = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768;
    }
    return elev;
  });
}

// Fetch & decode ESRI World Imagery tile -> Uint8ClampedArray(128*128*4)
const IMG_RES = 128;
export function getImgTile(z, x, y) {
  const maxZ = Math.min(z, 16);
  const wx = wrapTileX(x, maxZ);
  if (y < 0 || y >= (1 << maxZ)) return Promise.resolve(null);
  const key = `img:${maxZ}/${wx}/${y}`;
  return dedupFetch(key, imgCache, async () => {
    const img = await loadImage(IMG_URL(maxZ, wx, y));
    const c = document.createElement('canvas');
    c.width = IMG_RES;
    c.height = IMG_RES;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, IMG_RES, IMG_RES);
    return ctx.getImageData(0, 0, IMG_RES, IMG_RES).data;
  });
}

// Vector tile mask resolution
export const VEC_RES = 128;

function drawPolygon(ctx, geom, scale) {
  ctx.beginPath();
  for (const ring of geom) {
    if (!ring.length) continue;
    ctx.moveTo(ring[0].x * scale, ring[0].y * scale);
    for (let i = 1; i < ring.length; i++) {
      ctx.lineTo(ring[i].x * scale, ring[i].y * scale);
    }
    ctx.closePath();
  }
  ctx.fill('evenodd');
}

function drawLine(ctx, geom, scale) {
  ctx.beginPath();
  for (const line of geom) {
    if (!line.length) continue;
    ctx.moveTo(line[0].x * scale, line[0].y * scale);
    for (let i = 1; i < line.length; i++) {
      ctx.lineTo(line[i].x * scale, line[i].y * scale);
    }
  }
  ctx.stroke();
}

function makeMaskCanvas() {
  const c = document.createElement('canvas');
  c.width = VEC_RES;
  c.height = VEC_RES;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  return { c, ctx };
}

// Fetch & rasterize OpenFreeMap PBF Vector Tile into crisp independent masks + places list
export function getVecTile(z, x, y) {
  const maxZ = Math.min(z, 14);
  const wx = wrapTileX(x, maxZ);
  if (y < 0 || y >= (1 << maxZ)) return Promise.resolve(null);
  const key = `vec:${maxZ}/${wx}/${y}`;
  return dedupFetch(key, vecCache, async () => {
    await ensureVectorTemplate();
    const url = vectorTileTemplate
      .replace('{z}', maxZ)
      .replace('{x}', wx)
      .replace('{y}', y);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('MVT HTTP ' + resp.status);
    const buf = await resp.arrayBuffer();
    const vt = new VectorTile(new Pbf(new Uint8Array(buf)));

    const total = VEC_RES * VEC_RES;
    const water = new Uint8Array(total);      // 1=river/stream, 2=inland water, 3=ocean/sea
    const cover = new Uint8Array(total);      // 0=none, 1=grass/park, 2=forest, 3=sand, 4=ice/snow, 5=wetland, 6=farmland, 7=rock
    const urban = new Uint8Array(total);      // 0=none, 1=residential/urban, 2=commercial/industrial
    const road = new Uint8Array(total);       // 0=none, 1=minor, 2=primary, 3=motorway
    const building = new Uint8Array(total);   // 0=none, 1..255 height in meters
    const places = [];

    // 1. Water & waterways
    const wMask = makeMaskCanvas();
    wMask.ctx.globalCompositeOperation = 'lighter';
    if (vt.layers.water) {
      const layer = vt.layers.water;
      const scale = VEC_RES / layer.extent;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const cls = f.properties.class || '';
        const isOcean = cls === 'ocean' || cls === 'sea';
        wMask.ctx.fillStyle = isOcean ? '#ff0000' : '#00ff00';
        drawPolygon(wMask.ctx, f.loadGeometry(), scale);
      }
    }
    if (vt.layers.waterway) {
      const layer = vt.layers.waterway;
      const scale = VEC_RES / layer.extent;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const cls = f.properties.class || '';
        const isMajor = cls === 'river' || cls === 'canal';
        const lw = isMajor ? (maxZ >= 12 ? 3.2 : maxZ >= 9 ? 2.2 : 1.5) : 1.1;
        wMask.ctx.strokeStyle = '#0000ff';
        wMask.ctx.lineWidth = lw;
        drawLine(wMask.ctx, f.loadGeometry(), scale);
      }
    }
    const wData = wMask.ctx.getImageData(0, 0, VEC_RES, VEC_RES).data;
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      if (wData[p] > 80) water[i] = 3;
      else if (wData[p + 1] > 80) water[i] = 2;
      else if (wData[p + 2] > 60) water[i] = 1;
    }

    // 2. Landcover + Park (forest/wood, grass, sand, ice, wetland, farmland, rock)
    const cMask = makeMaskCanvas();
    cMask.ctx.globalCompositeOperation = 'source-over';
    // Paint low priority first, high priority on top
    const drawCoverPass = (layerName, matcher, color) => {
      const layer = vt.layers[layerName];
      if (!layer) return;
      const scale = VEC_RES / layer.extent;
      cMask.ctx.fillStyle = color;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (matcher(f.properties)) {
          drawPolygon(cMask.ctx, f.loadGeometry(), scale);
        }
      }
    };
    drawCoverPass('landcover', (p) => p.class === 'farmland', 'rgb(0,0,60)');
    drawCoverPass('landcover', (p) => p.class === 'grass', 'rgb(0,180,0)');
    drawCoverPass('park', () => true, 'rgb(0,195,0)');
    drawCoverPass('landcover', (p) => p.class === 'wetland', 'rgb(0,90,180)');
    drawCoverPass('landcover', (p) => p.class === 'rock', 'rgb(120,120,120)');
    drawCoverPass('landcover', (p) => p.class === 'wood' || p.class === 'forest', 'rgb(220,0,0)');
    drawCoverPass('landcover', (p) => p.class === 'sand', 'rgb(240,210,0)');
    drawCoverPass('landcover', (p) => p.class === 'ice' || p.class === 'snow', 'rgb(255,255,255)');

    const cData = cMask.ctx.getImageData(0, 0, VEC_RES, VEC_RES).data;
    for (let i = 0, p = 0; i < total; i++, p += 4) {
      const r = cData[p], g = cData[p + 1], b = cData[p + 2];
      if (r + g + b === 0) continue;
      if (r > 200 && g > 200 && b > 200) cover[i] = 4; // ice/snow
      else if (r > 180 && g > 150 && b < 80) cover[i] = 3; // sand
      else if (r > 150 && g < 80) cover[i] = 2; // forest/wood
      else if (b > 120 && r < 60) cover[i] = 5; // wetland
      else if (r > 80 && g > 80 && b > 80) cover[i] = 7; // rock
      else if (g > 120) cover[i] = 1; // grass/park
      else if (b > 30) cover[i] = 6; // farmland
    }

    // 3. Urban Landuse
    const uMask = makeMaskCanvas();
    if (vt.layers.landuse) {
      const layer = vt.layers.landuse;
      const scale = VEC_RES / layer.extent;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const cls = f.properties.class || '';
        if (cls === 'residential' || cls === 'neighbourhood' || cls === 'suburb') {
          uMask.ctx.fillStyle = '#ff0000';
          drawPolygon(uMask.ctx, f.loadGeometry(), scale);
        } else if (cls === 'commercial' || cls === 'industrial' || cls === 'retail' || cls === 'railway') {
          uMask.ctx.fillStyle = '#00ff00';
          drawPolygon(uMask.ctx, f.loadGeometry(), scale);
        }
      }
      const uData = uMask.ctx.getImageData(0, 0, VEC_RES, VEC_RES).data;
      for (let i = 0, p = 0; i < total; i++, p += 4) {
        if (uData[p + 1] > 80) urban[i] = 2;
        else if (uData[p] > 80) urban[i] = 1;
      }
    }

    // 4. Roads (transportation)
    if (vt.layers.transportation && maxZ >= 6) {
      const rMask = makeMaskCanvas();
      const layer = vt.layers.transportation;
      const scale = VEC_RES / layer.extent;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const cls = f.properties.class || '';
        if (f.properties.brunnel === 'tunnel') continue;
        let code = 0, lw = 1;
        if (cls === 'motorway' || cls === 'trunk') { code = '#0000ff'; lw = maxZ >= 12 ? 2.4 : 1.3; }
        else if (cls === 'primary' || cls === 'secondary') { code = '#00ff00'; lw = maxZ >= 12 ? 1.8 : 1.0; }
        else if (maxZ >= 11 && (cls === 'tertiary' || cls === 'minor' || cls === 'service')) { code = '#ff0000'; lw = 1.0; }
        if (!code) continue;
        rMask.ctx.strokeStyle = code;
        rMask.ctx.lineWidth = lw;
        drawLine(rMask.ctx, f.loadGeometry(), scale);
      }
      const rData = rMask.ctx.getImageData(0, 0, VEC_RES, VEC_RES).data;
      for (let i = 0, p = 0; i < total; i++, p += 4) {
        if (rData[p + 2] > 90) road[i] = 3;
        else if (rData[p + 1] > 90) road[i] = 2;
        else if (rData[p] > 90) road[i] = 1;
      }
    }

    // 5. Real Building Footprints (z >= 13) with render_height!
    if (vt.layers.building && maxZ >= 13) {
      const bMask = makeMaskCanvas();
      bMask.ctx.imageSmoothingEnabled = false;
      const layer = vt.layers.building;
      const scale = VEC_RES / layer.extent;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.properties.hide_3d) continue;
        const hRaw = Number(f.properties.render_height ?? f.properties.height ?? 8);
        const hByte = clamp(Math.round(isFinite(hRaw) && hRaw > 0 ? hRaw : 8), 5, 250);
        bMask.ctx.fillStyle = `rgb(${hByte},0,0)`;
        drawPolygon(bMask.ctx, f.loadGeometry(), scale);
      }
      const bData = bMask.ctx.getImageData(0, 0, VEC_RES, VEC_RES).data;
      for (let i = 0, p = 0; i < total; i++, p += 4) {
        if (bData[p] >= 4) building[i] = bData[p];
      }
    }

    // 6. Place labels (countries, states, cities, towns, villages, peaks)
    if (vt.layers.place) {
      const layer = vt.layers.place;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const p = f.properties;
        const name = p['name:en'] || p.name_en || p['name:latin'] || p.name;
        if (!name) continue;
        const cls = p.class || '';
        if (!['country', 'state', 'city', 'town', 'village', 'suburb'].includes(cls)) continue;
        const geom = f.loadGeometry();
        const pt = geom?.[0]?.[0];
        if (!pt) continue;
        places.push({
          name: String(name),
          kind: cls,
          rank: Number(p.rank ?? 10),
          nx: pt.x / layer.extent,
          ny: pt.y / layer.extent,
        });
      }
    }
    if (vt.layers.mountain_peak) {
      const layer = vt.layers.mountain_peak;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        const p = f.properties;
        const name = p['name:en'] || p.name_en || p['name:latin'] || p.name;
        if (!name) continue;
        const geom = f.loadGeometry();
        const pt = geom?.[0]?.[0];
        if (!pt) continue;
        places.push({
          name: String(name),
          kind: 'peak',
          rank: Number(p.rank ?? 10),
          nx: pt.x / layer.extent,
          ny: pt.y / layer.extent,
        });
      }
    }

    return { water, cover, urban, road, building, places, z: maxZ };
  });
}

// Unified Earth Cell -> Minecraft Biome & Block Classification
export function classifyEarthCell({
  elevM,
  slope,
  lat,
  lon,
  waterMask,
  coverMask,
  urbanMask,
  roadMask,
  bldgHeight,
  imgR,
  imgG,
  imgB,
  hasImg,
  zoom,
  gridSeedX = 0,
  gridSeedY = 0,
}) {
  const absLat = Math.abs(lat);
  const h = hash2D(gridSeedX, gridSeedY, 919);

  // Satellite RGB derived features (fallback for sparse OSM landcover)
  let lum = 100, greenness = 0, blueness = 0, warmth = 0, redness = 0;
  if (hasImg) {
    lum = imgR * 0.299 + imgG * 0.587 + imgB * 0.114;
    greenness = imgG - Math.max(imgR * 0.94, imgB * 1.05);
    blueness = imgB - Math.max(imgR * 1.08, imgG * 1.02);
    warmth = (imgR + imgG * 0.72) * 0.5 - imgB * 1.15;
    redness = imgR - imgG;
  }

  // 1. Water classification (vector tile is authoritative, DEM+blue imagery as fallback)
  const isImageryWater = hasImg && blueness > 16 && imgB > 50 && elevM <= 4;
  if (waterMask === 3 || (waterMask === 0 && elevM <= -0.5 && isImageryWater)) {
    const deep = elevM < -28 || (hasImg && lum < 48);
    return {
      biome: deep ? BIOME.DEEP_OCEAN : BIOME.OCEAN,
      block: deep ? BLOCK.DEEP_WATER : BLOCK.WATER,
      isWater: true,
      isRiver: false,
      elevM,
    };
  }
  if (waterMask === 2) {
    const isSwampWater = coverMask === 5;
    return {
      biome: isSwampWater ? BIOME.SWAMP : BIOME.RIVER,
      block: isSwampWater ? BLOCK.SWAMP_WATER : BLOCK.WATER,
      isWater: true,
      isRiver: true,
      elevM,
    };
  }
  if (waterMask === 1 && bldgHeight === 0) {
    return {
      biome: BIOME.RIVER,
      block: BLOCK.WATER,
      isWater: true,
      isRiver: true,
      elevM,
    };
  }

  // 2. Latitude-aware snowline (matches Himalayas ~3900m, Alps ~2450m, Poles ~150m!)
  const snowLine =
    absLat > 66 ? 120 :
    absLat > 55 ? 1050 :
    absLat > 42 ? 2250 :
    absLat > 32 ? 3150 :
    absLat > 22 ? 3950 :
    4750;
  const rockLine = snowLine - 1150;

  // 3. Explicit buildings / Urban / Roads
  if (bldgHeight > 0) {
    return {
      biome: BIOME.URBAN,
      block: bldgHeight > 28 ? BLOCK.QUARTZ : bldgHeight > 14 ? BLOCK.CONCRETE_LIGHT : BLOCK.TERRACOTTA_ROOF,
      isWater: false,
      isBuilding: true,
      bldgHeight,
      elevM,
    };
  }
  if (roadMask > 0 && coverMask !== 4) {
    return {
      biome: BIOME.URBAN,
      block: roadMask >= 2 ? BLOCK.ROAD_STONE : BLOCK.DIRT_PATH,
      isWater: false,
      isRoad: true,
      roadClass: roadMask,
      elevM,
    };
  }

  // 4. Snow / Glaciers / High Snowy Peaks
  const imgLooksSnow = hasImg && lum > 192 && Math.abs(imgR - imgB) < 28 && (elevM > snowLine - 650 || absLat > 58);
  if (coverMask === 4 || elevM >= snowLine + (h - 0.5) * 320 || imgLooksSnow) {
    return {
      biome: absLat > 60 && elevM < 1200 ? BIOME.TUNDRA : BIOME.SNOWY_PEAK,
      block: BLOCK.SNOW,
      isWater: false,
      isSnow: true,
      elevM,
    };
  }

  // 5. High Rocky Mountains / Steep Cliffs
  const steepRock = slope > (zoom >= 11 ? 18 : zoom >= 8 ? 55 : 180) && elevM > 320;
  const highRock =
    coverMask === 7 ||
    elevM > rockLine + (h - 0.5) * 420 ||
    (elevM > 1400 && hasImg && greenness < -4 && lum > 65 && lum < 165);
  if (highRock || (steepRock && coverMask !== 2 && !(hasImg && greenness > 14 && lum < 92))) {
    const snowDust = elevM > snowLine - 480 && h > 0.52;
    return {
      biome: snowDust ? BIOME.SNOWY_PEAK : BIOME.MOUNTAIN,
      block: snowDust ? BLOCK.SNOW : (h > 0.68 ? BLOCK.ANDESITE : h > 0.34 ? BLOCK.STONE : BLOCK.COBBLESTONE),
      isWater: false,
      isMountain: true,
      elevM,
    };
  }

  // 6. Urban Settlements (when zoomed out or where individual building footprints aren't loaded)
  if (urbanMask > 0) {
    return {
      biome: BIOME.URBAN,
      block: urbanMask === 2 ? BLOCK.CONCRETE_LIGHT : BLOCK.COBBLESTONE,
      isWater: false,
      isUrban: true,
      urbanClass: urbanMask,
      elevM,
    };
  }

  // 7. Explicit OSM Swamp / Wetland
  if (coverMask === 5) {
    return {
      biome: BIOME.SWAMP,
      block: BLOCK.GRASS_SWAMP,
      isWater: false,
      treeChance: 0.28,
      treeType: 'oak',
      elevM,
    };
  }

  // 8. Explicit OSM Forest / Wood OR Dark-Green Lush Satellite Imagery
  const imgIsDenseForest = hasImg && imgG > imgR * 1.03 && imgG > imgB * 1.12 && lum < 94;
  const imgIsWood = hasImg && greenness > 2 && imgG > imgB * 1.10 && lum < 108;
  if (coverMask === 2 || imgIsDenseForest || imgIsWood) {
    if (absLat < 21.5 && elevM < 1200 && (lum < 84 || coverMask === 2 && imgG > imgB * 1.25)) {
      return {
        biome: BIOME.JUNGLE,
        block: BLOCK.GRASS_JUNGLE,
        isWater: false,
        treeChance: 0.68,
        treeType: 'jungle',
        elevM,
      };
    }
    if (absLat > 49 || elevM > 1950) {
      return {
        biome: BIOME.TAIGA,
        block: BLOCK.GRASS_TAIGA,
        isWater: false,
        treeChance: 0.56,
        treeType: 'spruce',
        elevM,
      };
    }
    const dense = coverMask === 2 || imgIsDenseForest;
    return {
      biome: dense ? BIOME.DENSE_FOREST : BIOME.FOREST,
      block: dense ? BLOCK.GRASS_JUNGLE : BLOCK.GRASS,
      isWater: false,
      treeChance: dense ? 0.54 : 0.34,
      treeType: 'oak',
      elevM,
    };
  }

  // 9. Desert / Sand / Red-Rock Badlands (Thar, Sahara, Arabia, Grand Canyon!)
  const imgIsRedRock =
    hasImg &&
    redness > 36 &&
    imgR > 125 &&
    imgG < imgR * 0.76 &&
    imgB < imgG * 0.74 &&
    greenness < -14 &&
    elevM > 520;
  const imgIsDesert =
    hasImg &&
    warmth > 24 &&
    imgR > 142 &&
    imgG > 118 &&
    imgR >= imgG * 0.99 &&
    greenness < -8 &&
    !(absLat >= 14 && absLat <= 24 && lon >= 72 && lon <= 82 && lum < 142); // Keep Deccan plateau grassy/savanna!
  if (imgIsRedRock && absLat > 18) {
    return {
      biome: BIOME.BADLANDS,
      block: h > 0.5 ? BLOCK.TERRACOTTA : BLOCK.RED_SAND,
      isWater: false,
      treeChance: 0.0,
      elevM,
    };
  }
  if (coverMask === 3 || imgIsDesert) {
    return {
      biome: BIOME.DESERT,
      block: h > 0.85 ? BLOCK.SANDSTONE : BLOCK.SAND,
      isWater: false,
      cactusChance: 0.03,
      elevM,
    };
  }

  // 10. Farmland / Plains / Savanna
  if (coverMask === 6) {
    return {
      biome: BIOME.FARMLAND,
      block: h > 0.62 ? BLOCK.FARMLAND : BLOCK.GRASS,
      isWater: false,
      treeChance: 0.06,
      treeType: 'oak',
      elevM,
    };
  }

  if (coverMask === 1 || (hasImg && greenness >= -2 && imgG > imgB * 1.04)) {
    // Savanna / warm dry grass vs lush plains grass
    if (absLat < 30 && hasImg && imgR > imgG * 0.92 && lum > 88) {
      return {
        biome: BIOME.SAVANNA,
        block: BLOCK.GRASS_SAVANNA,
        isWater: false,
        treeChance: 0.09,
        treeType: 'acacia',
        elevM,
      };
    }
    return {
      biome: BIOME.PLAINS,
      block: BLOCK.GRASS,
      isWater: false,
      treeChance: 0.07,
      treeType: 'oak',
      elevM,
    };
  }

  // 11. Subtle imagery fallback for dry plateaus (Deccan / Maharashtra / Sinnar) & tundra
  if (absLat > 60) {
    return {
      biome: BIOME.TUNDRA,
      block: h > 0.45 ? BLOCK.SNOW_GRASS : BLOCK.GRASS_TAIGA,
      isWater: false,
      treeChance: 0.08,
      treeType: 'spruce',
      elevM,
    };
  }
  if (hasImg && imgR > imgG * 1.06 && lum > 105 && absLat < 38) {
    return {
      biome: BIOME.SAVANNA,
      block: BLOCK.GRASS_SAVANNA,
      isWater: false,
      treeChance: 0.14,
      treeType: 'acacia',
      elevM,
    };
  }

  return {
    biome: BIOME.PLAINS,
    block: BLOCK.GRASS,
    isWater: false,
    treeChance: 0.12,
    treeType: 'oak',
    elevM,
  };
}

// Helper: sample a tile-space float coordinate (global pixel coord at tileZoom)
export function createGridSampler(demTiles, vecTiles, imgTiles, z) {
  const n = 1 << z;

  const sampleDem = (tx, ty, lx, ly) => {
    const wx = ((tx % n) + n) % n;
    const t = demTiles.get(`${wx},${ty}`);
    if (!t) return 0;
    const px = clamp(Math.floor(lx * TILE_PX), 0, TILE_PX - 1);
    const py = clamp(Math.floor(ly * TILE_PX), 0, TILE_PX - 1);
    return t[py * TILE_PX + px];
  };

  const sampleVec = (tx, ty, lx, ly) => {
    const wx = ((tx % n) + n) % n;
    const t = vecTiles.get(`${wx},${ty}`);
    if (!t) return null;
    const px = clamp(Math.floor(lx * VEC_RES), 0, VEC_RES - 1);
    const py = clamp(Math.floor(ly * VEC_RES), 0, VEC_RES - 1);
    const idx = py * VEC_RES + px;
    return {
      water: t.water[idx],
      cover: t.cover[idx],
      urban: t.urban[idx],
      road: t.road[idx],
      building: t.building[idx],
    };
  };

  const sampleImg = (tx, ty, lx, ly) => {
    const wx = ((tx % n) + n) % n;
    const t = imgTiles.get(`${wx},${ty}`);
    if (!t) return null;
    const px = clamp(Math.floor(lx * IMG_RES), 0, IMG_RES - 1);
    const py = clamp(Math.floor(ly * IMG_RES), 0, IMG_RES - 1);
    const p = (py * IMG_RES + px) * 4;
    return [t[p], t[p + 1], t[p + 2]];
  };

  return {
    sampleAtLatLon(lat, lon) {
      const worldX = lonToWorldX(lon, z) / TILE_PX;
      const worldY = latToWorldY(lat, z) / TILE_PX;
      const tx = Math.floor(worldX);
      const ty = Math.floor(worldY);
      const lx = worldX - tx;
      const ly = worldY - ty;
      const elevM = sampleDem(tx, ty, lx, ly);
      const vec = sampleVec(tx, ty, lx, ly);
      const img = sampleImg(tx, ty, lx, ly);
      return { elevM, vec, img };
    },
  };
}
