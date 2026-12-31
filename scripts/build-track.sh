#!/bin/sh
# Renders the track with Blood 0.0.28 and packs it as MP3. Needs `blood` and `ffmpeg`.
set -eu
cd "$(dirname "$0")/../track"
blood run track.main -- lub-dub.wav
ffmpeg -loglevel error -y -i lub-dub.wav -c:a libmp3lame -b:a 160k ../public/lub-dub.mp3
