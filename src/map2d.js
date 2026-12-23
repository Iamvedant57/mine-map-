// True Pixelated Minecraft 2D Cartographic Slippy-Tile Map Renderer
// NOT a vector map recolor — converts real Earth DEM + OSM Vector + Imagery into
// crisp discrete Minecraft block pixels, tree clusters, buildings, rivers & slope shading!

import {
  BIOME,
  BIOME_COLORS_VIVID,
  BIOME_COLORS_PAPER,
  BIOME_NAMES,
  KNOWN_LANDMARKS,
} from './config.js';
import {
  TILE_PX,
  clamp,
  clampLat,
  wrapLon,
  lonToWorldX,
  latToWorldY,
  worldXToLon,
  worldYToLat,
  tileXToLon,
  tileYToLat,
  hash2D,
} from './geo.js';
import {
  getDemTile,
  getVecTile,
  getImgTile,
  classifyEarthCell,
  VEC_RES,
} from './data.js';

const IMG_RES = 128;

export class MinecraftMap2D {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.style = opts.style || 'biome'; // 'biome' (Dynmap/World) | 'paper' (Mojang filled map)
    this.blockRes = opts.blockRes || 64; // 64 = chunky authentic blocks, 128 = finer blocks
    this.showLabels = true;
    this.center = { lat: opts.lat ?? 19.38, lon: opts.lon ?? 73.55 };
    this.zoom = opts.zoom ?? 8;
    this.minZoom = 2;
    this.maxZoom = 15;

    this.onHover = opts.onHover || (() => {});
    this.onViewChange = opts.onViewChange || (() => {});
    this.onSelectPoint = opts.onSelectPoint || (() => {});

    this.tileCache = new Map(); // key -> { canvas, biomes, elevs, places, ready }
    this.inFlight = new Set();
    this.maxCache = 180;
    this.selectedPin = null;

    this.dragging = false;
    this.dragMoved = false;
    this.lastPtr = null;
    this.pointers = new Map();
    this.pinchDist = null;
    this.rafId = null;
    this.dirty = true;
    this.active = false;

