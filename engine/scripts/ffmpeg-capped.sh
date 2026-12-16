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
if [ -n "${FFMPEG_FILTER_THREADS:-}" ]; then
  FT="$FFMPEG_FILTER_THREADS"
elif [ "$T" -gt 2 ] 2>/dev/null; then
  FT=2
else
  FT="$T"
fi
BIN="${FFMPEG_REAL:-/usr/bin/ffmpeg}"
if [ "$#" -lt 3 ]; then exec "$BIN" "$@"; fi

has_threads=0
has_ft=0
has_fct=0
needs_ft=0
needs_fct=0
for a do
  case "$a" in
    -threads) has_threads=1 ;;
    -filter_threads) has_ft=1 ;;
    -filter_complex_threads) has_fct=1 ;;
    -vf|-af|-filter|-filter:v|-filter:a) needs_ft=1 ;;
    -filter_complex|-lavfi|-filter_complex_script) needs_fct=1 ;;
    -h|-help|--help|-version|-encoders|-decoders|-formats|-filters|-pix_fmts|-codecs|-layouts|-protocols|-buildconf|-bsfs)
      exec "$BIN" "$@"
      ;;
  esac
done
if [ "$has_threads" -eq 1 ]; then exec "$BIN" "$@"; fi

n=$#
i=0
prev=""
seen_i=0
for a do
  i=$((i + 1))
  if [ "$i" -eq 1 ]; then
    set -- -threads "$T"
    if [ "$needs_ft" -eq 1 ] && [ "$has_ft" -eq 0 ]; then set -- "$@" -filter_threads "$FT"; fi
    if [ "$needs_fct" -eq 1 ] && [ "$has_fct" -eq 0 ]; then set -- "$@" -filter_complex_threads "$FT"; fi
  fi
  if [ "$a" = "-i" ] && [ "$prev" != "-i" ]; then
    if [ "$seen_i" -eq 1 ]; then
      set -- "$@" -threads "$T"
    fi
    seen_i=1
  fi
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
