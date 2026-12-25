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

Job: `{job_id, op, …fields}`. Result: `{schema: 1, job_id, tool: "EDITORS.Video", op, ok, result, error, problem, elapsed_ms}` (`SRC/worker/video_job.py:86`). Each job gets one answer.

## Ops

| op | Fields | Result | Kept at |
|---|---|---|---|
| `ping` | none | `{ok, project, library, mount, problem}` | `video_job.py:154` |
| `saved` | `ep`, `later` | `{ok, queued, planning, later}` | `video_job.py:182` |
| `run` | `ep`, `mode` = `plan` or `render` | `{ok, what}` or `{ok, queued, what}` | `video_job.py:106` |
| `job` | none | `{running, what, log, code}` | `video_job.py:107` |
| `queue` | `all` or `ep` | render queue state | `video_job.py:165` |
| `suggest` | `near, beat, query, exclude[], used[], limit` (1–60) | `{ok, pictures}` | `video_job.py:172` |
| `preview` | `ep`, `shots[]` | `{run_id, state}` | `video_job.py:228` |
| `status` | `run_id` | run record | `video_job.py:188` |

## Page API

- `VideoBus.topicsFor(APKContracts)`, `createClient({bus, topics})`, `op(name, fields)`, `run(name, fields, {onProgress})` (`js/videoBus.js:25`). Default timeout 30 s (`js/videoBus.js:44`).
- `VideoLocal.create(…)`: `pick, restore, reconnect, episodes, episode, ls, delta, history, file, saveEdl, writeTitle` (`js/localProject.js:12`).
- `VideoEdl.build(…)`, `VideoEdl.parse(text)` (`js/edlFile.js:79`, `:135`).

## describe()

Inputs, outputs, controls and problem codes are declared in `js/editor-wiring.js:122`. The codes (`js/editor-wiring.js:119`) are in `contracts/problems/problems.json`. The page connects to a host (CAD or OS) with block type `video_edl` (`js/editor-wiring.js:174`).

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

## Envelope limits and runs

- A job over `max_job_bytes`, a job that is not a JSON object, or one with no `job_id` gets `ok: false`, `problem: bad_input`; `job_id` can be null (`SRC/worker/video_job.py:111`). An answer over `max_result_bytes` is refused (`:139`).
- A run id is `r` and 12 hex digits. A run record is `{run_id, op, state: running|done|failed, progress, result, error, problem, started, ended}` (`video_job.py:51`, `:203`).
- A full lane answers `video_editor_busy` at once (`apk_worker_video_editor.py:73`). `ping` carries `problem: video_editor_project_missing` when the project has no `style.json` (`video_job.py:154`).
- `suggest` limit default is 18 (`video_job.py:176`).

## Worker process

| Item | Value | Kept at |
|---|---|---|
| Runner call | `runner.main(token="video_editor", pod="POD.THIN", kind="worker", manifest="agent.toml")` | `apk_worker_video_editor.py:196` |
| Self-test checks | `landing_spots_build`, `config_section_still_names_this_module`, `a_ping_round_trips_through_the_engine` | `apk_worker_video_editor.py:162` |
| Image | `worker-video-editor:local`, container `Worker-VIDEO_EDITOR`, compose project `workers`, no published port | `Docker/docker-compose.yml:28` |
| Volumes | `workers_video_editor_project`, `_library`, `_state` when no host folder is named | `Docker/docker-compose.yml:73` |
| Networks | `workers`, and external `apk-audio_default` | `Docker/docker-compose.yml:84` |
| Health check | `apk-plugin-health` | `Docker/docker-compose.yml:65` |
| SDK | `APK.plugin.SDK` tag `sdk-v2.5`, commit checked | `Docker/Dockerfile:22` |
| Image environment | `APK_VIDEO_ENGINE, APK_VIDEO_PROJECT, APK_VIDEO_LIBRARY, APK_VIDEO_STATE, MAGICK_TEMPORARY_PATH, PYTHONPATH, HOME, XDG_CACHE_HOME` | `Docker/Dockerfile:72` |

## Page URL, events and in-page formats

| Contract | Content | Kept at |
|---|---|---|
| Query string | `?ep=&shot=&tab=picture|move|timing|beat&key=&t=` | `js/editor.js:116` |
| Keyboard | Space, J K L, I O (Alt clears), arrows, Home, End, Delete, P, Esc, Ctrl+L, Ctrl+S, Ctrl+Shift+S | `js/editor-wiring.js:41` |
| Media placeholder | a 1x1 GIF data URL plus `#apk-media=<thumb|view|file>:<encoded path>`; `VideoMedia.create({file, document, onProblem, parallel, thumbPx, viewPx})` with `url`, `resolve`, `sweep`, `clear` | `js/media.js:22`, `:47` |
| Thumbnails | at most 360 px (`thumb`) and 1600 px (`view`), JPEG | `js/media.js:50` |
| File pickers | `showDirectoryPicker` ids `apk-video-project`, `apk-video-library`; `showSaveFilePicker` and `showOpenFilePicker` id `apk-video-edl` | `js/localProject.js:189`, `:310`, `js/editor-wiring.js:192` |
| Host | `connectHost({editor: "Video Editor", blockType: "video_edl"})`; a host request saves and gets `{block: {episode, edl}}` | `js/editor-wiring.js:174` |
| `edits.json` | written by the engine form; fields are in `SRC/engine` CONTRACTS | `js/localProject.js:246` |

## Audit coverage

Read in full: `js/*.js` (`videoBus, localProject, edlFile, media, editor, editor-inspector, editor-saving, editor-timeline, editor-viewer, editor-wiring`), `index.html`, `display.json`, `package.json`, `SRC/worker/*`, `Docker/*`, `.dockerignore`, `.gitignore`, `.gitmodules`, `test/fixtures/{edits,timeline}.json`, `test/fixtures/from-python.edl`.

Read in part: `SRC/tests/test_video_job.py` and `test/videoBus.test.mjs` (test names and some assertions).

Not read: `css/editor.css`, `test/fixtures/from-js.edl` (same format as `from-python.edl`), and the vendored code in `vendor/`. `SRC/engine` is a separate repository with its own record.
