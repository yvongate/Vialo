# Image GPU du worker, sans rien de propre à un hébergeur (AD-1).
# docker build -t vialo-worker .
FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends g++ git curl ca-certificates python3 && curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh
COPY . /worker
# Le cache garde les gros téléchargements d'un essai à l'autre, hors de l'image.
RUN --mount=type=cache,target=/root/.cache/uv bash /worker/install_gpu.sh /venv

# Compile le moteur de rendu pour les GPU courants : T4 (7.5), A10 et RTX 3090 (8.6), L4 et RTX 4090 (8.9).
RUN bash -c "source /worker/cuda_env.sh /venv && source /worker/third_party.env \
  && TORCH_CUDA_ARCH_LIST='7.5;8.6;8.9' python -c \"from \$RENDER_MODULE.cuda._backend import _C; assert _C\""

ENV PATH=/venv/bin:/venv/cuda/bin:/usr/local/bin:/usr/bin:/bin CUDA_HOME=/venv/cuda
# Poids du modèle de position à monter dans /models (4,6 Go, hors de l'image).
ENTRYPOINT ["vialo-worker", "--checkpoint", "/models/pose.pt"]
