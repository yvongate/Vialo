#!/usr/bin/env bash
# Installe le worker complet sous Linux, dans un environnement Python isolé.
# Utilisé à l'identique par le Dockerfile et par le notebook d'essai.
# Usage : install_gpu.sh <dossier-de-l-environnement>
set -euo pipefail
VENV="$1"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/third_party.env"

# Colab impose ses réglages à uv (dont UV_SYSTEM_PYTHON) : les paquets iraient dans son Python.
for name in "${!UV_@}"; do unset "$name"; done
unset PYTHONPATH PYTHONHOME MPLBACKEND
export UV_LINK_MODE=copy UV_HTTP_TIMEOUT=300 UV_HTTP_RETRIES=5

command -v uv >/dev/null || python3 -m pip install -q uv
# Python fourni par uv : celui d'Ubuntu n'a pas Python.h, nécessaire pour compiler le moteur de rendu.
export UV_PYTHON_PREFERENCE=only-managed
uv venv --clear --python 3.12 --seed "$VENV"
export VIRTUAL_ENV="$VENV" PATH="$VENV/bin:$PATH"
# -q : sans la liste des paquets. Les erreurs restent affichées.
install() { uv pip install -q --python "$VENV/bin/python" "$@"; }

echo "Installation de PyTorch..."
install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu128
install "setuptools<82" ninja

echo "Installation du compilateur..."
# Compilateur CUDA de la même version que PyTorch : celui de la machine peut être différent.
# Archives officielles : le paquet pip de NVIDIA ne contient pas la commande nvcc.
python - "$VENV/cuda" <<'PY'
import hashlib, io, sys, tarfile, urllib.request
from pathlib import Path

target = Path(sys.argv[1])
target.mkdir(exist_ok=True)
base = "https://developer.download.nvidia.com/compute/cuda/redist"
archives = {
    "cuda_nvcc:12.8.93": "9961b3484b6b71314063709a4f9529654f96782ad39e72bf1e00f070db8210d3",
    "cuda_cudart:12.8.90": "8d566b5fe745c46842dc16945cf36686227536decd2302c372be86da37faca68",
    "cuda_cccl:12.8.90": "0740e9e01e4f15e17c5ab8d68bba4f8ec0eb6b84edccba4ac45112d2d2174e4b",
}
for item, digest in archives.items():
    name, version = item.split(":")
    url = f"{base}/{name}/linux-x86_64/{name}-linux-x86_64-{version}-archive.tar.xz"
    data = urllib.request.urlopen(url, timeout=120).read()
    if hashlib.sha256(data).hexdigest() != digest:
        sys.exit(f"Archive inattendue : {url}")
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        members = []
        for member in archive.getmembers():
            _, _, member.name = member.name.partition("/")  # retire le dossier de tête
            if member.name:
                members.append(member)
        archive.extractall(target, members, filter="tar")
    print("CUDA :", name, version)
PY

echo "Installation des modèles et du moteur de rendu..."
install "$RENDER_MODULE==$RENDER_VERSION" einops safetensors huggingface_hub scipy tqdm Pillow $DEPTH_NEEDS "$HERE"
# --no-deps : évite opencv-python et un vieux numpy, en conflit avec ceux du worker.
install --no-deps "$POSE_CODE" "$DEPTH_CODE"

for tool in vialo-worker hf ninja; do
  [ -x "$VENV/bin/$tool" ] || { echo "Installation incomplète : $tool manque dans $VENV" >&2; exit 1; }
done
python -c "
from vialo_worker.quiet import quiet
with quiet():
    import torch, torchvision, $RENDER_MODULE, $POSE_MODULE, vialo_worker._depth_engine
print('Installation complète, PyTorch', torch.__version__)"
