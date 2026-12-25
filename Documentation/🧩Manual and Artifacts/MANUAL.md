# Video Editor — operator manual

← [Repo README](../../README.md)

## Purpose

The Video Editor edits narrated picture documentaries. Each episode is a timeline of shots. The shots are cut on the words of the voice. Your media stays on your computer.

## Before you start

- Use a Chromium browser (Chrome or Edge) to save into your folders.
- Have a project folder with `style.json` and `Episode N - Title` folders.
- Have a library folder with the pictures.
- To plan, render, preview and get suggestions, start Worker-VIDEO_EDITOR.

## Start the worker

1. Run `git submodule update --init SRC/engine`.
2. Set `APK_VIDEO_PROJECT` to the absolute path of the project folder.
3. Set `APK_VIDEO_LIBRARY` to the absolute path of the library folder.
4. Run `docker compose -f Docker/docker-compose.yml up -d --build`.

## Open the editor

1. Open the OS menu group **Design**.
2. Select **Video Editor**.
3. Press **Folders**.
4. Select the project folder.
5. Select the library folder.

The browser keeps the two folders. The next time, it only asks for permission.

## The screen

![The Video Editor before you open the folders](../%F0%9F%93%B8Shots/video-editor.png)

The picture shows the page before you open a folder. The page has no worker connection and no media.

| Area | Content |
|---|---|
| Top bar | Episode list, title, Play, Loop, A/B, time code, Preview or Rendered, Folders, Open EDL, Save, Save for later, Re-plan, Render, Checklist, Changes, close |
| Black area | The picture of the current time |
| Right panel | Properties of the selected shot |
| Bottom | Timeline rows Chap, Titles, V2, V1, B-roll, Script and A1 |

## Edit an episode

1. Select an episode.
2. Press Space to play from the In mark.
3. Press J, K or L to go back, stop or go forward.
4. Press I or O to set the In or Out mark.
5. Drag a shot onto a different shot to move it.
6. Drag the right edge of a shot to hold it longer.
7. Click a word to cue the selected shot.
8. Press P to render a preview of the shot and its neighbours.

The edge of a shot puts the moved shot before or after it. The middle of a shot swaps the two shots. A title card moves the shot into that chapter.

## Save and render

1. Press Ctrl+S to save the EDL and render.
2. Press Ctrl+Shift+S to save and render later.
3. Press **Checklist** to see the steps of the render.
4. Press **Changes** to see what the last plan changed.

CAUTION: Close the editor with the close button to get the save question. Unsaved edits are lost if you leave the tab and confirm.

## Open a saved edit

1. Press **Open EDL**.
2. Select an `.edl` file that this editor saved.

## Troubleshooting

| Problem (code) | Cause | Action |
|---|---|---|
| `video_editor_no_folder_access` | The browser has no File System Access API | Use Chrome or Edge. Save downloads the EDL until then. |
| `video_editor_permission_denied` | You did not allow the folder | Press **Folders** and allow it. |
| `video_editor_no_answer` | The worker does not run | Start the worker. Editing and saving work without it. |
| `video_editor_project_missing` | The worker sees no `style.json` | Set `APK_VIDEO_PROJECT`, then start the worker again. |
| `video_editor_busy` | A plan or render uses the worker | Wait, then try again. |
| `video_editor_edl_invalid` | The EDL has no good edit block | Open an EDL that this editor saved. |
| `video_editor_not_found` | The episode or folder is not there | Check the folders. |
| `video_editor_save_failed` | The file did not write | Check permission and free space. |
| `video_editor_render_failed` | The engine failed | Read the job log on the screen. |

## Limits

- Firefox and Safari open the folders read-only.
- The worker refuses a job or an answer larger than 1 MiB.
- Two previews run at one time.
- The page does not make a `.ifc` file. It saves no model of a building.
