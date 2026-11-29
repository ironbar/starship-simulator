# Assets and reuse

| Asset | Attribution and origin | Local path |
| --- | --- | --- |
| Starship S25 and Booster 9 exterior | [Clarence365](https://sketchfab.com/3d-models/spacex-starship-ship-s25-booster-9-f76be07d358f454b8396d4e8f1cc5329), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), via the [Starship Catch Simulator asset redistribution](https://github.com/DionisMuzenitov/starship-catch-sim/blob/main/ASSETS.md). Scaled, cleaned, rematerialized, and adapted to procedurally modeled engines and flight hardware. | `src/assets/starship-hulls*.glb` |
| Starship HLS exterior | Original procedural model based on the [SpaceX artist’s concepts published by NASA](https://www.nasa.gov/directorates/esdmd/artemis-campaign-development-division/human-landing-system-program/nasa-spacex-illustrate-key-moments-of-artemis-lunar-lander-mission/). | `src/scene.ts` |
| Launch tower, tank farm, engine and exhaust geometry, vapor | Original procedural meshes and effects. Vapor billows use offline volume-rendered textures. | `src/scene.ts`, `src/assets/fx/` |
| Gulf Coast at dawn | Generated using OpenAI image generation as an illustrative coastal panorama. Cropped as needed by the renderer and compressed to WebP. | `src/assets/coastal-dawn.webp` |
| Inter | The Inter Project Authors. SIL Open Font License 1.1, bundled via Fontsource. | `public/licenses/inter.txt` |
| IBM Plex Mono | IBM Corp. SIL Open Font License 1.1, bundled via Fontsource. | `public/licenses/ibm-plex-mono.txt` |
| Barlow Condensed | The Barlow Project Authors. SIL Open Font License 1.1, bundled via Fontsource. | `public/licenses/barlow-condensed.txt` |
| Interface icons | Lucide contributors. Notices for the Lucide and Feather portions are in the bundled license. | `public/licenses/lucide.txt` |

The coastal panorama prompt requested empty Boca Chica tidal flats, with a low horizon, no infrastructure or vehicle, and slate clouds with copper dawn light. The panorama is retained as an original project asset. The flight view uses georeferenced imagery in both renderers.

## Planetary rendering and sound

| Asset | Attribution and origin | Local path |
| --- | --- | --- |
| Global land outlines | [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), public-domain 1:110m land vectors redistributed by World Atlas. Project code and notice included with the build. | `src/globe.ts`, `public/licenses/world-atlas.txt`, `public/licenses/topojson-client.txt` |
| Lunar surface | [NOAA Science On a Sphere Moon](https://sos.noaa.gov/catalog/datasets/moon/), a global image mosaic. | `src/assets/earth/moon.webp` |
| Martian surface | [NOAA Science On a Sphere Mars](https://sos.noaa.gov/catalog/datasets/mars/), the USGS Viking global color mosaic, converted to WebP with meridian alignment adjusted to the map. | `src/assets/earth/mars.webp` |
| Lighting and atmosphere | Procedural scattering, solar disk, and twilight lighting. | `src/globe.ts`, `src/planet-view.ts`, `src/software-renderer.ts` |
| Engine and mission sounds | Original browser-synthesized noise and tones. | `src/audio.ts` |


## Georeferenced Earth imagery and elevation

| Data | Source and processing | Local path |
| --- | --- | --- |
| Global Earth and selected regional textures | NASA EOSDIS Global Imagery Browse Services, Blue Marble Next Generation. Blue Marble imagery by NASA Earth Observatory and NASA Goddard Space Flight Center. EPSG:4326 imagery exported for the globe, Gulf of Mexico, Florida's Space Coast, Pamplona, and the surrounding Navarra region, then converted to WebP. The Pamplona close-up blends Blue Marble with the December 2000 Landsat WELD annual true-color composite, courtesy of NASA EOSDIS GIBS and the USGS Landsat archive. | `src/assets/earth/*.webp` |
| Elevation | Mapzen Terrain Tiles, accessed November 27, 2026. Terrarium z11 tiles sampled to a 65×65 local grid. Airborne coastal zones use USGS 3D Elevation Program and NOAA ETOPO1, and European coverage includes EU-DEM layers and SRTM products. Elevations sampled, rounded, and blended at the region boundaries. | `src/assets/earth/elevation.json` |

The Pamplona landing mesh uses a 4096 × 4096 mosaic from the [PNOA orthophoto WMS](https://www.ign.es/wms-inspire/pnoa-ma), © SCNE, Instituto Geográfico Nacional and Comunidad Foral de Navarra, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). A second 2048 × 2048 PNOA crop adds roughly 3 m per texel around the city center. The Cape Canaveral landing mesh uses the 2500 × 2500 NASA GIBS December 2000 Landsat WELD crop. Both crops were re-encoded as WebP. Away from the bundled landing meshes, the flight view requests overlapping NASA GIBS Landsat WELD patches and retains the bundled global imagery while requests are pending or unavailable.

Europe terrain data produced using Copernicus data and information funded by the European Union, EU-DEM layers. SRTM terrain data courtesy of the U.S. Geological Survey. United States terrain data courtesy of the U.S. Geological Survey 3D Elevation Program. Global ETOPO1 terrain data courtesy of the U.S. National Oceanic and Atmospheric Administration.

[NASA imagery usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) · [NASA GIBS imagery access documentation](https://nasa-gibs.github.io/gibs-api-docs/access-basics/) · [Mapzen Terrain Tiles dataset](https://registry.opendata.aws/terrain-tiles/) · [Mapzen terrain source notices](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)

## Orbital weather and Boca Chica detail

- The orbital surface uses 24 overlapping 3840 × 2880 NASA GIBS Blue Marble tiles, with separate 6144 × 6144 composites along the Gulf and Caribbean approach. The regional composites blend Blue Marble water color with higher-resolution USGS Landsat WELD land detail.
- South Texas and Matamoros blend NASA GIBS Blue Marble and USGS Landsat WELD true-color composites. The detailed Boca Chica tile uses USDA National Agriculture Imagery Program (NAIP) 2022 imagery from the Texas Geographic Information Office. The wider Starbase tile uses the [USGS National Map Imagery Only service](https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer). A 4096 × 3542 USDA NAIP natural-color orthophoto from the [USGS NAIP Imagery service](https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer) covers 2.7 × 2.3 km around the pads at approximately 0.66 m per texel. Its offshore edge fades into the wider Starbase imagery to avoid a visible seam from sun glint. Overlapping crops blend continuously from launch-site detail to Gulf and global imagery. The launch facilities use 3D models.
- Orbital cloud structure uses grayscale samples from the [NASA EOSDIS GIBS](https://www.earthdata.nasa.gov/data/tools/gibs) NOAA-20 VIIRS Corrected Reflectance (True Color) layer. The three periodic channels use 6° × 6° ocean scenes from 2024-05-04 (135°W–129°W, 21°N–27°N) and 2024-05-06 (42°W–36°W, 30°N–36°N and 125°W–119°W, 18°N–24°N). The cloud samples are reused for high-resolution structure within the global density mask.
- The global cloud mask uses the [8192 × 4096 Earth clouds texture](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_8k_earth_clouds.jpg) by Solar System Scope. It was converted to a single-channel density map, filtered for the camera view, and mapped to separate cloud elevations. The weather is a fixed illustrative snapshot.
- The Mercury, Venus, Jupiter, Saturn, Uranus, Neptune, and Sun maps and Saturn ring profile use [Solar System Scope textures](https://www.solarsystemscope.com/textures/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They were converted to WebP. The ring image was reduced to a radial profile and Neptune's saturation was reduced.
- Solar lighting follows the simulation epoch.

## Additional moon maps

- Phobos and Deimos use the [Caltech/JPL/USGS Viking mosaics](https://maps.jpl.nasa.gov/tmaps/mars.html). The maps are lightly tinted and converted to WebP.
- Io, Europa, Ganymede, and Callisto use the [JPL Voyager/Galileo mosaics](https://maps.jpl.nasa.gov/tmaps/jupiter.html), processed by JPL/Caltech and USGS, converted to WebP.
- Titan uses the [Cassini ISS global 938 nm mosaic, PIA22770](https://science.nasa.gov/resource/titan-mosaic-the-surface-under-the-haze/) (NASA/JPL-Caltech/University of Arizona), with illustrative color. The source mosaics have varying coverage and resolution.
