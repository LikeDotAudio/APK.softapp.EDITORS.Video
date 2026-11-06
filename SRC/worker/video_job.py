# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
"""One video-editor job, read once and answered once — the whole tool, with no bus in it.

    job     {"job_id": "<caller's>", "op": "<op>", …the op's fields}
    result  {"schema": 1, "job_id", "tool": "EDITORS.Video", "op", "ok", "result", "error", "problem", "elapsed_ms"}
            problem is a code in contracts/problems/problems.json when ok is false.

ONLY WHAT A BROWSER CANNOT DO. The page reads the project and the library itself, from the user's own folders (the File
System Access API), and saves the edit as the episode's EDL there; nothing of the media travels on the bus or through a
file store. The worker reads the same folders on this computer through its bind mounts and writes what it makes (plans,
renders, previews, the voice from voice_synth) into the project folder; its answers carry paths relative to the project
('<mount>/Episode …/…'), never file contents.

    quick   ping · suggest{near, beat, query, exclude, used, limit} · saved{ep, later} · run{ep, mode} · job · queue{all?, ep?}
            · status{run_id}
    runs    preview{ep, shots} → answered AT ONCE with {run_id, state: "running"}; followed with status{run_id} →
            {run_id, op, state: running|done|failed, progress, result: {video: <project path>}, error, problem}.
            One job, one result: a run never answers twice under one job_id.

The engine's ops (SRC/engine/ops.py) are the implementation; background renders go through its own queue.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
import uuid
from typing import Any, Callable, Dict, Optional

MODULE = "video_editor"
TOOL = "EDITORS.Video"
SCHEMA = 1

P_BAD_INPUT = "bad_input"
P_RENDER = "video_editor_render_failed"
P_PROJECT = "video_editor_project_missing"
P_BUSY = "video_editor_busy"

DEFAULTS = {
    "max_job_bytes": 1024 * 1024,            # a job (a preview carries three of the editor's events)
    "max_result_bytes": 1024 * 1024,         # an answer (a job log, the queue, suggestions)
    "runs_active": 2, "runs_kept": 64,       # previews at once; finished runs remembered for status
    "quick_lanes": 3,                        # threads answering jobs
    "job_queue": 32,                         # jobs waiting before the next is answered busy
}
RUN_ID = re.compile(r"^r[0-9a-f]{12}$")


class JobError(Exception):
    def __init__(self, message: str, code: str = P_BAD_INPUT):
        super().__init__(message)
        self.code = code


def settings(config: Dict[str, Dict[str, str]]) -> Dict[str, int]:
    """config.ini [video_editor]: each a whole number above zero, else the default."""
    section = config.get(MODULE) or {}
    out = {}
    for key, default in DEFAULTS.items():
        raw = section.get(key)
        try:
            value = int(str(raw).strip()) if raw is not None else default
        except ValueError:
            raise ValueError("config.ini [%s] %s = %r is not a whole number" % (MODULE, key, raw))
        if value <= 0:
            raise ValueError("config.ini [%s] %s = %d must be above zero" % (MODULE, key, value))
        out[key] = value
    return out


def job_id_of(payload: bytes) -> Any:
    try:
        job = json.loads(payload)
    except Exception:                                   # noqa: BLE001
        return None
    if isinstance(job, dict) and isinstance(job.get("job_id"), str) and job["job_id"]:
        return job["job_id"]
    return None


def answer(job_id, op, started, result=None, error=None, problem=None) -> Dict[str, Any]:
    return {"schema": SCHEMA, "job_id": job_id, "tool": TOOL, "op": op, "ok": error is None,
            "result": result if error is None else None, "error": error, "problem": problem if error else None,
            "elapsed_ms": int((time.monotonic() - started) * 1000)}


def failure(job_id, error, started, problem=P_BAD_INPUT, op=None):
    return answer(job_id, op, started, error=error, problem=problem)


class VideoJobs:
    """The ops on one engine. engine: the engine's ops module (SRC/engine/ops.py); paths: its paths module."""

    def __init__(self, engine, paths, limits: Dict[str, int], spawn: Optional[Callable] = None):
        self.E, self.P, self.limits = engine, paths, limits
        self.runs: Dict[str, Dict[str, Any]] = {}
        self.lock = threading.Lock()
        self.spawn = spawn or (lambda fn: threading.Thread(target=fn, daemon=True, name="video-run").start())
        self.ops = {
            "ping": self.ping, "suggest": self.suggest, "saved": self.saved,
            "run": lambda j: engine.run(self._str(j, "ep"), self._str(j, "mode", "plan")),
            "job": lambda j: engine.job_state(), "queue": self.queue, "status": self.status, "preview": self.preview,
        }

    # ------------------------------------------------------------ the envelope
    def handle(self, payload: bytes) -> Dict[str, Any]:
        """Never raises on input: every job gets one answer."""
        started = time.monotonic()
        if len(payload) > self.limits["max_job_bytes"]:
            return failure(job_id_of(payload), "the job is %d bytes, over max_job_bytes (%d)"
                           % (len(payload), self.limits["max_job_bytes"]), started)
        try:
            job = json.loads(payload)
        except ValueError as e:
            return failure(None, "the job is not JSON: %s" % e, started)
        if not isinstance(job, dict):
            return failure(None, "the job is a JSON object", started)
        job_id, op = job_id_of(payload), job.get("op")
        if job_id is None:
            return failure(None, "the job has no job_id", started, op=op)
        if op not in self.ops:
            return failure(job_id, "op %r is not one of: %s" % (op, ", ".join(sorted(self.ops))), started, op=op)
        try:
            result = self.ops[op](job)
        except JobError as e:
            return failure(job_id, str(e), started, e.code, op)
        except self.E.OpError as e:
            return failure(job_id, e.message, started, e.code, op)
        except Exception as e:                          # noqa: BLE001 — a fault in the tool is still an answer
            return failure(job_id, "%s: %s" % (type(e).__name__, e), started, getattr(e, "code", P_RENDER)
                           if isinstance(getattr(e, "code", None), str) else P_RENDER, op)
        doc = answer(job_id, op, started, result)
        size = len(json.dumps(doc))
        if size > self.limits["max_result_bytes"]:
            return failure(job_id, "the answer is %d bytes, over max_result_bytes (%d): ask for less (ls takes "
                           "offset and limit)" % (size, self.limits["max_result_bytes"]), started, op=op)
        return doc

    @staticmethod
    def _str(job, key, default=""):
        v = job.get(key, default)
        if v is None:
            v = default
        if not isinstance(v, (str, int, float)) or isinstance(v, bool):
            raise JobError("%s is text" % key)
        return str(v)

    # ------------------------------------------------------------ quick ops
    def ping(self, job):
        style = os.path.join(self.P.PROJECT, "style.json")
        return {"ok": True, "project": os.path.isfile(style), "library": os.path.isdir(self.P.LIBRARY)
                and bool(os.listdir(self.P.LIBRARY)), "mount": self.P.SERIES_AS,
                "problem": None if os.path.isfile(style) else P_PROJECT}

    def _project(self):
        if not os.path.isfile(os.path.join(self.P.PROJECT, "style.json")):
            raise JobError("no project is mounted: the worker sees no style.json in its project folder "
                           "(set APK_VIDEO_PROJECT to the project's folder and bring the worker up again)", P_PROJECT)

    def queue(self, job):
        if job.get("all") is True or job.get("ep") not in (None, ""):
            state = self.E.queue(all=job.get("all") is True, ep=job.get("ep") if job.get("ep") not in (None, "") else None)
        else:
            state = self.E.queue_state()
        return state

    def suggest(self, job):
        lists = {k: job.get(k) or [] for k in ("exclude", "used")}
        if not all(isinstance(v, list) and all(isinstance(x, str) for x in v) for v in lists.values()):
            raise JobError("exclude and used are lists of paths")
        limit = job.get("limit", 18)
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 60:
            raise JobError("limit is a whole number from 1 to 60")
        return self.E.suggest(self._str(job, "near"), self._str(job, "beat"), self._str(job, "query"),
                              lists["exclude"], lists["used"], limit)

    def saved(self, job):
        """The page wrote the episode's EDL into the project: plan it now and render it behind the editor."""
        self._project()
        return self.E.saved(self._str(job, "ep"), later=job.get("later") is True)

    # ------------------------------------------------------------ runs
    def status(self, job):
        run_id = self._str(job, "run_id")
        with self.lock:
            run = self.runs.get(run_id)
            if not RUN_ID.match(run_id) or run is None:
                raise JobError("no run %r (runs are kept while this worker runs, the last %d)" % (run_id, self.limits["runs_kept"]))
            return dict(run)

    def _start(self, op, work) -> Dict[str, Any]:
        """Start work(progress) → result on its own thread; the answer now is the run's id."""
        with self.lock:
            active = sum(1 for r in self.runs.values() if r["state"] == "running")
            if active >= self.limits["runs_active"]:
                raise JobError("%d runs are under way already; ask again when one ends" % active, P_BUSY)
            run_id = "r" + uuid.uuid4().hex[:12]
            run = {"run_id": run_id, "op": op, "state": "running", "progress": "", "result": None, "error": None,
                   "problem": None, "started": time.time(), "ended": None}
            self.runs[run_id] = run
            for old in sorted(self.runs, key=lambda k: self.runs[k]["started"])[:-self.limits["runs_kept"]]:
                if self.runs[old]["state"] != "running":
                    del self.runs[old]

        def progress(text):
            with self.lock:
                run["progress"] = str(text)[:300]

        def body():
            try:
                out = work(progress)
                with self.lock:
                    run.update(state="done", result=out, ended=time.time())
            except Exception as e:                       # noqa: BLE001
                code = getattr(e, "code", None)
                with self.lock:
                    run.update(state="failed", error=getattr(e, "message", None) or str(e) or type(e).__name__,
                               problem=code if isinstance(code, str) else P_RENDER, ended=time.time())

        self.spawn(body)
        return {"run_id": run_id, "state": "running"}

    def preview(self, job):
        ep, shots = self._str(job, "ep"), job.get("shots")
        self.E.episode_dir(ep)
        if not isinstance(shots, list) or not shots or not all(isinstance(s, dict) for s in shots):
            raise JobError("shots is a list of the editor's events")

        def work(progress):
            progress("rendering the preview")
            return {"video": self.E.preview(ep, shots)["video"]}       # a project path: the page reads it itself
        return self._start("preview", work)
