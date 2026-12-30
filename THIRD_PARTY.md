# Projets utilisés

Vialo s'appuie sur les projets ci-dessous. Leur code et leurs poids ne sont pas copiés dans ce dépôt :
ils sont téléchargés à l'installation.

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [LingBot-Map](https://github.com/Robbyant/lingbot-map) | position de la caméra et distances | [Apache 2.0](https://github.com/Robbyant/lingbot-map/blob/238d9d73725a60b38de36b305494a8464f73dbb6/LICENSE.txt), code et [poids](https://huggingface.co/robbyant/lingbot-map) |
| [Depth Pro 2](https://github.com/apple-aiml-research/ml-depth-pro-2) (facultatif) | complète les distances | code : [licence Apple](https://github.com/apple-aiml-research/ml-depth-pro-2/blob/aa389cbb0b74341664ed663a0966c859905cd6c0/LICENSE) ; poids : [recherche seulement](https://github.com/apple-aiml-research/ml-depth-pro-2/blob/main/LICENSE_MODEL) |
| [gsplat](https://github.com/nerfstudio-project/gsplat) | dessine et entraîne la scène 3D | [Apache 2.0](https://github.com/nerfstudio-project/gsplat/blob/v1.5.3/LICENSE) |
| [Spark](https://github.com/sparkjsdev/spark) | affiche la scène dans le navigateur | [MIT](https://github.com/sparkjsdev/spark/blob/main/LICENSE), © 2025 World Labs Technologies, Inc. |
| [three.js](https://github.com/mrdoob/three.js) | 3D dans le navigateur | [MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE), © 2010-2026 three.js authors |

## Serveur

| Projet | Rôle dans Vialo | Licence |
|---|---|---|
| [FastAPI](https://github.com/fastapi/fastapi) | l'API | MIT |
| [Uvicorn](https://github.com/Kludex/uvicorn) | fait tourner l'API | BSD 3-Clause |
| [Pydantic](https://github.com/pydantic/pydantic) | vérifie les fichiers et les réponses | MIT |
| [SQLAlchemy](https://github.com/sqlalchemy/sqlalchemy) et [Alembic](https://github.com/sqlalchemy/alembic) | base SQLite et ses migrations | MIT |
| [Pillow](https://github.com/python-pillow/Pillow) | découpe la photo d'une rue | MIT-CMU |
| [Boto3](https://github.com/boto/boto3) | dépose et reprend les fichiers du volume RunPod | Apache 2.0 |
| [runpod-python](https://github.com/runpod/runpod-python) | enveloppe du calcul, dans l'image RunPod | MIT |

Les autres bibliothèques, dont les outils de test, sont listées dans les fichiers `pyproject.toml` de
`back/` et dans `front/package.json`.

## Restriction sur le modèle de distances

Les poids de Depth Pro 2 sont réservés à la recherche non commerciale et au développement académique.
Ils ne sont pas utilisables dans un produit ou un service commercial. L'étape qui les emploie est
facultative : sans `--depth-checkpoint`, le worker ne les utilise pas.
