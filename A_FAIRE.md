# À faire

Deux travaux restent, et chacun demande une personne. Le reste du code ne les attend pas.

## La démo du dépôt, à visiter sans rien installer

Une seule page, `demo/vialo-demo.html`, avec la visionneuse et une scène : on la télécharge, on l'ouvre dans
Chrome et l'on avance dans la rue, même sans Internet. `npm run pack`, dans `front`, fabrique déjà un fichier de ce
genre, qui reste aujourd'hui sur le PC.

- [ ] Construire une nouvelle scène avec `back/worker`. Les scènes du salon ne sont pas publiées.
- [ ] Regarder toute la scène : aucun visage ni plaque lisible. Noter l'accord pour la rendre publique.
- [ ] Vérifier que la page pèse moins de 50 Mo et permet d'avancer, de reculer et de regarder sur les côtés.
- [ ] L'essayer sur un PC sans le projet et sur un téléphone Android, Internet coupé.
- [ ] Montrer une image de la scène dans le README et dire comment ouvrir la démo.

À savoir avant de publier : un fichier reste dans l'historique de Git, même supprimé ensuite. Une scène calculée
avec le modèle de distances est réservée à un usage non commercial ([THIRD_PARTY.md](THIRD_PARTY.md)).

## L'essai d'un tour sur soi et d'un dernier morceau court

Le serveur et l'application appliquent des règles tirées du code du worker, jamais essayées sur de vraies vidéos.
Il faut un téléphone et un calcul sur GPU. Le worker refuse une vidéo où la caméra ne s'éloigne pas de son point de
départ, ou qui donne moins de 20 images utiles.

- [ ] Filmer une marche avec un tour sur soi, un tour seul, puis des morceaux de 3, 5 et 10 secondes.
- [ ] Calculer chaque vidéo et noter le refus ou le score, et ce que l'on voit à l'endroit du tour.
- [ ] Corriger si besoin les règles : le découpage des longs trajets (morceaux de 40 secondes, fin courte jointe au
      précédent) et les seuils qui reconnaissent un tour (330°, 2 mètres).
- [ ] S'arrêter après trois jours de travail ; sinon, proposer de retirer le tour complet.
