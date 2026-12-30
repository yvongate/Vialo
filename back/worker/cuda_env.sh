# À charger avec `source cuda_env.sh <environnement>` avant de lancer le worker.
unset PYTHONPATH PYTHONHOME MPLBACKEND  # réglages de la machine, prévus pour son propre Python
export VIRTUAL_ENV="$1"
export CUDA_HOME="$1/cuda"
export PATH="$1/bin:$CUDA_HOME/bin:$PATH"
# Compilations en parallèle : 4 au plus, pour limiter la mémoire.
export MAX_JOBS="${MAX_JOBS:-$(( $(nproc) < 4 ? $(nproc) : 4 ))}"
