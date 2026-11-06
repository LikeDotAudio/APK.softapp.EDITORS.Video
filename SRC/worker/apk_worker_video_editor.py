#!/usr/bin/env python3
# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
"""Worker-VIDEO_EDITOR — the video editor's engine answering jobs on the bus.

    page    ── APK.audio/System/Protocols/video_editor/outgoing/job ──▶ worker
    worker  ── APK.audio/System/Protocols/video_editor/incoming/result ─▶ page

ON THE PYTHON RUNNER (`apk_plugin_runner`, DISCOVERY.Engine/SRC/RUNNER/python), as CAPTURE.crawler's worker: the runner
publishes the config, the last will, the self-test door and the retained `incoming/api`; this file adds the job loop.

  · neither leaf retains; subscribe on EVERY connect;
  · jobs run on a pool of lane threads, never on the network thread; a full lane answers `busy` at once under the
    job's own job_id. Previews are RUNS (video_job.py): answered at once with a run id, followed with the `status` op;
  · the engine's background render queue (SRC/engine/ops.py) runs in this process;
  · it touches the media only through its bind mounts (APK_VIDEO_PROJECT rw, APK_VIDEO_LIBRARY ro) and answers with
    project paths: the page reads the files from the user's own folders;
  · the agent ticks while every thread lives; a dead one makes the agent RETURN and the runner exits the process so
    Docker restarts it.

The tool itself is video_job.VideoJobs.handle, with no bus in it.
"""

from __future__ import annotations

import json
import os
import queue
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ENGINE = os.environ.get("APK_VIDEO_ENGINE") or os.path.join(HERE, "..", "engine")
CONFIG_INI = os.path.join(HERE, "config.ini")
PLUGIN_CRATE = "apk-worker-video-editor"
PLUGIN_VERSION = "0.1.0"


def _load_runner():
    """On PYTHONPATH in the image; APK_PLUGIN_RUNNER_PATH or the monorepo's DISCOVERY.Engine/SRC/RUNNER/python on a bench."""
    for path in (os.environ.get("APK_PLUGIN_RUNNER_PATH"),
                 os.path.join(HERE, *[".."] * 6, "POD.THICK", "DISCOVERY.Engine", "SRC", "RUNNER", "python")):
        if path and os.path.isdir(path) and path not in sys.path:
            sys.path.insert(0, path)
    try:
        import apk_plugin_runner
    except ImportError as error:
        name = (error.name or "apk_plugin_runner").split(".")[0]
        print("%s is not importable [config_invalid]\n  Fix: %s" % (
            name, "set APK_PLUGIN_RUNNER_PATH to DISCOVERY.Engine/SRC/RUNNER/python, or run the worker from its image"
            if name == "apk_plugin_runner" else "pip install %s" % {"paho": "paho-mqtt"}.get(name, name)), file=sys.stderr)
        raise SystemExit(1)
    return apk_plugin_runner


runner = _load_runner()
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.abspath(ENGINE))
import video_job  # noqa: E402

MODULE = video_job.MODULE


def job_topic() -> str:
    return runner.module_outgoing(MODULE, "job")


def result_topic() -> str:
    return runner.module_incoming(MODULE, "result")


def busy(payload: bytes, lane: str, size: int) -> dict:
    return video_job.failure(video_job.job_id_of(payload), "the worker is busy (%d %s jobs already wait); send the job "
                             "again later" % (size, lane), time.monotonic(), video_job.P_BUSY)


class Lanes:
    """Thread pools that run jobs, fed without ever blocking the feeder."""

    def __init__(self, name, threads, size, run, answer):
        self.name, self.size = name, size
        self.jobs: "queue.Queue[bytes]" = queue.Queue(maxsize=size)
        self.threads = [threading.Thread(target=self._loop, args=(run, answer), name="%s-%s-%d" % (MODULE, name, i),
                                         daemon=True) for i in range(threads)]
        for t in self.threads:
            t.start()

    def _loop(self, run, answer):
        while True:
            answer(run(self.jobs.get()))

    def alive(self):
        return all(t.is_alive() for t in self.threads)

    def offer(self, payload: bytes):
        try:
            self.jobs.put_nowait(payload)
            return None
        except queue.Full:
            return busy(payload, self.name, self.size)


