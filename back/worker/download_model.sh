#!/usr/bin/env bash
# Télécharge les poids du modèle de position (4,6 Go), s'ils ne sont pas déjà là.
# Usage : download_model.sh <environnement> <fichier-de-destination>
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/third_party.env"
VENV="$1" TARGET="$2" FOLDER="$(dirname "$2")"
if [ ! -f "$TARGET" ]; then
  echo "Téléchargement du modèle de position (4,6 Go)..."
  HF_HUB_DISABLE_PROGRESS_BARS=1 "$VENV/bin/hf" download \
    "$POSE_WEIGHTS_REPO" "$POSE_WEIGHTS_FILE" --local-dir "$FOLDER" >/dev/null
  mv "$FOLDER/$POSE_WEIGHTS_FILE" "$TARGET"
fi
echo "Modèle de position prêt."
