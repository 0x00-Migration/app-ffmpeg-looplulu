#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

case "$(uname -s):$(uname -m)" in
  Darwin:arm64) platform=darwin-arm64 ;;
  Darwin:x86_64) platform=darwin-x64 ;;
  Linux:x86_64) platform=linux-x64 ;;
  *) echo 'Unsupported platform for FFmpeg' >&2; exit 1 ;;
esac

base=https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1
dest=public/vendor
mkdir -p "$dest"
temp=$(mktemp -d "$dest/.ffmpeg.XXXXXX")
trap 'rm -rf "$temp"' EXIT

matches() {
  hash=$(awk -v name="$1" '$2 == name {print $1}' scripts/ffmpeg-sha256.txt)
  [ -n "$hash" ] && printf '%s  %s\n' "$hash" "$2" | shasum -a 256 -c --status
}

fetch() {
  curl -fsSL --retry 2 --max-time 180 "$base/$1" -o "$temp/$1"
  matches "$1" "$temp/$1"
}

for app in ffmpeg ffprobe; do
  asset=$app-$platform
  if ! matches "$asset" "$dest/$app"; then
    fetch "$asset.gz"
    gzip -dc "$temp/$asset.gz" > "$temp/$asset"
    matches "$asset" "$temp/$asset"
    chmod 755 "$temp/$asset"
    mv -f "$temp/$asset" "$dest/$app"
  fi
done
for notice in LICENSE README; do
  if ! matches "$platform.$notice" "$dest/ffmpeg.$notice"; then
    fetch "$platform.$notice"
    mv -f "$temp/$platform.$notice" "$dest/ffmpeg.$notice"
  fi
done
