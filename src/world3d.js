// High-Graphics Three.js Real-World 3D Minecraft Voxel Engine
// Renders real Earth terrain (AWS Terrarium DEM + OpenFreeMap Vector Tiles + ESRI Imagery)
// as a true face-culled Minecraft voxel world with 4-level vertex AO, procedural 16×16 textures,
// animated water, real 3D trees, real OSM building footprints, clouds, shadows & lighting modes!

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BLOCK,
  BLOCK_NAMES,
  BIOME,
  BIOME_NAMES,
  SCALES,
  KNOWN_LANDMARKS,
  isOpaqueBlock,
  isWaterBlock,
  isCutoutBlock,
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
  lonToTileX,
  latToTileY,
  hash2D,
} from './geo.js';
import { createMinecraftAtlas } from './textures.js';
import {
  getDemTile,
  getVecTile,
  getImgTile,
  classifyEarthCell,
  createGridSampler,
} from './data.js';

const MAX_Y = 72; // vertical voxel array ceiling
const AO_CURVE = [0.46, 0.66, 0.84, 1.0]; // Authentic Mojang-style vertex ambient occlusion

// 6 voxel faces with exact outward normal, vertex offsets, and neighbor AO sampling offsets
const FACES = [
  {
    name: 'top',
    dir: [0, 1, 0],
    shade: 1.0,
    corners: [
      { pos: [0, 1, 1], uv: [0, 0], ao: [[-1, 1, 0], [0, 1, 1], [-1, 1, 1]] },
      { pos: [1, 1, 1], uv: [1, 0], ao: [[1, 1, 0], [0, 1, 1], [1, 1, 1]] },
      { pos: [1, 1, 0], uv: [1, 1], ao: [[1, 1, 0], [0, 1, -1], [1, 1, -1]] },
      { pos: [0, 1, 0], uv: [0, 1], ao: [[-1, 1, 0], [0, 1, -1], [-1, 1, -1]] },
    ],
  },
  {
    name: 'bottom',
    dir: [0, -1, 0],
    shade: 0.56,
    corners: [
      { pos: [0, 0, 0], uv: [0, 0], ao: [[-1, -1, 0], [0, -1, -1], [-1, -1, -1]] },
      { pos: [1, 0, 0], uv: [1, 0], ao: [[1, -1, 0], [0, -1, -1], [1, -1, -1]] },
      { pos: [1, 0, 1], uv: [1, 1], ao: [[1, -1, 0], [0, -1, 1], [1, -1, 1]] },
      { pos: [0, 0, 1], uv: [0, 1], ao: [[-1, -1, 0], [0, -1, 1], [-1, -1, 1]] },
    ],
  },
  {
    name: 'side', // +X (East)
    dir: [1, 0, 0],
    shade: 0.74,
    corners: [
      { pos: [1, 0, 1], uv: [0, 0], ao: [[1, -1, 0], [1, 0, 1], [1, -1, 1]] },
      { pos: [1, 0, 0], uv: [1, 0], ao: [[1, -1, 0], [1, 0, -1], [1, -1, -1]] },
      { pos: [1, 1, 0], uv: [1, 1], ao: [[1, 1, 0], [1, 0, -1], [1, 1, -1]] },
      { pos: [1, 1, 1], uv: [0, 1], ao: [[1, 1, 0], [1, 0, 1], [1, 1, 1]] },
    ],
  },
  {
    name: 'side', // -X (West)
    dir: [-1, 0, 0],
    shade: 0.78,
    corners: [
      { pos: [0, 0, 0], uv: [0, 0], ao: [[-1, -1, 0], [-1, 0, -1], [-1, -1, -1]] },
      { pos: [0, 0, 1], uv: [1, 0], ao: [[-1, -1, 0], [-1, 0, 1], [-1, -1, 1]] },
      { pos: [0, 1, 1], uv: [1, 1], ao: [[-1, 1, 0], [-1, 0, 1], [-1, 1, 1]] },
      { pos: [0, 1, 0], uv: [0, 1], ao: [[-1, 1, 0], [-1, 0, -1], [-1, 1, -1]] },
    ],
  },
  {
    name: 'side', // +Z (South)
    dir: [0, 0, 1],
    shade: 0.86,
    corners: [
      { pos: [0, 0, 1], uv: [0, 0], ao: [[-1, 0, 1], [0, -1, 1], [-1, -1, 1]] },
      { pos: [1, 0, 1], uv: [1, 0], ao: [[1, 0, 1], [0, -1, 1], [1, -1, 1]] },
      { pos: [1, 1, 1], uv: [1, 1], ao: [[1, 0, 1], [0, 1, 1], [1, 1, 1]] },
      { pos: [0, 1, 1], uv: [0, 1], ao: [[-1, 0, 1], [0, 1, 1], [-1, 1, 1]] },
    ],
  },
  {
    name: 'side', // -Z (North)
    dir: [0, 0, -1],
    shade: 0.82,
    corners: [
      { pos: [1, 0, 0], uv: [0, 0], ao: [[1, 0, -1], [0, -1, -1], [1, -1, -1]] },
      { pos: [0, 0, 0], uv: [1, 0], ao: [[-1, 0, -1], [0, -1, -1], [-1, -1, -1]] },
      { pos: [0, 1, 0], uv: [1, 1], ao: [[-1, 0, -1], [0, 1, -1], [-1, 1, -1]] },
      { pos: [1, 1, 0], uv: [0, 1], ao: [[1, 0, -1], [0, 1, -1], [1, 1, -1]] },
    ],
  },
];

