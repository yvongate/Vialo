# Pages de Vialo

La carte du quartier et la visite d'une rue. L'API les sert après `npm run build`, et l'application Android les
affichera. Les projets utilisés sont crédités dans [THIRD_PARTY.md](../THIRD_PARTY.md).

```sh
npm install
npm run dev      # carte : http://localhost:5173/ ; visite d'une scène locale : /visite.html?scene=salon
npm test
npm run build
```

## La carte (`/`)

En développement, lancer aussi `vialo-api serve` : la page lui demande les rues. Elle accepte `?lang=fr` ou
`en` et `?theme=light` ou `dark` ; sans eux, elle suit le navigateur. Dans un navigateur, elle se lit
seulement. Dans l'application, elle demande à celle-ci de réserver, filmer ou abandonner (voir « Carte vers
application » dans [la conception du serveur](../docs/architecture-serveur.md)).

La fiche d'une rue faite propose « Partager » : un code QR et un lien vers sa visite, à ouvrir sur le Wi-Fi du
serveur, sans compte. Le serveur ne répond pas aux autres réseaux, et aucune image de la rue n'est jointe. Ouverte
par `localhost`, la page ne propose pas le partage : ouvrez-la par l'adresse du PC sur le réseau.

- `src/carte/` : l'écran (`main.ts`), la carte MapLibre (`map.ts`) et ce qu'elle montre (`model.ts`).
- `src/common/` : textes en deux langues, langue et thème, messages avec l'application, appels à l'API.
- `components/` : boutons, fiche, confirmation, compteur, légende, code QR. `styles/` : jetons de
  [DESIGN.md](../DESIGN.md) et polices.

## La visite

Affiche une scène construite par `back/worker` et déplace le visiteur le long du trajet filmé. Sur la carte,
la fiche d'une rue faite propose « Visiter la rue » : la page `/visite/<mission_id>` lit `manifest.json` et
`scene.spz` dans `/api/scenes/{id}/`. On avance et on recule avec les boutons, les flèches du clavier ou le
trait de A à B ; glisser tourne le regard, toucher l'image fait un pas. Une scène non floutée est annoncée
privée, et une scène absente propose le retour à la carte. Dans l'application, les onglets disparaissent
pendant la visite. Une longue rue a plusieurs scènes : la visite passe de l'une à l'autre toute seule, dans
les deux sens, sans revenir à la carte, et n'en garde que deux en mémoire. Si le retour a été filmé,
« Demi-tour » repart dans l'autre sens au même endroit de la rue, d'après la part de trajet parcourue ; A reste
à gauche du trait.

Au bout d'une rue, une flèche par rue faite qui la touche porte sa plaque, rangée du côté où elle part d'après
les tracés de la carte. La toucher ouvre la rue voisine à ce carrefour (`?bout=A` ou `B`), sans repasser par la
carte. Les flèches de la rue dans le dos apparaissent quand on revient au départ.

Le regard s'écarte de 20° au plus. Là où la personne a fait un tour sur elle-même (au moins 330° sur moins de
2 m de trajet), la marche s'arrête et l'on regarde tout autour ; « Reprendre la marche » ramène les commandes.
Traverser cet endroit ne fait pas tourner l'image. La page repère ces tours dans le trajet de `manifest.json` ;
les deux seuils n'ont pas encore été vérifiés sur de vraies vidéos.

En développement, les scènes sont lues dans `data/scenes/<nom>/` (le contenu de
`vialo-resultat.zip`, décompressé). Elles ne sont pas floutées : elles restent sur ce PC et
n'entrent jamais dans le site construit.

`npm run pack -- salon` range la scène et la visionneuse dans `data/telephone/vialo-salon.html` :
un seul fichier, à ouvrir avec Chrome sur Android, sans Internet. Pour un iPhone, qui n'ouvre pas
ce type de fichier, lancer `npm run dev -- --host` et ouvrir l'adresse « Network » en Wi-Fi, suivie de
`visite.html?scene=salon`.

- `src/arrow.ts` : flèche au sol qui montre le prochain pas.
- `src/route.ts` : trajet lissé, horizon remis droit ; `src/turns.ts` y repère les tours complets.
- `src/main.ts` : affichage de la scène, qualité allégée en mouvement sur un appareil lent.
- `src/visite/` : ce qui est lu dans l'API (`load.ts`), la marche et le doigt (`walk.ts`), l'enchaînement
  des morceaux (`chain.ts`), le demi-tour (`street.ts`), les flèches du carrefour (`crossing.ts`),
  l'interface (`screen.ts`).
