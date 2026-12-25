# Development ideas — EDITORS.Video

← [Repo README](../../README.md)

These are directions that the code and its history show. Roadmap items are only in the APK.audio `roadmap.htm`.

- **The page does what a browser can do.** Reading folders, thumbnails and saving happen in the page. Only ffmpeg, OpenCV, voice and suggestions go to a worker.
- **One engine, two hosts.** The desktop editor and the worker call one `ops.py`.
- **Workers answer on the bus.** The worker has no port. Long work is a run that the page follows with `status`.
- **Small files.** `editor.js` became six classic scripts, and the engine's renderer became stage files (ROAD-3767).
- **One SDK version.** The worker takes its runner from APK.plugin.SDK by tag (ROAD-3535, ROAD-3731, ROAD-3775).
- **A model needs a model format.** This app saves a timeline, so it has no IFC file. If it ever saves a studio or a rig, it must use `saveModel` (PRINCIPLES).
