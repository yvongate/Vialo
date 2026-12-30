# Pages de Vialo

La carte du quartier et la visite d'une rue. L'API les sert après `npm run build`, et l'application Android les
affichera. Les projets utilisés sont crédités dans [THIRD_PARTY.md](../THIRD_PARTY.md).

```sh
npm install
npm run dev      # carte : http://localhost:5173/ ; visite : http://localhost:5173/visite.html?scene=salon
npm test
npm run build
```

## La carte (`/`)

En développement, lancer aussi `vialo-api serve` : la page lui demande les rues. Elle accepte `?lang=fr` ou
`en` et `?theme=light` ou `dark` ; sans eux, elle suit le navigateur. Dans un navigateur, elle se lit
seulement. Dans l'application, elle demande à celle-ci de réserver, filmer ou abandonner (voir « Carte vers
application » dans [la conception du serveur](../docs/architecture-serveur.md)).

- `src/carte/` : l'écran (`main.ts`), la carte MapLibre (`map.ts`) et ce qu'elle montre (`model.ts`).
- `src/common/` : textes en deux langues, langue et thème, messages avec l'application, appels à l'API.
- `components/` : boutons, fiche, confirmation, compteur, légende. `styles/` : jetons de
  [DESIGN.md](../DESIGN.md) et polices.

## La visite

Affiche une scène construite par `back/worker` et déplace le visiteur le long du trajet filmé. L'API sert la
page à `/visite/<mission_id>` ; elle ne lit pas encore les scènes de l'API.

En développement, les scènes sont lues dans `data/scenes/<nom>/` (le contenu de
`vialo-resultat.zip`, décompressé). Elles ne sont pas floutées : elles restent sur ce PC et
n'entrent jamais dans le site construit.

`npm run pack -- salon` range la scène et la visionneuse dans `data/telephone/vialo-salon.html` :
un seul fichier, à ouvrir avec Chrome sur Android, sans Internet. Pour un iPhone, qui n'ouvre pas
ce type de fichier, lancer `npm run dev -- --host` et ouvrir l'adresse « Network » en Wi-Fi, suivie de
`visite.html?scene=salon`.

- `src/arrow.ts` : flèche au sol qui montre le prochain pas.
- `src/route.ts` : trajet lissé, horizon remis droit.
- `src/main.ts` : affichage, déplacement, qualité allégée en mouvement sur un appareil lent.
