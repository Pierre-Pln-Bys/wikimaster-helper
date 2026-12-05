#!/usr/bin/env bash
# Déploie sur un serveur (ex. Raspberry Pi) avec Docker : rsync + docker compose. Pas de sudo nécessaire
# si l'utilisateur est dans le groupe docker.
set -euo pipefail
HOST="${HOST:-pi@raspberrypi.local}"
DEST="${DEST:-/home/pi/wikimaster-helper}"
cd "$(dirname "$0")/.."
ssh "$HOST" "mkdir -p $DEST/data"
rsync -az --delete --exclude node_modules --exclude data --exclude .git --exclude .env ./ "$HOST:$DEST/"
if [ -f .env ] && ! ssh "$HOST" "test -f $DEST/.env"; then scp -q .env "$HOST:$DEST/.env"; fi
ssh "$HOST" "cd $DEST && chmod 600 .env 2>/dev/null; docker compose up -d --build && docker compose ps"
