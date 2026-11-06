# Part of the APK.audio project — http://APK.audio — made by Anthony Kuzub
# MIT Licence. Free, for everyone, for ever. Full text in LICENSE at the root.
"""The worker's ops on a small made-up project and library — the envelope, the compute ops, runs — and the saved EDL
the page and the engine share (SRC/engine/edl_file.py, read against the page's own js/edlFile.js output).

No ffmpeg, ImageMagick or render is run: the plan and the preview are stood in for. Run:
    python3 -m unittest discover -s SRC/tests
"""

import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
WORKER = os.path.join(HERE, "..", "worker")
ENGINE = os.path.join(HERE, "..", "engine")
ROOT = tempfile.mkdtemp(prefix="video-editor-test-")
PROJECT, LIBRARY, STATE = (os.path.join(ROOT, n) for n in ("MyShow", "library", "state"))


def setUpModule():
    os.makedirs(os.path.join(PROJECT, "Episode 1 - First Light"))
    os.makedirs(os.path.join(PROJECT, "Episode 2 - Second Wind"))
    with open(os.path.join(PROJECT, "style.json"), "w") as f:
        json.dump({"series": {"title": "My Show"}, "project": {"mount": "MYSHOW"}}, f)
    with open(os.path.join(PROJECT, "Episode 1 - First Light", "edl.json"), "w") as f:
        json.dump({"events": [], "voice": "MYSHOW/Episode 1 - First Light/video/voice.wav"}, f)
    os.makedirs(os.path.join(PROJECT, "Episode 1 - First Light", "video"))
    with open(os.path.join(PROJECT, "Episode 1 - First Light", "Episode 1 - First Light.mp4"), "wb") as f:
        f.write(b"\0" * 64)
    os.makedirs(os.path.join(LIBRARY, "Photos", "Rooms"))
    for i in range(5):
        with open(os.path.join(LIBRARY, "Photos", "pic%02d.jpg" % i), "wb") as f:
            f.write(b"\xff\xd8" + bytes([i]) * 32)
    with open(os.path.join(LIBRARY, "Photos", "notes.txt"), "w") as f:
        f.write("not a picture")
    os.environ.update(APK_VIDEO_PROJECT=PROJECT, APK_VIDEO_LIBRARY=LIBRARY, APK_VIDEO_STATE=STATE)
    for p in (WORKER, ENGINE):
        sys.path.insert(0, os.path.abspath(p))


def tearDownModule():
    shutil.rmtree(ROOT, ignore_errors=True)


FIXTURES = os.path.join(HERE, "..", "..", "test", "fixtures")


def make(limits=None):
    import ops
    import paths
    import video_job
    lim = dict(video_job.DEFAULTS, **(limits or {}))
    return video_job.VideoJobs(ops, paths, lim, spawn=lambda fn: fn())


def ask(jobs, **job):
    job.setdefault("job_id", "t1")
    return jobs.handle(json.dumps(job).encode())


class Envelope(unittest.TestCase):
    def test_every_job_is_answered(self):
        jobs = make()
        self.assertEqual(jobs.handle(b"{nope")["ok"], False)
        self.assertIn("no job_id", jobs.handle(b'{"op": "ping"}')["error"])
        bad = ask(jobs, op="explode")
        self.assertFalse(bad["ok"])
        self.assertEqual((bad["job_id"], bad["problem"], bad["tool"], bad["schema"]), ("t1", "bad_input", "EDITORS.Video", 1))
        self.assertIn("preview", bad["error"])
        for gone in ("episodes", "ls", "media", "edits"):          # the page reads and saves those itself now
            self.assertFalse(ask(jobs, op=gone)["ok"], gone)

    def test_an_oversized_job_is_refused_by_size(self):
        jobs = make(limits={"max_job_bytes": 100})
        out = jobs.handle(json.dumps({"job_id": "big", "op": "ping", "pad": "x" * 200}).encode())
        self.assertFalse(out["ok"])
        self.assertEqual(out["job_id"], "big")
        self.assertIn("max_job_bytes", out["error"])

    def test_an_oversized_answer_says_to_ask_for_less(self):
        out = ask(make(limits={"max_result_bytes": 50}), op="job")
        self.assertFalse(out["ok"])
        self.assertIn("max_result_bytes", out["error"])


