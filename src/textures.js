// Procedural 16×16 Pixel-Art Minecraft Texture Atlas Generator
// Produces authentic crisp nearest-neighbor block textures with top/side/bottom tiles.

import * as THREE from 'three';
import { BLOCK } from './config.js';
import { hash2D } from './geo.js';

const TILE_SIZE = 16;
const ATLAS_COLS = 16;
const ATLAS_ROWS = 8; // 128 texture slots (256x128 atlas)

function rgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function clampByte(n) {
  return n < 0 ? 0 : n > 255 ? 255 : n | 0;
}

function makePainter(ctx, slotIndex) {
  const col = slotIndex % ATLAS_COLS;
  const row = Math.floor(slotIndex / ATLAS_COLS);
  const ox = col * TILE_SIZE;
  const oy = row * TILE_SIZE;
  const img = ctx.createImageData(TILE_SIZE, TILE_SIZE);
  const d = img.data;

  const set = (x, y, r, g, b, a = 255) => {
    const i = (y * TILE_SIZE + x) * 4;
    d[i] = clampByte(r);
    d[i + 1] = clampByte(g);
    d[i + 2] = clampByte(b);
    d[i + 3] = clampByte(a);
  };

  const noisyFill = (baseHex, variance, seed, extra) => {
    const [br, bg, bb] = rgb(baseHex);
    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const n = (hash2D(x, y, seed) - 0.5) * 2 * variance;
        const n2 = hash2D(x >> 1, y >> 1, seed + 17) - 0.5;
        let r = br + n + n2 * variance * 0.4;
        let g = bg + n + n2 * variance * 0.4;
        let b = bb + n + n2 * variance * 0.4;
        let a = 255;
        if (extra) {
          const out = extra(x, y, r, g, b, a);
          if (out) [r, g, b, a] = out;
        }
        set(x, y, r, g, b, a);
      }
    }
  };

  const commit = () => ctx.putImageData(img, ox, oy);

  return { set, noisyFill, commit };
}

