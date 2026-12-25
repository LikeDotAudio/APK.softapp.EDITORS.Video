# Character — EDITORS.Video

← [Repo README](../../README.md)

## What it cares about

It cares that your pictures stay yours. "THE MEDIA STAYS ON THIS COMPUTER" is written in capitals at the top of the page code (`js/editor.js:5`, `js/localProject.js`).

It cares that a fault says what to do. "A fault is a problem card (APKSoftapp.showProblem) with its fix." (`js/editor.js:9`).

## Its voice

- "The worker reads the same folders … its answers carry paths relative to the project, never file contents." (`SRC/worker/video_job.py`, header)
- "THE CONTAINER RUNS AS THE CHECKOUT'S OWNER … so nothing it writes into the project is root-owned." (`Docker/docker-compose.yml`)
- "NO PORT. The bus is the only door." (`Docker/docker-compose.yml`)
- "Never raises on input: every job gets one answer." (`SRC/worker/video_job.py:112`)
- A log line: `🎬 [video_editor] worker listening on …` (`SRC/worker/apk_worker_video_editor.py`)

## Odd choices and their reasons

- The name of the old page was `spript editor.html`. The header of `js/editor.js` still says so. The page was moved and "kept as it behaved".
- The edit is stored as base64 in EDL comment lines. An editing program ignores comments, and this editor can restore moves that CMX 3600 cannot hold (`js/edlFile.js`).
- The Dockerfile pins the runner by tag and by commit, and compares the two. A wrong pair once broke each rebuild.
- The IFC rule of the site applies to models. This app documents why it has no `.ifc` twin, and a census holds it to that (PRINCIPLES).
