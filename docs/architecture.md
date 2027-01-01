---
title: "Vialo : architecture du cœur"
status: final
created: "2026-12-25"
updated: "2027-01-01"
---

# Vialo : architecture du cœur

## Table of Contents

- [Context and inherited invariants](#context-and-inherited-invariants) : but, périmètre, contraintes
- [Design paradigm and boundaries](#design-paradigm-and-boundaries) : les quatre blocs et leurs dépendances
- [AI and probabilistic boundaries](#ai-and-probabilistic-boundaries) : ce que les modèles décident, contrôles de qualité
- [Invariants and decisions](#invariants-and-decisions) : règles AD-1 à AD-9, et AD-17
- [Consistency conventions](#consistency-conventions) : nommage, formats, repère 3D
- [Stack](#stack) : versions
- [Structural seed and operations](#structural-seed-and-operations) : dossiers, états, coûts
- [Explicitly deferred decisions](#explicitly-deferred-decisions) : ce qui attend
- [Open questions](#open-questions) : ce qui reste à trancher

## Context and inherited invariants

Une personne filme une rue ou un intérieur avec son téléphone, en marchant et en filmant devant elle, puis importe la vidéo. Le serveur Vialo reconstruit la scène en 3D. N'importe qui navigue ensuite dans la scène depuis un navigateur, comme en marchant dans la rue.

- **Périmètre :** import d'une vidéo, reconstruction, navigation avec vue vers l'avant. La capture dans l'application vient plus tard. La carte mondiale, les comptes et la modération sont hors périmètre.
- **Indépendance :** aucun logiciel tiers à installer ou à piloter. Les bibliothèques sont permises.
- **Objectif :** la scène reste nette même si la personne filme un peu vite ou tourne sur elle-même.
- **Matériel :** le PC de développement n'a pas de GPU NVIDIA. La reconstruction tourne sur un GPU loué.

## Design paradigm and boundaries

Le système est un **pipeline asynchrone par lots** : l'API enregistre une tâche, un worker isolé la traite, la visionneuse lit un résultat statique.

```mermaid
flowchart LR
  F["front : import vidéo"] --> A["back/api"]
  A --> S[("Stockage de fichiers")]
  A --> Q[("Base + file de tâches")]
  L["back/launcher"] --> Q
  L --> W["back/worker (Docker, GPU)"]
  W --> S
  V["front : visionneuse"] --> A
  V --> S
```

| Bloc | Possède | Ne connaît pas |
|---|---|---|
| `front` | import, visionneuse | le worker, l'hébergeur GPU |
| `back/api` | Capture, Tâche, Scène | PyTorch, le GPU |
| `back/launcher` | le démarrage et l'arrêt des machines GPU | le contenu de la reconstruction |
| `back/worker` | la reconstruction | la base, l'API, l'hébergeur |

Le worker enchaîne ces étapes. Chacune lit les fichiers des précédentes et écrit les siens.

```mermaid
flowchart LR
  F["frames : choisir les images"] --> D["deblur : enlever le flou"]
  D --> P["poses : positions, distances, images redressées"]
  P --> C["depth : compléter les distances (facultatif)"]
  C --> G["splats : entraîner la scène"]
  P --> G
  G --> E["export : publier"]
```

## AI and probabilistic boundaries

- Les modèles produisent seulement les poses, la profondeur et les splats. Du code déterministe décide des états, des coûts et de la publication.
- La correction du flou n'utilise aucun modèle : elle combine les images voisines de la vidéo et n'invente aucun détail. Le redressement des images (AD-17) non plus : il déplace seulement les pixels.
- Les positions données par le modèle sont ensuite corrigées par le calcul, à partir des détails communs aux images. Un détail sur dix sert seulement à vérifier la correction, qui est refusée si elle n'améliore rien.
- Le modèle de poses est derrière une interface unique (`pose_model.py`), comme le modèle de distances facultatif (`depth_model.py`) : on peut les remplacer sans toucher au reste.
- Le worker garde des images hors entraînement et mesure le rendu sur elles. Les seuils de publication seront fixés après le premier essai réel.
- Une scène sous les seuils passe à l'état `rejected` avec une raison lisible. Elle n'est pas publiée.

## Invariants and decisions

### AD-1 — Le worker est un programme fermé
- **Binds:** `back/worker`, `back/launcher`
- **Prevents:** un code lié à RunPod, impossible à tester ailleurs.
- **Rule:** Le worker lit un dossier d'entrée (`video.*`, `capture.json`) et écrit un dossier de sortie (`scene.*`, `manifest.json`, `report.json`). Le worker n'appelle ni la base, ni l'API, ni l'hébergeur.

### AD-2 — Seul le lanceur connaît l'hébergeur
- **Binds:** `back/launcher`
- **Prevents:** une dépendance à un loueur de GPU, une machine oubliée qui facture.
- **Rule:** Le lanceur prend la tâche dans la file, transfère les fichiers, met à jour l'état de la tâche, impose une durée maximale à chaque tâche et supprime la machine à la fin, même après un échec.

### AD-3 — Pas de floutage pendant le développement, pas de scène publique sans floutage
- **Binds:** `back/worker`, `back/api`
- **Prevents:** des visages ou des plaques mis en ligne dans une scène 3D, où ils sont très difficiles à effacer.
- **Rule:** Le worker ne floute rien pour le moment et écrit `anonymized: false` dans `manifest.json`. L'API ne sert ces scènes qu'en local ou en privé. L'étape de floutage s'insérera entre la correction du flou de mouvement et le calcul des poses : avant, les images voisines pourraient faire réapparaître un visage ou une plaque.
- **Why:** le floutage n'aide pas à juger la qualité 3D, qui est la première inconnue.

### AD-4 — Étapes reprenables
- **Binds:** `back/worker`, `back/launcher`
- **Prevents:** repayer tout le calcul après une panne tardive.
- **Rule:** Chaque étape écrit dans un dossier temporaire, puis le renomme. Une relance saute les étapes déjà terminées avec les mêmes réglages. Le lanceur copie les étapes terminées vers le stockage de Vialo au fil du calcul, avant toute suppression de la machine, et les rend au worker lors d'une relance.

### AD-5 — Un seul repère 3D publié
- **Binds:** `back/worker`, `front`
- **Prevents:** des scènes couchées, en miroir ou à la mauvaise échelle.
- **Rule:** Le worker travaille en convention OpenCV. Le worker convertit une seule fois, à l'export, vers le repère publié : Y vers le haut, main droite, comme Three.js. `manifest.json` porte le trajet filmé, `scale_source` (`estimated` ou `gps`) et, si elles sont connues, la position GPS et le cap.
- **Why:** une vidéo importée contient au mieux un point GPS, pas le trajet. Le modèle de poses donne une échelle relative. Le worker estime l'échelle en supposant une caméra à 1,5 m du sol.

### AD-6 — La scène publiée est immuable
- **Binds:** `back/api`, `front`
- **Prevents:** une visionneuse qui mélange deux versions.
- **Rule:** Une nouvelle reconstruction crée une nouvelle Scène. L'API change ensuite la Scène active de la Capture.

### AD-7 — La navigation suit le trajet filmé
- **Binds:** `front`
- **Prevents:** un visiteur perdu dans les zones jamais filmées, où l'image se dégrade.
- **Rule:** La visionneuse déplace le visiteur le long du trajet de `manifest.json` et limite l'écart et l'angle de vue. Le visiteur avance, recule et regarde un peu sur les côtés. Il ne se retourne pas. Exception : là où le trajet contient un tour complet sur soi, il regarde tout autour.

### AD-8 — L'import normalise la vidéo
- **Binds:** `back/api`, `back/worker`
- **Prevents:** des images couchées, des couleurs fausses ou une cadence irrégulière selon le téléphone.
- **Rule:** L'API accepte MP4 et MOV, conserve le fichier d'origine intact et refuse une vidéo trop longue avant tout calcul GPU. Le worker applique la rotation, convertit le HDR et lit les horodatages réels des images. La limite est de 60 secondes.

### AD-9 — La netteté se retrouve avant la 3D
- **Binds:** `back/worker`
- **Prevents:** une scène floue dans les virages, où toutes les images sont étalées.
- **Rule:** L'étape `frames` ajoute des images quand la vue tourne vite, et prend à chaque fois la plus nette. L'étape `deblur` corrige ensuite chaque image étalée avec les plus nettes de ses voisines dans la vidéo d'origine. La vitesse de la vue se mesure avec trois images de chaque côté : une main tremble environ dix fois par seconde, et avec une seule image de chaque côté ce mouvement serait lissé. Le flou supposé au départ à une image ne dépasse pas celui que montrent ses contours les plus fins ; la comparaison avec les voisines l'ajuste ensuite. Toutes les étapes suivantes lisent les images corrigées. Un point sur lequel les voisines ne sont pas d'accord (objet qui bouge, reflet) reste comme il a été filmé.
- **Why:** mesuré sur une vraie vidéo : corriger les images avant l'entraînement rend plus de détails que simuler le flou pendant l'entraînement, et ne l'allonge pas. La durée de pose et le mouvement exact se déduisent des images : une vidéo importée ne les donne pas. La vitesse visible ne suffit pas : sans doute parce que l'objectif du téléphone compense une partie du mouvement, le vrai flou varie du simple au double entre deux images prises à la même vitesse. En supposer trop laisse des traits en écho autour des contours. Vérifié sur dix images d'une vidéo publique, dont le téléphone Android a noté son vrai mouvement : pour un flou moyen de 8,8 pixels, l'erreur est de 4,0 pixels avec une image de chaque côté et de 2,7 avec trois.

### AD-17 — Les images lues ligne par ligne sont redressées
- **Binds:** `back/worker`
- **Prevents:** des objets étirés, tassés ou penchés quand la vue tourne vite, donc une scène floue même avec des images nettes.
- **Rule:** L'étape `deblur` garde la vitesse de la vue dans chaque image. L'étape `poses` s'en sert pour trouver, en même temps que les positions, la durée de lecture du capteur, la même pour toute la vidéo. Cette durée n'est retenue que si elle réduit d'au moins 3 % l'écart sur des détails que le calcul n'a pas vus. Les images et les distances sont alors redressées, comme si tout avait été pris au milieu de la lecture. Les étapes suivantes lisent ces images, et l'entraînement ignore les bords que le capteur n'a pas filmés (`filmed` dans `frames.json`).
- **Why:** un téléphone lit son image d'un bord à l'autre, souvent en 10 à 30 ms. À 120 degrés par seconde, 15 ms de lecture décalent chaque bord d'environ 26 pixels sur une image large de 1 072, plus que le flou d'une pose courte. La vidéo ne donne pas cette durée. Vérifié sur de vraies images déformées par le calcul : 14,3 ms trouvées pour 15, et aucun changement quand il n'y a rien à redresser. Sur la vidéo Android de AD-9 : 21,7 ms trouvées quand le téléphone en annonce 28,7, et environ la moitié de la déformation enlevée (de 1,0 à 0,5 pixel). Les angles de caméra trouvés restent à un demi-degré de ceux de son gyroscope. Pas encore essayé sur un vrai tour sur soi-même.

## Consistency conventions

| Concern | Convention |
|---|---|
| Identifiants | UUID, générés par l'API |
| Dates | ISO 8601 en UTC |
| Champs JSON | `snake_case`, avec `schema_version` dans chaque fichier du worker |
| États d'une tâche | `queued`, `running`, `succeeded`, `rejected`, `failed` |
| Unités | mètres (estimés si `scale_source` vaut `estimated`), degrés pour le GPS et les caps |
| Erreurs de l'API | `code` stable + `message` lisible |
| Secrets | variables d'environnement, jamais dans Git ni dans l'image Docker |
| Vidéos et scènes | hors de Git |

## Stack

Versions relevées sur PyPI et npm le 2026-12-25.

| Name | Version |
|---|---|
| FastAPI / Pydantic / SQLAlchemy | 0.168.4 / 2.14.4 / 2.1.10 |
| SQLite | fournie avec Python ; PostgreSQL après le cœur |
| PyTorch, CUDA | 2.8.0, 12.8 |
| Modèle de poses, modèle de distances, moteur de rendu GPU | figés dans `back/worker/third_party.env`, [crédités avec leurs licences](../THIRD_PARTY.md) |
| Three.js, affichage des splats | figés dans `front/package.json` |
| Vite / TypeScript | 8.4.6 / 7.1.2 |

## Structural seed and operations

```text
front/            import + visionneuse
back/api/         API et file de tâches
back/launcher/    local, puis RunPod
back/worker/      Dockerfile et étapes de reconstruction
```

- **Environnements :** tout tourne sur le PC, sauf les étapes GPU du worker. Les tests locaux remplacent ces étapes par de faux résultats.
- **Coût :** une durée maximale par tâche et une seule machine GPU à la fois. Le budget par minute de vidéo attend le premier essai réel.
- **Suivi :** `report.json` donne la durée de chaque étape, le GPU, la mémoire maximale et les mesures de qualité.

## Explicitly deferred decisions

| Decision | Reprise |
|---|---|
| Choix définitif du GPU, budget par minute de vidéo | au premier essai réel, qui mesure durée et coût |
| Seuils de qualité pour publier | au premier essai réel |
| RunPod Serverless | quand le worker fonctionne sur une machine louée à la main |
| Assemblage de longues rues | quand un segment court est de bonne qualité |
| Capture dans l'application (web ou native), avec trajet GPS | après une première navigation réussie |
| Floutage, conservation des vidéos originales | avant toute mise en ligne ou tout partage public |
| Vue dans les deux sens (aller-retour) | quand la vue vers l'avant est de bonne qualité |
| Carte, comptes, modération, PostgreSQL | après le cœur |

## Open questions

- La scène reste-t-elle nette quand la personne fait un tour complet rapide sur elle-même ? Pas encore essayé. Sur un salon filmé normalement, la scène atteint 35 dB sur des images jamais montrées à l'entraînement, virages compris.