class QuickOps(unittest.TestCase):
    def test_ping_names_the_project(self):
        out = ask(make(), op="ping")
        self.assertTrue(out["ok"])
        self.assertEqual(out["result"]["mount"], "MYSHOW")
        self.assertTrue(out["result"]["project"])

    def test_saved_plans_from_the_episode_edl_and_queues_the_render(self):
        import ops
        import edl_file
        d = os.path.join(PROJECT, "Episode 2 - Second Wind")
        self.assertEqual(ask(make(), op="saved", ep="Episode 2 - Second Wind")["problem"], "video_editor_edl_invalid")
        with open(os.path.join(d, "Episode 2 - Second Wind.edl"), "w") as f:
            f.write("TITLE: x\n\n" + "\n".join(edl_file.block(edl_file.payload("Episode 2 - Second Wind", "2", {"shots": {}}))) + "\n")
        planned, saved = [], ops._plan
        ops._plan = planned.append
        try:
            out = ask(make(), op="saved", ep="Episode 2 - Second Wind")
            later = ask(make(), op="saved", ep="Episode 2 - Second Wind", later=True)
        finally:
            ops._plan = saved
        self.assertEqual(out["result"], {"ok": True, "queued": True, "planning": True})
        self.assertEqual(later["result"]["later"], True)
        self.assertEqual(planned, ["2"])
        self.assertIn("2", ops.BG["pending"])
        ops.BG["pending"].clear()
        self.assertEqual(ask(make(), op="saved", ep="../x")["problem"], "video_editor_not_found")

    def test_suggest_checks_its_fields(self):
        jobs = make()
        self.assertTrue(ask(jobs, op="suggest", near="first light", limit=3)["ok"])
        self.assertFalse(ask(jobs, op="suggest", near=["x"])["ok"])
        self.assertFalse(ask(jobs, op="suggest", used="x")["ok"])
        self.assertFalse(ask(jobs, op="suggest", limit=999)["ok"])

    def test_queue_is_the_engine_queue(self):
        out = ask(make(), op="queue")["result"]
        self.assertIn("order", out)
        self.assertNotIn("proxies", out)


class Runs(unittest.TestCase):
    def test_preview_answers_at_once_and_status_follows(self):
        import ops
        jobs, saved = make(), ops.preview
        rel = "MYSHOW/Episode 1 - First Light/Episode 1 - First Light.mp4"
        ops.preview = lambda ep, shots: {"ok": True, "video": rel}
        try:
            out = ask(jobs, op="preview", ep="Episode 1 - First Light", shots=[{"start": 0}])
        finally:
            ops.preview = saved
        self.assertTrue(out["ok"])
        run = out["result"]["run_id"]
        st = ask(jobs, op="status", run_id=run)["result"]
        self.assertEqual(st["state"], "done")
        self.assertEqual(st["result"], {"video": rel})            # a project path; the page reads the file itself

    def test_a_failed_run_says_why(self):
        import ops
        jobs, saved = make(), ops.preview

        def boom(ep, shots):
            raise ops.OpError(500, "ffmpeg fell over", "video_editor_render_failed")
        ops.preview = boom
        try:
            run = ask(jobs, op="preview", ep="Episode 1 - First Light", shots=[{"start": 0}])["result"]["run_id"]
        finally:
            ops.preview = saved
        st = ask(jobs, op="status", run_id=run)["result"]
        self.assertEqual((st["state"], st["error"], st["problem"]), ("failed", "ffmpeg fell over", "video_editor_render_failed"))

    def test_runs_at_once_are_capped(self):
        jobs = make(limits={"runs_active": 1})
        jobs.spawn = lambda fn: None                       # never finishes
        job = dict(op="preview", ep="Episode 1 - First Light", shots=[{"start": 0}])
        self.assertTrue(ask(jobs, **job)["ok"])
        self.assertEqual(ask(jobs, **job)["problem"], "video_editor_busy")

    def test_unknown_run(self):
        self.assertFalse(ask(make(), op="status", run_id="r000000000000")["ok"])
        self.assertFalse(ask(make(), op="status", run_id="../x")["ok"])


