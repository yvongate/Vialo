# Worker Vialo

Programme fermé : un dossier avec une vidéo en entrée, un dossier avec une scène 3D en sortie.
Il ne connaît ni la base, ni l'API, ni l'hébergeur (AD-1 de l'architecture).

```powershell
uv sync
uv run pytest -n 2
uv run vialo-worker --input <entrée> --output <sortie> --work <travail> --until frames
```

Entrée : `video.mp4` ou `video.mov`, et `capture.json` (exemple : `{"schema_version": 1, "capture_id": "<uuid>"}`).

| Étape | GPU | Rôle |
|---|---|---|
| `frames` | non | images nettes, redressées, HDR converti |
| `poses` | oui | positions de caméra et distances, mise d'aplomb, échelle en mètres |
| `depth` | oui | facultatif : complète les distances là où l'étape précédente n'en a pas, et y pose des points de départ |
| `splats` | oui | entraînement guidé par les couleurs et les distances, mesure sur des images jamais vues |
| `export` | oui | `scene.spz`, `manifest.json`, vidéo de contrôle `flythrough.mp4` |

Les étapes GPU demandent Linux, `install_gpu.sh` et les poids du modèle de position (`download_model.sh`, puis `--checkpoint`).
L'étape `depth` ne tourne qu'avec les poids du modèle de distances, donnés par `--depth-checkpoint`. Elle écrit
`distances.jpg` : la photo, les distances connues avant, puis après.
Sur un PC sans GPU NVIDIA, utilisez `--until frames`.

`--quality max` : images de 1920 pixels, 30 000 itérations et 2 millions de splats, au lieu de 1600,
10 000 et 1 million. `--save-dir <dossier>` y sauvegarde l'entraînement toutes les 5 000 itérations :
après une coupure, la même commande reprend de là.

La qualité est mesurée toutes les 1 000 itérations. Si elle s'effondre, l'entraînement s'arrête et
garde sa meilleure version. Une scène sous 20 dB est refusée (`low_quality`).

Quatre fichiers propres à l'installation ne sont pas dans Git : `third_party.env`, et dans
`src/vialo_worker/` : `_pose_engine.py`, `_depth_engine.py` et `_render_engine.py`. Le notebook d'essai les
contient. Sans eux, l'étape `frames` et les tests marchent, pas les étapes GPU.

Codes de sortie : `0` terminé, `1` panne, `2` vidéo refusée. `report.json` donne la raison et les mesures.
Le statut est `partial` si `--until` arrête le travail avant la fin.

## Essai gratuit sur Google Colab ou Kaggle

`uv run python notebook/build.py` écrit `data/notebook/vialo.ipynb`, qui contient le code du worker.
Les instructions sont en tête du notebook. Les étapes finies et le moteur de rendu compilé sont sauvegardés
(Google Drive sur Colab), donc une session coupée reprend sans tout recalculer.
