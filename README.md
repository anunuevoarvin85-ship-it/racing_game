# Coastline Run

## Run locally

Serve this folder over HTTP rather than opening `index.html` directly. In PowerShell, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```

Then open `http://localhost:8000` in a browser. Press Ctrl+C in PowerShell to stop the server. Three.js is bundled locally in `vendor/`, so the game itself does not load external assets.

## Install and play offline

Service workers and PWA installation require a secure origin: HTTPS, or `localhost` on the same device. Host the folder on an HTTPS site, open Coastline Run once while online, and wait for **Offline cache is ready** in Settings. Then use the browser's install prompt or its **Add to Home Screen** menu. The first visit must be online to cache the app; later launches can work offline.

On Android, accessing a computer's `http://` network address is not considered `localhost`; use an HTTPS host to install the game on the phone.

## Sound

Music and engine, nitro, and collision effects are synthesized in the browser. Audio starts after the first race-start gesture to satisfy mobile browser audio restrictions. Volume controls are in Settings.
##
