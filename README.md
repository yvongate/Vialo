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
| Serveur, carte et application Android | à construire |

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

La page affiche une scène que vous avez construite : le dépôt n'en contient pas encore. Une scène de démonstration
viendra plus tard. Pour construire la vôtre, suivez le [guide de la reconstruction](back/worker/README.md).

## Licence et crédits

Le code de Vialo est sous [licence MIT](LICENSE).

Les modèles et bibliothèques utilisés sont cités avec leurs licences dans [THIRD_PARTY.md](THIRD_PARTY.md).

