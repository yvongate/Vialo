---
name: Vialo
description: Le trait de rue. Une même ligne passe de l'orange (à filmer) au vert (faite), sur la carte, pendant le tournage, pendant l'envoi et dans la visite.
status: validé le 2026-12-30
colors:
  encre: '#13231C'
  texte-2: '#48584F'
  texte-3: '#5C6B63'
  blanc: '#FFFFFF'
  ciment: '#EDF1EE'
  filet: '#D3DCD6'
  bord-champ: '#8B9891'
  orange: '#FF7A1F'
  orange-trait: '#E65C00'
  orange-clair: '#FFE8D6'
  vert: '#0B7A4B'
  vert-clair: '#DCF0E5'
  vert-texte: '#075C38'
  gris-reserve: '#87938C'
  rouge: '#B3261E'
  rouge-clair: '#FBE7E4'
  enregistre: '#FF4B3E'
  focus: '#1B66D1'
  nuit: '#0F1C16'
  nuit-2: '#1D2E26'
  nuit-rail: '#4A5C53'
  nuit-texte: '#B9C7BF'
  nuit-vert: '#4FD897'
  lampe: '#FFC56E'
  sombre-fond: '#0F1C16'
  sombre-carte: '#1D2E26'
  sombre-flottant: '#283D33'
  sombre-filet: '#33473D'
  sombre-texte-2: '#B9C7BF'
  sombre-texte-3: '#A3B3AA'
  sombre-orange-clair: '#3A2616'
  sombre-vert-clair: '#143A29'
  sombre-rouge: '#FF9B90'
  carte-sol: '#E9EEEA'
  carte-bati: '#DAE2DD'
  carte-rue: '#FBFCFB'
  carte-vert: '#CFE3D3'
  carte-eau: '#CDDFE2'
  sombre-carte-sol: '#13231C'
  sombre-carte-bati: '#1D2E26'
  sombre-carte-rue: '#2A3D34'
  sombre-carte-vert: '#173529'
  sombre-carte-eau: '#16323A'
typography:
  ecran: { fontFamily: 'Barlow Semi Condensed', fontSize: 36px, fontWeight: 700, lineHeight: 1.12, letterSpacing: -0.01em }
  titre: { fontFamily: 'Barlow Semi Condensed', fontSize: 28px, fontWeight: 700, lineHeight: 1.12 }
  sous-titre: { fontFamily: 'Barlow Semi Condensed', fontSize: 22px, fontWeight: 700, lineHeight: 1.12 }
  chiffre: { fontFamily: 'Barlow Semi Condensed', fontSize: 26px, fontWeight: 700, lineHeight: 1.1 }
  action: { fontFamily: Barlow, fontSize: 17px, fontWeight: 600, lineHeight: 1.15 }
  texte: { fontFamily: Barlow, fontSize: 16px, fontWeight: 400, lineHeight: 1.45 }
  detail: { fontFamily: Barlow, fontSize: 15px, fontWeight: 400, lineHeight: 1.4 }
  onglet: { fontFamily: Barlow, fontSize: 13px, fontWeight: 500, lineHeight: 1.4 }
rounded:
  plaque: 9px
  controle: 14px
  encart: 18px
  feuille: 24px
  camera: 28px
spacing:
  '1': 4px
  '2': 8px
  '3': 12px
  '4': 16px
  '5': 20px
  '6': 24px
  '8': 32px
components:
  bouton-filmer: { backgroundColor: '{colors.orange}', textColor: '{colors.encre}', height: 56px, rounded: '{rounded.controle}' }
  bouton-visiter: { backgroundColor: '{colors.vert}', textColor: '{colors.blanc}', height: 56px, rounded: '{rounded.controle}' }
  bouton-principal: { backgroundColor: '{colors.encre}', textColor: '{colors.blanc}', height: 56px, rounded: '{rounded.controle}' }
  bouton-second: { backgroundColor: '{colors.blanc}', textColor: '{colors.encre}', borderColor: '{colors.filet}', height: 56px, rounded: '{rounded.controle}' }
  plaque-de-rue: { backgroundColor: '{colors.encre}', textColor: '{colors.blanc}', rounded: '{rounded.plaque}' }
  feuille: { backgroundColor: '{colors.blanc}', rounded: '{rounded.feuille}', padding: '{spacing.5}' }
  panneau-camera: { backgroundColor: '{colors.nuit}', textColor: '{colors.blanc}', rounded: '{rounded.camera}', padding: '{spacing.6}' }