// Lighting / Shader Presets
const LIGHTING_MODES = {
  vibrant: {
    skyTop: 0x3b86e8,
    skyBottom: 0xbde0ff,
    fogColor: 0xaad4f8,
    fogNear: 120,
    fogFar: 320,
    sunColor: 0xfff3d4,
    sunIntensity: 1.95,
    sunPos: [95, 130, 82],
    hemiSky: 0x9ed0ff,
    hemiGround: 0x5c7248,
    hemiIntensity: 0.88,
    ambient: 0.14,
    exposure: 1.06,
    cloudColor: 0xffffff,
    cloudOpacity: 0.86,
    sunDiskColor: 0xfff8b5,
    waterColor: 0x3f88ff,
    waterOpacity: 0.78,
  },
  sunset: {
    skyTop: 0x2c2b68,
    skyBottom: 0xf49354,
    fogColor: 0xd9845c,
    fogNear: 110,
    fogFar: 295,
    sunColor: 0xffa663,
    sunIntensity: 2.15,
    sunPos: [-125, 42, 70],
    hemiSky: 0xffb382,
    hemiGround: 0x453238,
    hemiIntensity: 0.78,
    ambient: 0.18,
    exposure: 1.04,
    cloudColor: 0xffcaa2,
    cloudOpacity: 0.82,
    sunDiskColor: 0xffc66e,
    waterColor: 0x3a64b8,
    waterOpacity: 0.80,
  },
  night: {
    skyTop: 0x050817,
    skyBottom: 0x162447,
    fogColor: 0x0f1a36,
    fogNear: 95,
    fogFar: 270,
    sunColor: 0x9bb8ff,
    sunIntensity: 0.82,
    sunPos: [-75, 110, -70],
    hemiSky: 0x284078,
    hemiGround: 0x0f1422,
    hemiIntensity: 0.56,
    ambient: 0.22,
    exposure: 1.08,
    cloudColor: 0x2e4166,
    cloudOpacity: 0.55,
    sunDiskColor: 0xe6eeff,
    waterColor: 0x163875,
    waterOpacity: 0.82,
  },
  classic: {
    skyTop: 0x6ea6ff,
    skyBottom: 0xd4e8ff,
    fogColor: 0xc2dfff,
    fogNear: 140,
    fogFar: 360,
    sunColor: 0xffffff,
    sunIntensity: 1.25,
    sunPos: [70, 140, 50],
    hemiSky: 0xffffff,
    hemiGround: 0x808080,
    hemiIntensity: 1.05,
    ambient: 0.32,
    exposure: 1.0,
    cloudColor: 0xffffff,
    cloudOpacity: 0.9,
    sunDiskColor: 0xfff59d,
    waterColor: 0x2f6df0,
    waterOpacity: 0.80,
  },
};

export class MinecraftWorld3D {
  constructor(canvas, labelContainer, opts = {}) {
    this.canvas = canvas;
    this.labelContainer = labelContainer;
    this.onHoverBlock = opts.onHoverBlock || (() => {});
    this.onLoadProgress = opts.onLoadProgress || (() => {});
    this.onStats = opts.onStats || (() => {});

    this.active = true;
    this.lightingMode = 'vibrant';
    this.exaggeration = 1.25;
    this.showClouds = true;
    this.showLabels = true;
    this.showBuildings = true;
    this.showTrees = true;
    this.flyMode = false;

    this.center = { lat: opts.lat ?? 19.38, lon: opts.lon ?? 73.55 };
    this.scaleId = opts.scaleId || 'region';
    this.bounds = null;
    this.gridSize = 144;
    this.voxelData = null;
    this.cellBiomes = null;
    this.cellElevs = null;
    this.cellHeights = null;
    this.worldPlaces = [];
    this.buildToken = 0;

    this.keys = new Set();
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2(-10, -10);
    this.lastTime = performance.now();

    // Renderer
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // keep crisp Minecraft edges!
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // allow PNG snapshots
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    // Scene & Camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 900);
    this.camera.position.set(-85, 76, 112);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 300;
    this.controls.target.set(0, 6, 0);

    // Build Procedural Minecraft Texture Atlas
    this.atlas = createMinecraftAtlas();
    this.waterTexture = new THREE.CanvasTexture(this.atlas.waterCanvas);
    this.waterTexture.magFilter = THREE.NearestFilter;
    this.waterTexture.minFilter = THREE.NearestFilter;
    this.waterTexture.wrapS = THREE.RepeatWrapping;
    this.waterTexture.wrapT = THREE.RepeatWrapping;
    this.waterTexture.colorSpace = THREE.SRGBColorSpace;

    // Materials (only 3 draw calls for the whole world!)
    this.opaqueMat = new THREE.MeshStandardMaterial({
      map: this.atlas.texture,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.0,
    });
    this.cutoutMat = new THREE.MeshStandardMaterial({
      map: this.atlas.texture,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
    });
    this.waterMat = new THREE.MeshStandardMaterial({
      map: this.waterTexture,
      color: 0x3f88ff,
      transparent: true,
      opacity: 0.78,
      roughness: 0.14,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });

    // World group container
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);
    this.opaqueMesh = null;
    this.cutoutMesh = null;
    this.waterMesh = null;

