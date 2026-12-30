"""Prépare le notebook d'un essai gratuit sur Google Colab ou Kaggle, code du worker compris.

Usage : uv run python notebook/build.py (écrit dans `data/notebook`, à la racine du projet).
"""

import base64
import io
import json
import textwrap
import zipfile
from pathlib import Path

WORKER = Path(__file__).resolve().parent.parent
OUT = WORKER.parent.parent / "data" / "notebook"

INTRO = """# Vialo : reconstruction 3D d'une vidéo

**Sur Google Colab**
1. Dans Google Drive, créez un dossier `vialo` avec **une seule** vidéo. Gardez 3 Go libres.
2. Ici : **Exécution → Modifier le type d'exécution → GPU T4**.
3. **Exécution → Tout exécuter**, puis autorisez l'accès à Google Drive.

**Sur Kaggle**
1. Créez un dataset **privé** avec **une seule** vidéo, puis ajoutez-le ici.
2. À droite : **Accelerator → GPU T4 x2** et **Internet → On**.
3. **Run All**.

**Qualité** : `maximale` demande environ 2 h de calcul, `normale` environ 30 min. Le choix se fait
dans la cellule « Préparation ».

**Virages** : quand le téléphone tourne, ses images sont floues. `corrigés` retrouve l'image nette
avec les images voisines de la vidéo, avant le calcul de la 3D. `d'origine` sert à comparer.

**Guidage** : l'entraînement vérifie aussi les distances, pour des murs plus plats et moins de points
flottants. `complet` ajoute un second modèle, qui voit aussi le haut et le bas de l'image. `simple` et
`aucun` servent à comparer : chaque choix a son propre fichier de résultat.

Pendant l'entraînement, la ligne « qualité à l'itération… » doit monter. Si elle s'effondre, le
calcul s'arrête et garde la meilleure version.

Gardez l'onglet ouvert. Si Colab coupe la session, relancez tout : le calcul reprend à la dernière
sauvegarde. Ne partagez ni ce notebook ni les résultats : rien n'est flouté."""

PREPARE = """#@title Préparation
QUALITE = "maximale"  #@param ["maximale", "normale"]
VIRAGES = "corrigés"  #@param ["corrigés", "d'origine"]
GUIDAGE = "complet"  #@param ["complet", "simple", "aucun"]

import base64, io, json, os, shutil, subprocess, uuid, zipfile
from pathlib import Path

CAMERA_HEIGHT_M = 1.5  # hauteur du téléphone pendant le film
KAGGLE = "KAGGLE_KERNEL_RUN_TYPE" in os.environ  # /kaggle/input peut aussi exister sur Colab
TMP = Path("/tmp/vialo")

if shutil.which("nvidia-smi") is None:
    raise SystemExit("Aucun GPU : choisissez le GPU T4 (voir en haut), puis relancez tout.")
subprocess.run(["nvidia-smi", "-L"], check=True)

if KAGGLE:
    folder, store = Path("/kaggle/input"), Path("/kaggle/working")
else:
    from google.colab import drive
    print("Une fenêtre Google va demander l'accès à Google Drive : acceptez.", flush=True)
    drive.mount("/content/drive")
    folder = store = Path("/content/drive/MyDrive/vialo")
    if not store.is_dir():
        raise SystemExit("Créez le dossier « vialo » dans Google Drive, puis relancez tout.")

# Le dossier « resultat » contient la vidéo de la visite 3D : ce n'est pas une source.
files = [p for p in folder.rglob("*") if "resultat" not in p.relative_to(folder).parts]
videos = [p for p in files if p.suffix.lower() in (".mp4", ".mov")]
if len(videos) != 1:
    raise SystemExit(
        f"Il faut une seule vidéo .mp4 ou .mov dans {folder}. Vidéos : {[p.name for p in videos]}. "
        f"Contenu du dossier : {[p.name for p in files][:20]}. "
        "Si l'envoi vient de finir, attendez une minute, puis relancez tout."
    )

TMP.mkdir(exist_ok=True)
code = TMP / "worker"
shutil.rmtree(code, ignore_errors=True)
zipfile.ZipFile(io.BytesIO(base64.b64decode(WORKER_ZIP))).extractall(code)

source = TMP / "input"
shutil.rmtree(source, ignore_errors=True)
source.mkdir()
shutil.copyfile(videos[0], source / f"video{videos[0].suffix.lower()}")
capture = {"schema_version": 1, "capture_id": str(uuid.uuid4()), "camera_height_m": CAMERA_HEIGHT_M}
(source / "capture.json").write_text(json.dumps(capture))
quality = {"maximale": "max", "normale": "standard"}[QUALITE]
sharp = "oui" if VIRAGES == "corrigés" else "non"
(TMP / "env.sh").write_text(
    f"export STORE='{store}' QUALITY={quality} GUIDE={GUIDAGE} SHARP={sharp}\\n"
)
print("Vidéo :", videos[0].name, "| qualité :", QUALITE)
print("Virages :", VIRAGES, "| guidage :", GUIDAGE)
print("Résultats dans :", store)"""

