# Smoke test — EDITORS.Video

Is `EDITORS.Video` deployed? Written by `.apk.scripts/smoke.py` from the module's own shape; what each check means is in that script's header.

← [Wiki home](../README.md)

**❌ FAIL** — 1/3 checks, since 2026-11-05 19:57 EST

| Check | Target | Result | Detail |
|---|---|---|---|
| pushed | origin | ❌ | no upstream branch |
| container | `Worker-VIDEO_EDITOR` | ✅ | running, healthy |
| web | [index.html](https://apk.audio/APK%3ASoftapps/EDITORS/EDITORS.Video/index.html) | ❌ | HTTPError: HTTP Error 404: Not Found |

Re-run: `python3 .apk.scripts/smoke.py PODS/POD.THIN/Softapps/EDITORS/EDITORS.Video`

<!-- smoke:sig 218facf0d800 since 2026-11-05 19:57 EST -->
