# CRAFTMAP ⛏ — Real Earth as a Minecraft World

CRAFTMAP converts **real-world Earth geography and coordinates** into an authentic **3D Minecraft voxel world** and **pixelated 2D Minecraft cartographic map** — NOT a recolored vector basemap.

## Dual Rendering Engines

### 1. 3D Voxel World (`Three.js` + Face-Culled Chunk Mesher)
- **Authentic 16×16 procedural Minecraft block textures** (`NearestFilter` atlas): grass, savanna, jungle, taiga, swamp, dirt, stone, cobblestone, andesite, sand, sandstone, red sand, terracotta, snow, ice, oak/spruce/jungle/acacia logs & cutout leaves, cactus, farmland, stone roads, bricks, oak planks, quartz, glass, and glowing night windows.
- **4-level Mojang-style vertex Ambient Occlusion (AO)** baked on every exposed block corner for deep, high-graphics contact shading.
- **Animated translucent Minecraft water**, real-time directional sun shadows (`PCFSoftShadowMap`), sky dome gradient, horizon fog, drifting blocky clouds, and square sun/moon.
- **4 shader / lighting modes**: `DAY` (Vibrant), `SUNSET`, `NIGHT` (glowing city windows), and `CLASSIC`.
- **Real 3D structures**: pixelated trees & desert cacti on real forest/jungle/desert areas, plus **real OpenStreetMap building footprints & heights** at `CITY` and `CLOSE` zoom levels.
- **Interactive**: Orbit, zoom, optional **WASD Fly Mode**, click any block to inspect its exact Earth **Lat/Lon, elevation (m), Minecraft Y, biome & block type**, and save PNG snapshots.

### 2. 2D Pixelated Minecraft Map (Custom Canvas2D Slippy-Tile Renderer)
- Renders real Earth slippy tiles at discrete Minecraft block pixels (`64×64` chunky or `128×128` fine) with `image-rendering: pixelated` at every zoom level (`z = 2` to `15`).
- **Two authentic styles**:
  - **Biome World** (Dynmap / Chunkbase look): bright Minecraft-blue oceans, lakes & rivers, sandy beaches, dark-green pixelated tree clusters, gray stone mountains, white snow peaks, golden deserts, and tiny pixelated city roofs & roads with drop shadows.
  - **Minecraft Map** (Mojang filled map item look): vintage parchment tone with Mojang's 3-step north-south slope shading and checkerboard water dithering.
- Click any point on the 2D map and jump straight into it with **Open Spot in 3D**.

## Real-World Data Pipeline (Zero API Keys)
- **Elevation (DEM)**: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Terrarium PNG encoding).
- **Water, Rivers, Forests, Roads, Buildings & Places**: [OpenFreeMap](https://openfreemap.org/) Planet vector tiles (PBF decoded client-side with `pbf` + `@mapbox/vector-tile`).
- **Biome Enrichment**: Esri World Imagery (used to distinguish deserts, badlands, dense forests, dry plateaus, and snow where OSM landcover tags are sparse).
- **Search**: Nominatim / OpenStreetMap.

## Quick Destinations
Built-in hotbar teleports for **Maharashtra**, **Sinnar**, **Mumbai**, **India**, **Mt. Everest**, **Thar Desert**, **Kerala**, **Swiss Alps**, and **Grand Canyon** — plus global search and browser geolocation.

## Run Locally / Deploy
Pure static HTML, CSS, and ES modules — no build step required.
- **Local**: serve the folder with any static server (e.g. `npx serve .` or `python -m http.server`).
- **Vercel**: import the repository, select **Other** as framework preset, and leave the build command empty.

*Minecraft is a trademark of Microsoft/Mojang. This project is an independent real-world voxel visualization and is not affiliated with Mojang or Microsoft.*