    this._bindEvents();
    this.resize();
  }

  setActive(active) {
    this.active = active;
    if (active) {
      this.resize();
      this.dirty = true;
      this._scheduleDraw();
    }
  }

  setStyle(style) {
    if (this.style === style) return;
    this.style = style;
    this.tileCache.clear();
    this.inFlight.clear();
    this.dirty = true;
    this._scheduleDraw();
  }

  setBlockRes(res) {
    if (this.blockRes === res) return;
    this.blockRes = res;
    this.tileCache.clear();
    this.inFlight.clear();
    this.dirty = true;
    this._scheduleDraw();
  }

  setLabels(show) {
    this.showLabels = show;
    this.dirty = true;
    this._scheduleDraw();
  }

  setView(lat, lon, zoom) {
    this.center.lat = clampLat(lat);
    this.center.lon = wrapLon(lon);
    if (zoom !== undefined) this.zoom = clamp(zoom, this.minZoom, this.maxZoom);
    this.dirty = true;
    this._scheduleDraw();
    this.onViewChange({ lat: this.center.lat, lon: this.center.lon, zoom: this.zoom });
  }

  zoomBy(delta) {
    this.setView(this.center.lat, this.center.lon, Math.round(this.zoom + delta));
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = parent.clientWidth || window.innerWidth;
    const h = parent.clientHeight || window.innerHeight;
    this.width = w;
    this.height = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
    this.dirty = true;
    this._scheduleDraw();
  }

  _bindEvents() {
    const c = this.canvas;

    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) {
        this.dragging = true;
        this.dragMoved = false;
        this.lastPtr = { x: e.clientX, y: e.clientY };
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        this.pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
    });

    c.addEventListener('pointermove', (e) => {
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.pinchDist && dist > 10) {
          const factor = Math.log2(dist / this.pinchDist);
          this.zoom = clamp(this.zoom + factor, this.minZoom, this.maxZoom);
          this.dirty = true;
          this._scheduleDraw();
        }
        this.pinchDist = dist;
        return;
      }

      if (this.dragging && this.lastPtr) {
        const dx = e.clientX - this.lastPtr.x;
        const dy = e.clientY - this.lastPtr.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;
        this.lastPtr = { x: e.clientX, y: e.clientY };

        const wx = lonToWorldX(this.center.lon, this.zoom) - dx;
        const wy = latToWorldY(this.center.lat, this.zoom) - dy;
        this.center.lon = wrapLon(worldXToLon(wx, this.zoom));
        this.center.lat = clampLat(worldYToLat(wy, this.zoom));
        this.dirty = true;
        this._scheduleDraw();
        this.onViewChange({ lat: this.center.lat, lon: this.center.lon, zoom: this.zoom });
      } else {
        this._emitHover(sx, sy);
      }
    });

    const endPtr = (e) => {
      if (this.pointers.size === 1 && this.dragging && !this.dragMoved) {
        const rect = c.getBoundingClientRect();
        const ll = this.screenToLatLon(e.clientX - rect.left, e.clientY - rect.top);
        this.selectedPin = ll;
        this.onSelectPoint(ll);
        this.dirty = true;
        this._scheduleDraw();
      }
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinchDist = null;
      if (this.pointers.size === 0) {
        this.dragging = false;
        this.lastPtr = null;
      }
    };

    c.addEventListener('pointerup', endPtr);
    c.addEventListener('pointercancel', endPtr);

    c.addEventListener('dblclick', (e) => {
      const rect = c.getBoundingClientRect();
      const ll = this.screenToLatLon(e.clientX - rect.left, e.clientY - rect.top);
      this.setView(ll.lat, ll.lon, Math.min(this.maxZoom, Math.round(this.zoom + 1)));
    });

    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const before = this.screenToLatLon(sx, sy);
      const step = e.deltaY < 0 ? 0.5 : -0.5;
      const nextZoom = clamp(this.zoom + step, this.minZoom, this.maxZoom);
      if (nextZoom === this.zoom) return;
      this.zoom = nextZoom;
      // Keep cursor anchored on same Earth point
      const afterWx = lonToWorldX(before.lon, this.zoom);
      const afterWy = latToWorldY(before.lat, this.zoom);
      const cwx = afterWx - (sx - this.width / 2);
      const cwy = afterWy - (sy - this.height / 2);
      this.center.lon = wrapLon(worldXToLon(cwx, this.zoom));
      this.center.lat = clampLat(worldYToLat(cwy, this.zoom));
      this.dirty = true;
      this._scheduleDraw();
      this.onViewChange({ lat: this.center.lat, lon: this.center.lon, zoom: this.zoom });
    }, { passive: false });
  }

  screenToLatLon(sx, sy) {
    const cwx = lonToWorldX(this.center.lon, this.zoom);
    const cwy = latToWorldY(this.center.lat, this.zoom);
    const wx = cwx + (sx - this.width / 2);
    const wy = cwy + (sy - this.height / 2);
    return {
      lat: clampLat(worldYToLat(wy, this.zoom)),
      lon: wrapLon(worldXToLon(wx, this.zoom)),
    };
  }

  latLonToScreen(lat, lon) {
    const cwx = lonToWorldX(this.center.lon, this.zoom);
    const cwy = latToWorldY(this.center.lat, this.zoom);
    const wx = lonToWorldX(lon, this.zoom);
    const wy = latToWorldY(lat, this.zoom);
    const worldWidth = TILE_PX * Math.pow(2, this.zoom);
    let dx = wx - cwx;
    if (dx > worldWidth / 2) dx -= worldWidth;
    if (dx < -worldWidth / 2) dx += worldWidth;
    return { x: this.width / 2 + dx, y: this.height / 2 + (wy - cwy) };
  }

  _emitHover(sx, sy) {
    const ll = this.screenToLatLon(sx, sy);
    const tz = Math.min(this.maxZoom, Math.max(this.minZoom, Math.round(this.zoom)));
    const scale = Math.pow(2, tz);
    const wx = ((ll.lon + 180) / 360) * scale;
    const tx = ((Math.floor(wx) % scale) + scale) % scale;
    const rad = (clampLat(ll.lat) * Math.PI) / 180;
    const wy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
    const ty = Math.floor(wy);
    const lx = clamp(Math.floor((wx - Math.floor(wx)) * this.blockRes), 0, this.blockRes - 1);
    const ly = clamp(Math.floor((wy - ty) * this.blockRes), 0, this.blockRes - 1);
    const key = `${this.style}:${this.blockRes}:${tz}/${tx}/${ty}`;
    const tile = this.tileCache.get(key);
    let info = { lat: ll.lat, lon: ll.lon, zoom: this.zoom };
    if (tile && tile.biomes) {
      const idx = ly * this.blockRes + lx;
      const biome = tile.biomes[idx];
      const elevM = tile.elevs[idx];
      info.biome = BIOME_NAMES[biome] || 'Terrain';
      info.elevM = Math.round(elevM);
      info.mcY = Math.round(clamp(62 + elevM / 80, 35, 255));
    }
    this.onHover(info);
  }

  _scheduleDraw() {
    if (this.rafId || !this.active) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      if (this.dirty) {
        this.dirty = false;
        this.draw();
      }
    });
  }

  _requestTile(tz, tx, ty) {
    const n = 1 << tz;
    if (ty < 0 || ty >= n) return null;
    const wx = ((tx % n) + n) % n;
    const key = `${this.style}:${this.blockRes}:${tz}/${wx}/${ty}`;
    const hit = this.tileCache.get(key);
    if (hit) return hit;

    if (!this.inFlight.has(key)) {
      this.inFlight.add(key);
      this._buildTile(tz, wx, ty, key).finally(() => {
        this.inFlight.delete(key);
      });
    }
    return null;
  }

  async _buildTile(tz, tx, ty, key) {
    const [dem, vec, img] = await Promise.all([
      getDemTile(tz, tx, ty),
      getVecTile(tz, tx, ty),
      getImgTile(tz, tx, ty),
    ]);

    // Bail out if style/resolution changed mid-flight
    if (!key.startsWith(`${this.style}:${this.blockRes}:`)) return;

    const R = this.blockRes;
    const total = R * R;
    const biomes = new Uint8Array(total);
    const elevs = new Float32Array(total);
    const isWaterArr = new Uint8Array(total);
    const isRoadArr = new Uint8Array(total);
    const isBldgArr = new Uint8Array(total);
    const isUrbanArr = new Uint8Array(total);
    const bldgH = new Uint8Array(total);
    const treeMask = new Uint8Array(total); // 0=none, 1=oak, 2=spruce, 3=jungle, 4=acacia

    const westLon = tileXToLon(tx, tz);
    const eastLon = tileXToLon(tx + 1, tz);
    const northLat = tileYToLat(ty, tz);
    const southLat = tileYToLat(ty + 1, tz);

    // 1. Sample elevation & classify every block cell
    for (let by = 0; by < R; by++) {
      const ly = (by + 0.5) / R;
      const lat = northLat + (southLat - northLat) * ly;
      const dpy = Math.min(TILE_PX - 1, Math.floor(ly * TILE_PX));
      const vpy = Math.min(VEC_RES - 1, Math.floor(ly * VEC_RES));
      const ipy = Math.min(IMG_RES - 1, Math.floor(ly * IMG_RES));

      for (let bx = 0; bx < R; bx++) {
        const lx = (bx + 0.5) / R;
        const lon = westLon + (eastLon - westLon) * lx;
        const dpx = Math.min(TILE_PX - 1, Math.floor(lx * TILE_PX));
        const vpx = Math.min(VEC_RES - 1, Math.floor(lx * VEC_RES));
        const ipx = Math.min(IMG_RES - 1, Math.floor(lx * IMG_RES));
        const idx = by * R + bx;

        const elevM = dem ? dem[dpy * TILE_PX + dpx] : 0;
        const northElev = dem && dpy > 1 ? dem[(dpy - 2) * TILE_PX + dpx] : elevM;
        const westElev = dem && dpx > 1 ? dem[dpy * TILE_PX + (dpx - 2)] : elevM;
        const slope = Math.hypot(elevM - northElev, elevM - westElev);
        elevs[idx] = elevM;

        const vIdx = vpy * VEC_RES + vpx;
        const waterMask = vec ? vec.water[vIdx] : 0;
        const coverMask = vec ? vec.cover[vIdx] : 0;
        const urbanMask = vec ? vec.urban[vIdx] : 0;
        const roadMask = vec ? vec.road[vIdx] : 0;
        const bHeight = vec ? vec.building[vIdx] : 0;

        let imgR = 0, imgG = 0, imgB = 0, hasImg = false;
        if (img) {
          const p = (ipy * IMG_RES + ipx) * 4;
          imgR = img[p];
          imgG = img[p + 1];
          imgB = img[p + 2];
          hasImg = true;
        }

        const cls = classifyEarthCell({
          elevM,
          slope,
          lat,
          lon,
          waterMask,
          coverMask,
          urbanMask,
          roadMask,
          bldgHeight: bHeight,
          imgR,
          imgG,
          imgB,
          hasImg,
          zoom: tz,
          gridSeedX: tx * R + bx,
          gridSeedY: ty * R + by,
        });

        biomes[idx] = cls.biome;
        if (cls.isWater) isWaterArr[idx] = 1;
        if (cls.isRoad) isRoadArr[idx] = cls.roadClass || 1;
        if (cls.isBuilding) { isBldgArr[idx] = 1; bldgH[idx] = cls.bldgHeight || 10; }
        if (cls.isUrban) isUrbanArr[idx] = cls.urbanClass || 1;

        if (!cls.isWater && !cls.isRoad && !cls.isBuilding && cls.treeChance) {
          const th = hash2D(tx * R + bx, ty * R + by, 4049);
          if (th < cls.treeChance) {
            treeMask[idx] =
              cls.treeType === 'spruce' ? 2 :
              cls.treeType === 'jungle' ? 3 :
              cls.treeType === 'acacia' ? 4 : 1;
          }
        }
      }
    }

    // 2. Render discrete Minecraft block pixels to offscreen tile canvas
    const tc = document.createElement('canvas');
    tc.width = R;
    tc.height = R;
    const tctx = tc.getContext('2d');
    const out = tctx.createImageData(R, R);
    const data = out.data;

    const palette = this.style === 'paper' ? BIOME_COLORS_PAPER : BIOME_COLORS_VIVID;
    const isPaper = this.style === 'paper';

    // Quantize height step for authentic Minecraft slope shading
    const stepM = tz >= 13 ? 4 : tz >= 10 ? 18 : tz >= 7 ? 55 : 160;

    for (let by = 0; by < R; by++) {
      for (let bx = 0; bx < R; bx++) {
        const idx = by * R + bx;
        const b = biomes[idx];
        const base = palette[b] || [116, 179, 64];
        let r = base[0], g = base[1], bl = base[2];

        const h = hash2D(tx * R + bx, ty * R + by, 777);
        const hNorth = by > 0 ? Math.floor(elevs[idx - R] / stepM) : Math.floor(elevs[idx] / stepM);
        const hHere = Math.floor(elevs[idx] / stepM);
        const hWest = bx > 0 ? Math.floor(elevs[idx - 1] / stepM) : hHere;

        // Shoreline detection: land adjacent to water gets crisp sandy beach or shoreline foam!
        const adjWater =
          (bx > 0 && isWaterArr[idx - 1]) ||
          (bx < R - 1 && isWaterArr[idx + 1]) ||
          (by > 0 && isWaterArr[idx - R]) ||
          (by < R - 1 && isWaterArr[idx + R]);
        const adjLand =
          (bx > 0 && !isWaterArr[idx - 1]) ||
          (bx < R - 1 && !isWaterArr[idx + 1]) ||
          (by > 0 && !isWaterArr[idx - R]) ||
          (by < R - 1 && !isWaterArr[idx + R]);

        if (isWaterArr[idx]) {
          // Mojang checkerboard water depth dithering / bright shoreline foam
          if (adjLand) {
            r = Math.min(255, r + (isPaper ? 18 : 34));
            g = Math.min(255, g + (isPaper ? 24 : 42));
            bl = Math.min(255, bl + (isPaper ? 16 : 20));
          } else if ((bx + by) % 2 === 0 && h > 0.62) {
            r = Math.max(0, r - 10);
            g = Math.max(0, g - 12);
            bl = Math.max(0, bl - 8);
          }
          // Authentic subtle wave shimmer pixels
          if (h > 0.94 && !isPaper) {
            r += 24; g += 28; bl += 16;
          }
        } else {
          // Sandy beach border on coastal low land
          if (adjWater && elevs[idx] < 24 && !isBldgArr[idx] && !isRoadArr[idx] && b !== BIOME.SNOWY_PEAK && b !== BIOME.MOUNTAIN) {
            r = isPaper ? 222 : 234;
            g = isPaper ? 206 : 216;
            bl = isPaper ? 138 : 134;
          }

          // Authentic subtle per-block noise dithering
          const jitter = (h - 0.5) * (isPaper ? 14 : 18);
          r += jitter;
          g += jitter;
          bl += jitter;

          // Roads (pixelated cobble / dirt path)
          if (isRoadArr[idx]) {
            if (isRoadArr[idx] >= 2) {
              r = isPaper ? 164 : 156;
              g = isPaper ? 156 : 156;
              bl = isPaper ? 134 : 160;
            } else {
              r = 188; g = 160; bl = 104;
            }
          }

          // Urban clusters (tiny pixelated Minecraft village/city roofs!)
          if (isUrbanArr[idx] && !isRoadArr[idx]) {
            const cellHash = hash2D((tx * R + bx) >> 0, (ty * R + by) >> 0, 5551);
            if (cellHash > 0.56) {
              // Roof block: terracotta / oak / quartz / stone
              if (cellHash > 0.86) { r = 224; g = 218; bl = 204; }
              else if (cellHash > 0.72) { r = 184; g = 92; bl = 62; }
              else { r = 156; g = 122; bl = 78; }
            } else {
              // Paved courtyard / cobblestone street
              r = 138; g = 138; bl = 134;
            }
          }

          // Real exact building footprints (at z >= 13)
          if (isBldgArr[idx]) {
            const bh = bldgH[idx];
            if (bh > 28) { r = 230; g = 228; bl = 220; } // Quartz skyscraper
            else if (bh > 15) { r = 186; g = 184; bl = 178; } // Concrete tower
            else {
              // Mix terracotta & oak roofs just like a Minecraft village!
              if (hash2D((tx * R + bx) >> 1, (ty * R + by) >> 1, 2029) > 0.45) {
                r = 192; g = 88; bl = 60;
              } else {
                r = 174; g = 132; bl = 76;
              }
            }
          }

          // Mojang REAL 3-step north-south slope shading!
          // (Higher than north = bright, level = medium, lower = dark)
          const dh = hHere - hNorth;
          const dw = hHere - hWest;
          let shade = 0.88;
          if (dh > 0) shade = 1.03;
          else if (dh < 0) shade = isPaper ? 0.68 : 0.72;
          else if (dw > 0) shade = 0.94;
          else if (dw < 0) shade = 0.82;

          // Subtle shadow on south-east side of real buildings
          if (!isBldgArr[idx] && ((by > 0 && isBldgArr[idx - R]) || (bx > 0 && isBldgArr[idx - 1]))) {
            shade *= 0.66;
          }

          // Paper map gets crisp contour line on steep jumps
          if (isPaper && Math.abs(dh) >= 2) {
            shade *= 0.86;
          }

          r *= shade;
          g *= shade;
          bl *= shade;
        }

        const p = idx * 4;
        data[p] = clamp(r, 0, 255);
        data[p + 1] = clamp(g, 0, 255);
        data[p + 2] = clamp(bl, 0, 255);
        data[p + 3] = 255;
      }
    }

    tctx.putImageData(out, 0, 0);

    // 3. Stamp crisp dark-green pixelated tree clusters on top of forests/jungles/taigas!
    // (This creates the iconic blocky Minecraft canopy look seen in world maps!)
    for (let by = 1; by < R - 1; by++) {
      for (let bx = 1; bx < R - 1; bx++) {
        const idx = by * R + bx;
        const t = treeMask[idx];
        if (!t) continue;
        // Skip crowded neighbors so canopies look like distinct pixelated dots
        if (tz < 12 && (bx + by) % 2 === 0 && hash2D(tx * R + bx, ty * R + by, 1231) < 0.55) continue;

        let canopy, hi, sh;
        if (t === 2) { canopy = '#244f30'; hi = '#386e46'; sh = '#14301b'; } // Spruce
        else if (t === 3) { canopy = '#1e7019'; hi = '#369c2c'; sh = '#10420d'; } // Jungle
        else if (t === 4) { canopy = '#5d7a26'; hi = '#7b9c36'; sh = '#3a4f16'; } // Acacia
        else { canopy = '#24661f'; hi = '#3c8f30'; sh = '#143d11'; } // Oak

        // Shadow pixel SE
        tctx.fillStyle = sh;
        tctx.fillRect(bx + 1, by + 1, 1, 1);
        // Canopy body
        tctx.fillStyle = canopy;
        tctx.fillRect(bx, by, 1, 1);
        if (tz >= 9 && (t === 3 || t === 1) && hash2D(tx * R + bx, ty * R + by, 882) > 0.58) {
          tctx.fillRect(bx + 1, by, 1, 1);
          tctx.fillRect(bx, by + 1, 1, 1);
        }
        // Highlight pixel NW
        if (hash2D(tx * R + bx, ty * R + by, 991) > 0.4) {
          tctx.fillStyle = hi;
          tctx.fillRect(bx, by, 1, 1);
        }
      }
    }

    // Collect world-positioned place labels from vector tile
    const places = [];
    if (vec?.places) {
      for (const pl of vec.places) {
        const pLon = westLon + (eastLon - westLon) * pl.nx;
        const pLat = northLat + (southLat - northLat) * pl.ny;
        places.push({ name: pl.name, kind: pl.kind, rank: pl.rank, lat: pLat, lon: pLon });
      }
    }

    // Cache LRU eviction
    if (this.tileCache.size >= this.maxCache) {
      const oldest = this.tileCache.keys().next().value;
      this.tileCache.delete(oldest);
    }
    this.tileCache.set(key, { canvas: tc, biomes, elevs, places });

    if (this.active) {
      this.dirty = true;
      this._scheduleDraw();
    }
  }

  draw() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.imageSmoothingEnabled = false;

    // Deep Minecraft ocean/paper backdrop
    ctx.fillStyle = this.style === 'paper' ? '#364f9e' : '#1e3c9c';
    ctx.fillRect(0, 0, w, h);

    const tz = Math.min(this.maxZoom, Math.max(this.minZoom, Math.round(this.zoom)));
    const tileScale = Math.pow(2, this.zoom - tz);
    const drawSize = TILE_PX * tileScale;
    const numTiles = 1 << tz;

    const cwx = lonToWorldX(this.center.lon, tz);
    const cwy = latToWorldY(this.center.lat, tz);
    const halfW = w / (2 * tileScale);
    const halfH = h / (2 * tileScale);

    const minTX = Math.floor((cwx - halfW) / TILE_PX);
    const maxTX = Math.floor((cwx + halfW) / TILE_PX);
    const minTY = Math.max(0, Math.floor((cwy - halfH) / TILE_PX));
    const maxTY = Math.min(numTiles - 1, Math.floor((cwy + halfH) / TILE_PX));

    const visiblePlaces = [];

    for (let ty = minTY; ty <= maxTY; ty++) {
      for (let tx = minTX; tx <= maxTX; tx++) {
        const sx = Math.floor(w / 2 + (tx * TILE_PX - cwx) * tileScale);
        const sy = Math.floor(h / 2 + (ty * TILE_PX - cwy) * tileScale);
        const sw = Math.ceil(drawSize) + 1;
        const sh = Math.ceil(drawSize) + 1;

        const tile = this._requestTile(tz, tx, ty);
        if (tile) {
          ctx.drawImage(tile.canvas, sx, sy, sw, sh);
          if (tile.places?.length) visiblePlaces.push(...tile.places);
        } else {
          // Subtle checkerboard loading block tile
          ctx.fillStyle = this.style === 'paper' ? '#4058ad' : '#2548ad';
          ctx.fillRect(sx, sy, sw, sh);
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.fillRect(sx, sy, sw / 2, sh / 2);
          ctx.fillRect(sx + sw / 2, sy + sh / 2, sw / 2, sh / 2);
        }
      }
    }

    // Subtle Minecraft chunk grid lines for paper map feel
    if (this.style === 'paper') {
      ctx.strokeStyle = 'rgba(42, 34, 22, 0.14)';
      ctx.lineWidth = 1;
      for (let ty = minTY; ty <= maxTY; ty++) {
        const sy = Math.floor(h / 2 + (ty * TILE_PX - cwy) * tileScale);
        ctx.beginPath();
        ctx.moveTo(0, sy + 0.5);
        ctx.lineTo(w, sy + 0.5);
        ctx.stroke();
      }
      for (let tx = minTX; tx <= maxTX; tx++) {
        const sx = Math.floor(w / 2 + (tx * TILE_PX - cwx) * tileScale);
        ctx.beginPath();
        ctx.moveTo(sx + 0.5, 0);
        ctx.lineTo(sx + 0.5, h);
        ctx.stroke();
      }
    }

    // Subtle vintage parchment border + warm paper tint in PAPER mode (just like holding a Minecraft map!)
    if (this.style === 'paper') {
      ctx.fillStyle = 'rgba(214, 190, 128, 0.14)';
      ctx.fillRect(0, 0, w, h);

      const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.72);
      grad.addColorStop(0, 'rgba(218, 198, 152, 0)');
      grad.addColorStop(1, 'rgba(92, 64, 28, 0.56)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Authentic inner framed map edge
      ctx.strokeStyle = 'rgba(136, 98, 52, 0.55)';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, w - 6, h - 6);
    }

    // Pixelated place labels (from live OpenFreeMap + curated Indian/global landmarks)
    if (this.showLabels) {
      this._drawLabels(ctx, w, h, visiblePlaces);
    }

    // Selected pin marker (Minecraft white map pointer!)
    if (this.selectedPin) {
      const pt = this.latLonToScreen(this.selectedPin.lat, this.selectedPin.lon);
      if (pt.x >= -20 && pt.x <= w + 20 && pt.y >= -20 && pt.y <= h + 20) {
        this._drawMinecraftMarker(ctx, pt.x, pt.y);
      }
    }
  }

  _drawLabels(ctx, w, h, tilePlaces) {
    const candidates = [];

    // Curated landmarks first (highest priority so Sinnar, Mumbai, Maharashtra, India always stand out!)
    for (const lm of KNOWN_LANDMARKS) {
      if (this.zoom >= lm.minZoom && this.zoom <= lm.maxZoom) {
        candidates.push({
          name: lm.name,
          kind: lm.kind,
          priority: 1000 - (lm.kind === 'country' ? 0 : lm.kind === 'city' ? 5 : lm.kind === 'town' ? 8 : 10),
          lat: lm.lat,
          lon: lm.lon,
        });
      }
    }

    // Live OSM places from vector tiles
    const seen = new Set(candidates.map((c) => c.name.toUpperCase()));
    for (const pl of tilePlaces) {
      const up = pl.name.toUpperCase();
      if (seen.has(up)) continue;
      if (pl.kind === 'village' && this.zoom < 11) continue;
      if (pl.kind === 'suburb' && this.zoom < 12) continue;
      if (pl.kind === 'town' && this.zoom < 8) continue;
      if (pl.kind === 'peak' && this.zoom < 9) continue;
      seen.add(up);
      const prio =
        pl.kind === 'country' ? 800 :
        pl.kind === 'state' ? 600 :
        pl.kind === 'city' ? 500 - pl.rank * 10 :
        pl.kind === 'peak' ? 420 :
        pl.kind === 'town' ? 350 - pl.rank * 8 :
        200 - pl.rank * 5;
      candidates.push({
        name: pl.name.length > 20 ? pl.name.slice(0, 19) + '…' : pl.name,
        kind: pl.kind,
        priority: prio,
        lat: pl.lat,
        lon: pl.lon,
      });
    }

    candidates.sort((a, b) => b.priority - a.priority);

    const boxes = [];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const c of candidates) {
      const pt = this.latLonToScreen(c.lat, c.lon);
      if (pt.x < 40 || pt.x > w - 40 || pt.y < 60 || pt.y > h - 60) continue;

      const size =
        c.kind === 'country' ? 14 :
        c.kind === 'state' || c.kind === 'water' || c.kind === 'desert' ? 11 :
        c.kind === 'city' || c.kind === 'capital' ? 11 :
        c.kind === 'peak' ? 10 : 9;

      ctx.font = `700 ${size}px "Silkscreen", "VT323", monospace`;
      const tw = ctx.measureText(c.name).width;
      const box = { x1: pt.x - tw / 2 - 8, y1: pt.y - size - 6, x2: pt.x + tw / 2 + 8, y2: pt.y + size + 4 };
      if (boxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2))) {
        continue;
      }
      boxes.push(box);

      // Tiny Minecraft map dot for cities/towns/peaks
      if (['city', 'capital', 'town', 'peak'].includes(c.kind)) {
        const dotColor = c.kind === 'peak' ? '#f5f8fc' : c.kind === 'capital' ? '#ffdd55' : '#ff6b4a';
        ctx.fillStyle = '#141414';
        ctx.fillRect(Math.round(pt.x - 4), Math.round(pt.y + 8), 8, 8);
        ctx.fillStyle = dotColor;
        ctx.fillRect(Math.round(pt.x - 3), Math.round(pt.y + 9), 6, 6);
      }

      const textColor =
        c.kind === 'water' ? '#b8e0ff' :
        c.kind === 'desert' ? '#ffe999' :
        c.kind === 'peak' ? '#e8f4ff' :
        c.kind === 'capital' ? '#ffea75' :
        c.kind === 'country' ? '#ffffff' :
        '#f4f0dc';

      ctx.fillStyle = 'rgba(12, 16, 12, 0.88)';
      ctx.fillText(c.name, Math.round(pt.x + 2), Math.round(pt.y + 2));
      ctx.fillStyle = textColor;
      ctx.fillText(c.name, Math.round(pt.x), Math.round(pt.y));
    }
  }

  _drawMinecraftMarker(ctx, x, y) {
    const rx = Math.round(x);
    const ry = Math.round(y);
    // Authentic white triangular Minecraft player/marker chevron
    ctx.save();
    ctx.translate(rx, ry);
    ctx.fillStyle = '#111';
    ctx.fillRect(-7, -14, 14, 14);
    ctx.fillRect(-5, -2, 10, 4);
    ctx.fillRect(-3, 2, 6, 3);
    ctx.fillStyle = '#ff4b4b';
    ctx.fillRect(-5, -12, 10, 10);
    ctx.fillRect(-3, -2, 6, 3);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-3, -10, 6, 6);
    ctx.restore();
  }

  capturePNG() {
    return this.canvas.toDataURL('image/png');
  }
}
