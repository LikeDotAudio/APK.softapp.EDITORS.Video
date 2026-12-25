# Delivery — EDITORS.Video

How it is built, tested and shipped, and where it lands.

← [Wiki home](../README.md)

| Step | What happens | Automated? |
|---|---|---|
| Engine | `SRC/engine` is the youtube-editor repo as a submodule (<https://github.com/LikeDotAudio/youtube-editor>). `git submodule update --init SRC/engine` before a build. | By hand. |
| Vendor | `python3 .apk.scripts/vendor_contract_web.py <app>/vendor/apk-contracts` and `python3 .apk.scripts/vendor_shared_web.py <app>/vendor/apk-softapp`; the `webshared` lane of `.apk.scripts/check.sh` holds them to the source. | By hand. |
| Check | `npm test` — node tests of the bus client, the folders, the media, and the EDL (against `test/fixtures/from-python.edl`, and writing `from-js.edl` exactly), then the Python tests of the ops, runs, the EDL (reading `from-js.edl`) and the voice. | By hand. |
| Worker image | `Docker/Dockerfile` → `worker-video-editor:local`, container `Worker-VIDEO_EDITOR` in project `workers`. Context is this repository (`.dockerignore` trims it to the engine's Python and `SRC/worker/`); the Python runner and `contracts/python` come from APK.plugin.SDK by tag `sdk-v2.5`, with a commit check (`Docker/Dockerfile:23`). Debian bookworm with ffmpeg, ImageMagick + Ghostscript (policy opened for PDF and large scans), python3-opencv + opencv-data, the Liberation fonts and paho-mqtt. No Piper: the voice is Worker-VOICE_SYNTH's. | `docker compose -f PODS/POD.THIN/Softapps/EDITORS/EDITORS.Video/Docker/docker-compose.yml up -d --build` |
| Mounts | `APK_VIDEO_PROJECT` (rw) and `APK_VIDEO_LIBRARY` (ro) from the host; the engine's state is the `workers_video_editor_state` volume. | Set by hand in the shell or `Docker/.env`. |
| Page | The Softapps tree is served by WEB.Frontend-Assets; this page lands at `/APK:Softapps/EDITORS/EDITORS.Video/`. It reads the media from the user's own folders (a Chromium browser saves into them); no file store. | Copy on `up-stack.sh WEB.Frontend-Assets`. |
| Publish | `git push` to the repo's origin; the engine pushes from its own repo; `.apk.scripts/deploy_all.py` pushes every submodule. | By hand. |

## Delivered 2026-11-11 – 2026-11-12

From this repository's own commits (the commit message is the record):

- vendor: apk-contracts web bundle refreshed from contracts/generated/web (report.ts: LogLine + ProblemRecord, System/Problems family) (`d901e7a`)
- vendor/apk-softapp: re-vendored — every problem card is reported through the SDK (ROAD-3695 step 2) (`4059bec`)
- vendor: apk-contracts web bundle refreshed from contracts/generated/web (five report codes, ROAD-3695; unit-gate, ROAD-3684) (`e0aa07e`)
- re-vendor apk-contracts web bundle: contracts 2.4.0 retires APK.audio/Tests/{suite} (ROAD-3729) (`69d2557`)
- pin sdk-v2.4 (ROAD-3731: contracts 2.4.0 published) (`589216f`)
- wiki: lanes, README and smoke result refreshed (wiki.py + smoke.py) (`d8fae1c`)
- docs(smoke): pass — results in the wiki (`1cd5873`)
- Dockerfile: SDK_COMMIT is sdk-v2.4's own (24496d9) — it pinned v2.3's 46bba0a under the v2.4 tag, so the sdk stage's clone check failed every rebuild (`0e11e07`)
- vendor: apk-contracts re-vendored (contracts gained the youtube_audio problem codes, root f013ba68a) (`45c2aa2`)
- vendor/apk-contracts: refresh to contracts/generated/web after ROAD-3759 (contracts split; CHAT_TOPIC origin note) (`0ae9343`)
- vendor: apk-softapp / apk-table re-joined from their parts (one GENERATED banner line; ROAD-3762) (`bf03976`)
- ROAD-3767: js/editor.js split into six classic scripts by its own sections (`8f1b52b`)
- ROAD-3767: Worker-VIDEO_EDITOR image copies the engine's stage folders (`9904a72`)
- ROAD-3767: editor.css / editor.js headers name the engine page by its new name, script-editor.html (`a332e15`)
- Dockerfile: take the runner as the SDK tag holds it — module or package — staged in /out/runner (ROAD-3775) (`37581a6`)

## Releases
- **Released `2.0.0`, tag `v2.0.0`** (2026-11-05, ROAD-3452, the owner's V2) — on `sdk-v2.0` (contracts 2.0.0); every manifest says 2.0.0; GitHub release `v2.0.0`.
