#!/bin/sh
# HyperFrames' ffmpeg wrapper (HYPERFRAMES_FFMPEG_PATH), and every `ffmpeg` called by name in the image (PATH). ffmpeg
# picks its thread count from the host's cores, not the container's quota: on Railway's 48-core hosts one libx264 encode
# ran ~216 threads, a fifth of the container's 1,000-task limit. With Chrome renders on top the engine hit the limit
# (pthread_create EAGAIN) and froze for 5 hours (30 Nov 2026). Caps threads on the first input and on the output (the
# last argument). FFMPEG_THREADS overrides.
# - A command that sets -threads itself is left alone (it already chose).
# - The output cap is added only when the last argument is an output file: never in front of an option's value
#   (`ffmpeg -hide_banner -i in.mp4` became `-i -threads 4 in.mp4` and failed, 12 Dec).
T="${FFMPEG_THREADS:-4}"
BIN="${FFMPEG_REAL:-/usr/bin/ffmpeg}"
if [ "$#" -lt 3 ]; then exec "$BIN" "$@"; fi
for a do
  if [ "$a" = "-threads" ]; then exec "$BIN" "$@"; fi
done
n=$#
i=0
prev=""
for a do
  i=$((i + 1))
  if [ "$i" -eq 1 ]; then set -- -threads "$T"; fi
  if [ "$i" -eq "$n" ]; then
    case "$a" in
      -?*) ;;
      *)
        case "$prev" in
          -y|-n|-an|-vn|-sn|-dn|-shortest|-nostdin|-hide_banner|-nostats|-stats|-copyts|-start_at_zero|-re|-noautorotate) set -- "$@" -threads "$T" ;;
          -?*) ;;
          *) set -- "$@" -threads "$T" ;;
        esac
        ;;
    esac
  fi
  set -- "$@" "$a"
  prev="$a"
done
exec "$BIN" "$@"
