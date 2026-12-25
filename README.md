# 🎬 EDITORS.Video — Video Editor

A general editor for narrated picture documentaries: a **project** (a folder with a `style.json` and one folder per
episode: its script, edit decision list and your edits) cut from a **media library** (the picture archive the episodes
show). Each episode is a timeline of shots — pictures with slow camera moves, stack-ups, cross-fades, title cards — cut
on the words of its voice-over. You edit on the page; planning, rendering and previews run on **Worker-VIDEO_EDITOR**,
a POD.workers worker that answers on the MQTT bus and has no port.

**The media stays on your computer.** The page opens the project and the library from your own folders (the File
System Access API; a Chromium browser saves into them) and shows everything from there; Save writes the episode's
**EDL** — CMX 3600 with the edit in a versioned comment block — into its folder, and Open EDL… takes it back. The worker
reads the same folders through its bind mounts and answers with paths in the project; nothing is uploaded.

It grew out of the Ward-Beck series editor (youtube-editor). That engine is this repo's `SRC/engine` — a git submodule,
<https://github.com/LikeDotAudio/youtube-editor> — generalized so that what was particular to one series lives in that
series' `style.json`, and its routes are one module (`SRC/engine/ops.py`) its own standalone server and this worker both
call.

## Why it exists

The editor was a desktop tool: `editor.py` served the page and the pictures off one machine's disk. On the bench the
page is a softapp that reads your folders itself, and the work a browser cannot do (ffmpeg and OpenCV renders, face
detection for moves, the voice through voice_synth, the picture-suggestion index) is a worker on the bus — without a
port of its own, and without the media ever leaving the computer.

## What is in the repo

| Path | What |
|---|---|
| `index.html`, `css/editor.css`, `js/editor.js` | The editor page (moved from the engine's `script-editor.html`, behaviour kept); `js/editor.js` holds the state, loading and clock, then `js/editor-viewer.js`, `editor-timeline.js`, `editor-inspector.js`, `editor-saving.js` and `editor-wiring.js` load in that order |
| `js/localProject.js` | The project and the library from your own folders (File System Access API, handles kept in IndexedDB) |
| `js/media.js` | Every file the page shows, by object URL; thumbnails drawn in the browser; `url()` stays synchronous |
| `js/edlFile.js` | The saved EDL (CMX 3600 + the edit block), the twin of `SRC/engine/edl_file.py` |
| `js/videoBus.js` | The page's one door to the worker: compute ops as jobs on the bus, runs followed with `status` |
| `vendor/` | `apk-contracts`, `apk-softapp` — vendored by the `.apk.scripts` vendor tools, never by hand |
| `SRC/engine/` | The engine (submodule): build, render, voice, `ops.py` |
| `SRC/worker/` | The worker: runner glue, the compute-ops dispatcher, `config.ini`, `agent.toml` |
| `Docker/` | `Worker-VIDEO_EDITOR`'s image and compose stack (project `workers`) |
| `SRC/tests/`, `test/` | Python tests (ops, runs, the EDL, voice) and node tests (bus client, folders, media, the EDL); `test/fixtures/` holds an EDL each side wrote |

## Run it

```bash
git submodule update --init SRC/engine
export APK_VIDEO_PROJECT=/abs/path/to/project      # style.json + Episode … folders (read-write)
export APK_VIDEO_LIBRARY=/abs/path/to/library      # the picture archive (read-only)
docker compose -f PODS/POD.THIN/Softapps/EDITORS/EDITORS.Video/Docker/docker-compose.yml up -d --build
```

Unset, the two are empty named volumes: the worker comes up, answers `ping` with `project: false`, and every project op
answers `video_editor_project_missing`. The container runs as `APK_UID`/`APK_GID` (default 1000), so nothing it writes
into the project is root-owned. Open the softapp from the OS (menu group **Design**) and press 📂 **Folders** to open
the same two folders on this computer.

```bash
mosquitto_sub -h 127.0.0.1 -t 'APK.audio/System/Protocols/video_editor/incoming/result' -C 1 &
mosquitto_pub -h 127.0.0.1 -t 'APK.audio/System/Protocols/video_editor/outgoing/job' -m '{"job_id":"t1","op":"ping"}'
```

## Tests

```bash
npm test          # node --test test/*.test.mjs, then python3 -m unittest discover -s SRC/tests
```

## Documentation

- [Manual](Documentation/%F0%9F%A7%A9Manual%20and%20Artifacts/MANUAL.md) · [Contracts](Documentation/%F0%9F%A4%9DStandards%20and%20Protocols/CONTRACTS.md) · [Character](Documentation/%F0%9F%8F%9BPhilosophy/CHARACTER.md) · [Development ideas](Documentation/%F0%9F%92%A1Notes%20and%20Ideas/DEVELOPMENT-IDEAS.md)
- [Principles](Documentation/🏛Philosophy/PRINCIPLES.md) — the rules, each pointed at the code that keeps it.
- [Architecture](Documentation/🧩Manual%20and%20Artifacts/ARCHITECTURE.md) — the ops with their shapes, runs, media, settings.
- [Delivery](Documentation/🌍Publishing/DELIVERY.md) — how the worker is built and where it lands.

<!-- wiki:smoke -->
**Smoke test** — ✅ PASS 3/3 since 2026-11-12 00:40 EST — [results](Documentation/%F0%9F%A7%A9Manual%20and%20Artifacts/SMOKE.md)
<!-- /wiki:smoke -->
