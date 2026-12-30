# Visionneuse Vialo

Affiche une scène construite par `back/worker` et déplace le visiteur le long du trajet filmé.
Les projets utilisés sont crédités dans [THIRD_PARTY.md](../THIRD_PARTY.md).

```sh
npm install
npm run dev      # http://localhost:5173/?scene=salon
npm test
npm run build
```

En développement, les scènes sont lues dans `data/scenes/<nom>/` (le contenu de
`vialo-resultat.zip`, décompressé). Elles ne sont pas floutées : elles restent sur ce PC et
n'entrent jamais dans le site construit.

`npm run pack -- salon` range la scène et la visionneuse dans `data/telephone/vialo-salon.html` :
un seul fichier, à ouvrir avec Chrome sur Android, sans Internet. Pour un iPhone, qui n'ouvre pas
ce type de fichier, lancer `npm run dev -- --host` et ouvrir l'adresse « Network » en Wi-Fi.

- `src/arrow.ts` : flèche au sol qui montre le prochain pas.
- `src/route.ts` : trajet lissé, horizon remis droit.
- `src/main.ts` : affichage, déplacement, qualité allégée en mouvement sur un appareil lent.