    // Highlight box for hovered/picked Minecraft block
    const boxGeo = new THREE.BoxGeometry(1.03, 1.03, 1.03);
    const edges = new THREE.EdgesGeometry(boxGeo);
    this.highlightBox = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x111111, linewidth: 2 })
    );
    this.highlightBox.visible = false;
    this.scene.add(this.highlightBox);

    // Build Sky, Lights, Sun/Moon & Minecraft Blocky Clouds
    this._setupAtmosphere();
    this.setLighting('vibrant');

    this._bindEvents();
    this.resize();
    this._animate();
  }

  _setupAtmosphere() {
    // Sky Dome gradient shader
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x3b86e8) },
        bottomColor: { value: new THREE.Color(0xbde0ff) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(normalize(vWorldPos).y * 1.4 + 0.1, 0.0, 1.0);
          gl_FragColor = vec4(mix(bottomColor, topColor, pow(h, 0.72)), 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(460, 24, 16), this.skyMat);
    this.scene.add(sky);

    // Lights
    this.hemiLight = new THREE.HemisphereLight(0x9ed0ff, 0x5c7248, 0.88);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.14);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xfff3d4, 1.95);
    this.sunLight.position.set(95, 130, 82);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    const sc = 96;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);

    // Square Minecraft Sun / Moon cube
    this.sunDisk = new THREE.Mesh(
      new THREE.BoxGeometry(22, 22, 22),
      new THREE.MeshBasicMaterial({ color: 0xfff8b5 })
    );
    this.sunDisk.position.set(160, 220, 135);
    this.scene.add(this.sunDisk);

    // Authentic Blocky Floating Minecraft Clouds!
    this.cloudGroup = new THREE.Group();
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
    });
    this.cloudMat = cloudMat;
    const cGeo = new THREE.BoxGeometry(1, 2.2, 1);
    for (let i = 0; i < 28; i++) {
      const cw = 8 + Math.floor(hash2D(i, 1, 313) * 16);
      const cd = 5 + Math.floor(hash2D(i, 2, 313) * 12);
      const m = new THREE.Mesh(cGeo, cloudMat);
      m.scale.set(cw, 1, cd);
      m.position.set(
        (hash2D(i, 3, 313) - 0.5) * 300,
        54 + hash2D(i, 4, 313) * 6,
        (hash2D(i, 5, 313) - 0.5) * 300
      );
      this.cloudGroup.add(m);
    }
    this.scene.add(this.cloudGroup);
  }

  setLighting(mode) {
    const p = LIGHTING_MODES[mode] || LIGHTING_MODES.vibrant;
    this.lightingMode = mode;
    this.skyMat.uniforms.topColor.value.setHex(p.skyTop);
    this.skyMat.uniforms.bottomColor.value.setHex(p.skyBottom);
    this.scene.fog = new THREE.Fog(p.fogColor, p.fogNear, p.fogFar);
    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.sunLight.position.set(...p.sunPos);
    this.sunDisk.position.set(p.sunPos[0] * 1.9, p.sunPos[1] * 1.85, p.sunPos[2] * 1.9);
    this.sunDisk.material.color.setHex(p.sunDiskColor);
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.ambientLight.intensity = p.ambient;
    this.renderer.toneMappingExposure = p.exposure;
    this.cloudMat.color.setHex(p.cloudColor);
    this.cloudMat.opacity = p.cloudOpacity;
    this.waterMat.color.setHex(p.waterColor);
    this.waterMat.opacity = p.waterOpacity;
    // Emissive warm boost for lit city windows at night/sunset!
    if (mode === 'night' || mode === 'sunset') {
      this.opaqueMat.emissive.setHex(mode === 'night' ? 0x161b26 : 0x0d0604);
      this.opaqueMat.emissiveIntensity = 0.5;
    } else {
      this.opaqueMat.emissive.setHex(0x000000);
      this.opaqueMat.emissiveIntensity = 0;
    }
  }

  setClouds(show) {
    this.showClouds = show;
    this.cloudGroup.visible = show;
  }

  setLabels(show) {
    this.showLabels = show;
    if (this.labelContainer) {
      this.labelContainer.style.display = show ? 'block' : 'none';
    }
  }

  setFlyMode(enabled) {
    this.flyMode = enabled;
    if (enabled) {
      this.onLoadProgress('FLY MODE: WASD move • Q/E down/up • Drag look');
      setTimeout(() => this.onLoadProgress(''), 2600);
    }
  }

  setActive(active) {
    this.active = active;
    if (active) {
      this.resize();
      if (this.labelContainer) this.labelContainer.style.display = this.showLabels ? 'block' : 'none';
    } else {
      if (this.labelContainer) this.labelContainer.style.display = 'none';
    }
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth || window.innerWidth;
    const h = parent.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _bindEvents() {
    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    });

    this.canvas.addEventListener('click', () => {
      this._pickBlock(true);
    });

    window.addEventListener('keydown', (e) => {
      if (document.activeElement?.tagName === 'INPUT') return;
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  resetCamera() {
    this.controls.target.set(0, 12, 0);
    const d = this.gridSize * 0.78;
    this.camera.position.set(-d * 0.74, d * 0.66, d * 0.96);
    this.controls.update();
  }

  zoomBy(factor) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.multiplyScalar(factor);
    const len = clamp(offset.length(), this.controls.minDistance, this.controls.maxDistance);
    offset.setLength(len);
    this.camera.position.copy(this.controls.target).add(offset);
  }

  // Load & build a REAL 3D Minecraft voxel world centered at (lat, lon) with chosen scale!
  async loadLocation(lat, lon, scaleId = this.scaleId, opts = {}) {
    const token = ++this.buildToken;
    this.center = { lat: clampLat(lat), lon: wrapLon(lon) };
    this.scaleId = scaleId;
    if (opts.exaggeration !== undefined) this.exaggeration = opts.exaggeration;
    if (opts.showTrees !== undefined) this.showTrees = opts.showTrees;
    if (opts.showBuildings !== undefined) this.showBuildings = opts.showBuildings;

    const cfg = SCALES[scaleId] || SCALES.region;
    const S = cfg.gridSize;
    this.gridSize = S;

    // Compute exact Web Mercator bounding box centered on (lat, lon)
    const spanDegLon = cfg.spanDeg / Math.max(0.25, Math.cos((lat * Math.PI) / 180));
    const spanDegLat = cfg.spanDeg;
    const westLon = wrapLon(lon - spanDegLon / 2);
    const eastLon = wrapLon(lon + spanDegLon / 2);
    const northLat = clampLat(lat + spanDegLat / 2);
    const southLat = clampLat(lat - spanDegLat / 2);

    this.bounds = { westLon, eastLon, northLat, southLat, centerLat: lat, centerLon: lon };

    this.onLoadProgress(`Loading real Earth terrain (${cfg.label})…`);

    // Determine all required tiles at DEM/VEC/IMG zoom
    const z = cfg.demZoom;
    const minWX = lonToWorldX(westLon, z) / TILE_PX;
    const maxWX = lonToWorldX(eastLon, z) / TILE_PX;
    const minWY = latToWorldY(northLat, z) / TILE_PX;
    const maxWY = latToWorldY(southLat, z) / TILE_PX;

    const tx0 = Math.floor(minWX);
    const tx1 = Math.floor(maxWX);
    const ty0 = Math.max(0, Math.floor(minWY));
    const ty1 = Math.min((1 << z) - 1, Math.floor(maxWY));

    const n = 1 << z;
    const demTiles = new Map();
    const vecTiles = new Map();
    const imgTiles = new Map();
    const jobs = [];

    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const wx = ((tx % n) + n) % n;
        const tkey = `${wx},${ty}`;
        jobs.push(
          getDemTile(z, wx, ty).then((d) => d && demTiles.set(tkey, d)),
          getVecTile(z, wx, ty).then((v) => v && vecTiles.set(tkey, v)),
          getImgTile(z, wx, ty).then((im) => im && imgTiles.set(tkey, im))
        );
      }
    }

    await Promise.all(jobs);
    if (token !== this.buildToken) return; // cancelled by newer request

    this.onLoadProgress(`Crafting ${S}×${S} Minecraft voxel world…`);
    await new Promise((r) => setTimeout(r, 16)); // let HUD paint progress message
    if (token !== this.buildToken) return;

    const sampler = createGridSampler(demTiles, vecTiles, imgTiles, z);

    // Build height, biome & surface classification arrays
    const total = S * S;
    const rawElev = new Float32Array(total);
    const cellInfo = new Array(total);
    let minElev = Infinity;
    let maxElev = -Infinity;

    // Sample world Mercator coords uniformly across grid (keeps Earth shapes exact!)
    const startWX = lonToWorldX(westLon, z);
    const endWX = startWX + (eastLon >= westLon ? lonToWorldX(eastLon, z) - startWX : lonToWorldX(eastLon + 360, z) - startWX);
    const startWY = latToWorldY(northLat, z);
    const endWY = latToWorldY(southLat, z);

    for (let gz = 0; gz < S; gz++) {
      const fz = gz / (S - 1);
      const wy = startWY + (endWY - startWY) * fz;
      const cLat = worldYToLat(wy, z);

      for (let gx = 0; gx < S; gx++) {
        const fx = gx / (S - 1);
        const wx = startWX + (endWX - startWX) * fx;
        const cLon = wrapLon(worldXToLon(wx, z));
        const idx = gz * S + gx;

        const { elevM, vec, img } = sampler.sampleAtLatLon(cLat, cLon);
        rawElev[idx] = elevM;
        if (elevM < minElev) minElev = elevM;
        if (elevM > maxElev) maxElev = elevM;

        cellInfo[idx] = { elevM, vec, img, lat: cLat, lon: cLon };
      }
    }

    // Calculate crisp Minecraft block terrain heights (water level = 4)
    const waterLevel = cfg.waterLevel;
    const baseElev = Math.max(0, Math.min(minElev, 0));
    const maxLandElev = Math.max(40, maxElev);
    const landSpan = Math.max(60, maxElev - Math.max(0, minElev));
    const isMostlyHighland = minElev > 280; // e.g., Everest, Grand Canyon, Alps!

    const heights = new Uint8Array(total);
    const biomes = new Uint8Array(total);
    const blocks = new Uint8Array(total);
    const isWaterArr = new Uint8Array(total);
    const isRoadArr = new Uint8Array(total);
    const isBldgArr = new Uint8Array(total);
    const bldgHeights = new Uint8Array(total);
    const treePlacements = [];
    const urbanNodes = [];

    // Helper for elevation -> voxel Y
    const elevToY = (e, isWater, isRiver) => {
      if (isWater && !isRiver) return waterLevel;
      const norm = isMostlyHighland
        ? Math.max(0, (e - minElev) / landSpan)
        : Math.max(0, (e - baseElev) / Math.max(120, maxLandElev));
      // Mild power curve preserves foothills & makes peaks dramatic!
      const curved = Math.pow(norm, isMostlyHighland ? 0.92 : 0.78);
      const h = waterLevel + 1 + Math.round(curved * cfg.heightCap * this.exaggeration * cfg.elevScale);
      return clamp(h, waterLevel + 1, MAX_Y - 14);
    };

    for (let gz = 0; gz < S; gz++) {
      for (let gx = 0; gx < S; gx++) {
        const idx = gz * S + gx;
        const info = cellInfo[idx];
        const e = info.elevM;
        const eN = gz > 0 ? cellInfo[idx - S].elevM : e;
        const eW = gx > 0 ? cellInfo[idx - 1].elevM : e;
        const slope = Math.hypot(e - eN, e - eW);

        const v = info.vec;
        const im = info.img;
        const cls = classifyEarthCell({
          elevM: e,
          slope,
          lat: info.lat,
          lon: info.lon,
          waterMask: v ? v.water : 0,
          coverMask: v ? v.cover : 0,
          urbanMask: v ? v.urban : 0,
          roadMask: v ? v.road : 0,
          bldgHeight: v ? v.building : 0,
          imgR: im ? im[0] : 0,
          imgG: im ? im[1] : 0,
          imgB: im ? im[2] : 0,
          hasImg: !!im,
          zoom: z,
          gridSeedX: Math.round(info.lon * 1000) + gx,
          gridSeedY: Math.round(info.lat * 1000) + gz,
        });

        biomes[idx] = cls.biome;
        blocks[idx] = cls.block;
        isWaterArr[idx] = cls.isWater ? 1 : 0;

        if (cls.isWater) {
          heights[idx] = cls.isRiver
            ? (isMostlyHighland ? elevToY(e, true, true) - 1 : Math.max(waterLevel, elevToY(e, false, true) - 1))
            : waterLevel;
        } else {
          heights[idx] = elevToY(e, false, false);
        }

        if (cls.isRoad) isRoadArr[idx] = cls.roadClass || 1;
        if (cls.isBuilding) {
          isBldgArr[idx] = 1;
          bldgHeights[idx] = cls.bldgHeight || 8;
        } else if (cls.isUrban && !cls.isWater && !cls.isRoad) {
          urbanNodes.push({ gx, gz, kind: cls.urbanClass || 1 });
        }

        // Queue tree & cactus placement
        if (this.showTrees && !cls.isWater && !cls.isRoad && !cls.isBuilding && !cls.isUrban) {
          const th = hash2D(gx, gz, Math.round(this.center.lat * 100) + 17);
          if (cls.treeChance && th < cls.treeChance * cfg.treeDensity) {
            treePlacements.push({ gx, gz, type: cls.treeType || 'oak', y: heights[idx] + 1 });
          } else if (cls.cactusChance && th < cls.cactusChance) {
            treePlacements.push({ gx, gz, type: 'cactus', y: heights[idx] + 1 });
          }
        }
      }
    }

    // Add crisp shoreline sandy beaches next to water!
    for (let gz = 1; gz < S - 1; gz++) {
      for (let gx = 1; gx < S - 1; gx++) {
        const idx = gz * S + gx;
        if (isWaterArr[idx] || isBldgArr[idx] || isRoadArr[idx]) continue;
        const b = biomes[idx];
        if (b === BIOME.SNOWY_PEAK || b === BIOME.MOUNTAIN || b === BIOME.BADLANDS) continue;
        const nearWater =
          isWaterArr[idx - 1] || isWaterArr[idx + 1] || isWaterArr[idx - S] || isWaterArr[idx + S];
        if (nearWater && heights[idx] <= waterLevel + 2) {
          blocks[idx] = BLOCK.SAND;
          biomes[idx] = BIOME.BEACH;
        }
      }
    }

    // Allocate 3D voxel buffer (Y-up: idx = (y * S + gz) * S + gx)
    const vox = new Uint8Array(S * MAX_Y * S);
    const vIdx = (x, y, z) => (y * S + z) * S + x;

    // 1. Fill terrain columns!
    for (let gz = 0; gz < S; gz++) {
      for (let gx = 0; gx < S; gx++) {
        const idx = gz * S + gx;
        const h = heights[idx];
        const topBlock = blocks[idx];
        const b = biomes[idx];
        const isW = isWaterArr[idx];

        // Bedrock base layer
        vox[vIdx(gx, 0, gz)] = BLOCK.BEDROCK;

        if (isW) {
          const bedH = Math.max(1, h - 2);
          for (let y = 1; y < bedH; y++) vox[vIdx(gx, y, gz)] = BLOCK.STONE;
          vox[vIdx(gx, bedH, gz)] = b === BIOME.DEEP_OCEAN ? BLOCK.GRAVEL : BLOCK.SAND;
          for (let y = bedH + 1; y <= h; y++) {
            vox[vIdx(gx, y, gz)] = topBlock;
          }
        } else {
          // Steep cliff detection: expose real stone faces on steep mountains & Western Ghats!
          const minNb = Math.min(
            gx > 0 ? heights[idx - 1] : h,
            gx < S - 1 ? heights[idx + 1] : h,
            gz > 0 ? heights[idx - S] : h,
            gz < S - 1 ? heights[idx + S] : h
          );
          const steep = h - minNb >= 3;

          for (let y = 1; y < h; y++) {
            if (b === BIOME.BADLANDS) {
              vox[vIdx(gx, y, gz)] = y % 3 === 0 ? BLOCK.TERRACOTTA : y % 3 === 1 ? BLOCK.RED_SAND : BLOCK.SANDSTONE;
            } else if (b === BIOME.DESERT) {
              vox[vIdx(gx, y, gz)] = y >= h - 2 ? BLOCK.SAND : BLOCK.SANDSTONE;
            } else if (b === BIOME.MOUNTAIN || b === BIOME.SNOWY_PEAK || steep) {
              const oh = hash2D(gx, y * 13 + gz, 619);
              vox[vIdx(gx, y, gz)] = oh > 0.92 ? BLOCK.COAL_ORE : oh > 0.7 ? BLOCK.ANDESITE : BLOCK.STONE;
            } else {
              vox[vIdx(gx, y, gz)] = y >= h - 2 ? BLOCK.DIRT : BLOCK.STONE;
            }
          }
          vox[vIdx(gx, h, gz)] =
            steep && !isRoadArr[idx] && b !== BIOME.SNOWY_PEAK && b !== BIOME.BADLANDS && b !== BIOME.DESERT
              ? BLOCK.STONE
              : topBlock;
        }
      }
    }

    // 2. Build Real 3D Trees & Desert Cacti!
    if (this.showTrees) {
      for (const tr of treePlacements) {
        this._stampTree(vox, S, tr.gx, tr.y, tr.gz, tr.type);
      }
    }

    // 3. Build Real 3D Buildings (exact OSM footprints at city/close zoom + charming village houses at region!)
    let buildingBlocks = 0;
    if (this.showBuildings) {
      if (cfg.cityDetail === 'buildings') {
        for (let gz = 1; gz < S - 1; gz++) {
          for (let gx = 1; gx < S - 1; gx++) {
            const idx = gz * S + gx;
            if (!isBldgArr[idx]) continue;
            const baseH = heights[idx];
            const meters = bldgHeights[idx];
            const bh = clamp(
              Math.round(meters / (scaleId === 'close' ? 3.2 : 5.0)),
              2,
              MAX_Y - baseH - 3
            );
            const seed = hash2D(gx >> 1, gz >> 1, 8081);
            const isSkyscraper = bh >= 7;
            const wallBlock = isSkyscraper
              ? (seed > 0.5 ? BLOCK.QUARTZ : BLOCK.CONCRETE_LIGHT)
              : (seed > 0.68 ? BLOCK.CONCRETE_LIGHT : seed > 0.36 ? BLOCK.BRICK : BLOCK.OAK_PLANKS);
            const roofBlock = isSkyscraper
              ? BLOCK.CONCRETE_GRAY
              : (seed > 0.5 ? BLOCK.TERRACOTTA_ROOF : BLOCK.STONE_BRICKS);

            // Check if this voxel is on the building perimeter (for windows!)
            const onEdge =
              !isBldgArr[idx - 1] || !isBldgArr[idx + 1] || !isBldgArr[idx - S] || !isBldgArr[idx + S];

            for (let dy = 1; dy <= bh; dy++) {
              const y = baseH + dy;
              if (y >= MAX_Y - 1) break;
              let blk = wallBlock;
              if (dy === bh) blk = roofBlock;
              else if (onEdge && dy >= 2 && dy % 2 === 0 && (gx + gz) % 2 === 0) {
                blk = hash2D(gx, y, 4242) > 0.32 ? BLOCK.WINDOW_LIT : BLOCK.GLASS_BUILDING;
              }
              vox[vIdx(gx, y, gz)] = blk;
              buildingBlocks++;
            }
          }
        }
      } else {
        // Region / District / World: scatter crisp Minecraft village/city structures inside real urban areas!
        for (const u of urbanNodes) {
          const h = hash2D(u.gx, u.gz, 9091);
          if (h > (u.kind === 2 ? 0.36 : 0.24)) continue;
          const baseH = heights[u.gz * S + u.gx];
          const bh = u.kind === 2 ? 3 + Math.floor(hash2D(u.gx, u.gz, 9092) * 5) : 1 + Math.floor(hash2D(u.gx, u.gz, 9093) * 3);
          const wall = u.kind === 2 ? BLOCK.QUARTZ : (h > 0.1 ? BLOCK.OAK_PLANKS : BLOCK.COBBLESTONE);
          const roof = u.kind === 2 ? BLOCK.CONCRETE_GRAY : BLOCK.TERRACOTTA_ROOF;
          for (let dy = 1; dy <= bh; dy++) {
            const y = baseH + dy;
            if (y >= MAX_Y - 1) break;
            vox[vIdx(u.gx, y, u.gz)] = dy === bh ? roof : (dy === 1 && u.kind === 2 && h > 0.14 ? BLOCK.WINDOW_LIT : wall);
            buildingBlocks++;
          }
        }
        // Always stamp iconic mini Minecraft city clusters at known cities inside bounds!
        const { westLon, eastLon, northLat, southLat } = this.bounds;
        const spanLon = eastLon >= westLon ? eastLon - westLon : eastLon + 360 - westLon;
        for (const lm of KNOWN_LANDMARKS) {
          if (!['city', 'capital', 'town'].includes(lm.kind)) continue;
          if (lm.lat > northLat || lm.lat < southLat) continue;
          let dLon = lm.lon - westLon;
          if (dLon < 0) dLon += 360;
          if (dLon > spanLon) continue;
          const cx = clamp(Math.floor((dLon / spanLon) * (S - 1)), 2, S - 3);
          const cz = clamp(Math.floor(((northLat - lm.lat) / (northLat - southLat)) * (S - 1)), 2, S - 3);
          const isBig = lm.kind === 'city' || lm.kind === 'capital';
          const rad = isBig ? 2 : 1;
          for (let dz = -rad; dz <= rad; dz++) {
            for (let dx = -rad; dx <= rad; dx++) {
              const bx = cx + dx, bz = cz + dz;
              const idx = bz * S + bx;
              if (isWaterArr[idx]) continue;
              const ch = hash2D(bx, bz, 7331);
              if (ch > 0.58) continue;
              const baseH = heights[idx];
              const bh = isBig
                ? (Math.abs(dx) + Math.abs(dz) <= 1 ? 4 + Math.floor(ch * 6) : 2 + Math.floor(ch * 3))
                : 1 + Math.floor(ch * 2);
              const wall = isBig && ch < 0.35 ? BLOCK.QUARTZ : (ch > 0.3 ? BLOCK.OAK_PLANKS : BLOCK.CONCRETE_LIGHT);
              const roof = isBig && ch < 0.35 ? BLOCK.CONCRETE_GRAY : BLOCK.TERRACOTTA_ROOF;
              for (let dy = 1; dy <= bh; dy++) {
                const y = baseH + dy;
                if (y >= MAX_Y - 1) break;
                vox[vIdx(bx, y, bz)] =
                  dy === bh ? roof : (dy % 2 === 0 && isBig ? BLOCK.WINDOW_LIT : wall);
                buildingBlocks++;
              }
            }
          }
        }
      }
    }

    this.voxelData = vox;
    this.cellBiomes = biomes;
    this.cellElevs = rawElev;
    this.cellHeights = heights;

    // Collect floating landmark pins for this world bounds
    this._collectLabels(vecTiles, z, S, heights);

    // Build ultra-fast face-culled AO meshes (3 draw calls total!)
    const stats = this._buildMeshes(vox, S);

    // Re-center camera cleanly when switching location or scale
    if (opts.reframe !== false) {
      this.resetCamera();
    }

    this.onLoadProgress('');
    this.onStats({
      blocks: stats.faces,
      trees: treePlacements.length,
      buildings: buildingBlocks,
      minElev: Math.round(minElev),
      maxElev: Math.round(maxElev),
      gridSize: S,
    });
  }

  _stampTree(vox, S, x, y, z, type) {
    if (x < 2 || x >= S - 2 || z < 2 || z >= S - 2 || y >= MAX_Y - 8) return;
    const vIdx = (px, py, pz) => (py * S + pz) * S + px;
    const setIfAir = (px, py, pz, b) => {
      if (px >= 0 && px < S && pz >= 0 && pz < S && py > 0 && py < MAX_Y) {
        const i = vIdx(px, py, pz);
        if (vox[i] === BLOCK.AIR) vox[i] = b;
      }
    };

    if (type === 'cactus') {
      const h = 2 + Math.floor(hash2D(x, z, 515) * 2);
      for (let dy = 0; dy < h; dy++) setIfAir(x, y + dy, z, BLOCK.CACTUS);
      return;
    }

    const r = hash2D(x, z, 333);
    if (type === 'spruce') {
      const h = 4 + Math.floor(r * 2);
      for (let dy = 0; dy < h; dy++) vox[vIdx(x, y + dy, z)] = BLOCK.SPRUCE_LOG;
      setIfAir(x, y + h, z, BLOCK.SPRUCE_LEAVES);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        setIfAir(x + dx, y + h - 1, z + dz, BLOCK.SPRUCE_LEAVES);
        setIfAir(x + dx, y + h - 2, z + dz, BLOCK.SPRUCE_LEAVES);
      }
      return;
    }

    if (type === 'jungle') {
      const h = 4 + Math.floor(r * 3);
      for (let dy = 0; dy < h; dy++) vox[vIdx(x, y + dy, z)] = BLOCK.OAK_LOG;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          setIfAir(x + dx, y + h - 1, z + dz, BLOCK.JUNGLE_LEAVES);
          if (Math.abs(dx) + Math.abs(dz) <= 1) setIfAir(x + dx, y + h, z + dz, BLOCK.JUNGLE_LEAVES);
        }
      }
      return;
    }

    if (type === 'acacia') {
      const h = 3 + Math.floor(r * 2);
      for (let dy = 0; dy < h; dy++) vox[vIdx(x, y + dy, z)] = BLOCK.OAK_LOG;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          setIfAir(x + dx, y + h, z + dz, BLOCK.ACACIA_LEAVES);
        }
      }
      return;
    }

    // Classic Minecraft Oak Tree!
    const h = 3 + Math.floor(r * 2);
    for (let dy = 0; dy < h; dy++) vox[vIdx(x, y + dy, z)] = BLOCK.OAK_LOG;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        setIfAir(x + dx, y + h - 1, z + dz, BLOCK.OAK_LEAVES);
        if (Math.abs(dx) + Math.abs(dz) <= 1) {
          setIfAir(x + dx, y + h, z + dz, BLOCK.OAK_LEAVES);
        }
      }
    }
  }

  _collectLabels(vecTiles, z, S, heights) {
    const { westLon, eastLon, northLat, southLat } = this.bounds;
    const labels = [];
    const seen = new Set();

    const addIfInside = (name, lat, lon, kind) => {
      const up = name.toUpperCase();
      if (seen.has(up)) return;
      if (lat > northLat || lat < southLat) return;
      let dLon = lon - westLon;
      let span = eastLon - westLon;
      if (span < 0) span += 360;
      if (dLon < 0) dLon += 360;
      if (dLon > span) return;

      const fx = dLon / span;
      const startWY = latToWorldY(northLat, z);
      const endWY = latToWorldY(southLat, z);
      const fz = (latToWorldY(lat, z) - startWY) / (endWY - startWY);
      if (fx < 0.04 || fx > 0.96 || fz < 0.04 || fz > 0.96) return;

      const gx = clamp(Math.floor(fx * (S - 1)), 0, S - 1);
      const gz = clamp(Math.floor(fz * (S - 1)), 0, S - 1);
      const gy = heights[gz * S + gx] + 4;
      seen.add(up);
      labels.push({
        name,
        kind,
        pos: new THREE.Vector3(gx - S / 2 + 0.5, gy, gz - S / 2 + 0.5),
      });
    };

    // High-priority curated landmarks
    for (const lm of KNOWN_LANDMARKS) {
      if (this.scaleId === 'world' && lm.kind === 'town') continue;
      if (this.scaleId === 'close' && (lm.kind === 'country' || lm.kind === 'state' || lm.kind === 'water')) continue;
      addIfInside(lm.name, lm.lat, lm.lon, lm.kind);
    }

    // Center marker if user searched a custom place!
    if (this.customPinName) {
      addIfInside(this.customPinName, this.center.lat, this.center.lon, 'pin');
    }

    // Supplement with live OSM places (up to 10 crisp labels)
    let extra = 0;
    for (const [k, vt] of vecTiles.entries()) {
      if (!vt?.places) continue;
      const [tx, ty] = k.split(',').map(Number);
      const wL = (tx / (1 << z)) * 360 - 180;
      const eL = ((tx + 1) / (1 << z)) * 360 - 180;
      const nLat = worldYToLat(ty * TILE_PX, z);
      const sLat = worldYToLat((ty + 1) * TILE_PX, z);
      for (const pl of vt.places) {
        if (extra >= 10) break;
        if (['village', 'suburb'].includes(pl.kind) && this.scaleId !== 'close' && this.scaleId !== 'city') continue;
        const pLon = wL + (eL - wL) * pl.nx;
        const pLat = nLat + (sLat - nLat) * pl.ny;
        addIfInside(pl.name.toUpperCase(), pLat, pLon, pl.kind);
        extra++;
      }
    }

    this.worldPlaces = labels;
    this._rebuildLabelDOM();
  }

  _rebuildLabelDOM() {
    if (!this.labelContainer) return;
    this.labelContainer.innerHTML = '';
    for (const pl of this.worldPlaces) {
      const el = document.createElement('div');
      el.className = `pin3d pin-${pl.kind}`;
      el.textContent = pl.kind === 'peak' ? `▲ ${pl.name}` : pl.kind === 'pin' ? `⚑ ${pl.name}` : pl.name;
      this.labelContainer.appendChild(el);
      pl.el = el;
    }
  }

  setCustomPin(name) {
    this.customPinName = name;
  }

  _buildMeshes(vox, S) {
    // Clean up old meshes cleanly
    for (const m of [this.opaqueMesh, this.cutoutMesh, this.waterMesh]) {
      if (m) {
        m.geometry.dispose();
        this.worldGroup.remove(m);
      }
    }

    const op = { pos: [], norm: [], uv: [], col: [], idx: [] };
    const cu = { pos: [], norm: [], uv: [], col: [], idx: [] };
    const wa = { pos: [], norm: [], uv: [], col: [], idx: [] };

    const getVox = (x, y, z) => {
      if (x < 0 || x >= S || z < 0 || z >= S || y < 0 || y >= MAX_Y) return BLOCK.AIR;
      return vox[(y * S + z) * S + x];
    };

    const isSolidAO = (x, y, z) => {
      if (x < 0 || x >= S || z < 0 || z >= S || y < 0 || y >= MAX_Y) return 0;
      const b = vox[(y * S + z) * S + x];
      return isOpaqueBlock(b) ? 1 : 0;
    };

    const half = S / 2;
    let faceCount = 0;

    const pushFace = (buf, x, y, z, face, uvRect, aoVals, colorMul = 1.0) => {
      const baseV = buf.pos.length / 3;
      const [u0, v0, u1, v1] = uvRect;
      const uvs = [
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ];

      for (let c = 0; c < 4; c++) {
        const corner = face.corners[c];
        buf.pos.push(x + corner.pos[0] - half, y + corner.pos[1], z + corner.pos[2] - half);
        buf.norm.push(face.dir[0], face.dir[1], face.dir[2]);
        buf.uv.push(uvs[c][0], uvs[c][1]);
        const shade = face.shade * aoVals[c] * colorMul;
        buf.col.push(shade, shade, shade);
      }

      // Flip quad diagonal when needed for artifact-free Minecraft vertex AO!
      if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
        buf.idx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
      } else {
        buf.idx.push(baseV + 1, baseV + 2, baseV + 3, baseV + 1, baseV + 3, baseV);
      }
      faceCount++;
    };

    const pushWaterFace = (x, y, z, face) => {
      const baseV = wa.pos.length / 3;
      const drop = face.name === 'top' ? -0.14 : 0; // authentic Minecraft slightly recessed water surface!
      for (let c = 0; c < 4; c++) {
        const corner = face.corners[c];
        const py = corner.pos[1] === 1 ? y + 1 + drop : y + corner.pos[1];
        wa.pos.push(x + corner.pos[0] - half, py, z + corner.pos[2] - half);
        wa.norm.push(face.dir[0], face.dir[1], face.dir[2]);
        // World-space UV tiling for crisp seamless water animation
        wa.uv.push((x + corner.pos[0]) * 0.5, (z + corner.pos[2]) * 0.5);
      }
      wa.idx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
    };

    for (let y = 0; y < MAX_Y; y++) {
      for (let z = 0; z < S; z++) {
        for (let x = 0; x < S; x++) {
          const b = vox[(y * S + z) * S + x];
          if (b === BLOCK.AIR) continue;

          if (isWaterBlock(b)) {
            for (const f of FACES) {
              const nx = x + f.dir[0];
              const ny = y + f.dir[1];
              const nz = z + f.dir[2];
              const nb = getVox(nx, ny, nz);
              if (nb === BLOCK.AIR && (f.name === 'top' || nx < 0 || nx >= S || nz < 0 || nz >= S)) {
                pushWaterFace(x, y, z, f);
              }
            }
            continue;
          }

          const isCutout = isCutoutBlock(b);
          const buf = isCutout ? cu : op;

          for (const f of FACES) {
            const nx = x + f.dir[0];
            const ny = y + f.dir[1];
            const nz = z + f.dir[2];
            const nb = getVox(nx, ny, nz);

            // Cull internal hidden faces!
            if (isOpaqueBlock(nb)) continue;
            if (isCutout && nb === b && f.name !== 'top') continue;
            // Don't waste faces under bedrock floor
            if (y === 0 && f.name === 'bottom') continue;

            const uvRect = this.atlas.getSlotUV(b, f.name);
            const aoVals = [1, 1, 1, 1];
            if (!isCutout) {
              for (let c = 0; c < 4; c++) {
                const aoOff = f.corners[c].ao;
                const s1 = isSolidAO(x + aoOff[0][0], y + aoOff[0][1], z + aoOff[0][2]);
                const s2 = isSolidAO(x + aoOff[1][0], y + aoOff[1][1], z + aoOff[1][2]);
                const cr = isSolidAO(x + aoOff[2][0], y + aoOff[2][1], z + aoOff[2][2]);
                const level = s1 && s2 ? 0 : 3 - (s1 + s2 + cr);
                aoVals[c] = AO_CURVE[level];
              }
            }

            // Extra subtle height brightness pop for snow & windows
            const boost = b === BLOCK.WINDOW_LIT ? 1.25 : 1.0;
            pushFace(buf, x, y, z, f, uvRect, aoVals, boost);
          }
        }
      }
    }

    const toMesh = (buf, mat, castShadow, receiveShadow) => {
      if (!buf.idx.length) return null;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.norm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
      if (buf.col.length) {
        geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
      }
      geo.setIndex(buf.idx);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      this.worldGroup.add(mesh);
      return mesh;
    };

    this.opaqueMesh = toMesh(op, this.opaqueMat, true, true);
    this.cutoutMesh = toMesh(cu, this.cutoutMat, true, true);
    this.waterMesh = toMesh(wa, this.waterMat, false, true);

    return { faces: faceCount };
  }

  _pickBlock(emit = false) {
    if (!this.opaqueMesh || !this.bounds || !this.voxelData) return;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObject(this.opaqueMesh, false);
    if (!hits.length) {
      this.highlightBox.visible = false;
      return;
    }
    const hit = hits[0];
    const p = hit.point.clone().addScaledVector(hit.face.normal, -0.05);
    const S = this.gridSize;
    const half = S / 2;
    const gx = clamp(Math.floor(p.x + half), 0, S - 1);
    const gy = clamp(Math.floor(p.y), 0, MAX_Y - 1);
    const gz = clamp(Math.floor(p.z + half), 0, S - 1);

    this.highlightBox.position.set(gx - half + 0.5, gy + 0.5, gz - half + 0.5);
    this.highlightBox.visible = true;

    if (emit) {
      const fx = gx / (S - 1);
      const fz = gz / (S - 1);
      const { westLon, eastLon, northLat, southLat } = this.bounds;
      const spanLon = eastLon >= westLon ? eastLon - westLon : eastLon + 360 - westLon;
      const lat = northLat + (southLat - northLat) * fz;
      const lon = wrapLon(westLon + spanLon * fx);
      const idx = gz * S + gx;
      const bId = this.voxelData[(gy * S + gz) * S + gx];
      this.onHoverBlock({
        lat,
        lon,
        elevM: Math.round(this.cellElevs[idx]),
        mcY: 60 + gy,
        biome: BIOME_NAMES[this.cellBiomes[idx]] || 'Terrain',
        block: BLOCK_NAMES[bId] || 'Block',
      });
    }
  }

  _updateLabels() {
    if (!this.showLabels || !this.labelContainer || !this.worldPlaces.length) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const v = new THREE.Vector3();
    for (const pl of this.worldPlaces) {
      if (!pl.el) continue;
      v.copy(pl.pos).project(this.camera);
      if (v.z > 1 || v.z < -1) {
        pl.el.style.display = 'none';
        continue;
      }
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      if (sx < 10 || sx > w - 10 || sy < 10 || sy > h - 10) {
        pl.el.style.display = 'none';
        continue;
      }
      pl.el.style.display = 'block';
      pl.el.style.transform = `translate(${Math.round(sx)}px, ${Math.round(sy)}px) translate(-50%, -100%)`;
    }
  }

  _handleFlyKeys(dt) {
    if (!this.flyMode && !this.keys.size) return;
    const speed = (this.flyMode ? 48 : 34) * dt;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() > 0) forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const move = new THREE.Vector3();

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) move.addScaledVector(forward, speed);
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) move.addScaledVector(forward, -speed);
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) move.addScaledVector(right, speed);
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) move.addScaledVector(right, -speed);
    if (this.keys.has('KeyE') || this.keys.has('Space')) move.y += speed * 0.7;
    if (this.keys.has('KeyQ') || this.keys.has('ShiftLeft')) move.y -= speed * 0.7;

    if (move.lengthSq() > 0) {
      this.camera.position.add(move);
      this.controls.target.add(move);
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    if (!this.active) return;

    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    // Gentle animated drifting clouds
    if (this.showClouds) {
      for (const m of this.cloudGroup.children) {
        m.position.x += dt * 1.4;
        if (m.position.x > 165) m.position.x = -165;
      }
    }

    // Animated flowing Minecraft water UVs!
    this.waterTexture.offset.x = (now * 0.00004) % 1;
    this.waterTexture.offset.y = (now * 0.000025) % 1;

    this._handleFlyKeys(dt);
    this.controls.update();
    this._pickBlock(false);
    this._updateLabels();
    this.renderer.render(this.scene, this.camera);
  }

  capturePNG() {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }
}