INSTALL = """%%bash
set -e
[ -x /tmp/vialo/venv/bin/vialo-worker ] || bash /tmp/vialo/worker/install_gpu.sh /tmp/vialo/venv
source /tmp/vialo/env.sh
bash /tmp/vialo/worker/download_model.sh /tmp/vialo/venv pose /tmp/vialo/models/pose.pt
if [ "$GUIDE" = complet ]; then
  bash /tmp/vialo/worker/download_model.sh /tmp/vialo/venv depth /tmp/vialo/models/depth.safetensors
fi"""

COMPILE = """%%bash
set -e
source /tmp/vialo/env.sh
source /tmp/vialo/worker/cuda_env.sh /tmp/vialo/venv
bash /tmp/vialo/worker/prepare_renderer.sh "$STORE" """.rstrip()

SCRIPT = """source /tmp/vialo/env.sh
source /tmp/vialo/worker/cuda_env.sh /tmp/vialo/venv
export CUDA_VISIBLE_DEVICES=0 PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True PYTHONUNBUFFERED=1
WORK=/tmp/vialo/work
JOURNAL="$STORE/resultat/journal.txt"  # rangé avec le résultat
mkdir -p "$WORK" "$STORE/resultat"
echo "=== $(date) qualité $QUALITY, guidage $GUIDE, virages corrigés : $SHARP" >> "$JOURNAL"
set -o pipefail
OPTIONS=(--depth-weight 1) DEBLUR=deblur DEPTH=
if [ "$GUIDE" = aucun ]; then OPTIONS=(--depth-weight 0); fi
if [ "$GUIDE" = complet ]; then
  DEPTH=depth
  OPTIONS+=(--depth-checkpoint /tmp/vialo/models/depth.safetensors)
fi
if [ "$SHARP" = non ]; then DEBLUR= OPTIONS+=(--no-deblur); fi
STAGES="frames $DEBLUR poses $DEPTH splats export"
# Reprise après une coupure : on repart des étapes déjà sauvegardées.
if [ -z "$(ls -A "$WORK")" ] && [ -f "$STORE/etapes.tar" ]; then tar -xf "$STORE/etapes.tar" -C "$WORK"; fi
for stage in $STAGES; do
  echo "=== $stage"
  # Tout va dans le journal ; ici, on cache seulement le rapport, affiché plus bas.
  vialo-worker --input /tmp/vialo/input --output "$STORE/resultat" --work "$WORK" \\
    --checkpoint /tmp/vialo/models/pose.pt --until $stage \\
    --quality "$QUALITY" "${OPTIONS[@]}" --save-dir "$STORE" 2>&1 \\
    | tee -a "$JOURNAL" | sed -u '/^[{} ]/d' || break
  tar -cf "$STORE/etapes.tmp" -C "$WORK" . && mv "$STORE/etapes.tmp" "$STORE/etapes.tar"
  # L'étape entière est sauvegardée : l'entraînement en cours ne sert plus.
  if [ $stage = splats ]; then rm -f "$STORE/entrainement.pt"; fi
done
nvidia-smi --query-gpu=name,memory.total --format=csv,noheader"""

