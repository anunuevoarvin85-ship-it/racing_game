# Coastline Run: Folder Guide

This guide describes the files and folders in the Coastline Run project. For launch and installation steps, see [README.md](./README.md).

## Game files

- `index.html` — The app page and its interface: menus, car and track selectors, settings, race HUD, touch controls, pause screen, and results screen.
- `game.js` — The game logic. It builds the Three.js scene, tracks, cars, AI racers, controls, race timing, settings, generated audio, and install prompt.
- `style.css` — Layout and visual styling for the game, including phone-sized landscape and portrait-orientation behavior.

## Offline app and artwork

- `manifest.webmanifest` — PWA metadata, including the app name, launch page, landscape preference, display mode, colors, and icon references. It is strict JSON, so it cannot contain comments.
- `service-worker.js` — Registers the offline cache, removes outdated caches, serves cached files when offline, and refreshes pages when online.
- `icon.svg` — Scalable launcher artwork and browser tab icon.
- `icon-192.png` — 192-by-192 app icon for browsers and home-screen shortcuts.
- `icon-512.png` — 512-by-512 app icon, including a maskable version for supported launchers.

## Local server and bundled library

- `serve.ps1` — Starts a small Windows PowerShell web server at `http://localhost:8000/`. Use it instead of opening `index.html` directly; HTTPS hosting is required to install the PWA on an Android phone.
- `vendor/three.module.js` — Local copy of Three.js 0.170.0, used to render the game without downloading the library at runtime.
- `vendor/THREE-LICENSE.txt` — MIT license notice for the bundled Three.js library.

## Project documentation

- `README.md` — How to run the game locally, install it from a secure HTTPS site, play offline, and use its generated audio.
- `README-FILES.md` — This inventory of project files.

## VS Code settings

These files are existing C/C++ editor and debugger configuration. They are not needed to run the browser game.

- `.vscode/settings.json` — C/C++ Runner compiler, warning, and search preferences.
- `.vscode/launch.json` — C/C++ debugger launch configuration.
- `.vscode/c_cpp_properties.json` — C/C++ IntelliSense compiler and include-path configuration.

Game settings and best lap times are saved in the browser's local storage; they are not separate files in this folder.
