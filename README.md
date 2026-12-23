# CRAFTMAP ⛏

CRAFTMAP turns real-world geography into a chunky, pixelated block-world map inspired by Minecraft map art. It keeps real Earth coordinates and lets you search and explore places around the world.

## Features
- Pixelated rendering mode using MapLibre's configurable canvas pixel ratio, plus a smooth mode.
- Real-world global map data from OpenFreeMap / OpenStreetMap.
- Terrain elevation and hillshade from AWS Terrain Tiles (Terrarium encoding), where available.
- Minecraft-inspired palette for water, forests, grasslands, roads, and buildings.
- Optional 3D building footprints at city zoom levels.
- Globe and flat projections.
- Worldwide place search using Nominatim.
- Browser geolocation, zoom, rotation, and 3D camera tilt.

## Run locally
Open `index.html` in a modern browser. For best results, serve the folder with a static HTTP server. Browser geolocation generally requires HTTPS or localhost.

## Deploy
Static website. On Vercel, import this repository, choose **Other** as the framework preset, and leave the build command empty.

## Data and service attribution
- Map data and geographic features: © OpenStreetMap contributors.
- Basemap style and vector tiles: OpenFreeMap.
- Place search: Nominatim / OpenStreetMap.
- Elevation tiles: AWS Terrain Tiles (Terrarium format).

External tile and geocoding services have their own availability, usage policies, and rate limits. Terrain and 3D building detail depend on data coverage and zoom level.

This is a Minecraft-inspired visual style, not a Minecraft world generator. The project is not affiliated with Mojang or Microsoft. Minecraft is a trademark of Microsoft.
