# Architecture — EDITORS.Video

← [Wiki home](../README.md)

**The media stays on the user's computer.** The page opens the project and the library from this computer's own
folders, shows them by object URLs and saves the edit as the episode's EDL into the project. The worker does only what
a browser cannot do — plan, render, preview, suggest — on the same folders through its bind mounts, and answers with
paths in the project, never file contents. Nothing is uploaded and nothing goes through Storage-Portal's file store.

## Parts

| Part | Where | What it does |
|---|---|---|
| Page | `index.html`, `js/editor.js` + `js/editor-*.js`, `css/editor.css` | The timeline editor. Loads `apk-contracts`, `/FrontEnd/shared/apk-bus.js`, `apk-softapp`, then `js/videoBus.js`, `js/edlFile.js`, `js/localProject.js`, `js/media.js`, `js/editor.js`, `js/editor-viewer.js`, `js/editor-timeline.js`, `js/editor-inspector.js`, `js/editor-saving.js`, `js/editor-wiring.js` |
| Folders | `js/localProject.js` | The project (read-write) and the library (read-only) through the File System Access API; handles kept in IndexedDB; reads episodes, the library, history, delta; saves the EDL and `titles.json` |
| Media | `js/media.js` | `url(path, kind)` synchronous: a placeholder, then the object URL (thumbnails and views drawn in the browser) |
| EDL | `js/edlFile.js` ↔ `SRC/engine/edl_file.py` | The saved file: CMX 3600 + the edit in a versioned comment block; each side reads what the other writes |
| Bus client | `js/videoBus.js` | `op(name, fields)` → a job; resolves with `result` or throws `{code, detail}`; `run()` follows a run with `status` |
| Worker | `SRC/worker/apk_worker_video_editor.py`, `video_job.py` | On the Python runner (as CAPTURE.crawler): the compute ops, runs, the engine's render queue |
| Engine | `SRC/engine/` (submodule) | `ops.py` (the routes as functions), `build_series.py`, `video.py`, `voice_bus.py`, `edl_file.py`, `paths.py`, `style.py` |

## The folders

📂 **Folders** asks once for the **project** (a folder with `style.json` and `Episode N - Title/` folders; read-write)
and the **library** (the picture archive; read-only), with `showDirectoryPicker`. The two handles are kept in
IndexedDB (`apk-video-editor`), so next time the browser only asks for permission. Page names are the engine's
(`paths.py`): `<mount>/Episode …/…` is in the project (`style.json` `project.mount`, else the folder's name;
`project.strip_prefixes` come off first), anything else is in the library.

What only reads the project is done in the page, as `ops.py` does it on a disk: the episode list, an episode (its
`edl.json`, its edits — the newest of `<episode>.edl`, `episode.edl` and `edits.json`, as `edl_file.edits_for` — and
`edl_delta.json`), a library folder (`ls`, paged), the history and the last delta. Pictures are drawn smaller in the
browser (`createImageBitmap` → canvas → JPEG: 360 px for lists and the timeline, 1600 px for the stage); the voice, the
render and previews are the files themselves.

Without `showDirectoryPicker` (Firefox, Safari) the page says so (`video_editor_no_folder_access`) and offers
`<input type=file webkitdirectory>`: the folders read, read-only, and Save downloads the EDL.

## The saved file: the episode's EDL

Save writes `<episode>.edl` into the episode's folder — through `showSaveFilePicker` the first time (starting there,
named after the episode), the same file after; the file it replaces goes to `history/<time>/` first; without folder
access, a download. It is **CMX 3600** (as the engine's `episode.edl`: one clip per shot, each dissolving into the next,
the b-roll on V2, the voice on A1) with what CMX cannot say in comment lines every NLE skips:

```text
* APK-VIDEO-EDIT 1 <payload bytes>
* <base64 of the UTF-8 JSON payload, 76 characters a line>
* APK-VIDEO-EDIT-END
```

