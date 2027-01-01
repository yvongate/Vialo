# Projets utilisés

Vialo s'appuie sur les projets ci-dessous. Leur code et leurs poids ne sont pas copiés dans ce dépôt :
ils sont téléchargés à l'installation. Seuls les polices, les tracés des rues et une image d'essai sont copiés.

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [LingBot-Map](https://github.com/Robbyant/lingbot-map) | position de la caméra et distances | [Apache 2.0](https://github.com/Robbyant/lingbot-map/blob/238d9d73725a60b38de36b305494a8464f73dbb6/LICENSE.txt), code et [poids](https://huggingface.co/robbyant/lingbot-map) |
| [Depth Pro 2](https://github.com/apple-aiml-research/ml-depth-pro-2) (facultatif) | complète les distances | code : [licence Apple](https://github.com/apple-aiml-research/ml-depth-pro-2/blob/aa389cbb0b74341664ed663a0966c859905cd6c0/LICENSE) ; poids : [recherche seulement](https://github.com/apple-aiml-research/ml-depth-pro-2/blob/main/LICENSE_MODEL) |
| [gsplat](https://github.com/nerfstudio-project/gsplat) | dessine et entraîne la scène 3D | [Apache 2.0](https://github.com/nerfstudio-project/gsplat/blob/v1.5.3/LICENSE) |
| [Spark](https://github.com/sparkjsdev/spark) | affiche la scène dans le navigateur | [MIT](https://github.com/sparkjsdev/spark/blob/main/LICENSE), © 2025 World Labs Technologies, Inc. |
| [three.js](https://github.com/mrdoob/three.js) | 3D dans le navigateur | [MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE), © 2010-2026 three.js authors |

## Carte

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) | dessine la carte | [BSD 3-Clause](https://github.com/maplibre/maplibre-gl-js/blob/v6.23.1/LICENSE.txt), © MapLibre contributors |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | tracé et noms des rues (`back/api/missions.geojson`, copié dans ce dépôt) et données du fond de carte | ODbL 1.0, © les contributeurs d'OpenStreetMap |
| [OpenFreeMap](https://openfreemap.org/) et [OpenMapTiles](https://openmaptiles.org/) | tuiles et lettres du fond de carte, chargées à l'affichage | service libre ; schéma © OpenMapTiles (CC BY 4.0) |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | dessine le code QR qui fait visiter une rue | MIT, © 2009 Kazuhiko Arase |

## Application Android

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [Expo](https://github.com/expo/expo), dont expo-file-system et expo-font | construit l'application, garde les fichiers, charge les polices | [MIT](https://github.com/expo/expo/blob/main/LICENSE), © 650 Industries, Inc. |
| [React Native](https://github.com/facebook/react-native) et [React](https://github.com/facebook/react) | écrans natifs | MIT, © Meta Platforms, Inc. |
| [react-native-webview](https://github.com/react-native-webview/react-native-webview) | affiche la page de la carte | MIT |
| [expo-location](https://github.com/expo/expo/tree/main/packages/expo-location) | la position GPS d'une rue filmée | MIT, © 650 Industries, Inc. |
| [expo-notifications](https://github.com/expo/expo/tree/main/packages/expo-notifications) | notifications créées par le téléphone, sans service sur Internet | MIT, © 650 Industries, Inc. |
| [expo-background-task](https://github.com/expo/expo/tree/main/packages/expo-background-task) et [expo-task-manager](https://github.com/expo/expo/tree/main/packages/expo-task-manager) | réveil en arrière-plan pour demander ce que deviennent les rues | MIT, © 650 Industries, Inc. |
| [tus-android-client](https://github.com/tus/tus-android-client) et [tus-java-client](https://github.com/tus/tus-java-client) | envoi de la vidéo avec reprise, dans notre module Kotlin | MIT |
| [CameraX](https://developer.android.com/media/camera/camerax) | aperçu et enregistrement vidéo, dans notre module Kotlin | Apache 2.0, The Android Open Source Project |

## Vidéo d'essai

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [Gaussian Splatting on the Move - Smartphone Dataset](https://doi.org/10.5281/zenodo.10848124), d'Otto Seiskari et Jerry Ylilammi | vidéo `s20-bike`, dont est tirée l'image de [README.md](README.md) (recadrée et reconstruite par Vialo) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.fr) ; l'image reste sous la même licence |

## Polices

[Barlow et Barlow Semi Condensed](https://github.com/jpt/barlow), © 2017 The Barlow Project Authors, sont
copiées dans `front/fonts/` sous la [licence SIL Open Font 1.1](front/fonts/OFL.txt).

## Serveur

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [FastAPI](https://github.com/fastapi/fastapi) | l'API | MIT |
| [tuspyserver](https://pypi.org/project/tuspyserver/) | reçoit les envois avec reprise (protocole tus) | MIT |
| [Uvicorn](https://github.com/Kludex/uvicorn) | fait tourner l'API | BSD 3-Clause |
| [Pydantic](https://github.com/pydantic/pydantic) | vérifie les fichiers et les réponses | MIT |
| [SQLAlchemy](https://github.com/sqlalchemy/sqlalchemy) et [Alembic](https://github.com/sqlalchemy/alembic) | base SQLite et ses migrations | MIT |
| [Pillow](https://github.com/python-pillow/Pillow) | découpe la photo d'une rue | MIT-CMU |
| [argon2-cffi](https://github.com/hynek/argon2-cffi) | garde l'empreinte Argon2 des mots de passe | MIT |
| [Boto3](https://github.com/boto/boto3) | dépose et reprend les fichiers du volume RunPod | Apache 2.0 |
| [runpod-python](https://github.com/runpod/runpod-python) | enveloppe du calcul, dans l'image RunPod | MIT |

Les autres bibliothèques, dont les outils de test, sont listées dans les fichiers `pyproject.toml` de
`back/` et dans `front/package.json`.

## Restriction sur le modèle de distances

Les poids de Depth Pro 2 sont réservés à la recherche non commerciale et au développement académique.
Ils ne sont pas utilisables dans un produit ou un service commercial. L'étape qui les emploie est
facultative : sans `--depth-checkpoint`, le worker ne les utilise pas.