---

# Vialo : l'identité visuelle

## Brand & Style

Vialo fait passer un quartier de l'orange au vert, une rue à la fois. L'interface tient dans cette idée : **un trait de rue**. Il attend en pointillé sur la carte, se remplit pendant qu'on marche, pendant que la vidéo part, puis sert à se déplacer dans la visite.

Direction mélangée : « Le trait de rue » pour toute l'application, la carte qui s'allume pour la couverture GitHub, la photo de la rue sur la fiche d'une rue faite (idée de « L'album du quartier »).

Le reste se tait : surfaces blanches, texte presque noir, une seule action pleine par écran. La couleur et le détail vont à la carte et à la rue filmée.

Le ton est celui d'une personne du quartier qui guide : des phrases courtes, des verbes, jamais d'excuses ni de jargon.

## Colors

- **Orange** `{colors.orange}` : filmer. Fond des boutons « Réserver » et « Filmer », avec du texte encre (6,3:1), jamais du texte blanc.
- **Orange trait** `{colors.orange-trait}` : la même intention dessinée sur fond clair. L'orange des boutons n'a que 2,5:1 sur la carte ; celui-ci en a 3,5:1 sur les rues.
- **Vert** `{colors.vert}` : fait. Rues faites, progression de l'envoi, bouton « Visiter ». Texte blanc (5,4:1).
- **Encre** `{colors.encre}` : texte, plaques de rue, action principale quand il ne s'agit ni de filmer ni de visiter.
- **Rouge** `{colors.rouge}` : refus, erreur, abandon. Toujours avec une icône ou un mot.
- **Nuit** `{colors.nuit}` : caméra et visite seulement, pour laisser la rue porter la couleur. Le vert y devient `{colors.nuit-vert}`.
- **Enregistre** `{colors.enregistre}` : le déclencheur et le témoin d'enregistrement, rien d'autre.

- **Lampe** `{colors.lampe}` : les maisons éclairées de la couverture GitHub. Jamais dans l'application, donc absente de `tokens.css`.

### Fond de carte

Le fond s'efface derrière le trait : sol `{colors.carte-sol}`, bâti `{colors.carte-bati}`, rues `{colors.carte-rue}`, parcs et terrains `{colors.carte-vert}`, eau `{colors.carte-eau}`. Chacun a sa valeur `sombre-`. Aucun commerce, icône ni nom venant du fond : seuls les noms des rues à filmer sont écrits.

Derrière une confirmation, la carte est voilée : encre à 60 % (noir en thème sombre).

### Thème sombre

L'application suit le réglage du téléphone ; on peut aussi choisir Clair ou Sombre dans Réglages. Le clair reste la référence : c'est lui qui se lit en plein soleil.

- Fond `{colors.sombre-fond}`, encarts `{colors.sombre-carte}`, feuilles et barre d'onglets `{colors.sombre-flottant}`, pour se détacher de la carte.
- Le trait garde ses formes. Le vert devient `{colors.nuit-vert}`, le pointillé `{colors.orange}`, la bordure de « Réservée par vous » devient blanche.
- Les boutons orange et vert ne changent pas. Le bouton encre devient blanc, texte encre.
- La caméra et la visite sont sombres dans les deux thèmes.

## Typography

**Barlow Semi Condensed** (700) pour les noms de rues, les titres et les chiffres : elle vient des panneaux routiers et garde les noms longs sur une ligne. **Barlow** (400, 500, 600) pour tout le reste.

Les deux polices sont livrées avec l'application, car le tournage se fait sans Internet. Licence SIL Open Font 1.1, à citer dans `THIRD_PARTY.md`.

Casse de phrase partout. Chiffres à largeur fixe. Aucun texte sous 12 px, et 12 px seulement pour la mention de la carte.

## Layout & Spacing

