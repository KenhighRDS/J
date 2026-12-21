#!/usr/bin/env bash
# Cuts one clip: cut.sh <source url or file> <start seconds> <length seconds> <vertical|square|wide> <out.mp4> [referer]
# vertical 1080x1920 and square 1080x1080 "Fit": the whole frame centred over a blurred, darkened copy of itself;
# wide 1920x1080: the frame as is. A small J logo sits top-left; no other text. Used by .github/workflows/clip.yml.
# Optional env CROP=x:y:w:h (fractions of the frame): use only that part of the picture; it is fitted the same way
# (blurred copy of the part behind it), also for wide.
# Quality: x264 slow at CRF 17 with sharp (lanczos) scaling; the rate cap of 4.2 Mb/s keeps a 90 s clip under the 50 MB
# file limit of the free Supabase plan (lesson screens rarely reach it).
set -euo pipefail
src=$1 start=$2 len=$3 shape=$4 out=$5 referer=${6:-}
logo="$(dirname "$0")/../../public/icons/clip-logo.png"
case "$shape" in
  vertical) W=1080 H=1920 L=72 M=48 ;;
  square)   W=1080 H=1080 L=64 M=40 ;;
  wide)     W=1920 H=1080 L=80 M=48 ;;
  *) echo "unknown shape: $shape" >&2; exit 2 ;;
esac
crop=""
if [ -n "${CROP:-}" ]; then
  IFS=: read -r cx cy cw ch <<<"$CROP"
  crop="crop=trunc(iw*${cw}/2)*2:trunc(ih*${ch}/2)*2:trunc(iw*${cx}):trunc(ih*${cy}),"
fi
if [ "$shape" = wide ] && [ -z "$crop" ]; then
  base="[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1[v]"
else
  base="[0:v]${crop}split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=40,eq=brightness=-0.12:saturation=0.9[bg];[b]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[v]"
fi
graph="${base};[1:v]scale=${L}:-1:flags=lanczos[l];[v][l]overlay=${M}:${M},format=yuv420p[out]"
hdr=()
[ -n "$referer" ] && hdr=(-headers "Referer: ${referer}"$'\r\n')
ffmpeg -hide_banner -loglevel error -nostdin -y \
  "${hdr[@]}" -ss "$start" -t "$len" -i "$src" -loop 1 -i "$logo" \
  -filter_complex "$graph" -map "[out]" -map "0:a?" -shortest \
  -c:v libx264 -preset slow -crf 17 -maxrate 4200k -bufsize 8400k -profile:v high -r 30 -c:a aac -b:a 160k -ar 48000 -movflags +faststart "$out"
