# DD PROD VISUALS

A fast, browser-based music visualizer studio. Pick a template or build a scene from
scratch, drop in a logo / photos / track, assign sound reactions, preview in realtime,
then export video in the size and quality you need.

`developed by DJ ROTBART`

## Run

```bash
npm install
npm run dev
```

Open the URL Vite prints (usually http://localhost:5173). For a production build:

```bash
npm run build
npm start
```

`npm start` runs `server.js`, which is a single Node/Express server that serves both
the built client from `dist/` and all `/api/*` routes (auth, projects, templates,
stats, server-side export). Default port is `4177`; set `PORT` to override.

Deployment entrypoints are all `node server.js`:

- `Procfile` → `web: node server.js`
- `Dockerfile` → `CMD ["node", "server.js"]`
- `package.json` → `"start": "node server.js"`

If a host shows `dist/ not found`, run `npm run build` before starting the server.

## Accounts

- **Admin dashboard** — open `/#/admin` (also linked in the site footer).
  Recovery login: `rotbart01` / `rotbart01`. The seeded DB admin is `admin` / `rotbart01`.
  Set `ADMIN_USERNAME` / `ADMIN_PASSWORD` to override with your own credentials.
  The dashboard manages users (create, verify, reset password, delete), templates,
  pending approvals and shows live stats.
- **User dashboard** — open `/#/dashboard`. Users can register, log in, save studio
  projects to the server, reopen or delete them, and change their password.
  If no SMTP/email API is configured, new accounts are verified automatically so
  login still works.

## What's inside

- **Templates** — Trap City Visualizer 1 (circular logo, two pumping spectrum rings,
  particles rushing toward camera), Neon Horizon, Reel Ready (9:16), Mono Wave,
  Chrome Bloom, and a blank canvas.
- **Studio** — layers panel, click-to-select and drag-to-move canvas, inspector with full
  per-layer controls (drag the X / Y values sideways to scrub position), undo/redo,
  autosave, and a built-in generated demo beat so you can preview instantly.
- **Assets** — upload logo, photos and audio (MP3 / WAV / OGG / M4A / FLAC) or reuse the
  demo track.
- **Reactions** — chain bass / mid / treble / volume / beat / spectrum band to scale,
  rotation, position, opacity, glow, intensity or hue, with per-reaction amount and smoothing.
- **Realtime preview** — WebGL2 renderer with bloom, particles, watermarked output and
  auto quality scaling to hold frame rate.
- **Export** — WebCodecs hardware encode (MP4 or WebM, with AAC / Opus audio), adaptive
  resolution presets for 16:9, 9:16 and 1:1, custom size, 30/60 fps, quality priority
  slider, trim range, turbo mode, and a realtime MediaRecorder fallback. The
  `developed by DJ ROTBART` watermark can be toggled per render.

## Tech

Vite + React + TypeScript, raw WebGL2, Web Audio API, a Web Worker FFT for offline
analysis, MP4/WebM muxers and WebCodecs for fast exports. State is handled with Zustand
and saved to `localStorage`.
