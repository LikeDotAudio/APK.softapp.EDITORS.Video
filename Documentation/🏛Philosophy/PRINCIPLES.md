# Principles — EDITORS.Video

The principles this code keeps, each pointed at the code that keeps it.

← [Wiki home](../README.md)

| # | Principle | Kept by |
|---|---|---|
| 1 | **A tool is a job on the bus, not an endpoint.** The worker publishes no port; the page sends ops to `video_editor/outgoing/job` and reads `incoming/result`. | `Docker/docker-compose.yml` (no `ports:`), `js/videoBus.js` |
| 2 | **One job, one result.** Long work (a preview) answers at once with a run id and is followed with `status`; nothing answers twice under one `job_id`. | `SRC/worker/video_job.py` `_start`, `status`; `js/videoBus.js` `run` |
| 3 | **A job is always answered.** Bad JSON, no `job_id`, an unknown op, an oversized job or answer, a fault in the engine: each comes back `ok: false` with an `error` and a `problem` code. | `video_job.py` `handle`; `SRC/tests/test_video_job.py` `Envelope` |
| 4 | **One implementation of the editor's routes.** The engine's `ops.py` is called by its own standalone server and by this worker; neither carries a copy. | `SRC/engine/ops.py`, `SRC/engine/editor.py`, `video_job.py` |
| 5 | **The media stays on the user's computer.** The page reads the project and the library from the user's own folders (File System Access API) and shows them by object URLs; the worker reads the same folders through its mounts and answers with project paths. Nothing is uploaded; nothing is written to a file store. | `js/localProject.js`, `js/media.js`; `video_job.py` `preview` |
| 6 | **The saved file is the edit.** Save writes the episode's EDL — CMX 3600 with the edit in a versioned comment block — and the engine plans and renders from it; Open EDL… gives the edit back. | `js/edlFile.js`, `SRC/engine/edl_file.py`, `build_series.py` `load_edits` |
| 7 | **Nothing outside the project and the library.** A page name resolves only inside the two folders; an episode only inside the project. | `localProject.js` `locate`, `episodeParts`; `ops.py` `inside`, `episode_dir` |
| 8 | **No project's particulars in code.** Titles, output names, the year format and every file-name heuristic are the project's `style.json`; the code holds generic defaults. | `SRC/engine/build_series.py`, `video.py`, `paths.py` |
| 9 | **Topics are built, never spelled.** The page builds both topics with `APKContracts.Topics.protocols.topic`; the engine's voice client takes the wire names from `apkaudio_contracts.topics` when present. | `js/videoBus.js` `topicsFor`, `SRC/engine/voice_bus.py` |
| 10 | **A fault says what to do.** Every refusal reaches the person as `APKSoftapp.showProblem` with a catalogue code; `describe()` lists the app's inputs, outputs, controls and problems. | `js/editor.js` `problem`, `js/editor-wiring.js` `describeApp` |
| 11 | **Never a root-owned file in someone's project.** The container runs as the checkout's owner, its root read-only, its capabilities dropped. | `Docker/docker-compose.yml` `user`, `read_only`, `cap_drop` |
| 12 | **Nothing unsaved is lost by closing.** Close, the host's close and Open EDL… ask Save / Don't save / Cancel; the tab asks before it leaves. | `js/editor-saving.js` `askSave`, `closeEditor`, `js/editor-wiring.js` `beforeunload` |

## IFC and this app
IFC (ISO 16739-1:2024, IFC4X3_ADD2) is the model interchange of the site: every page that saves a **model** of a building or a system writes its native JSON and an `.ifc` twin through `APKSoftapp.saveModel`. The Video Editor saves no such model, so it has **no `.ifc` twin, by design**. Save writes the episode's edit decision list — CMX 3600 `.edl` with the edit in a versioned comment block (`js/localProject.js` `saveEdl`, `js/edlFile.js`) — and the project's `titles.json`; Open EDL… reads them back. An EDL is a timeline: clips of picture and sound cut against time and the script's words. IFC models built things, their ports and the systems that join them; it has no word for a cut, a clip or a timecode, and CMX 3600 is already the interchange every NLE reads. The BIM repository's model-page census (`DATABASE.server.BIM SRC/tools/ifc/editors_census.py --pages`, `NATIVE_BY_DESIGN`) holds this app to that reason: if it ever saves a model (a studio, a rig), it must call `saveModel` and leave that list.
