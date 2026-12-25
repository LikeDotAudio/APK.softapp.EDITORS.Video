# Contracts — EDITORS.Video

← [Repo README](../../README.md)

The engine's own contracts are in `SRC/engine/Documentation/`. The generated list of containers and variables is [INTERFACES](../🧩Manual%20and%20Artifacts/INTERFACES.md).

## MQTT

| Topic | Who | QoS / retain | Kept at |
|---|---|---|---|
| `APK.audio/System/Protocols/video_editor/outgoing/job` | page publishes, worker subscribes | 1 / no | `js/videoBus.js:25`, `SRC/worker/apk_worker_video_editor.py:137` |
| `…/video_editor/incoming/result` | worker publishes, page subscribes | 1 / no | `apk_worker_video_editor.py:120` |
| `…/video_editor/incoming/api` | runner self-description | retained | `SRC/worker/agent.toml` |
| `…/video_editor/config` | `config.ini` as JSON | retained | `SRC/worker/config.ini` |
| `…/voice_synth/outgoing/job`, `…/incoming/result` | the engine asks for voice | 1 / no | `SRC/engine/voice_bus.py` |

Job: `{job_id, op, …fields}`. Result: `{schema: 1, job_id, tool: "EDITORS.Video", op, ok, result, error, problem, elapsed_ms}` (`SRC/worker/video_job.py:90`). Each job gets one answer.

## Ops

| op | Fields | Result | Kept at |
|---|---|---|---|
| `ping` | none | `{ok, project, library, mount, problem}` | `video_job.py:154` |
| `saved` | `ep`, `later` | `{ok, queued, planning, later}` | `video_job.py:182` |
| `run` | `ep`, `mode` = `plan` or `render` | `{ok, what}` or `{ok, queued, what}` | `video_job.py:108` |
| `job` | none | `{running, what, log, code}` | `video_job.py:108` |
| `queue` | `all` or `ep` | render queue state | `video_job.py:165` |
| `suggest` | `near, beat, query, exclude[], used[], limit` (1–60) | `{ok, pictures}` | `video_job.py:172` |
| `preview` | `ep`, `shots[]` | `{run_id, state}` | `video_job.py:228` |
| `status` | `run_id` | run record | `video_job.py:188` |

## Page API

- `VideoBus.topicsFor(APKContracts)`, `createClient({bus, topics})`, `op(name, fields)`, `run(name, fields, {onProgress})` (`js/videoBus.js:25`). Default timeout 30 s (`js/videoBus.js:44`).
- `VideoLocal.create(…)`: `pick, restore, reconnect, episodes, episode, ls, delta, history, file, saveEdl, writeTitle` (`js/localProject.js:12`).
- `VideoEdl.build(…)`, `VideoEdl.parse(text)` (`js/edlFile.js:79`, `:135`).

## describe()

Inputs, outputs, controls and problem codes are declared in `js/editor-wiring.js:122`. The codes (`js/editor-wiring.js:119`) are in `contracts/problems/problems.json`. The page connects to a host (CAD or OS) with block type `video_edl` (`js/editor-wiring.js:168`).

## Storage and files

| Item | Content | Kept at |
|---|---|---|
| IndexedDB `apk-video-editor` / `handles` | the two folder handles | `js/localProject.js:29` |
| `localStorage` keys `apk-video-*` | page preferences and place | `js/editor.js:34` |
| `<episode>.edl` | CMX 3600 plus `APK-VIDEO-EDIT 1` block | `js/edlFile.js:24` |
| `titles.json` | episode titles | `js/localProject.js:337` |
| `history/<time>/` | the replaced EDL | `js/localProject.js:319` |
| `display.json` | name, icon, group Design, plugin `video_editor`, services `broker`, `Storage-Portal` | `display.json` |

## Worker settings

`config.ini [video_editor]`: `raise`, `enabled`, `max_job_bytes` 1048576, `max_result_bytes` 1048576, `runs_active` 2, `runs_kept` 64, `quick_lanes` 3, `job_queue` 32 (`SRC/worker/video_job.py:44`). Each number must be above zero. Telemetry: `/status` and `/telemetry` on `127.0.0.1:8241` (`SRC/worker/agent.toml`).

## Worker environment

| Name | Meaning | Kept at |
|---|---|---|
| `APK_VIDEO_ENGINE` | engine folder, default `SRC/engine` | `SRC/worker/apk_worker_video_editor.py:34` |
| `APK_PLUGIN_RUNNER_PATH` | runner library on a bench | `apk_worker_video_editor.py:42` |
| `APK_VIDEO_PROJECT`, `APK_VIDEO_LIBRARY` | host folders or volumes mounted at `/srv/video/project` and `/srv/video/library` (read only) | `Docker/docker-compose.yml` |
| `APK_UID`, `APK_GID` | container user, default 1000 | `Docker/docker-compose.yml` |
| `APK_WORKER_MQTT_HOST`, `APK_WORKER_MQTT_PORT` | give `MQTT_HOST` (default `broker`), `MQTT_PORT` (1883) and `APK_VOICE_BUS` | `Docker/docker-compose.yml` |
| `APK_VIDEO_FILE_STORE` | gives `APK_FILE_STORE`, default `http://Storage-Portal` | `Docker/docker-compose.yml` |
| `APK_MQTT_USERNAME`, `APK_MQTT_PASSWORD`, `APK_NODE`, `APK_IMAGE_REV`, `APK_POD` | broker sign-in and runner identity | `Docker/docker-compose.yml` |

The state volume is mounted at `/srv/video/state`.

## Shared contracts and standards

`apk-contracts` and `apk-softapp` are vendored in `vendor/`. The page also loads `/FrontEnd/shared/apk-bus.js`. CMX 3600 is the interchange format. IFC does not apply: the app saves no model.
