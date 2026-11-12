# Worker-VIDEO_EDITOR — the video editor's engine as a worker on the bus.
#   docker compose -f 'PODS/POD.THIN/Softapps/EDITORS/EDITORS.Video/Docker/docker-compose.yml' up -d --build
#
# THE BUILD CONTEXT IS THIS REPOSITORY (`context: ..` in the compose file beside
#    this one), as every worker's: the APK.audio root's .dockerignore keeps
#    softapp Python out of root-context builds, and a worker builds from its own
#    repository. SRC/engine is the youtube-editor repo, a git submodule: run
#    `git submodule update --init` before a build.
#
# THE RUNNER BY TAG, from the public APK.plugin.SDK, exactly as CAPTURE.crawler's
#    worker takes it (the commit is checked, so a re-pointed tag fails the build).
#
# WHAT THE ENGINE NEEDS: ffmpeg (shots, stitching, proxies), ImageMagick with
#    Ghostscript (stills, cards, PDF pages — the Debian policy that refuses PDF
#    and caps pictures at 16K px / 256 MiB is opened up below: the library's scans
#    are big), python3-opencv (people in photos; its own face cascades), the
#    Liberation fonts the style guide names, paho-mqtt for the runner and for the
#    voice over the bus. No Piper: the scratch voice comes from Worker-VOICE_SYNTH.

# ---------- the runner, from the SDK ----------
FROM debian:bookworm-slim AS sdk
ARG SDK=https://github.com/LikeDotAudio/APK.plugin.SDK
ARG SDK_TAG=sdk-v2.5
ARG SDK_COMMIT=24496d9ecfd4376c404b71ceb6e05bee8ad805b0
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && git clone --quiet --depth 1 --branch "$SDK_TAG" "$SDK" /sdk \
 && test "$(git -C /sdk rev-parse HEAD)" = "$SDK_COMMIT" \
 && mkdir -p /out \
 && mkdir -p /out/runner \
 && for m in apk_plugin_runner apk_plugin_api apk_plugin_panels; do \
      if [ -d "/sdk/runner/python/$m" ]; then cp -r "/sdk/runner/python/$m" /out/runner/; \
      else cp "/sdk/runner/python/$m.py" /out/runner/; fi; done \
 && find /out/runner -name __pycache__ -prune -exec rm -rf {} + \
 && cp /sdk/runner/python/apk_plugin_health.py /out/ \
 && cp -r /sdk/contracts/python/apkaudio_contracts /out/apkaudio_contracts \
 && rm -rf /out/apkaudio_contracts/__pycache__

# ---------- runtime ----------
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 python3-paho-mqtt python3-opencv python3-numpy opencv-data \
      ffmpeg imagemagick ghostscript fonts-liberation \
 && rm -rf /var/lib/apt/lists/* \
 && policy=/etc/ImageMagick-6/policy.xml \
 && sed -i -e '/pattern="PDF"/d' -e '/pattern="PS"/d' -e '/pattern="EPS"/d' -e '/pattern="XPS"/d' \
      -e 's/name="memory" value="[^"]*"/name="memory" value="2GiB"/' -e 's/name="map" value="[^"]*"/name="map" value="4GiB"/' \
      -e 's/name="width" value="[^"]*"/name="width" value="64KP"/' -e 's/name="height" value="[^"]*"/name="height" value="64KP"/' \
      -e 's/name="area" value="[^"]*"/name="area" value="1GP"/' -e 's/name="disk" value="[^"]*"/name="disk" value="16GiB"/' "$policy" \
 && ! grep -q 'pattern="PDF"' "$policy" \
 && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin worker \
 && mkdir -p /srv/video/project /srv/video/library /srv/video/state \
 && chmod 1777 /srv/video/project /srv/video/state
# The runner as the tag holds it: a module (≤ sdk-v2.4) or the package it became in
# the RUNNER split (DISCOVERY.Engine c6ee212, ROAD-3775) — staged in /out/runner either way.
COPY --from=sdk /out/runner/ /opt/apk/runner/
COPY --from=sdk /out/apkaudio_contracts /opt/apk/runner/apkaudio_contracts
COPY --from=sdk /out/apk_plugin_health.py /usr/local/bin/apk-plugin-health
RUN chmod 755 /usr/local/bin/apk-plugin-health
# The engine's Python only (not its page, its data or its caches): SRC/engine is the youtube-editor submodule.
COPY ["SRC/engine/paths.py", "SRC/engine/style.py", "SRC/engine/ops.py", "SRC/engine/build_series.py", "SRC/engine/video.py", \
      "SRC/engine/voice_bus.py", "SRC/engine/edl_history.py", "SRC/engine/edl_file.py", "SRC/engine/editor.py", \
      "/opt/apk/video/engine/"]
# video.py and build_series.py run their stages from these folders (video_parts/, series_parts/) beside them.
COPY ["SRC/engine/video_parts", "/opt/apk/video/engine/video_parts/"]
COPY ["SRC/engine/series_parts", "/opt/apk/video/engine/series_parts/"]
COPY ["SRC/worker/apk_worker_video_editor.py", "SRC/worker/video_job.py", "SRC/worker/config.ini", "SRC/worker/agent.toml", \
      "/opt/apk/video/worker/"]
# The root is read-only (compose): no .pyc; the project and the library are mounts; what the engine keeps between runs
# (logs, the render queue, the picture-look cache) is the state volume, and ImageMagick's
# spill-over goes there too, not into RAM.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/opt/apk/runner \
    APK_VIDEO_ENGINE=/opt/apk/video/engine \
    APK_VIDEO_PROJECT=/srv/video/project \
    APK_VIDEO_LIBRARY=/srv/video/library \
    APK_VIDEO_STATE=/srv/video/state \
    MAGICK_TEMPORARY_PATH=/srv/video/state \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache
USER worker
WORKDIR /tmp
ENTRYPOINT ["python3", "/opt/apk/video/worker/apk_worker_video_editor.py"]
