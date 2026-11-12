# Delivery — EDITORS.Video

How it is built, tested and shipped, and where it lands.

← [Wiki home](../README.md)

| Step | What happens | Automated? |
|---|---|---|
| Engine | `SRC/engine` is the youtube-editor repo as a submodule (<https://github.com/LikeDotAudio/youtube-editor>). `git submodule update --init SRC/engine` before a build. | By hand. |
| Vendor | `python3 .apk.scripts/vendor_contract_web.py <app>/vendor/apk-contracts` and `python3 .apk.scripts/vendor_shared_web.py <app>/vendor/apk-softapp`; the `webshared` lane of `.apk.scripts/check.sh` holds them to the source. | By hand. |
| Check | `npm test` — node tests of the bus client, the folders, the media, and the EDL (against `test/fixtures/from-python.edl`, and writing `from-js.edl` exactly), then the Python tests of the ops, runs, the EDL (reading `from-js.edl`) and the voice. | By hand. |
| Worker image | `Docker/Dockerfile` → `worker-video-editor:local`, container `Worker-VIDEO_EDITOR` in project `workers`. Context is this repository (`.dockerignore` trims it to the engine's Python and `SRC/worker/`); the Python runner and `contracts/python` come from APK.plugin.SDK `sdk-v2.0` (commit checked). Debian bookworm with ffmpeg, ImageMagick + Ghostscript (policy opened for PDF and large scans), python3-opencv + opencv-data, the Liberation fonts and paho-mqtt. No Piper: the voice is Worker-VOICE_SYNTH's. | `docker compose -f PODS/POD.THIN/Softapps/EDITORS/EDITORS.Video/Docker/docker-compose.yml up -d --build` |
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

## Releases
- **Released `2.0.0`, tag `v2.0.0`** (2026-11-05, ROAD-3452, the owner's V2) — on `sdk-v2.0` (contracts 2.0.0); every manifest says 2.0.0; GitHub release `v2.0.0`.
