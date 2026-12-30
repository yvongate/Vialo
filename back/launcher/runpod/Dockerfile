# Image de RunPod Serverless : le worker, et l'enveloppe qui le lance.
# RunPod la construit depuis GitHub à chaque publication d'une version (« release ») ; elle reste
# dans son registre privé. Aucune clé ni aucun poids de modèle n'y entre.
# Dockerfile : back/launcher/runpod/Dockerfile ; contexte de construction : la racine du dépôt.
# Les premières étapes reprennent celles de back/worker/Dockerfile.
FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends g++ git curl ca-certificates python3 && curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh
COPY back/worker /worker
RUN bash /worker/install_gpu.sh /venv && rm -rf /root/.cache/uv

# Compile le moteur de rendu pour les GPU de 24 Go : A5000 et RTX 3090 (8.6), L4 et RTX 4090 (8.9).
# RunPod coupe la construction après 30 minutes : au besoin, ne garder que le GPU choisi.
ARG GPU_ARCH="8.6;8.9"
RUN bash -c "source /worker/cuda_env.sh /venv && source /worker/third_party.env \
  && TORCH_CUDA_ARCH_LIST='$GPU_ARCH' python -c \"from \$RENDER_MODULE.cuda._backend import _C; assert _C\""

# L'enveloppe a son environnement à elle : ses bibliothèques ne touchent pas à celles du worker.
RUN uv venv --python 3.12 /handler \
  && uv pip install --python /handler/bin/python runpod==2.5.0 \
  && rm -rf /root/.cache/uv
COPY back/launcher/runpod/handler.py /envelope/handler.py

ENV PATH=/venv/bin:/venv/cuda/bin:/usr/local/bin:/usr/bin:/bin CUDA_HOME=/venv/cuda
CMD ["/handler/bin/python", "-u", "/envelope/handler.py"]
