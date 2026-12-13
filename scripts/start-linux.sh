#!/bin/sh
set -eu

# Shared network so this app can reach the homelab-db MariaDB container by name.
docker network create homelab-net 2>/dev/null || true
docker network connect homelab-net homelab-db 2>/dev/null || true

# Card files live in a folder on the host, mounted into the container, so they
# survive the container being replaced on every deploy. Override the folder with
# MISSION_BOARD_UPLOADS_DIR.
UPLOADS_DIR="${MISSION_BOARD_UPLOADS_DIR:-$HOME/Development/infra/mission-board/uploads}"
mkdir -p "$UPLOADS_DIR"

docker build -t project-management-mvp .
docker rm -f project-management-mvp 2>/dev/null || true
docker run -d --name project-management-mvp \
  --restart unless-stopped \
  --network homelab-net \
  --env-file .env \
  -v "$UPLOADS_DIR:/app/data/uploads" \
  -p 127.0.0.1:8000:8000 \
  project-management-mvp
printf 'Project Management MVP is running at http://127.0.0.1:8000/\n'
