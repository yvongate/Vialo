---
title: "Vialo"
template: prd
label: "Initiative PRD"
version: 1.6.0
status: final
created: "2026-12-30"
updated: "2026-12-30"
sources:
  - architecture.md
  - architecture-serveur.md
  - ../front/README.md
  - ../back/worker/README.md
  - ../THIRD_PARTY.md
---

# Vialo

## Table of Contents

- [Problem and users](#problem-and-users) : pourquoi, pour qui
- [OKRs](#okrs) : ce qu'il faut prouver
- [Scope and non-goals](#scope-and-non-goals) : dedans, plus tard, jamais
- [Invariants](#invariants) : règles toujours vraies
- [Shared nouns and seams](#shared-nouns-and-seams) : objets communs
- [Journeys](#journeys) : parcours
- [Capabilities Matrix](#capabilities-matrix) : capacités et lots
- [Epic map](#epic-map) : découpage
- [Deferred decisions and risks](#deferred-decisions-and-risks) : questions ouvertes

## Problem and users

Vialo est une application de cartographie collaborative, comme Mapillary. On choisit une mission, on filme, et le lieu apparaît sur la carte. La scène doit rester nette même si l'on filme un peu vite.

Elle sert deux personnes : celle qui filme un bout de rue, et celle qui le visite depuis la carte.

C'est un projet personnel publié sur GitHub pour montrer des compétences. Il ne sera pas déployé. La reconstruction d'une vidéo en scène 3D et sa visite dans le navigateur existent déjà.

## OKRs

Le but principal est de construire l'application.

**Objectif :** un vrai bout de rue d'un quartier de Koumassi va du téléphone à la carte, et se visite.

| ID | Mesure | Acceptable | Bien | Excellent | Comment on mesure | Lots |
|---|---|---|---|---|---|---|
| **OKR-1 — Rues visitables** | missions du quartier filmées avec l'application et visitables | 1 | 3 | 10 | compte sur la carte, à la fin de la première version | E01 à E05 |
| **OKR-2 — Netteté** | ressemblance à des images jamais montrées à l'entraînement | 20 dB | 25 dB | 30 dB | `report.json` de chaque reconstruction | E03, E04, E05 |

Contre-mesure : une scène d'intérieur ou d'essai ne compte pas dans OKR-1.

## Scope and non-goals

- Dedans : une application mobile à installer, pour Android, sur un téléphone ordinaire de milieu de gamme.
- Dedans : missions, caméra dans l'application, envoi de la vidéo, reconstruction automatique, carte, visite.
- Dedans : le téléphone joint le serveur sur le Wi-Fi local. On y choisit la mission et on y visite ; dans la rue, on filme sans le serveur, et la vidéo part au retour.
- Dedans : aucun logiciel tiers à installer ou à piloter. Les bibliothèques sont permises.
- Ordre : d'abord un chemin complet et court (choisir une mission, filmer l'aller, reconstruire, visiter) ; ensuite le retour, les comptes et les longs trajets.
- Dedans : une seule carte, les rues autour de la Cité Pangolin, à Koumassi (environ 250 m).
- Dedans : dans le dépôt, une démo navigable d'une scène, à ouvrir sans serveur ni GPU.
- Dedans : naviguer comme dans Street View, en avançant et en passant d'une rue à l'autre aux carrefours.
- Dedans : dans la visite, regarder à gauche et à droite, et faire un tour complet aux endroits où la personne a filmé un 360 (départ, carrefours, arrivée).
- Dedans : des comptes avec pseudo et mot de passe ; on voit qui a filmé quoi. On retrouve l'accès à son compte avec un code, et on peut le supprimer.
- Dedans : une présentation au premier lancement, des réglages (langue, thème), des notifications sur le Wi-Fi, et le partage d'une rue par code QR.
- Dedans : une mission est un bout de rue d'environ 200 m, d'un point A à un point B, tiré de la carte.
- Dedans : filmer l'aller, puis le retour de l'autre côté de la route ; la visite a un bouton « demi-tour ».
- Dedans : la vidéo dure le temps du trajet, 30 minutes au plus par sens. L'application l'envoie par morceaux d'une minute, et le visiteur passe d'un morceau au suivant.
- Dedans : une mission réussie est fermée ; une mission ratée redevient libre.
- Plus tard : iPhone, le reste de Koumassi, d'autres communes.
- Jamais : un déploiement pour de vrais utilisateurs.

## Invariants

- **INV-1 — Scènes privées :** Vialo doit garder privée toute scène dont les visages et les plaques ne sont pas floutés.
- **INV-2 — Mission libérée :** SI une reconstruction est refusée, ALORS le serveur doit rendre la mission libre.
- **INV-3 — Vidéo gardée :** SI une reconstruction tombe en panne, ALORS le serveur doit garder la vidéo pour la relancer.
- **INV-4 — Envoi repris :** SI la connexion coupe pendant l'envoi, ALORS l'application doit reprendre l'envoi sans perdre la vidéo.
- **INV-5 — Rues reliées :** SI deux bouts de rue filmés se touchent, ALORS la visite doit permettre de passer de l'un à l'autre sans repasser par la carte.
- **INV-7 — Tournage hors connexion :** PENDANT le tournage, l'application doit filmer sans joindre le serveur.

## Shared nouns and seams

| Objet | Ce que c'est | États | Gardé par |
|---|---|---|---|
| Compte | un pseudo et un mot de passe | | serveur |
| Mission | un bout de rue de A à B | libre, réservée, en calcul, faite | serveur |
| Morceau | une minute de vidéo au plus | à envoyer, reçu | téléphone, puis serveur |
| Tâche | le calcul d'un morceau | en attente, en cours, réussie, refusée, en panne | serveur |
| Scène | un morceau reconstruit | publiée, remplacée | serveur |

```mermaid
stateDiagram-v2
  [*] --> libre
  libre --> reservee : une personne la prend
  reservee --> libre : abandon
  reservee --> en_calcul : vidéo reçue
  en_calcul --> faite : scènes publiées
  en_calcul --> libre : vidéo refusée
```

La vie d'une mission. On la prend sur le Wi-Fi local, avant de partir filmer. Elle reste réservée jusqu'à la réception de la vidéo ou l'abandon, et personne d'autre ne peut la prendre.

Liens avec l'extérieur :

| Extérieur | Ce qui passe | À qui c'est |
|---|---|---|
| OpenStreetMap | les rues du quartier, avec mention de la source | la communauté OpenStreetMap |
| Machine GPU | les vidéos à calculer, les scènes en retour | la personne qui installe Vialo |
| Téléphone | la caméra et le GPS | la personne qui filme |

## Journeys

**UJ-1 — Cartographier un bout de rue.** Une personne veut ajouter sa rue à la carte.

1. Sur le Wi-Fi du serveur, elle se connecte et choisit une mission de A à B (E01, E06).
2. Dans la rue, la caméra s'ouvre sans joindre le serveur ; elle filme l'aller, puis le retour de l'autre côté, avec un tour sur elle-même au départ, aux carrefours et à l'arrivée (E02, E05).
3. De retour sur le Wi-Fi, l'application envoie la vidéo (E02).
4. Le serveur reconstruit la scène, sans qu'elle voie le traitement (E03).
5. Le bout de rue apparaît sur la carte, avec son pseudo (E01, E06).

**UJ-2 — Visiter une rue.** Une personne veut voir un endroit.

1. Elle touche un bout de rue filmé sur la carte (E01).
2. Elle avance dans la scène, d'un morceau au suivant, et peut faire demi-tour (E04, E05).
3. À un carrefour, elle choisit la rue suivante (E07).

## Capabilities Matrix

| ID | Capability | Owning Epics | OKRs Moved |
|---|---|---|---|
| CAP-1 | Carte et missions | E01 | OKR-1 |
| CAP-2 | Filmer et envoyer | E02, E05 | OKR-1 |
| CAP-3 | Reconstruction automatique | E03, E05 | OKR-1, OKR-2 |
| CAP-4 | Visite | E04, E05, E07 | OKR-1, OKR-2 |
| CAP-5 | Comptes | E06 | aucune |
| CAP-6 | Prise en main et réglages | E08 | aucune |

## Epic map

E01 à E04 forment le chemin court, sur un trajet d'une minute au plus, soit environ 70 m. Viennent ensuite E05, E07, E06 puis E08.

### E01: Missions
CAP-1. La carte du quartier montre les missions, et on en choisit une. Vérifiable : une rue filmée apparaît en vert. OKR-1. Aucun préalable.

### E02: Filmer
CAP-2. L'application Android filme l'aller et envoie la vidéo. Vérifiable : une vidéo filmée hors connexion arrive entière sur le serveur. OKR-1. A besoin de la mission (E01).

### E03: Reconstruire
CAP-3. Le serveur transforme seul la vidéo en scène. Vérifiable : une vidéo déposée donne une scène ou un refus expliqué. OKR-1, OKR-2. Aucun préalable.

### E04: Visiter
CAP-4. La scène s'ouvre depuis la carte, dans l'application. Vérifiable : on avance dans la rue sur un téléphone Android. OKR-1, OKR-2. A besoin d'E01 et d'E03.

### E05: Aller-retour et longs trajets
CAP-2, CAP-3, CAP-4. Le retour, le bouton « demi-tour » et l'enchaînement des morceaux. Vérifiable : une mission de 200 m se visite dans les deux sens. OKR-1, OKR-2. A besoin d'E01 à E04.

### E06: Comptes
CAP-5. Pseudo, mot de passe, code en cas d'oubli, suppression du compte, et le nom de la personne sur ses rues. Vérifiable : chaque rue filmée porte un pseudo. A besoin d'E01.

### E07: Naviguer d'une rue à l'autre
CAP-4. Des flèches aux carrefours mènent à la rue suivante ; aux endroits filmés en 360, on regarde tout autour. Vérifiable : on parcourt deux rues qui se touchent sans repasser par la carte. OKR-1. A besoin d'E04 et d'E05.

### E08: Prise en main et réglages
CAP-6. Présentation, préparation du tournage, langue, thème, notifications et partage sur le Wi-Fi. Vérifiable : une personne qui découvre Vialo filme une rue et la fait visiter sans explication. A besoin d'E02 et d'E04.

Premier lot : E03, car le reste dépend d'une scène qui sort toute seule.

## Deferred decisions and risks

| Question | Qui tranche | Quand |
|---|---|---|
| OQ-4 : comment flouter les visages et les plaques ? | vous | avant tout partage public |

Les questions OQ-1 (application), OQ-2 (carte) et OQ-3 (calcul GPU) sont tranchées dans la [conception du serveur](architecture-serveur.md#stack).

Risques :

- **Aucune rue n'a encore été reconstruite**, seulement un salon. L'essai avec une rue de la cité et un tour complet sur soi viendra après la construction.
- Temps de calcul : une vidéo d'essai de 46 secondes a demandé de 30 minutes à 1 h 40 sur un GPU. Une mission aller-retour demande des heures.
- Le tour complet n'a jamais été essayé sur une vraie vidéo. La visionneuse limite aujourd'hui le regard, et l'ouvre seulement là où un tour complet a été filmé (AD-7 de l'[architecture](architecture.md)).
- La visionneuse est une page web : son affichage dans l'application est à essayer sur un vrai téléphone.
- La limite actuelle de 60 secondes par vidéo (AD-8 de l'[architecture](architecture.md)) s'applique à chaque morceau, plus à la mission entière.
