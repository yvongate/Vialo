# Front de Vialo

Statut : direction et couverture GitHub **validées** le 2026-12-30. Identité visuelle : [DESIGN.md](../DESIGN.md). Produit : [docs/prd.md](../docs/prd.md).

## Objectif et public

Une personne filme un bout de rue avec son téléphone Android ; une autre le visite depuis la carte. Le projet est une vitrine : soigné, simple, compris en une minute.

## Type de front

Application Android d'abord (Expo, React Native). La carte et la visite sont des pages web affichées dans l'application et dans un navigateur. La démo du dépôt est un fichier HTML seul.

## Direction retenue : un mélange autour du « trait de rue »

Le même trait passe de l'orange au vert, sur la carte, pendant la marche, pendant l'envoi et dans la visite. Une seule idée à apprendre, et elle raconte le projet.

| Direction dessinée | Ce qu'on en garde |
|---|---|
| **Le trait de rue** | toute l'application |
| **Le quartier s'allume** | la couverture GitHub seulement : une carte sombre se lit mal dehors |
| **L'album du quartier** | la photo sur la fiche d'une rue faite ; pas les vignettes sur la carte, qui la chargent |

Écartées, sans maquette :

- **Carnet de terrain** (papier, tampons, écriture manuelle) : chaleureux, mais peu lisible en plein soleil et loin d'une application.
- **Tout sombre, comme la visionneuse actuelle** : beau pour la visite, illisible dehors pour la carte.

## Écrans, par priorité

| Écran | Nature | États dessinés |
|---|---|---|
| Démarrage et présentation | natif | icône, démarrage, choisir, filmer, visiter ; on peut passer |
| Préparer le tournage | natif | quatre gestes, demande des accès, place insuffisante, batterie faible |
| Carte | page web | quartier, rue libre, réservée par vous, prise entre-temps, libre après refus, en calcul, faite, sans serveur, abandon |
| Mes missions | natif | hors connexion, tous les états, vide |
| Caméra | natif | au départ, tour sur soi, aller, pause, retour, rue filmée, caméra non autorisée, sans la position, limite proche, limite atteinte |
| Suivi d'une vidéo | natif | en attente, en cours, coupée, en calcul, refusée, calcul interrompu |
| Visite | page web | chargement, marche, carrefour, regard tout autour, scène introuvable |
| Adresse du serveur | natif | première saisie, serveur muet |
| Compte | natif | créer, pseudo pris, connexion refusée, connecté, mot de passe oublié, code expiré, suppression |
| Réglages | natif | liste, notifications, langue, apparence, à propos |
| Notifications | natif | proposition après le premier tournage, notifications reçues |
| Partage | natif | code QR et lien, sur le même Wi-Fi |
| Thème sombre | tous | carte, rue faite, Mes missions, compte |
| Anglais | tous | la fiche d'une rue libre |
| Démo du dépôt | HTML seul | marche, avec la mention de la démo |
| Couverture GitHub | image, 1280 × 640 | une seule |

## Parcours principaux

0. **Découvrir** : démarrage, présentation en trois pages, adresse du serveur, carte. Au premier tournage seulement : quatre gestes, demande des accès.
1. **Filmer** : carte, rue libre, compte si besoin, réservée, Mes missions, aller, traverser, retour, envoi, calcul, rue verte.
2. **Visiter** : carte, rue verte, chargement, avancer, carrefour, rue suivante.

## Technique

- Expo (React Native) pour l'application, dans `front/mobile/` ; Vite, TypeScript et Three.js pour la carte et la visite.
- La visionneuse existante est adaptée, pas réécrite.
- Animation : l'appui sur les boutons et le remplissage du trait. Rien d'autre avant la validation des écrans.
- Deux bibliothèques acceptées pour guider le tournage : `expo-location` (distance) et `expo-sensors` (angle). À installer avec l'écran de la caméra.
- Acceptées pour le lot 8 : `expo-notifications`, `expo-background-task` et `qrcode-generator`.
- Aucune autre dépendance sans accord. Bibliothèque de composants : aucune retenue, une dizaine de composants suffisent.

## Hors périmètre

Tablette, iPhone, partage hors du Wi-Fi du serveur, notifications par Internet, autres langues que le français et l'anglais.