- Base de 4 px. Marges d'écran : 20 px (listes, feuilles), 24 px (formulaires, caméra).
- Dessiné à 390 × 844, vérifié à 360 × 740. Portrait.
- L'action principale est en bas, sous le pouce.
- Trois onglets : Carte, Mes missions, Compte. Ils disparaissent dans la caméra, les formulaires, le suivi d'une vidéo et la visite.

## Elevation & Depth

Une seule ombre, neutre, réservée à ce qui flotte sur la carte : `0 2px 14px rgba(19, 35, 28, 0.14)`. Ailleurs, un filet ou un fond ciment suffit.

## Shapes

Plaque 9 px, boutons et champs 14 px, encarts 18 à 22 px, feuilles 24 px, panneau de caméra 28 px. Les traits ont des bouts ronds.

## Components

**Le trait de rue.** Chaque état se reconnaît sans la couleur.

| État | Dessin |
|---|---|
| À filmer | pointillé `{colors.orange-trait}` |
| Réservée par vous | plein `{colors.orange}`, bordé d'encre |
| Réservée par quelqu'un d'autre | fin, plein, `{colors.gris-reserve}` |
| En calcul | contour `{colors.vert}`, creux |
| Faite | plein `{colors.vert}` |
| Dernière vidéo refusée | pointillé orange et pastille rouge « ! » |

Dans une fiche, la rue choisie porte ses deux bouts, A et B ; les autres passent à 50 %.

**Le trait qui se remplit.** Rail gris, partie faite en couleur : orange pour la marche, vert pour l'envoi. Au retour, il se remplit depuis B. Une coupure laisse une brèche nette à l'endroit de la reprise.

**La plaque de rue.** Fond encre, filet blanc intérieur, comme une plaque émaillée. Elle nomme la rue dans la caméra, la visite et aux carrefours. Pas ailleurs.

**Le compteur du quartier.** Une case par rue, dans l'ordre faite, en calcul, réservée, à filmer.

**La photo de la rue.** En tête de la fiche d'une rue faite, et là seulement. C'est la récompense : une rue à filmer n'en a pas.

**La couverture GitHub.** 1280 × 640. Le même plan, la nuit : le trait garde ses couleurs, orange pointillé à filmer et vert faite, et seules les maisons des rues faites s'éclairent. Seul endroit où la lueur est permise. Une phrase, un téléphone, rien d'autre.

**L'icône.** Le V de Vialo : une branche orange en pointillé, une branche verte pleine, sur `{colors.nuit}`. Versions ronde, carrée et teintée. L'écran de démarrage ne montre qu'elle.

**L'avancée de la présentation.** Le même trait, à la place des points habituels : un tiers, deux tiers, puis entier et vert.

**L'interrupteur.** 54 × 32 px. Activé : fond vert, bille à droite. Coupé : contour, bille grise à gauche. Toute la ligne se touche.

**Le choix unique.** Une ligne par choix, rond à droite ; choisi : anneau vert épais.

**Le code QR.** Encre sur blanc, même en thème sombre, avec une marge blanche ; 248 px de côté au plus, 192 px sur un écran de moins de 800 px de haut.

**La flèche au sol.** Chevron blanc en perspective, bord sombre. Au carrefour, une flèche par rue faite, avec sa plaque.

**Boutons.** 56 px de haut, 48 px au minimum pour les actions secondaires. Appui : réduction à 98 % en 120 ms, coupée si le mouvement réduit est demandé. Focus : contour de 3 px `{colors.focus}`.

**Champs.** Libellé toujours visible au-dessus, aide ou erreur dessous. En erreur : bordure de 2 px, et la phrase dit quoi faire.

## Do's and Don'ts

| À faire | À éviter |
|---|---|
| Une seule action pleine par écran | Deux boutons colorés côte à côte |
| Dire l'état avec un mot et une forme | Compter sur l'orange et le vert seuls |
| Laisser la rue porter la couleur | Dégradés, lueurs (sauf la couverture GitHub), verre dépoli |
| Nommer la rue dans chaque message | « Une erreur est survenue » |
| Réserver l'orange à filmer, le vert à ce qui est fait | Un bouton orange pour « Se connecter » |