`payload = {"format": "apk-video-edit", "version": 1, "episode": "<episode folder>", "num": "<n>", "edits": {beats,
shots, add, order}}` — `edits.json`'s shape: each shot's moves (keys), hold, cue, turn, look, transition, picture and
panels; each beat's text; added shots; your order. **Open EDL…** reads it back onto its episode (`edl.json` + those
edits is the editor's whole state). The engine takes its edits from the newest saved EDL (or `build_series.py --edl
FILE`) and re-embeds the edits it applied in `episode.edl` after every plan, so the saved file is the one source of the
edit. A block that does not read is `video_editor_edl_invalid`, with what broke.

## Closing

With unsaved edits, the ✕ button, the host's close (APKSoftapp.connectHost: the CAD/OS window) and Open EDL… ask
**Save / Don't save / Cancel**; closing the tab gets the browser's own leave-page prompt (`beforeunload`). A host's
save request (`toEditor.request`) saves the EDL.

## The envelope

```text
job     APK.audio/System/Protocols/video_editor/outgoing/job      {"job_id": "<yours>", "op": "<op>", …}
result  APK.audio/System/Protocols/video_editor/incoming/result   {"schema": 1, "job_id", "tool": "EDITORS.Video",
                                                                   "op", "ok", "result", "error", "problem", "elapsed_ms"}
api     APK.audio/System/Protocols/video_editor/incoming/api      retained, the runner's self-description
```

Neither job nor result retains. Every job is answered once; `problem` is a code in `contracts/problems/problems.json`
when `ok` is false. A job or answer over 1 MiB is refused by size.

## The ops — compute only

| op | Fields | `result` |
|---|---|---|
| `ping` | — | `{ok, project, library, mount, problem}` — `project`: the worker sees a style.json |
| `saved` | `ep` (folder name), `later?` | `{ok, queued, planning, later?}` — the page saved the EDL: re-plan now, render behind the editor |
| `run` | `ep` (number), `mode`: `plan` \| `render` | `{ok, what}` or `{ok, queued, what}` |
| `job` | — | `{running, what, log, code}` — the plan under way |
| `queue` | `all?: true` \| `ep?: "2.1"` | `{ep, progress, shots, secs, order, pending, last}` |
| `suggest` | `near`, `beat`, `query`, `exclude[]`, `used[]`, `limit` (≤ 60) | `{ok, pictures: [{p, t, y, m, n, score, why, used}]}` — library paths |
| `preview` | `ep`, `shots[]` (the editor's events) | a run: `{run_id, state: "running"}` |
| `status` | `run_id` | `{run_id, op, state: running\|done\|failed, progress, result: {video: <project path>}, error, problem, started, ended}` |

**Long work is a run, followed with `status`** — one job, one result, as every POD.workers worker. The preview's
result is a project path; the page reads the clip from its own folder. Plans and renders write into the project
(`edl.json`, `episode.edl`, `video/`, the render) and the page reads them there after a reload.

## The voice

The engine voices a beat with Piper here, or — when `APK_VOICE_BUS` names the broker, as the compose file sets it —
asks **Worker-VOICE_SYNTH**: `voice_synth/outgoing/job` `{job_id, op: "speak", text, voice, length_scale,
sentence_silence}`, reads `voice_synth/incoming/result`, GETs the wav from `http://Storage-Portal` + its url
in-network and writes it into the project (`vo/tts/`). Each piece is cached under the same name either way, so a beat
voiced on the desktop is never voiced again.

## Settings

| Where | Key | What |
|---|---|---|
| compose (host) | `APK_VIDEO_PROJECT`, `APK_VIDEO_LIBRARY` | the two host folders the page also opens (absolute); unset = empty named volumes |
| compose (host) | `APK_UID`, `APK_GID` | the user the container runs as (default 1000) |
| image | `APK_VIDEO_PROJECT=/srv/video/project`, `APK_VIDEO_LIBRARY=/srv/video/library`, `APK_VIDEO_STATE=/srv/video/state` | where the engine finds them inside |
| compose | `APK_VOICE_BUS`, `APK_FILE_STORE` | the voice_synth broker; where its wav is read in-network |
| `SRC/worker/config.ini` `[video_editor]` | `max_job_bytes`, `max_result_bytes`, `runs_active`, `runs_kept`, `quick_lanes`, `job_queue` | the ceilings |
| the project's `style.json` | `series`, `project`, `library`, `heuristics` | its titles, names and how its library's file names read (the engine's README) |
