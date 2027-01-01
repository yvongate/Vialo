![Vialo : filmez votre rue, d'autres la visitent depuis la carte](docs/images/couverture.png)

# Vialo

Une personne filme un bout de rue avec son téléphone Android. Le serveur en fait une scène 3D et l'ajoute à la
carte du quartier, où d'autres la visitent en avançant dans la rue.

## Où en est le projet

| Partie | État |
|---|---|
| Reconstruction : d'une vidéo à une scène 3D ([`back/worker`](back/worker/README.md)) | fonctionne |
| Visite de la scène, sur PC et téléphone ([`front`](front/README.md)) | fonctionne |
| Produit, serveur et contrat d'API ([`docs`](docs/)) | conçu |
| Écrans de l'application ([`DESIGN.md`](DESIGN.md)) | dessinés |
| Serveur : dépôt d'une vidéo et file de calcul ([`back/api`](back/api), [`back/launcher`](back/launcher)) | fonctionne sans GPU, avec une scène toute prête |
| Calcul loué sur RunPod ([`back/launcher/runpod`](back/launcher/runpod)) | écrit, jamais essayé sur RunPod |
| Carte du quartier et réservation d'une rue ([`front`](front/README.md)) | fonctionne |
| Visite d'une rue faite, depuis la carte, et passage à la rue voisine au carrefour | fonctionne sur PC avec une scène toute prête ; pas essayée sur un téléphone |
| Partage d'une rue faite par un code QR, pour la visiter sur le même Wi-Fi | essayé sur PC ; code jamais lu par un téléphone |
| Regard tout autour là où la personne a fait un tour sur elle-même | essayé avec une scène dessinée ; jamais avec une vraie vidéo |
| Application Android : réserver une rue et la filmer ([`front/mobile`](front/mobile)) | écrite, jamais construite ni essayée sur un téléphone |
| Envoi de la vidéo, avec reprise après une coupure | serveur essayé sur PC ; côté téléphone, écrit mais jamais construit |
| Comptes : un pseudo pour réserver, qui signe la rue sur la carte et la visite ; un code si le mot de passe est oublié ; suppression du compte, qui garde les rues | serveur et pages essayés sur PC ; écrans de l'application jamais vus |

## De la vidéo à la rue

Le téléphone fait des images floues dès que l'on tourne, et une scène 3D construite sur des images floues le
reste. Vialo corrige ce flou **avant** de construire la scène :

1. **Choisir** les images les plus nettes de la vidéo, avec plus d'images dans les virages.
2. **Enlever le flou de mouvement** en combinant chaque image avec ses voisines, sans réseau de neurones.
3. **Retrouver la position** de la caméra, puis la corriger avec les détails communs aux images.
4. **Entraîner la scène** (*Gaussian splatting*), guidée par les couleurs et les distances.
5. **Mesurer** la scène sur des images qu'elle n'a jamais vues. Sous 20 dB, elle est refusée.

Résultat sur une vidéo d'intérieur de 46 secondes, sur 23 images prises aux mêmes instants et gardées hors de
l'entraînement :

| Mesure | Avant | Après correction du flou et des positions |
|---|---|---|
| Ressemblance avec ces images (PSNR) | 30,5 dB | **35,0 dB** |
| Écart de position entre détails communs (médiane) | 12,6 pixels | **0,7 pixel** |

À savoir pour lire ces chiffres :

- Dans le second essai, les images de contrôle floues ont été corrigées comme les autres. Une partie du gain
  en PSNR peut venir de là.
- Le PSNR est mesuré après un léger recalage de la position et de la lumière de chaque image.

## Une vidéo rapide

Une vidéo Android de 14 secondes, filmée vite autour d'un vélo dans un parking. Ce n'est pas un tour sur
soi-même : le téléphone va et vient. À gauche, ce que le téléphone a filmé ; à droite, le même endroit dans la
scène 3D. Sur l'image filmée, le flou atteint 37 pixels ; dans la scène, les rayons de la roue sont nets.

![Image filmée à gauche, même endroit dans la scène 3D à droite](docs/images/avant-apres-velo.jpg)

Vidéo « s20-bike » de [Gaussian Splatting on the Move](https://doi.org/10.5281/zenodo.10848124), d'Otto Seiskari
et Jerry Ylilammi, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.fr). L'image, recadrée et
reconstruite par Vialo, reste sous la même licence.

## Les écrans

![Six écrans : la carte, une rue à réserver, le tournage, le retour, l'envoi et la visite](docs/images/ecrans.png)

Une rue à filmer est un trait orange en pointillé. Une fois faite, elle devient verte et se visite. Ces images
sont des maquettes : le quartier et les rues sont inventés.

## Comment les parties se parlent

```mermaid
flowchart LR
  T["Application Android"] -->|vidéo| A["Serveur"]
  A --> L["Lanceur"]
  L --> W["Reconstruction (GPU)"]
  W -->|scène 3D| A
  A --> C["Carte et visite"]
```

La reconstruction ne connaît ni le serveur, ni l'hébergeur : elle lit un dossier et en écrit un autre. Elle
peut donc tourner sur votre machine ou sur un GPU loué.

- [Le produit](docs/prd.md)
- [Architecture du cœur](docs/architecture.md)
- [Conception du serveur](docs/architecture-serveur.md)
- [Contrat d'API](docs/contract.yaml) (OpenAPI 3.1)

## Essayer

**La reconstruction demande Linux et un GPU NVIDIA, le vôtre ou un GPU loué.** Les tests et le choix des images
tournent sans GPU. Il faut [uv](https://docs.astral.sh/uv/) et Node.js.

```sh
# Reconstruction : les tests
cd back/worker
uv sync
uv run pytest -n 2

# Visite : les tests, puis la page
cd ../../front
npm install
npm test
npm run dev
```

La visite (`/visite.html?scene=salon`) affiche une scène que vous avez construite : le dépôt n'en contient pas encore. Une scène de démonstration
viendra plus tard. Pour construire la vôtre, suivez le [guide de la reconstruction](back/worker/README.md).

### Le serveur, sans GPU

En mode `fake`, une scène déjà construite tient lieu de calcul : le reste du parcours est le vrai. Copiez
[`.env.example`](.env.example) en `.env`, indiquez dans `VIALO_FAKE_SCENE` le dossier d'une scène, puis, depuis
la racine :

```sh
uv run --project back/api vialo-api deposit ma-video.mp4        # MP4 ou MOV, 60 secondes au plus
uv run --project back/launcher vialo-launcher run --until-idle  # sans l'option : tourne sans fin
uv run --project back/api vialo-api serve                       # http://127.0.0.1:8000 et le réseau local
```

La vidéo déposée ainsi part dans une « mission d'essai », sans tracé : **la carte ne la montre pas**. Visitez-la à
`http://127.0.0.1:8000/visite/<id>`, avec l'`id` de la mission que `deposit` affiche. Pour qu'une rue passe au vert
sur la carte, lancez `serve` une première fois (il charge les rues), prenez l'`id` d'une rue libre dans
http://127.0.0.1:8000/api/missions, puis déposez avec `deposit ma-video.mp4 --mission <id>`.

`serve` répond au PC et aux appareils de son réseau local, et refuse toute autre adresse, comme tout nom de site
qui n'est pas local (une adresse IP, `localhost`, le nom du PC ou un nom en `.local` conviennent). N'ouvrez aucun port de
votre box vers Internet. `--host 127.0.0.1` limite le serveur au PC seul. Windows peut demander d'autoriser le
programme dans son pare-feu : autorisez-le sur les réseaux privés seulement.

La carte du quartier est à l'adresse http://127.0.0.1:8000, après `npm install` et `npm run build` dans `front`.
Ses rues viennent d'[OpenStreetMap](https://www.openstreetmap.org/copyright) (© ses contributeurs) ; le fond de
carte, d'[OpenFreeMap](https://openfreemap.org/), demande Internet. Dans un navigateur, la carte se lit
seulement : on réserve une rue depuis l'application.

Réserver demande un compte, un pseudo et un mot de passe, créé dans l'application ; la carte et la visite
s'ouvrent sans. Le pseudo signe les rues filmées. La base ne garde que l'empreinte Argon2 du mot de passe et celle
du jeton de session. Le serveur parle en http : sur le Wi-Fi, le mot de passe et le jeton passent en clair.
N'y mettez pas un mot de passe qui sert ailleurs.

Vialo n'a pas d'adresse e-mail. Pour un mot de passe oublié, la personne qui tient le serveur affiche un code à six
chiffres et le donne de la main à la main :

```sh
uv run --project back/api vialo-api reset-code <pseudo>
```

Il se saisit dans l'application (« Mot de passe oublié »), sert une fois, pendant 15 minutes, et s'annule après cinq
codes faux. Le nouveau mot de passe ferme les sessions déjà ouvertes du compte. La base ne garde que l'empreinte du
code.

« Supprimer mon compte », dans les réglages de l'application, demande le mot de passe. Les rues en calcul ou faites restent sur la
carte sans pseudo, les rues réservées redeviennent libres et aucune vidéo reçue n'est effacée du serveur. Le
téléphone efface alors la session, les rues de ce compte et leurs vidéos pas encore envoyées. La copie de la base
faite avant une mise à jour (`db.sqlite.avant-…`) garde les comptes de ce jour-là.

Un calcul en panne se relance, sans renvoyer la vidéo, depuis la racine :

```sh
uv run --project back/launcher vialo-launcher retry <morceau>
```

`<morceau>` est l'identifiant que le lanceur écrit dans son journal (« Morceau … : tâche failed »). Un seul lanceur
à la fois traite les données : un second `run` s'arrête aussitôt.

### L'application Android

L'application est dans [`front/mobile`](front/mobile) (Expo, React Native), avec deux modules Kotlin : le tournage
(CameraX), l'envoi et les bords de l'écran. Au premier lancement, trois pages présentent Vialo ; au premier
tournage, elle montre les bons gestes et dit à quoi servent la caméra et la position. Avant d'ouvrir la caméra, elle
vérifie la place libre (environ 760 Mo pour 180 m aller et retour, à mesurer sur un téléphone) et prévient si la
batterie est faible. Elle garde l'adresse du serveur, affiche sa carte, réserve une rue et
la filme sans réseau : l'aller, puis le retour sur l'autre côté, 30 minutes au plus chacun, avec un tour sur soi
au départ et à l'arrivée. Pendant la marche, elle affiche la distance parcourue d'après le GPS, et la cache si la
position manque ou reste floue. Rien ne part avant la fin du retour. À la fin de chaque sens,
elle coupe la vidéo en morceaux d'environ 40 secondes, sans la réencoder (découpage pas encore essayé sur de vraies
vidéos). Les morceaux partent seuls quand le serveur répond, reprennent où ils s'étaient arrêtés après une coupure,
et chacun n'est effacé du téléphone qu'une fois reçu en entier. « Mes missions » montre
l'état de chaque rue filmée. L'envoi continue quand l'application passe à l'arrière-plan ; fermée, elle reprend à
sa prochaine ouverture.

Après la première rue filmée, elle propose une seule fois de prévenir quand une rue est prête ou une vidéo refusée.
Rien ne passe par Internet : le téléphone crée la notification quand il retrouve le serveur. Application fermée,
Android la réveille au mieux toutes les 15 minutes, la nouvelle peut donc arriver en retard. Toucher la
notification ouvre la visite de la rue, ou la raison du refus.

Les réglages, ouverts depuis l'onglet Compte, réunissent l'adresse du serveur, les notifications (rue prête, vidéo
refusée, envoi terminé), la langue (français ou anglais), le
thème (clair ou sombre), les bons gestes, la présentation et les crédits. Sans choix, la langue et le thème sont
ceux du téléphone ; une autre langue donne le français. La carte suit les mêmes choix ; la caméra et la visite
restent sombres.

```sh
cd front/mobile
npm install
npm test          # la logique, sans téléphone
npx tsc --noEmit
```

Elle demande une construction avec le SDK Android (`npx expo run:android`), qui n'a pas encore été faite : les
modules Kotlin n'ont jamais été compilés. Le téléphone joint le serveur en http sur le Wi-Fi local : dans
l'application, saisissez l'adresse du PC sur ce réseau (`ipconfig` la donne), suivie de `:8000`.

### Le serveur, avec un GPU loué sur RunPod

En mode `runpod`, le serveur reste sur votre PC : le lanceur envoie la vidéo sur un volume réseau, lance le
calcul sur RunPod Serverless, puis reprend la scène. RunPod n'appelle jamais votre PC. Le service est payant, et ce
mode n'a pas encore été essayé sur RunPod.

Après un calcul réussi ou une vidéo refusée, le lanceur efface le morceau du volume. **Après une panne, la vidéo,
non floutée, y reste**, pour que la relance reprenne les étapes déjà faites ; elle y reste aussi si l'effacement
échoue, ce que le journal signale. Pour l'enlever sans relancer, supprimez le dossier `captures/<morceau>/` avec un
client S3 et la clé S3 du volume, ou supprimez le volume dans la console RunPod (les poids seront téléchargés à
nouveau).

1. Sur RunPod, créez un compte, puis un volume réseau de 20 Go dans un centre de données qui offre l'API S3.
2. Créez une clé d'API et, à part, une clé S3.
3. Créez un point d'accès Serverless depuis votre copie GitHub du dépôt : fichier Docker
   `back/launcher/runpod/Dockerfile`, contexte à la racine. Choisissez un GPU de 24 Go (A5000, L4, RTX 3090 ou
   4090), un seul worker au plus, et attachez le volume.
4. Publiez une « release » sur GitHub : RunPod construit alors l'image et la garde dans son registre privé.
5. Dans `.env`, mettez `VIALO_RUNNER=runpod` et les réglages `RUNPOD_*` de [`.env.example`](.env.example).
6. Lancez `uv run --project back/launcher vialo-launcher run`.

Le premier calcul télécharge sur le volume les poids des deux modèles, environ 8 Go. Ceux du modèle de distances
sont réservés à la recherche non commerciale. Un calcul est coupé au bout de 3 heures.

## Licence et crédits

Le code de Vialo est sous [licence MIT](LICENSE).

Les modèles et bibliothèques utilisés sont cités avec leurs licences dans [THIRD_PARTY.md](THIRD_PARTY.md).

