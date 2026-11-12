# Smoke test — EDITORS.Video

Is `EDITORS.Video` deployed? Written by `.apk.scripts/smoke.py` from the module's own shape; what each check means is in that script's header.

← [Wiki home](../README.md)

**✅ PASS** — 3/3 checks, since 2026-11-12 00:40 EST

| Check | Target | Result | Detail |
|---|---|---|---|
| pushed | [APK.softapp.EDITORS.Video](https://github.com/LikeDotAudio/APK.softapp.EDITORS.Video.git) | ✅ | HEAD is on origin |
| container | `Worker-VIDEO_EDITOR` | ✅ | running, healthy |
| web | [index.html](https://apk.audio/APK%3ASoftapps/EDITORS/EDITORS.Video/index.html) | ✅ | HTTP 200 |

Re-run: `python3 .apk.scripts/smoke.py PODS/POD.THIN/Softapps/EDITORS/EDITORS.Video`

<!-- smoke:sig da2aca17e1f7 since 2026-11-12 00:40 EST -->
