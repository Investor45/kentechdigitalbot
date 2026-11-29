#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Run once on the Linux bot host, and again to update YouTube extraction.
command -v python3 >/dev/null || { echo 'Install Python 3.10+ first.' >&2; exit 1; }
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || { echo 'Install ffmpeg (including ffprobe) first.' >&2; exit 1; }
python3 -m venv .media-venv
.media-venv/bin/python -m pip install --upgrade 'yt-dlp[default]'
echo 'Media downloader ready. Restart the bot to use it.'