# `%%bash` peut n'afficher le texte qu'à la fin ; `system` le montre en direct.
RUN = f'''#@title Reconstruction : l'avancement s'affiche ici
SCRIPT = r"""{SCRIPT}"""
(TMP / "run.sh").write_text(SCRIPT)
get_ipython().system("bash /tmp/vialo/run.sh")'''

SHOW = """from IPython.display import Image, Video, display

result = store / "resultat"
report = json.loads((result / "report.json").read_text())
print("Statut :", report["status"], "|", report.get("message") or "")
for stage in report["stages"]:
    print(f"- {stage['name']} : {stage['seconds']:.0f} s, {stage['metrics']}")
if report["status"] == "succeeded":
    print("\\nÀ gauche la vraie image, au milieu la 3D, à droite la 3D vue 25 cm à côté.")
    for path in sorted((result / "previews").glob("*.jpg"))[:4]:
        display(Image(str(path), width=1000))
    light = TMP / "apercu.mp4"
    command = ["ffmpeg", "-y", "-v", "error", "-i", str(result / "flythrough.mp4")]
    subprocess.run([*command, "-vf", "scale=400:-2", str(light)], check=True)
    display(Video(str(light), embed=True))
    if VIRAGES == "corrigés" and (result / "nettete.jpg").exists():
        print("Virages : à gauche l'image filmée, à droite la même, corrigée.")
        display(Image(str(result / "nettete.jpg"), width=800))
    if GUIDAGE == "complet":
        print("Distances : la photo, celles qu'on avait, celles d'aujourd'hui. Noir : inconnu.")
        display(Image(str(result / "distances.jpg"), width=600))
    name = f"vialo-resultat-{GUIDAGE}" + ("-net" if VIRAGES == "corrigés" else "")
    shutil.make_archive(str(store / name), "zip", result)
    print("À télécharger :", store / f"{name}.zip")
else:
    print("Copiez ce texte, et celui de la cellule précédente, pour demander de l'aide.")"""


def cell(kind: str, text: str, **metadata: str) -> dict:
    base = {"cell_type": kind, "metadata": metadata, "source": text.splitlines(keepends=True)}
    return base if kind == "markdown" else {**base, "execution_count": None, "outputs": []}


def worker_zip() -> bytes:
    names = ("pyproject.toml", "README.md", "third_party.env")
    files = (
        [WORKER / name for name in names]
        + sorted(WORKER.glob("*.sh"))
        + sorted((WORKER / "src").rglob("*.py"))
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in files:
            # Fins de ligne Unix : bash refuse celles de Windows.
            data = file.read_bytes().replace(b"\r\n", b"\n")
            archive.writestr(file.relative_to(WORKER).as_posix(), data)
    return buffer.getvalue()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    encoded = "\n".join(textwrap.wrap(base64.b64encode(worker_zip()).decode(), 100))
    code = f'#@title Code de Vialo (rien à modifier)\nWORKER_ZIP = """\n{encoded}\n"""'
    cells = [cell("markdown", INTRO), cell("code", code, cellView="form")]
    cells += [cell("code", text) for text in (PREPARE, INSTALL, COMPILE, RUN, SHOW)]
    kernel = {"display_name": "Python 3", "language": "python", "name": "python3"}
    notebook = {
        "cells": cells,
        "metadata": {
            "accelerator": "GPU",
            "colab": {"gpuType": "T4", "provenance": []},
            "kernelspec": kernel,
            "language_info": {"name": "python"},
        },
        "nbformat": 4,
        "nbformat_minor": 4,
    }
    text = json.dumps(notebook, ensure_ascii=False, indent=1)
    (OUT / "vialo.ipynb").write_text(text, encoding="utf-8")
    print(f"Notebook prêt : {OUT}")


if __name__ == "__main__":
    main()
