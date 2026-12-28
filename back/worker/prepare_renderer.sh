#!/usr/bin/env bash
# Compile le moteur de rendu une seule fois, puis garde le résultat dans un dossier durable.
# Usage, après `source cuda_env.sh` : prepare_renderer.sh <dossier-durable>
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/third_party.env"
STORE="$1"
GPU="$(nvidia-smi --query-gpu=compute_cap --format=csv,noheader | head -1 | tr -d ' ')"
BUILD="$RENDER_VERSION-torch2.8.0-cu128-py312-gpu$GPU.so"
# Le début du nom est libre : une compilation déjà sauvegardée par une ancienne version est reprise.
SAVED="$(find "$STORE" -maxdepth 1 -name "*-$BUILD" | head -1)"
SAVED="${SAVED:-$STORE/rendu-$BUILD}"
PACKAGE="$(python -c 'import importlib.util as u, sys; print(u.find_spec(sys.argv[1]).submodule_search_locations[0])' "$RENDER_MODULE")"
LIBRARY="${RENDER_MODULE}_cuda"

if [ ! -f "$SAVED" ]; then
  echo "Compilation pour le GPU : de 10 à 30 minutes, une seule fois."
  export TORCH_CUDA_ARCH_LIST="$GPU" TORCH_EXTENSIONS_DIR=/tmp/vialo/extensions
  LOG="$(mktemp)"
  python -c "from $RENDER_MODULE.cuda._backend import _C; assert _C is not None, 'échec'" >"$LOG" 2>&1 \
    || { tail -n 60 "$LOG"; exit 1; }
  cp "$TORCH_EXTENSIONS_DIR/$LIBRARY/$LIBRARY.so" "$SAVED.tmp" && mv "$SAVED.tmp" "$SAVED"
fi

# Le paquet cherche d'abord un module `csrc` déjà compilé : on lui donne le nôtre.
cp "$SAVED" "$PACKAGE/$LIBRARY.so"
cat > "$PACKAGE/csrc.py" <<PY
import importlib.util
import sys
from pathlib import Path

import torch  # noqa: F401 - charge les bibliothèques dont dépend l'extension

_spec = importlib.util.spec_from_file_location(
    "$LIBRARY", Path(__file__).with_name("$LIBRARY.so")
)
_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_module)
sys.modules[__name__] = _module
PY
python -c "from $RENDER_MODULE.cuda._backend import _C; assert hasattr(_C, 'relocation'); print('Moteur de rendu prêt.')"