def build(limits):
    """The engine and the job handler, as the environment places them (APK_VIDEO_PROJECT, …)."""
    import ops as engine
    import paths
    return engine, video_job.VideoJobs(engine, paths, limits)


def run_job_agent(host: str, port: int) -> None:
    """The job loop. Blocking; returns only when a thread it needs is gone."""
    limits = video_job.settings(runner.config())
    engine, jobs = build(limits)
    client = runner.agent_client(MODULE, "job")

    def answer(doc):
        print("🎬 [%s] %s %s → ok=%s (%s ms) %s" % (MODULE, doc.get("op"), json.dumps(doc.get("job_id")), doc.get("ok"),
                                                  doc.get("elapsed_ms"), doc.get("error") or ""))
        runner.published(getattr(client.publish(result_topic(), json.dumps(doc), qos=1, retain=False), "rc", 0) == 0)

    def guarded(payload: bytes) -> dict:
        runner.packet_received()
        try:
            return jobs.handle(payload)
        except Exception as error:                      # noqa: BLE001
            return video_job.failure(video_job.job_id_of(payload), "the worker raised: %r" % error, time.monotonic(),
                                     video_job.P_RENDER)

    lanes = {"quick": Lanes("quick", limits["quick_lanes"], limits["job_queue"], guarded, answer)}
    engine.start()                                     # the background render queue

    def on_connect(c, userdata, flags, rc, *rest):
        if runner.connect_failed(rc):
            print("⚠️  [%s] broker refused the job session (rc=%s)" % (MODULE, rc), file=sys.stderr)
            return
        c.subscribe(job_topic(), qos=1)

    def on_message(c, userdata, message):
        if message.topic != job_topic():
            return
        payload = bytes(message.payload or b"")
        refused = lanes["quick"].offer(payload)
        if refused is not None:
            answer(refused)

    client.on_connect = on_connect
    client.on_message = on_message
    client.connect_async(host, port, keepalive=30)
    net = threading.Thread(target=lambda: client.loop_forever(retry_first_connection=True), name="%s-net" % MODULE, daemon=True)
    net.start()
    print("🎬 [%s] worker listening on %s, answering on %s (project %s, library %s)" % (
        MODULE, job_topic(), result_topic(), os.environ.get("APK_VIDEO_PROJECT"), os.environ.get("APK_VIDEO_LIBRARY")))
    while all(l.alive() for l in lanes.values()) and net.is_alive() and engine.BG["thread"].is_alive():
        runner.tick()
        time.sleep(1.0)
    print("⚠️  [%s] a worker thread is gone; exiting" % MODULE, file=sys.stderr)


# ------------------------------------------------------------- self test

def self_test(depth_word: str) -> str:
    def run(depth):
        report = runner.Report(MODULE, depth)
        report.record(runner.Check.of(
            "landing_spots_build", "self", "job and result address this module's leaves",
            lambda: _expect(job_topic().endswith("/video_editor/outgoing/job")
                            and result_topic().endswith("/video_editor/incoming/result"))))
        report.record(runner.Check.of(
            "config_section_still_names_this_module", "self", "config.ini declares [video_editor] with legal settings",
            lambda: video_job.settings(runner.ini_to_json(_read(CONFIG_INI)))))
        report.record(runner.Check.of(
            "a_ping_round_trips_through_the_engine", "self", "a ping job comes back ok from the engine's ops",
            _probe))
        return report
    return runner.run_as_json(MODULE, depth_word, run)


def _probe():
    _, jobs = build(video_job.settings({}))
    out = jobs.handle(json.dumps({"job_id": "selftest", "op": "ping"}).encode())
    _expect(out["ok"], out.get("error"))


def _read(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()


def _expect(condition, why="not as expected"):
    if not condition:
        raise AssertionError(why)


def main():
    runner.main(token=MODULE, config_ini=CONFIG_INI, self_test=self_test, run=[run_job_agent],
                plugin_crate=PLUGIN_CRATE, plugin_version=PLUGIN_VERSION, pod="POD.THIN", kind="worker",
                manifest="agent.toml")


if __name__ == "__main__":
    main()
