#!/usr/bin/env bash
# Usage: feature-video.sh <frames dir> <out name> [speed]
# Frames from record.mjs (4 a second, waits for Claude already left out) become <out name>.mp4 and a smaller
# <out name>.gif, playing at [speed] times real time (default 1.5).
set -eu
F=$1; OUT=$2; SPEED=${3:-1.5}
FPS=$(python3 -c "print(4 * $SPEED)")
ffmpeg -y -loglevel error -framerate "$FPS" -i "$F/frame%05d.jpg" -vf "scale=1440:-2,format=yuv420p" -r 12 -c:v libx264 -crf 26 -movflags +faststart "$OUT.mp4"
ffmpeg -y -loglevel error -i "$OUT.mp4" -vf "fps=8,scale=1280:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" "$OUT.gif"
ls -la "$OUT.mp4" "$OUT.gif" | awk '{print $5, $9}'
