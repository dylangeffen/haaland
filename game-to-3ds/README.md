# Game → 3DS

A web app that turns a game's **source code** into a Nintendo 3DS homebrew
title. Upload the files, the AI searches every function and rewrites the game
in C for libctru/citro2d, the server compiles it with devkitARM, and you get a
`.cia` to install with FBI (plus a `.3dsx` for the Homebrew Launcher, the full
devkitPro project, and a port report explaining what happened to each
function).

```
upload ─▶ extract ─▶ scan functions ─▶ AI analysis ─▶ AI port (C) ─▶ 3DS project
       ─▶ make (devkitARM, AI repairs compile errors) ─▶ bannertool + makerom ─▶ .cia
```

## Honest limits

- It ports **source code**, not binaries. ROMs, `.exe`, `.apk`, Unity builds and
  the like contain no functions to read.
- Small and medium 2D games (Pong, Snake, Breakout, platformers, puzzle games,
  shooters, PICO-8 / LÖVE / canvas games) port well. Large engine projects come
  back as a *partial* or *minimal* port with a list of dropped features.
- Sprites and sounds are recreated as coloured shapes and system-font text; the
  original assets are copied into `romfs/assets/` for reference only.
- Installing a `.cia` needs a 3DS with custom firmware. A `.3dsx` only needs the
  Homebrew Launcher.

## Run it

### Windows app (GameTo3DS.exe)

A single-file Windows build lives on the GitHub Releases page, and the
download site in `site/` (for `yijdsfgjsgfueagftudsfgyuesfgewuyfgyeifgiyeugyhfui.com`)
links to it:

```
https://github.com/dylangeffen/haaland/releases/latest/download/GameTo3DS.exe
```

Double-click it: it starts the server, opens `http://localhost:3000`, and asks
for your Anthropic API key once (saved in `%LOCALAPPDATA%\GameTo3DS\config.json`).
For compiling and `.cia` output on Windows, install
[devkitPro](https://devkitpro.org/wiki/Getting_Started) with `3ds-dev` and copy
`makerom.exe` and `bannertool.exe` into `C:\devkitPro\tools\bin`.

Build it yourself with `npm run build:exe:win` (from any OS; it downloads the
matching Windows Node binary) or `npm run build:exe` for the current OS. Pushing a
tag such as `v0.1.0` runs `.github/workflows/release-exe.yml`, which builds the
exe on a Windows runner and attaches it to a GitHub Release. The download site
is deployed to GitHub Pages by `.github/workflows/deploy-download-site.yml`
(manual trigger); point the domain's DNS at GitHub Pages and keep `site/CNAME`.

### With Docker (full pipeline, recommended for servers)

```bash
cd game-to-3ds
ANTHROPIC_API_KEY=sk-ant-... docker compose up --build
# open http://localhost:3000
```

The image is based on `devkitpro/devkitarm` and adds `makerom` (Project_CTR)
and `bannertool`, so compile and `.cia` packaging both work.

### Locally

```bash
cd game-to-3ds
npm install
export ANTHROPIC_API_KEY=sk-ant-...
npm start           # http://localhost:3000
```

Without devkitPro installed the compile/package stages are skipped: you still get
the analysis, the function map and a ready-to-build project zip. Install
[devkitPro](https://devkitpro.org/wiki/Getting_Started) with the `3ds-dev`
group plus `makerom` and `bannertool` on the `PATH` to get `.cia` output locally.

### Offline smoke test

```bash
AI_PROVIDER=mock npm start   # canned Pong port, no API key needed
npm test                      # unit + HTTP end-to-end test with the mock provider
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ANTHROPIC_API_KEY` | – | Anthropic API key (or log in with `ant auth login`) |
| `AI_PROVIDER` | `claude` | `claude` or `mock` |
| `CLAUDE_MODEL` | `claude-opus-5` | Model used for analysis, porting and repairs |
| `CLAUDE_EFFORT` | `high` | `low` … `max` |
| `CLAUDE_FALLBACKS` | `on` | Server-side refusal fallback (`off` to disable) |
| `CLAUDE_MAX_TOKENS` | `64000` | Output cap per AI call |
| `MAX_REPAIR_ROUNDS` | `3` | Compile-error repair attempts |
| `MAX_UPLOAD_MB` | `64` | Per-file upload limit |
| `MAX_PARALLEL_JOBS` | `1` | Concurrent conversions |
| `JOBS_DIR` | `./jobs` | Where uploads, projects and artifacts are stored |
| `DEVKITPRO` / `DEVKITARM` | `/opt/devkitpro` | Toolchain location |
| `PORT` | `3000` | HTTP port |

## API

- `GET /api/health` – provider and toolchain status
- `POST /api/jobs` – multipart: `files[]`, `paths[]` (relative paths), `title`, `author`, `hints`; returns `{id}`
- `GET /api/jobs/:id` – job state, log, analysis
- `GET /api/jobs/:id/events` – Server-Sent Events stream (`log`, `stage`, `finished`)
- `GET /api/jobs/:id/download/(cia|threedsx|project|report)`

## Install on the 3DS

1. Copy the `.cia` to the SD card.
2. Open **FBI** → *SD* → select the file → *Install CIA*.
3. Launch it from the HOME menu. **START** quits.

## Layout

```
server.js          Express app + job pipeline
lib/inventory.js   language/engine detection and function scanner
lib/ai.js          Claude calls (analysis, port, repair) with structured output
lib/mock.js        offline provider with a real citro2d Pong
lib/scaffold.js    Makefile / app.rsf / icon / banner / audio generation
lib/build.js       make, bannertool, makerom
lib/jobs.js        job registry + SSE
templates/         devkitPro Makefile and makerom RSF
public/            the website
samples/pong-js    a sample game to try
```
