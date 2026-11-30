#!/bin/sh
# HyperFrames' ffmpeg wrapper (HYPERFRAMES_FFMPEG_PATH). ffmpeg picks its thread count from the host's cores, not the
# container's quota: on Railway's 48-core hosts one libx264 encode ran ~216 threads, a fifth of the container's
# 1,000-task limit. With Chrome renders on top the engine hit the limit (pthread_create EAGAIN) and froze for 5 hours
# (30 Nov 2026). Caps threads on the first input and on the output (the last argument). FFMPEG_THREADS overrides.
T="${FFMPEG_THREADS:-4}"
BIN="${FFMPEG_REAL:-/usr/bin/ffmpeg}"
if [ "$#" -lt 3 ]; then exec "$BIN" "$@"; fi
n=$#
i=0
for a do
  i=$((i + 1))
  if [ "$i" -eq 1 ]; then set -- -threads "$T"; fi
  if [ "$i" -eq "$n" ]; then
    case "$a" in -?*) ;; *) set -- "$@" -threads "$T" ;; esac
  fi
  set -- "$@" "$a"
done
exec "$BIN" "$@"