class SavedEdl(unittest.TestCase):
    def test_the_page_s_edl_reads_back_its_edits(self):
        import edl_file
        with open(os.path.join(FIXTURES, "edits.json"), encoding="utf-8") as f:
            edits = json.load(f)
        got = edl_file.read(os.path.join(FIXTURES, "from-js.edl"))           # written by js/edlFile.js
        self.assertEqual((got["episode"], got["num"], got["edits"]), ("Episode 1 - First Light", "1", edits))
        self.assertEqual(edl_file.read(os.path.join(FIXTURES, "from-python.edl"))["edits"], edits)

    def test_embed_replaces_the_block_and_keeps_the_cmx(self):
        import edl_file
        path = os.path.join(ROOT, "e.edl")
        with open(path, "w") as f:
            f.write("TITLE: t\n\n001  AX       V     C        00:00:00:00 00:00:01:00 01:00:00:00 01:00:01:00\n")
        edl_file.embed(path, edl_file.payload("Episode 1 - First Light", "1", {"a": 1}))
        edl_file.embed(path, edl_file.payload("Episode 1 - First Light", "1", {"a": 2}))
        with open(path) as f:
            text = f.read()
        self.assertEqual(text.count("APK-VIDEO-EDIT-END"), 1)
        self.assertIn("001  AX       V     C", text)
        self.assertEqual(edl_file.read(path)["edits"], {"a": 2})

    def test_a_broken_block_says_what_broke(self):
        import edl_file
        good = edl_file.block(edl_file.payload("E", "1", {"x": "y" * 200}))
        for bad, why in ((good[:-1], "no end line"), (good[:1] + good[2:], "bytes"), ([good[0], "not a comment"] + good[1:], "not a comment"),
                         (["* APK-VIDEO-EDIT 9 10", "* AAAA", "* APK-VIDEO-EDIT-END"], "newer editor")):
            with self.assertRaises(edl_file.EdlError, msg=why) as e:
                edl_file.parse("\n".join(bad))
            self.assertIn(why, str(e.exception))
            self.assertEqual(e.exception.code, "video_editor_edl_invalid")
        self.assertIsNone(edl_file.parse("TITLE: a plain CMX list\n"))

    def test_the_newest_saved_edit_wins(self):
        import edl_file
        d = os.path.join(ROOT, "Episode 7 - Newest")
        os.makedirs(d)
        with open(os.path.join(d, "edits.json"), "w") as f:
            json.dump({"from": "json"}, f)
        os.utime(os.path.join(d, "edits.json"), (1000, 1000))
        with open(os.path.join(d, "episode.edl"), "w") as f:
            f.write("TITLE: plan without a block\n")                    # newest, but no block: skipped
        with open(os.path.join(d, "Episode 7 - Newest.edl"), "w") as f:
            f.write("\n".join(edl_file.block(edl_file.payload("Episode 7 - Newest", "7", {"from": "edl"}))))
        os.utime(os.path.join(d, "Episode 7 - Newest.edl"), (2000, 2000))
        self.assertEqual(edl_file.edits_for(d)[0], {"from": "edl"})
        os.utime(os.path.join(d, "edits.json"), (3000, 3000))
        self.assertEqual(edl_file.edits_for(d)[0], {"from": "json"})


class VoiceOverTheBus(unittest.TestCase):
    def test_speak_asks_voice_synth_and_reads_the_wav_by_url(self):
        import wave
        import voice_bus
        sent = {}

        def fake_ask(job):
            sent.update(job)
            return {"job_id": job["job_id"], "ok": True, "result": {"url": "/api/files/voice_synth/%s.wav" % job["job_id"]}}

        def fake_fetch(url, out):
            sent["url"] = url
            with wave.open(out, "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(22050)
                w.writeframes(b"\0\0" * 100)
        out = os.path.join(ROOT, "beat.wav")
        voice_bus.speak("Hello there.", "en_GB-cori-high", 1.4, 1.2, out, ask=fake_ask, fetch=fake_fetch)
        self.assertEqual((sent["op"], sent["voice"], sent["length_scale"], sent["sentence_silence"]),
                         ("speak", "en_GB-cori-high", 1.4, 1.2))
        self.assertTrue(sent["url"].startswith("http://Storage-Portal/api/files/voice_synth/video-"))
        with wave.open(out) as w:
            self.assertEqual(w.getnframes(), 100)

    def test_a_refusal_carries_its_problem(self):
        import voice_bus
        with self.assertRaises(RuntimeError) as e:
            voice_bus.speak("x", "v", 1, 1, os.path.join(ROOT, "n.wav"),
                            ask=lambda job: {"ok": False, "error": "no such voice", "problem": "voice_synth_voice_missing"})
        self.assertIn("voice_synth_voice_missing", str(e.exception))

    def test_topics_are_the_worker_pair(self):
        import voice_bus
        self.assertEqual(voice_bus.topic("outgoing", "job"), "APK.audio/System/Protocols/voice_synth/outgoing/job")


if __name__ == "__main__":
    unittest.main()
