# Linksmith

Design golf holes, play them in 3D, collect your favorites, and build them into courses. It runs on your phone as an installable web app with no build step and no server.

## Put it on GitHub Pages

1. Create a new repository on GitHub (for example `linksmith`).
2. Upload everything in this folder to the repository root: `index.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `courses/`, `textures/` and `icons/`. You can drag the files onto the repo page with **Add file → Upload files**, or use GitHub Desktop.
3. In the repo, open **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, pick `main` and `/ (root)`, then save.
4. After a minute your game is live at `https://<your-username>.github.io/<repo-name>/`.

## Install on your iPhone

1. Open the GitHub Pages link in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Launch it from the home-screen icon from then on.

The home-screen app has its **own storage**, separate from Safari. Everything you create inside it (holes, collection, courses, scores, settings) stays in that installed app. Holes made in a regular Safari tab won't appear there, so do your designing from the icon. Deleting the home-screen icon deletes its data, so use **Settings → Export backup** now and then.

## Updating the game

Upload the changed files to the same repository. The app checks the network first, so the next launch picks up the new version, and your saved data is not touched. If the signal is too weak to load in a few seconds, it opens the copy saved on your phone instead and picks up the new version another time. If you change `sw.js`, also change `VERSION` at the top of the file.

The bottom of **Settings** shows the version and date your phone is running, from `js/core/version.js`. If it still shows the old one after an update, close the game and open it again.

If something breaks, use **Settings → Copy error report** and paste the result into a message. The game never sends it anywhere by itself.

## How the code is organized

| Folder | What's in it |
|---|---|
| `js/core/` | Data tables (surfaces, climates, clubs), hole model and generator, terrain compiler, 2D painter, storage, sharing, audio, haptics |
| `js/game/` | 3D engine, scene builder, procedural models, ball physics, swing input, play session |
| `js/editor/` | The hole designer |
| `js/ui/` | Menus, library, courses, stats, settings, UI toolkit |
| `js/vendor/` | Three.js r170 (local copy so the app works offline) |
| `textures/` | Photo textures for grass, sand, leaves and bark, plus the golfer model |
| `courses/` | Replicas of real courses, added from the Courses screen (listed in `js/core/realcourses.js`) |

To test locally, serve the folder with any static web server (the import map and service worker need `http://`, not `file://`).

## Course data credits

`courses/tpc-michigan.json` is an unofficial replica of TPC Michigan, made from:

- Tee, aim-point and pin positions and the scorecard: [ProVisualizer](https://www.provisualizer.com/courses/tpcmichigan.php)
- Fairways, greens, bunkers, tees, water, paths and boundaries: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License (ODbL)
- Ground heights: USGS 3D Elevation Program (public domain)
- Tree positions and heights: High Resolution Canopy Height Map by Meta and World Resources Institute (CC BY 4.0)

## Texture credits

The files in `textures/` were made from public-domain (CC0) photo scans: Grass004, Grass005, Ground055S, LeafSet019, LeafSet024 and Foliage001 from [ambientCG](https://ambientcg.com), and bark_brown_02 and pine_bark from [Poly Haven](https://polyhaven.com).

The golfer (`golfer.bin`, `golfer.webp`, `golfer_n.webp`) is adapted from the [Microsoft Rocketbox Avatar Library](https://github.com/microsoft/Microsoft-Rocketbox), used under the MIT license. Keep `textures/LICENSE-golfer.txt` with the game.
