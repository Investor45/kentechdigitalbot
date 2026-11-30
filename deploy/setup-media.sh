#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Run once on the Linux bot host, and again to update YouTube extraction.
command -v python3 >/dev/null || { echo 'Install Python 3.10+ first.' >&2; exit 1; }
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || { echo 'Install ffmpeg (including ffprobe) first.' >&2; exit 1; }
media_node="${YT_DLP_NODE_PATH:-node}"
if [[ -z "${YT_DLP_NODE_PATH:-}" && -x .media-node/bin/node ]]; then media_node="$PWD/.media-node/bin/node"; fi
"$media_node" -e 'if(Number(process.versions.node.split(".")[0])<22){console.error("YouTube extraction needs Node 22+. Install a separate media runtime or set YT_DLP_NODE_PATH.");process.exit(1)}'
python3 -m venv .media-venv
.media-venv/bin/python -m pip install --upgrade 'yt-dlp[default]'
echo 'Media downloader ready. Restart the bot to use it.'