// Each block maps to { top, side, bottom } atlas slot indices
export function createMinecraftAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * TILE_SIZE;
  canvas.height = ATLAS_ROWS * TILE_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  let nextSlot = 0;
  const alloc = () => nextSlot++;

  // Helper to paint standard grass top
  const paintGrassTop = (slot, base, hi, lo, seed) => {
    const [br, bg, bb] = rgb(base);
    const [hr, hg, hb] = rgb(hi);
    const [lr, lg, lb] = rgb(lo);
    const p = makePainter(ctx, slot);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const h = hash2D(x, y, seed);
        if (h > 0.78) p.set(x, y, hr, hg, hb);
        else if (h < 0.20) p.set(x, y, lr, lg, lb);
        else {
          const d = (h - 0.5) * 18;
          p.set(x, y, br + d, bg + d, bb + d);
        }
      }
    }
    p.commit();
  };

  // Helper to paint grass side (dirt + hanging grass fringe)
  const paintGrassSide = (slot, grassBase, grassLo, dirtBase, seed) => {
    const [gr, gg, gb] = rgb(grassBase);
    const [glr, glg, glb] = rgb(grassLo);
    const [dr, dg, db] = rgb(dirtBase);
    const p = makePainter(ctx, slot);
    for (let x = 0; x < 16; x++) {
      const fringe = 2 + Math.floor(hash2D(x, 0, seed + 5) * 3.2);
      for (let y = 0; y < 16; y++) {
        const n = (hash2D(x, y, seed) - 0.5) * 26;
        if (y < fringe) {
          if (y === fringe - 1) p.set(x, y, glr + n * 0.5, glg + n * 0.5, glb + n * 0.5);
          else p.set(x, y, gr + n * 0.6, gg + n * 0.6, gb + n * 0.6);
        } else {
          // Occasional tiny pebble in dirt
          const peb = hash2D(x, y, seed + 41);
          if (peb > 0.94) p.set(x, y, 118, 112, 108);
          else p.set(x, y, dr + n, dg + n * 0.85, db + n * 0.75);
        }
      }
    }
    p.commit();
  };

  // Helper to paint cutout leaf texture
  const paintLeaves = (slot, base, hi, lo, seed) => {
    const [br, bg, bb] = rgb(base);
    const [hr, hg, hb] = rgb(hi);
    const [lr, lg, lb] = rgb(lo);
    const p = makePainter(ctx, slot);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const h = hash2D(x, y, seed);
        if (h < 0.14) p.set(x, y, 0, 0, 0, 0); // authentic Minecraft leaf cutout gaps
        else if (h > 0.75) p.set(x, y, hr, hg, hb, 255);
        else if (h < 0.36) p.set(x, y, lr, lg, lb, 255);
        else {
          const d = (h - 0.5) * 16;
          p.set(x, y, br + d, bg + d, bb + d, 255);
        }
      }
    }
    p.commit();
  };

  const paintSolid = (slot, base, variance, seed, extra) => {
    const p = makePainter(ctx, slot);
    p.noisyFill(base, variance, seed, extra);
    p.commit();
  };

  // === Allocate & paint textures ===
  const dirt = alloc();
  paintSolid(dirt, '#8b623c', 22, 101, (x, y, r, g, b) => {
    const peb = hash2D(x, y, 777);
    if (peb > 0.94) return [128, 122, 114, 255];
    if (peb < 0.06) return [r - 22, g - 18, b - 14, 255];
    return [r, g, b, 255];
  });

  const grassTop = alloc();
  paintGrassTop(grassTop, '#6ab33a', '#85cc49', '#4f912c', 201);
  const grassSide = alloc();
  paintGrassSide(grassSide, '#6ab33a', '#488227', '#8b623c', 202);

  const savTop = alloc();
  paintGrassTop(savTop, '#9eae47', '#b8c75c', '#7c8b34', 211);
  const savSide = alloc();
  paintGrassSide(savSide, '#9eae47', '#758230', '#8b623c', 212);

  const junTop = alloc();
  paintGrassTop(junTop, '#3e9929', '#57b538', '#29701b', 221);
  const junSide = alloc();
  paintGrassSide(junSide, '#3e9929', '#246317', '#7d5736', 222);

  const taiTop = alloc();
  paintGrassTop(taiTop, '#4f8551', '#699c66', '#38633b', 231);
  const taiSide = alloc();
  paintGrassSide(taiSide, '#4f8551', '#355c37', '#7e5c3e', 232);

  const swaTop = alloc();
  paintGrassTop(swaTop, '#567042', '#6f8754', '#3d522f', 241);
  const swaSide = alloc();
  paintGrassSide(swaSide, '#567042', '#3a4d2c', '#6e5237', 242);

  const snow = alloc();
  paintSolid(snow, '#f1f5f9', 9, 301, (x, y, r, g, b) => {
    const h = hash2D(x, y, 302);
    if (h < 0.14) return [218, 228, 240, 255];
    return [r, g, b, 255];
  });
  const snowSide = alloc();
  paintGrassSide(snowSide, '#eff4f8', '#c8d6e3', '#8b623c', 303);

  const stone = alloc();
  paintSolid(stone, '#7f8285', 16, 401, (x, y, r, g, b) => {
    const streak = hash2D(x >> 1, y, 402);
    const d = streak > 0.72 ? 12 : streak < 0.25 ? -14 : 0;
    return [r + d, g + d, b + d, 255];
  });

  const cobble = alloc();
  {
    const p = makePainter(ctx, cobble);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        // Classic Minecraft cobblestone mortar grid
        const rowH = y < 5 ? 0 : y < 11 ? 1 : 2;
        const offset = rowH === 1 ? 4 : rowH === 2 ? 2 : 0;
        const mx = (x + offset) % 8 === 0;
        const my = y === 0 || y === 5 || y === 11;
        const n = (hash2D(x, y, 410) - 0.5) * 26;
        if (mx || my) {
          p.set(x, y, 78 + n * 0.4, 80 + n * 0.4, 84 + n * 0.4);
        } else {
          const stoneShade = (hash2D((x + offset) >> 3, rowH, 411) - 0.5) * 34;
          p.set(x, y, 130 + stoneShade + n * 0.5, 130 + stoneShade + n * 0.5, 132 + stoneShade + n * 0.5);
        }
      }
    }
    p.commit();
  }

  const andesite = alloc();
  paintSolid(andesite, '#8c8f91', 20, 421, (x, y, r, g, b) => {
    const h = hash2D(x, y, 422);
    if (h > 0.85) return [168, 170, 172, 255];
    if (h < 0.14) return [98, 102, 106, 255];
    return [r, g, b, 255];
  });

  const gravel = alloc();
  paintSolid(gravel, '#8a827d', 28, 431);

  const sand = alloc();
  paintSolid(sand, '#e2cf8e', 14, 501, (x, y, r, g, b) => {
    const h = hash2D(x, y, 502);
    if (h > 0.88) return [242, 232, 174, 255];
    if (h < 0.12) return [201, 178, 114, 255];
    return [r, g, b, 255];
  });

  const sandstoneTop = alloc();
  paintSolid(sandstoneTop, '#d9c27e', 14, 505);
  const sandstoneSide = alloc();
  paintSolid(sandstoneSide, '#cfa866', 12, 506, (x, y, r, g, b) => {
    if (y < 3) return [r + 18, g + 16, b + 12, 255];
    if (y === 3 || y === 8 || y === 12) return [r - 22, g - 20, b - 16, 255];
    return [r, g, b, 255];
  });

  const redSand = alloc();
  paintSolid(redSand, '#c26938', 18, 511);

  const terracotta = alloc();
  paintSolid(terracotta, '#a85a3a', 14, 521, (x, y, r, g, b) => {
    const band = Math.sin(y * 0.7) * 14;
    return [r + band, g + band * 0.6, b + band * 0.4, 255];
  });

  const ice = alloc();
  paintSolid(ice, '#8fc3f7', 14, 601, (x, y, r, g, b) => {
    if ((x + y) % 9 === 0 && x > 2 && x < 13) return [218, 240, 255, 255];
    return [r, g, b, 255];
  });

  const packedIce = alloc();
  paintSolid(packedIce, '#7eaef0', 12, 602, (x, y, r, g, b) => {
    if ((x - y + 16) % 7 === 0 && y < 10) return [186, 218, 255, 255];
    return [r, g, b, 255];
  });

  const water = alloc();
  paintSolid(water, '#2f72e8', 16, 701, (x, y, r, g, b) => {
    // Subtle Minecraft water wave bands
    const wave = Math.sin((x + y * 0.5) * 0.8) * 16;
    const sparkle = hash2D(x, y, 702) > 0.91 ? 36 : 0;
    return [r + wave * 0.5 + sparkle, g + wave * 0.7 + sparkle, b + wave + sparkle * 0.6, 210];
  });

  const deepWater = alloc();
  paintSolid(deepWater, '#1f47b8', 12, 705, (x, y, r, g, b) => {
    const wave = Math.sin((x * 0.7 - y * 0.5) * 0.9) * 12;
    return [r + wave * 0.4, g + wave * 0.6, b + wave, 228];
  });

  const swampWater = alloc();
  paintSolid(swampWater, '#426b62', 14, 708, (x, y, r, g, b) => {
    const wave = Math.cos((x + y) * 0.7) * 10;
    return [r + wave * 0.5, g + wave, b + wave * 0.6, 218];
  });

  const oakLogSide = alloc();
  paintSolid(oakLogSide, '#6b4f2f', 16, 801, (x, y, r, g, b) => {
    const bark = x % 3 === 0 ? -16 : x % 4 === 1 ? 10 : 0;
    return [r + bark, g + bark * 0.8, b + bark * 0.6, 255];
  });
  const oakLogTop = alloc();
  {
    const p = makePainter(ctx, oakLogTop);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const edge = x === 0 || y === 0 || x === 15 || y === 15;
        const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
        const ring = Math.round(d) % 2 === 0 ? 14 : -10;
        if (edge) p.set(x, y, 102, 76, 44);
        else p.set(x, y, 168 + ring, 134 + ring * 0.8, 84 + ring * 0.5);
      }
    }
    p.commit();
  }

  const oakLeaves = alloc();
  paintLeaves(oakLeaves, '#2e7d26', '#469c36', '#1c5718', 810);

  const spruceLogSide = alloc();
  paintSolid(spruceLogSide, '#422d1a', 14, 821, (x, y, r, g, b) => {
    const bark = x % 2 === 0 ? -10 : 6;
    return [r + bark, g + bark * 0.8, b + bark * 0.6, 255];
  });

  const spruceLeaves = alloc();
  paintLeaves(spruceLeaves, '#2d5c38', '#3e784b', '#1b3d24', 822);

  const jungleLeaves = alloc();
  paintLeaves(jungleLeaves, '#2a8a21', '#44ab35', '#175e12', 825);

  const acaciaLeaves = alloc();
  paintLeaves(acaciaLeaves, '#6e8c2f', '#89a841', '#4e661e', 828);

  const cactusSide = alloc();
  paintSolid(cactusSide, '#498232', 12, 831, (x, y, r, g, b) => {
    if (x % 4 === 0) return [r - 20, g - 22, b - 14, 255];
    if ((x === 2 || x === 10) && y % 4 === 1) return [225, 224, 185, 255];
    return [r, g, b, 255];
  });
  const cactusTop = alloc();
  paintSolid(cactusTop, '#56943d', 14, 832);

  const farmland = alloc();
  paintSolid(farmland, '#634326', 16, 901, (x, y, r, g, b) => {
    if (y % 4 === 0) return [r - 18, g - 14, b - 10, 255];
    if (y % 4 === 2 && hash2D(x, y, 902) > 0.35) return [88, 152, 42, 255]; // crops sprouting!
    return [r, g, b, 255];
  });

  const dirtPath = alloc();
  paintSolid(dirtPath, '#a88c52', 14, 905);

  const roadStone = alloc();
  paintSolid(roadStone, '#6e7075', 14, 910, (x, y, r, g, b) => {
    // Subtle Minecraft stone-road curb pattern
    if (x === 0 || x === 15) return [150, 152, 156, 255];
    if (y % 8 === 3 && x >= 7 && x <= 8) return [198, 194, 174, 255];
    return [r, g, b, 255];
  });

  const oakPlanks = alloc();
  paintSolid(oakPlanks, '#a8814a', 14, 920, (x, y, r, g, b) => {
    if (y % 4 === 0) return [r - 34, g - 28, b - 20, 255];
    const joint = ((y >> 2) % 2 === 0 ? 7 : 13);
    if (x === joint) return [r - 28, g - 22, b - 16, 255];
    return [r, g, b, 255];
  });

  const brick = alloc();
  paintSolid(brick, '#9c4a38', 16, 925, (x, y, r, g, b) => {
    const mortarY = y % 4 === 0;
    const offset = ((y >> 2) % 2) * 4;
    const mortarX = (x + offset) % 8 === 0;
    if (mortarX || mortarY) return [186, 178, 168, 255];
    return [r, g, b, 255];
  });

  const terracottaRoof = alloc();
  paintSolid(terracottaRoof, '#b85038', 14, 930, (x, y, r, g, b) => {
    if (y % 4 === 0) return [r - 24, g - 16, b - 14, 255];
    if (x % 4 === 0) return [r + 12, g + 8, b + 6, 255];
    return [r, g, b, 255];
  });

  const stoneBricks = alloc();
  paintSolid(stoneBricks, '#888a8c', 12, 935, (x, y, r, g, b) => {
    const mortarY = y % 8 === 0;
    const offset = ((y >> 3) % 2) * 8;
    const mortarX = (x + offset) % 16 === 0;
    if (mortarX || mortarY) return [64, 66, 68, 255];
    return [r, g, b, 255];
  });

  const quartz = alloc();
  paintSolid(quartz, '#e8e4da', 7, 940, (x, y, r, g, b) => {
    if (x === 0 || y === 0 || x === 15 || y === 15) return [214, 208, 198, 255];
    return [r, g, b, 255];
  });

  const concreteLight = alloc();
  paintSolid(concreteLight, '#c8cac6', 10, 945, (x, y, r, g, b) => {
    if (y % 4 === 0) return [r - 12, g - 12, b - 10, 255];
    return [r, g, b, 255];
  });

  const concreteGray = alloc();
  paintSolid(concreteGray, '#7d858c', 12, 950, (x, y, r, g, b) => {
    if (y % 4 === 0) return [r - 14, g - 14, b - 12, 255];
    return [r, g, b, 255];
  });

  const glassBuilding = alloc();
  {
    const p = makePainter(ctx, glassBuilding);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame = x === 0 || x === 15 || y === 0 || y === 15 || x === 7 || x === 8 || y === 7 || y === 8;
        if (frame) p.set(x, y, 202, 206, 212);
        else {
          const sheen = (x + y) % 5 === 0 ? 22 : 0;
          p.set(x, y, 108 + sheen, 152 + sheen, 192 + sheen);
        }
      }
    }
    p.commit();
  }

  const windowLit = alloc();
  {
    const p = makePainter(ctx, windowLit);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame = x === 0 || x === 15 || y === 0 || y === 15 || x === 7 || x === 8 || y === 7 || y === 8;
        if (frame) p.set(x, y, 184, 180, 172);
        else {
          const warm = hash2D(x >> 3, y >> 3, 960) > 0.35;
          if (warm) p.set(x, y, 252, 218, 128);
          else p.set(x, y, 92, 118, 148);
        }
      }
    }
    p.commit();
  }

  const clay = alloc();
  paintSolid(clay, '#9da4ad', 12, 970);

  const podzol = alloc();
  paintSolid(podzol, '#61442a', 18, 975);

  const coalOre = alloc();
  paintSolid(coalOre, '#7f8285', 14, 980, (x, y, r, g, b) => {
    const h = hash2D(x, y, 981);
    if (h > 0.80 && x > 2 && x < 13 && y > 2 && y < 13) return [36, 36, 38, 255];
    return [r, g, b, 255];
  });

  const bedrock = alloc();
  paintSolid(bedrock, '#444446', 42, 999);

  // Create crisp Nearest-Neighbor Three.js CanvasTexture
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  // Map every BLOCK ID -> { top, side, bottom }
  const blockSlots = {
    [BLOCK.GRASS]: { top: grassTop, side: grassSide, bottom: dirt },
    [BLOCK.GRASS_SAVANNA]: { top: savTop, side: savSide, bottom: dirt },
    [BLOCK.GRASS_JUNGLE]: { top: junTop, side: junSide, bottom: dirt },
    [BLOCK.GRASS_TAIGA]: { top: taiTop, side: taiSide, bottom: dirt },
    [BLOCK.GRASS_SWAMP]: { top: swaTop, side: swaSide, bottom: dirt },
    [BLOCK.DIRT]: { top: dirt, side: dirt, bottom: dirt },
    [BLOCK.STONE]: { top: stone, side: stone, bottom: stone },
    [BLOCK.COBBLESTONE]: { top: cobble, side: cobble, bottom: cobble },
    [BLOCK.ANDESITE]: { top: andesite, side: andesite, bottom: andesite },
    [BLOCK.GRAVEL]: { top: gravel, side: gravel, bottom: gravel },
    [BLOCK.SAND]: { top: sand, side: sand, bottom: sand },
    [BLOCK.SANDSTONE]: { top: sandstoneTop, side: sandstoneSide, bottom: sandstoneTop },
    [BLOCK.RED_SAND]: { top: redSand, side: redSand, bottom: redSand },
    [BLOCK.TERRACOTTA]: { top: terracotta, side: terracotta, bottom: terracotta },
    [BLOCK.SNOW]: { top: snow, side: snow, bottom: snow },
    [BLOCK.SNOW_GRASS]: { top: snow, side: snowSide, bottom: dirt },
    [BLOCK.ICE]: { top: ice, side: ice, bottom: ice },
    [BLOCK.PACKED_ICE]: { top: packedIce, side: packedIce, bottom: packedIce },
    [BLOCK.WATER]: { top: water, side: water, bottom: water },
    [BLOCK.DEEP_WATER]: { top: deepWater, side: deepWater, bottom: deepWater },
    [BLOCK.SWAMP_WATER]: { top: swampWater, side: swampWater, bottom: swampWater },
    [BLOCK.OAK_LOG]: { top: oakLogTop, side: oakLogSide, bottom: oakLogTop },
    [BLOCK.OAK_LEAVES]: { top: oakLeaves, side: oakLeaves, bottom: oakLeaves },
    [BLOCK.SPRUCE_LOG]: { top: oakLogTop, side: spruceLogSide, bottom: oakLogTop },
    [BLOCK.SPRUCE_LEAVES]: { top: spruceLeaves, side: spruceLeaves, bottom: spruceLeaves },
    [BLOCK.JUNGLE_LEAVES]: { top: jungleLeaves, side: jungleLeaves, bottom: jungleLeaves },
    [BLOCK.ACACIA_LEAVES]: { top: acaciaLeaves, side: acaciaLeaves, bottom: acaciaLeaves },
    [BLOCK.CACTUS]: { top: cactusTop, side: cactusSide, bottom: cactusTop },
    [BLOCK.FARMLAND]: { top: farmland, side: dirt, bottom: dirt },
    [BLOCK.DIRT_PATH]: { top: dirtPath, side: dirt, bottom: dirt },
    [BLOCK.ROAD_STONE]: { top: roadStone, side: stone, bottom: stone },
    [BLOCK.OAK_PLANKS]: { top: oakPlanks, side: oakPlanks, bottom: oakPlanks },
    [BLOCK.BRICK]: { top: brick, side: brick, bottom: brick },
    [BLOCK.TERRACOTTA_ROOF]: { top: terracottaRoof, side: terracottaRoof, bottom: terracottaRoof },
    [BLOCK.STONE_BRICKS]: { top: stoneBricks, side: stoneBricks, bottom: stoneBricks },
    [BLOCK.QUARTZ]: { top: quartz, side: quartz, bottom: quartz },
    [BLOCK.CONCRETE_LIGHT]: { top: concreteLight, side: concreteLight, bottom: concreteLight },
    [BLOCK.CONCRETE_GRAY]: { top: concreteGray, side: concreteGray, bottom: concreteGray },
    [BLOCK.GLASS_BUILDING]: { top: glassBuilding, side: glassBuilding, bottom: glassBuilding },
    [BLOCK.WINDOW_LIT]: { top: windowLit, side: windowLit, bottom: windowLit },
    [BLOCK.CLAY]: { top: clay, side: clay, bottom: clay },
    [BLOCK.PODZOL]: { top: podzol, side: dirt, bottom: dirt },
    [BLOCK.COAL_ORE]: { top: coalOre, side: coalOre, bottom: coalOre },
    [BLOCK.BEDROCK]: { top: bedrock, side: bedrock, bottom: bedrock },
  };

  // Precompute UV rectangles (with tiny inset to prevent bleeding across atlas tiles!)
  const eps = 0.0005;
  function getUV(slot) {
    const col = slot % ATLAS_COLS;
    const row = Math.floor(slot / ATLAS_COLS);
    const u0 = col / ATLAS_COLS + eps;
    const u1 = (col + 1) / ATLAS_COLS - eps;
    // CanvasTexture has flipY = true in Three.js
    const v1 = 1 - row / ATLAS_ROWS - eps;
    const v0 = 1 - (row + 1) / ATLAS_ROWS + eps;
    return [u0, v0, u1, v1];
  }

  return {
    texture,
    canvas,
    blockSlots,
    getSlotUV(blockId, face) {
      const entry = blockSlots[blockId] || blockSlots[BLOCK.STONE];
      const slot = face === 'top' ? entry.top : face === 'bottom' ? entry.bottom : entry.side;
      return getUV(slot);
    },
    // Build a separate water-only 16×16 texture so we can animate water scrolling cleanly!
    waterCanvas: (() => {
      const wc = document.createElement('canvas');
      wc.width = 16;
      wc.height = 16;
      const wctx = wc.getContext('2d');
      const p = wctx.createImageData(16, 16);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const w1 = Math.sin((x / 16) * Math.PI * 2 + (y / 16) * Math.PI * 2);
          const w2 = Math.cos((y / 16) * Math.PI * 4 - (x / 16) * Math.PI * 2);
          const hi = w1 * 0.5 + w2 * 0.5;
          const sp = hash2D(x, y, 712) > 0.90 ? 32 : 0;
          const i = (y * 16 + x) * 4;
          p.data[i] = clampByte(48 + hi * 18 + sp);
          p.data[i + 1] = clampByte(118 + hi * 24 + sp);
          p.data[i + 2] = clampByte(236 + hi * 16 + sp * 0.5);
          p.data[i + 3] = 205;
        }
      }
      wctx.putImageData(p, 0, 0);
      return wc;
    })(),
  };
}
