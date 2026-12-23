// Pure Web Mercator math, coordinate helpers & deterministic coordinate hashes

export const TILE_PX = 256;
export const MAX_LAT = 85.05112878;

export function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

export function clampLat(lat) {
  return clamp(lat, -MAX_LAT, MAX_LAT);
}

export function wrapLon(lon) {
  let l = ((lon + 180) % 360 + 360) % 360 - 180;
  return l;
}

export function lonToWorldX(lon, zoom) {
  const scale = TILE_PX * Math.pow(2, zoom);
  return ((lon + 180) / 360) * scale;
}

export function latToWorldY(lat, zoom) {
  const c = clampLat(lat);
  const rad = (c * Math.PI) / 180;
  const scale = TILE_PX * Math.pow(2, zoom);
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
}

export function worldXToLon(wx, zoom) {
  const scale = TILE_PX * Math.pow(2, zoom);
  return (wx / scale) * 360 - 180;
}

export function worldYToLat(wy, zoom) {
  const scale = TILE_PX * Math.pow(2, zoom);
  const n = Math.PI - (2 * Math.PI * wy) / scale;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function lonToTileX(lon, z) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
}

export function latToTileY(lat, z) {
  const c = clampLat(lat);
  const rad = (c * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z)
  );
}

export function tileXToLon(tx, z) {
  return (tx / Math.pow(2, z)) * 360 - 180;
}

export function tileYToLat(ty, z) {
  const n = Math.PI - (2 * Math.PI * ty) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

// Meters per pixel at given latitude and zoom
export function metersPerPixel(lat, zoom) {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

// Deterministic fast 2D hash returning 0..1 (keeps trees/dithering locked to Earth coordinates!)
export function hash2D(x, y, seed = 1337) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise from coordinate hash
export function valueNoise2D(x, y, seed = 101) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2D(xi, yi, seed);
  const b = hash2D(xi + 1, yi, seed);
  const c = hash2D(xi, yi + 1, seed);
  const d = hash2D(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function formatCoord(lat, lon) {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${ns}, ${Math.abs(lon).toFixed(4)}° ${ew}`;
}
