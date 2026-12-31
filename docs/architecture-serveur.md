---
title: "Vialo : conception du serveur"
template: arch-epic
label: "Epic Technical Design"
version: 1.5.0
category: delivery
status: final
created: "2026-12-30"
updated: "2026-12-31"
companions:
  - contract.yaml
sources:
  - prd.md
  - architecture.md
  - ../back/worker/src/vialo_worker/contracts.py
  - ../back/worker/src/vialo_worker/cli.py
  - ../back/worker/src/vialo_worker/stages.py
  - ../back/worker/src/vialo_worker/frames.py
  - ../back/worker/src/vialo_worker/export.py
  - ../back/worker/Dockerfile
  - ../back/worker/README.md
  - ../front/src/main.ts
  - ../front/README.md
---

# Vialo : conception du serveur

## Table of Contents

- [Context and inherited spine](#context-and-inherited-spine) : périmètre et règles héritées
- [Codebase grounding](#codebase-grounding) : ce que le code fait déjà
- [Story seam contracts](#story-seam-contracts) : API, lanceur, dossiers, carte
- [Data schema and migrations](#data-schema-and-migrations) : tables
- [Component and state flows](#component-and-state-flows) : parcours d'une tâche, pannes, vérification
- [Invariants and decisions](#invariants-and-decisions) : règles AD-10 à AD-16
- [Stack](#stack) : technologies et versions
- [Contrôles du code](#contrôles-du-code) : quand un ticket est terminé
- [Spine impact and deferred](#spine-impact-and-deferred) : effets sur l'architecture du cœur
- [Open questions](#open-questions) : ce qui reste à vérifier

## Context and inherited spine

Cette conception couvre `back/api` et `back/launcher`. Elle note aussi les technologies de l'application Android et de la carte. Elle complète [l'architecture du cœur](architecture.md), qui reste en vigueur, et sert le [PRD](prd.md).

**But :** une application collaborative de cartographie, pour montrer des compétences sur GitHub. Elle ne sera pas déployée.

1. La personne choisit une mission : cartographier un bout de rue.
2. La caméra s'ouvre et elle filme.
3. La vidéo part au serveur, qui reconstruit la scène et l'ajoute à la carte, à la manière de Street View.

La personne ne voit pas le traitement : le serveur déclenche le calcul seul. Qui clone le dépôt fournit son GPU, le sien ou un GPU loué, et le README le dit.

Règles héritées qui touchent le serveur :

| Règle | Ce qu'elle impose au serveur |
|---|---|
| Worker fermé (AD-1) | le serveur échange avec le worker par des dossiers seulement |
| Hébergeur connu du seul lanceur (AD-2) | le lanceur transfère les fichiers, suit l'état, borne la durée |
| Pas de scène publique sans floutage (AD-3, INV-1) | l'API sert les scènes en local ou en privé |
| Étapes reprenables (AD-4) | le lanceur garde les étapes terminées et les rend à la relance |
| Scène immuable (AD-6) | une reconstruction crée une nouvelle Scène |
| Import normalisé (AD-8) | MP4 ou MOV, 60 secondes au plus, fichier d'origine intact |
| Mission libérée (INV-2) | un refus rend la mission libre |
| Vidéo gardée (INV-3), envoi repris (INV-4) | aucune vidéo reçue n'est effacée, un envoi coupé reprend |

## Codebase grounding

- `back/api` et `back/launcher` sont des dossiers vides.
- Le worker se lance avec `vialo-worker --input --output --work`. Il lit `video.mp4` ou `video.mov` et `capture.json`. Les étapes GPU demandent `--checkpoint`.
- Il écrit `report.json` à la fin, même après un refus ou une panne. Codes de sortie : `0` terminé, `1` panne, `2` vidéo refusée.
- Il n'annonce pas sa progression. Chaque étape terminée laisse un `stage.json` dans le dossier de travail.
- Une étape est réutilisée si la vidéo, le code, les réglages et le nom du fichier de poids n'ont pas changé.
- Il écrit `manifest.json` en dernier : un fichier absent ou vide signale un résultat incomplet.
- Il refuse une vidéo de plus de 60,5 secondes, de moins de 20 images utiles (environ 5 secondes), ou filmée en pivotant sans avancer (`no_motion`).
- Les étapes GPU demandent Linux, `install_gpu.sh` et les poids des modèles. Sans GPU, seules `frames` et les tests tournent.
- La visionneuse lit `manifest.json` et le fichier de scène dans un même dossier.

## Story seam contracts

L'API complète est dans [contract.yaml](contract.yaml).

| Appel | Rôle |
|---|---|
| `GET /api/missions`, `GET /api/missions/{id}` | la carte, l'état d'une mission |
| `POST` puis `DELETE /api/missions/{id}/reservation` | réserver, abandonner |
| `GET /api/reservations/{id}` | ce que devient un essai, pour le téléphone qui l'a filmé |
| `POST`, `HEAD`, `PATCH /api/files` | envoi tus d'un morceau |
| `GET /api/scenes/{id}/manifest.json` et `scene.spz` | la visite |
| `GET /api/scenes/{id}/preview.jpg` | la photo sur la fiche d'une rue faite, facultative |
| `POST /api/accounts`, `POST /api/sessions` | comptes (E06) |
| `POST /api/accounts/password-reset` | nouveau mot de passe avec un code (E06) |
| `POST /api/accounts/me/deletion` | supprimer son compte (E06) |

**Code de secours (E06).** Vialo n'a pas d'e-mail. La personne qui tient le serveur lance `vialo-api reset-code <pseudo>` et donne le code affiché.

**Pages.** La carte est à l'adresse `/`, la visite d'une rue à `/visite/<mission_id>`. Les deux acceptent `?lang=fr` ou `en` et `?theme=light` ou `dark` : l'application y met le choix de la personne. Sans ces valeurs, la page suit le navigateur.

**Carte vers application.** La page de la carte est la même dans un navigateur et dans l'application. Dans un navigateur, elle est en lecture seule. Dans l'application, elle propose aussi « réserver », « filmer » et « abandonner ». La page n'appelle jamais l'API pour ces actions : elle les demande à l'application, par `window.ReactNativeWebView.postMessage`.

| Sens | Message | Effet |
|---|---|---|
| page vers application | `{ "type": "ready" }` | la page est chargée, l'application répond `held` |
| page vers application | `{ "type": "reserve", "mission_id": "<uuid>" }` | l'application réserve par l'API et garde le jeton |
| page vers application | `{ "type": "film", "mission_id": "<uuid>" }` | l'application ouvre « Mes missions », où l'on filme |
| page vers application | `{ "type": "abandon", "mission_id": "<uuid>" }` | la page a demandé la confirmation ; l'application libère la mission et efface la vidéo |
| application vers page | `{ "type": "held", "mission_ids": ["<uuid>"] }` | les missions réservées par ce téléphone ; renvoyé après chaque changement |
| application vers page | `{ "type": "error", "mission_id": "<uuid>", "code": "mission_not_free" }` | l'action a échoué, avec le code de l'API |

Une mission `reserved` absente de `held` est réservée par quelqu'un d'autre. Le jeton de réservation reste dans l'application : la page ne le reçoit jamais.

Sans session ouverte (E06), l'application répond `session_required` à `reserve`, ouvre la création de compte, puis réserve la rue choisie. La page ne reçoit ni le mot de passe ni le jeton de session.

**Réponse de réservation perdue** (choix du 2026-12-31, réversible). L'application tire une clé au hasard, la garde avant la demande et l'envoie avec elle (`X-Reservation-Key`). La même clé, avec le même compte, sur la même mission encore réservée par elle, rend la même réservation au lieu de `mission_not_free`. Le jeton est alors calculé depuis la clé et l'identifiant de l'essai : la base ne garde que son empreinte, comme sans clé. Sans clé, rien ne change, et personne d'autre ne reprend la rue. Une application réinstallée a perdu sa clé : ce cas reste ouvert.

**Modes du lanceur.** Chaque mode offre les mêmes opérations :

| Opération | Effet |
|---|---|
| `start(capture_id) -> job_id` | dépose l'entrée et lance le calcul |
| `poll(job_id) -> (état, étape)` | état `queued`, `running`, `finished` ou `lost` |
| `fetch(capture_id)` | rapporte `output/` sur le serveur |
| `cancel(job_id)` | arrête le calcul |
| `cleanup(capture_id)` | efface les fichiers de calcul |

| Mode (`VIALO_RUNNER`) | Où tourne le worker | Usage |
|---|---|---|
| `fake` | nulle part : copie la scène du dossier `VIALO_FAKE_SCENE` | tests, construction sans GPU ni dépense |
| `local` | commande `vialo-worker` sur la machine du serveur | machine Linux avec GPU |
| `runpod` | RunPod Serverless | calcul loué |

**Dossiers.** `VIALO_DATA_DIR` vaut `data/server/` par défaut, hors de Git.

```text
data/server/
  db.sqlite
  uploads/                      envois tus en cours
  captures/<capture_id>/
    input/   video.mp4, capture.json    jamais effacés
    output/  report.json, manifest.json, scene.spz, aperçus
    work/  save/                 modes local et runpod
  scenes/<scene_id>/            manifest.json, scene.spz, preview.jpg
```

**Photo de la rue.** À la publication, l'API écrit `preview.jpg` à partir d'un aperçu du worker (`output/previews/`). Un aperçu réunit trois vues de même largeur ; celle de gauche est l'image de la vidéo, et c'est la seule gardée. La découpe utilise Pillow. Sans aperçu lisible, la scène est publiée sans photo. Le worker ne change pas.

Sur le volume réseau RunPod : `captures/<capture_id>/{input,output,work,save}`, `models/pose.pt` et `models/depth.safetensors`.

**Tâche RunPod.** Le lanceur envoie :

```json
{ "input": { "capture_id": "<uuid>", "quality": "standard" },
  "policy": { "executionTimeout": 10800000, "ttl": 86400000 } }
```

L'enveloppe (`back/launcher/runpod/`) télécharge les poids sur le volume s'ils manquent, lance `vialo-worker`, annonce chaque étape terminée par `progress_update`, et renvoie `{ "exit_code": n }`.

**Réglages.** Des variables d'environnement, lues dans un fichier `.env` hors de Git : `VIALO_RUNNER`, `VIALO_DATA_DIR`, `VIALO_FAKE_SCENE`, et pour le mode `runpod` : `RUNPOD_API_KEY`, `RUNPOD_ENDPOINT_ID`, `RUNPOD_VOLUME_ID`, `RUNPOD_DATACENTER`, `RUNPOD_S3_ACCESS_KEY`, `RUNPOD_S3_SECRET_KEY`.

## Data schema and migrations

Le mot « morceau » du PRD est la Capture de l'architecture : table `capture`, et `capture_id` dans les fichiers du worker.

```mermaid
erDiagram
  account ||--o{ session : ouvre
  account ||--o| password_reset : demande
  account |o--o{ mission : filme
  mission ||--o{ capture : contient
  capture ||--o{ task : calcule
  capture ||--o{ scene : produit
  task |o--o| scene : publie
```

Les rues, de A à B, sont le contenu de départ de la base.

| Table | Colonnes | Contraintes |
|---|---|---|
| `mission` | `id`, `name`, `line_geojson`, `length_m`, `state`, `reservation_id`, `reservation_token_hash` | `state` : `free`, `reserved`, `computing`, `done` |
| `capture` | `id`, `mission_id`, `reservation_id`, `direction`, `position`, `segment_count`, `latitude`, `longitude`, `heading_deg`, `received_at`, `active_scene_id` | unique : (`reservation_id`, `direction`, `position`) |
| `task` | `id`, `capture_id`, `state`, `stage`, `code`, `message`, `job_id`, `created_at`, `started_at`, `finished_at` | états de l'architecture ; index (`state`, `created_at`) |
| `scene` | `id`, `capture_id`, `task_id`, `created_at` | jamais modifiée |
| `account` (E06) | `id`, `pseudo`, `password_hash`, `created_at` | `pseudo` unique |
| `session` (E06) | `token_hash`, `account_id`, `created_at` | effacées avec le compte |
| `password_reset` (E06) | `account_id`, `code_hash`, `expires_at`, `failed_attempts` | un code par compte, effacé une fois utilisé |

`reservation_id` sépare les essais : après un refus, on refilme la même mission sans conflit avec les anciens morceaux.

**Migrations** (Alembic, appliquées au démarrage de l'API, après une copie de `db.sqlite`) :

1. `0001` : `mission`, `capture`, `task`, `scene` (E01 à E04).
2. `0002` : `account`, `session`, et la colonne `mission.account_id` (E06).
3. `0003` : `password_reset` (E06).

À la suppression d'un compte, `mission.account_id` devient vide : la rue reste.

Retour arrière : remettre la copie de `db.sqlite`.

**Missions.** Le dépôt contient `back/api/missions.geojson`, tiré une fois d'OpenStreetMap avec mention de la source. L'API charge ce fichier quand aucune mission n'a de tracé : les missions d'essai de la commande de dépôt, sans tracé, ne comptent pas et ne sont pas listées.

## Component and state flows

```mermaid
sequenceDiagram
  participant T as Application
  participant A as back/api
  participant L as back/launcher
  participant R as Worker (RunPod)
  T->>A: réserver la mission
  Note over T: tournage sans serveur
  T->>A: envoi tus des morceaux
  A->>A: vérifier la vidéo, créer la tâche
  L->>A: prendre la tâche la plus ancienne
  L->>R: déposer la vidéo, lancer
  loop toutes les 30 secondes
    L->>R: état et étape
  end
  R-->>L: terminé
  L->>R: rapporter output/
  L->>A: clore la tâche avec report.json
  A->>A: publier la scène
```

| Événement | Tâche | Mission | Fichiers de calcul |
|---|---|---|---|
| Tous les morceaux reçus | `queued` | `computing` | |
| Vidéo refusée à la réception (format, durée) | `rejected` | `free` | |
| `report.json` : `succeeded` | `succeeded` | `done` quand toutes ont réussi | effacés |
| `report.json` : `rejected` | `rejected` | `free`, raison gardée | effacés |
| `report.json` : `failed` ou `partial`, ou absent | `failed` | reste `computing` | gardés |
| Durée maximale dépassée | `failed` | reste `computing` | gardés |
| Durée maximale dépassée et suivi impossible (clé révoquée, disque plein) | `failed` | reste `computing` | gardés |

Relance d'une tâche en panne : `vialo-launcher retry <capture_id>` crée une nouvelle tâche. Les étapes déjà faites sont réutilisées.

Reprises :

- **Le lanceur redémarre** (PC éteint) : il reprend le suivi des tâches `running` grâce à `job_id`.
- **RunPod ne connaît plus la tâche** : le lanceur lit `report.json` sur le volume. S'il manque, la tâche passe à `failed`.
- **Envoi expiré sur le serveur** : l'application recrée l'envoi.
- **Le suivi échoue** (réseau, clé, disque) : le lanceur réessaie. Passé la durée maximale, après cinq incidents de suite, il tente d'arrêter le calcul et la tâche passe à `failed` : la file ne reste pas bloquée.

**Coûts bornés.** Une tâche à la fois, 3 heures au plus, soit environ 2 $ sur un GPU de 24 Go de la classe A5000. Un volume de 20 Go, dont environ 8 Go de poids, coûte environ 1,80 $ par mois.

**Comment on vérifie.**

1. Mode `fake` : réserver, envoyer une vidéo, voir la scène sur la carte, sans GPU.
2. Couper le Wi-Fi pendant un envoi : il reprend.
3. Arrêter le lanceur pendant une tâche, le relancer : la tâche se termine.
4. Mode `runpod` : reconstruire la vidéo du salon et comparer `report.json` aux essais passés.

## Invariants and decisions

```mermaid
flowchart LR
  T["application Android"] -- "tus, sur le Wi-Fi local" --> A["back/api"]
  A --> S[("SQLite + fichiers locaux")]
  L["back/launcher"] --> S
  L -- "mode local" --> W1["worker sur la machine"]
  L -- "mode runpod : appels sortants" --> V[("volume réseau")]
  L --> R["RunPod Serverless"]
  R --> V
```

Le serveur reste sur le PC, et seul le calcul GPU en sort.

### AD-10 — Lanceur à modes interchangeables

- **Binds:** `back/launcher`, `back/api`
- **Prevents:** un calcul lié au PC ou à un seul loueur, un serveur qu'il faudrait ouvrir à Internet.
- **Rule:**
  - Le lanceur offre les modes `fake`, `local` et `runpod`. Les trois modes rendent les mêmes états de tâche.
  - En mode `runpod`, seul le lanceur appelle RunPod. RunPod n'appelle jamais le serveur.
  - Le lanceur dépose la vidéo sur un volume réseau par l'API compatible S3.
  - Le dossier `--work` du worker et les sauvegardes d'entraînement (`--save-dir`) restent sur le volume.
  - Une enveloppe rangée dans `back/launcher` lance `vialo-worker`. Le worker ne change pas (AD-1).
  - Les modes `local` et `runpod` activent le modèle de distances (`--depth-checkpoint`). Ses poids sont réservés à la recherche non commerciale.
  - Le lanceur fixe `executionTimeout` à 3 heures. Le point d'accès RunPod a un seul worker au plus.
  - Le lanceur efface les fichiers de calcul d'une tâche réussie ou refusée, après avoir repris les résultats. Un refus efface aussi ceux des morceaux en panne du même essai.
  - Après une panne, la vidéo et les étapes restent sur le volume pour la relance.
  - Un seul lanceur traite un dossier de données : un verrou (`launcher.lock`) arrête le second.
  - L'image Docker reste privée : les licences demandent une page avant toute diffusion.
- **Why:** aucune machine à supprimer, aucun compte de stockage en plus.

### AD-11 — L'application s'adapte au téléphone

- **Binds:** application Android
- **Prevents:** une application qui refuse de filmer sur un téléphone de milieu de gamme.
- **Rule:**
  - L'application lit ce que la caméra permet avant de filmer.
  - Là où le téléphone le permet, l'application fixe une pose courte, coupe la stabilisation et enregistre le gyroscope.
  - SI une de ces capacités manque, ALORS l'application filme et envoie quand même.
  - Le serveur n'exige aucune de ces capacités.
  - Pendant le tournage, l'application affiche la distance parcourue (GPS) et l'angle du tour sur soi (gyroscope).
  - SI le GPS ou le gyroscope manque, est imprécis ou n'est pas autorisé, ALORS l'application cache la mesure et continue de filmer.
  - L'application arrête chaque morceau à 60 secondes au plus.
  - La cible est un téléphone ordinaire de milieu de gamme.
- **Why:** la netteté se retrouve déjà sur le serveur (AD-9).

### AD-12 — Le serveur reste sur le réseau local

- **Binds:** `back/api`, application Android, `front`
- **Prevents:** des scènes non floutées joignables depuis Internet (INV-1), un logiciel tiers à installer.
- **Rule:**
  - Le téléphone joint l'API sur le Wi-Fi local seulement : la box, ou le partage de connexion du téléphone.
  - La personne saisit une fois l'adresse du serveur dans l'application.
  - L'API sert aussi les pages de la carte et de la visite, que l'application affiche.
  - Aucun port de l'API n'est ouvert vers Internet.
  - L'API refuse aussi un en-tête `Host` qui n'est ni une adresse IP locale, ni `localhost`, ni un nom local : un site d'Internet ne peut pas faire pointer son nom vers le serveur (« DNS rebinding »).

### AD-13 — L'envoi suit le protocole tus

- **Binds:** application Android, `back/api`
- **Prevents:** un envoi perdu à la coupure (INV-4), une vidéo effacée par le nettoyage des envois (INV-3).
- **Rule:**
  - L'application envoie chaque morceau par le protocole tus, même en arrière-plan.
  - L'API reçoit avec `tuspyserver` et écrit sur son disque.
  - À la fin d'un envoi, l'API déplace la vidéo hors du dossier des envois. `tuspyserver` n'efface rien de lui-même : au démarrage, l'API efface les envois inachevés, expirés ou en double de plus de 5 jours.
  - La fiche d'un envoi (`.info`) porte le jeton de réservation en clair, jusqu'à la réception ou cette purge. La base, elle, n'en garde que l'empreinte.
  - L'application garde le morceau jusqu'à sa réception complète, puis l'efface du téléphone.

### AD-14 — Le tournage ne demande pas le serveur

- **Binds:** application Android, `back/api`
- **Prevents:** un tournage impossible dans la rue (INV-7), une mission libérée alors que sa vidéo attend sur le téléphone.
- **Rule:**
  - L'application garde la mission réservée et son jeton dans le téléphone avant le départ.
  - L'application filme et garde les vidéos sans joindre le serveur.
  - L'application envoie les vidéos quand le serveur répond de nouveau.
  - La mission reste réservée jusqu'à la réception de la vidéo ou l'abandon. Aucun délai ne la libère.

### AD-15 — L'API possède les états

- **Binds:** `back/api`, `back/launcher`
- **Prevents:** deux programmes qui changent les états chacun à sa façon.
- **Rule:**
  - `back/api` définit les tables et les fonctions qui changent l'état d'une mission ou d'une tâche.
  - Le lanceur importe ces fonctions. Il n'écrit aucune requête SQL sur les états.
  - Une fonction change la tâche, la scène et la mission dans une seule transaction.
  - La base est en mode WAL, car l'API et le lanceur l'ouvrent en même temps.

### AD-16 — `report.json` décide du résultat

- **Binds:** `back/launcher`, `back/api`
- **Prevents:** un calcul payé deux fois pour une vidéo refusée, un succès annoncé sans scène.
- **Rule:**
  - L'état final d'une tâche vient de `report.json`, et non de l'état donné par RunPod.
  - L'enveloppe RunPod se termine normalement, même après un refus ou une panne : RunPod relance seul une tâche qui échoue.
  - Le lanceur efface l'ancien `report.json` avant chaque lancement.
  - L'API publie une Scène seulement si `manifest.json` est présent et non vide.

Vérification contre le PRD : le worker refuse une scène sous 20 dB, soit le seuil acceptable de netteté (OKR-2). Aucune règle ne contredit INV-1 à INV-4 ni INV-7. Les rues reliées (INV-5) relèvent d'E07.

## Stack

Versions relevées sur npm, PyPI, Maven et la page Android le 2026-12-30.

| Name | Version |
|---|---|
| Expo (application en React Native ; il impose les versions de React Native et de la WebView) | 58.1.5 |
| expo-location (distance) et expo-sensors (angle), affichage pendant le tournage, licence MIT | 58.0.24 et 58.0.5 |
| expo-notifications et expo-background-task (E08), licence MIT, acceptés le 2026-12-30 | 58.1.12 et 58.0.16 |
| qrcode-generator, dans `front` (E08), licence MIT, accepté le 2026-12-30 | 2.0.4 |
| CameraX, dans notre module Kotlin de tournage | 1.7.0 |
| tus-android-client, dans notre module Kotlin d'envoi | 0.2.2 |
| MapLibre GL JS, avec le fond OpenFreeMap | 6.23.1 |
| Three.js et Spark (visionneuse inchangée) | figés dans `front/package.json` |
| FastAPI, Pydantic, SQLAlchemy | ceux de [l'architecture du cœur](architecture.md#stack) |
| SQLite ; la file est la table des tâches | fournie avec Python |
| Alembic | à figer dans `uv.lock` au premier lot |
| Pillow (photo de la rue), licence MIT-CMU, accepté le 2026-12-30 | 13.0.0 |
| tuspyserver | 4.4.7 |
| argon2-cffi (mots de passe), avec un jeton de session | 25.1.0 |
| runpod (enveloppe RunPod Serverless) | 2.5.0 |
| boto3 (volume réseau par l'API S3) | 1.45.10 |

L'image RunPod est construite par RunPod à partir du dépôt GitHub, à chaque publication d'une version (« release »). Elle reste dans son registre : aucune construction sur le PC.

Choix écartés :

| Écarté | Raison |
|---|---|
| Kotlin pour toute l'application, Flutter | TypeScript est déjà dans le projet ; Flutter ajouterait Dart |
| Une bibliothèque de caméra seule | ni VisionCamera (erreur sur Android) ni la caméra de Flutter (aucun réglage) ne fixent la durée de pose |
| PostgreSQL, stockage S3 séparé, docker compose avec HTTPS, GitHub Actions | trop de réglages pour un produit qui ne sera pas déployé |
| Tailscale | un logiciel tiers à installer |
| Un petit serveur loué | à configurer et à protéger, pour un produit qui ne sera pas déployé |

## Contrôles du code

L'application Android vit dans `front/mobile/`, à part de la visionneuse. Ses modules Kotlin sont dans `front/mobile/modules/`.

Un ticket est terminé quand ces contrôles passent. Aucun ne demande un téléphone, un GPU ou un compte payant.

| Partie | Contrôles |
|---|---|
| `back/api`, `back/launcher` | `uv run ruff check`, `uv run pytest` |
| `front` | `npm test`, `npm run build`, puis la page regardée dans un navigateur, à la taille d'un téléphone et d'un PC |
| `front/mobile` | `npx tsc --noEmit`, `npm test`, `npx expo export --platform android` (assemble le TypeScript, sans construire l'application) |

La logique de l'application (états, découpage, reprise, notifications) est séparée des modules Kotlin, pour être testée sans téléphone. Les modules Kotlin ne sont pas compilés par ces contrôles : leurs erreurs ne se verront qu'à la première construction de l'application.

Les caches et fichiers temporaires lourds restent sur F:.

## Spine impact and deferred

L'[architecture du cœur](architecture.md) est à mettre à jour :

- La carte, les missions et les comptes entrent dans le périmètre.
- La capture dans l'application n'attend plus : React Native avec Expo.
- AD-2 : en mode `runpod`, il n'y a pas de machine à supprimer. Le lanceur borne la tâche.
- AD-4 : en mode `runpod`, les étapes terminées restent sur le volume réseau.
- RunPod Serverless sort des décisions reportées.
- SQLite reste. PostgreSQL n'est plus prévu.

**Notifications (E08).** L'application interroge `GET /api/reservations/{id}` pour ses propres essais quand elle retrouve le serveur, puis crée la notification elle-même. Aucun service sur Internet (AD-12).

Laissé au développement : durée de pose visée, chiffrement entre l'application et l'API, rythme de suivi.

Laissé à plus tard :

| Sujet | Reprise |
|---|---|
| Envoi du gyroscope | quand le worker saura le lire |
| Vérifier sur de vraies vidéos la règle de découpage (morceaux de 40 secondes, fin courte jointe au précédent) | premiers essais réels |

## Open questions

Aucune ne bloque le code. À vérifier plus tard, avec un téléphone et un calcul loué :

- l'application se construit et ses modules Kotlin fonctionnent ;
- la pose se règle et le téléphone a un gyroscope ;
- la construction de l'image tient dans les 30 minutes de RunPod, avec un GPU de 24 Go et l'API S3 dans le même centre ;
- la correction du flou tient à 30 images par seconde ;
- la règle de découpage et les tours sur soi donnent des scènes nettes.
