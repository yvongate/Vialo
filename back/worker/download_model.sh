#!/usr/bin/env bash
# Télécharge les poids d'un modèle, s'ils ne sont pas déjà là.
# Usage : download_model.sh <environnement> <pose|depth> <fichier-de-destination>
# pose : modèle de position, 4,6 Go. depth : modèle de distances, 1,3 Go, facultatif.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/third_party.env"
VENV="$1" MODEL="$2" TARGET="$3"
case "$MODEL" in
  pose) REPO="$POSE_WEIGHTS_REPO" FILE="$POSE_WEIGHTS_FILE" ;;
  depth) REPO="$DEPTH_WEIGHTS_REPO" FILE="$DEPTH_WEIGHTS_FILE" ;;
  *) echo "Modèle inconnu : $MODEL" >&2; exit 1 ;;
esac
if [ ! -f "$TARGET" ]; then
  echo "Téléchargement du modèle « $MODEL »..."
  FOLDER="$(dirname "$TARGET")/.$MODEL"
  HF_HUB_DISABLE_PROGRESS_BARS=1 "$VENV/bin/hf" download \
    "$REPO" "$FILE" --local-dir "$FOLDER" >/dev/null
  mv "$FOLDER/$FILE" "$TARGET"
  rm -rf "$FOLDER"
fi
echo "Modèle « $MODEL » prêt."
