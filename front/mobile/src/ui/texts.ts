/** Tous les textes de l'application, en français et en anglais. Les noms de rues ne sont pas
 * traduits. La carte a les siens dans `front/src/common/texts.ts`. */

export type Lang = "fr" | "en";

/** Une autre langue que l'anglais donne le français (E08-REQ-08). */
export const chooseLang = (locale: string): Lang =>
  locale.toLowerCase().startsWith("en") ? "en" : "fr";

const KINDS: Record<string, string> = { Rue: "la rue", Avenue: "l’avenue", Boulevard: "le boulevard" };

/** « Rue des Manguiers » devient « la rue des Manguiers » au milieu d'une phrase. */
function theStreet(name: string): string {
  const [first, ...rest] = name.split(" ");
  return first in KINDS ? [KINDS[first], ...rest].join(" ") : name;
}

const minutes = (count: number) => `${count} ${count > 1 ? "minutes" : "minute"}`;

const fr = {
  tabs: { map: "Carte", missions: "Mes missions", account: "Compte" },
  toFilm: (count: number) => `${count} à filmer`,
  back: "Retour",
  close: "Fermer",

  addressTitle: "Reliez le téléphone à votre serveur",
  addressBody:
    "Vialo tourne sur un ordinateur, chez vous. Mettez le téléphone sur le même Wi-Fi, puis saisissez l’adresse de cet ordinateur.",
  addressLabel: "Adresse du serveur",
  addressHelp: "Vous ne la saisirez qu’une fois.",
  addressInvalid: "Écrivez l’adresse comme 192.168.1.20:8000.",
  addressConnect: "Se connecter",
  addressSilentTitle: "Aucune réponse à cette adresse",
  addressSilent: (host: string) => `Rien ne répond à ${host}.`,
  addressCheck: "À vérifier",
  addressChecks: [
    "L’ordinateur est allumé et Vialo y tourne.",
    "Le téléphone est sur le même Wi-Fi.",
    "L’adresse est la bonne, avec les quatre chiffres après les deux-points.",
  ],
  retry: "Réessayer",

  mapLoading: "Recherche du serveur…",
  mapOfflineTitle: "La carte a besoin du serveur",
  mapOfflineBody: (host: string) =>
    `Le téléphone ne trouve pas ${host}. C’est normal dans la rue : la carte revient avec votre Wi-Fi.`,
  mapPagesTitle: "La carte n’est pas prête",
  mapPagesBody: "Le serveur répond, mais sa page manque. Sur l’ordinateur, lancez « npm run build » dans front.",
  mapFilm: "Filmer une rue réservée",
  mapAddress: "Adresse",

  missionsTitle: "Mes missions",
  online: "Serveur trouvé",
  offline: "Hors connexion : vous pouvez filmer",
  checking: "Recherche du serveur…",
  toWalk: (metres: number, walk: number) => `${metres} m, environ ${minutes(walk)} de marche`,
  filmOut: "Filmer l’aller",
  refilmOut: "Refilmer l’aller",
  filmed: (duration: string, mo: number) => `Aller filmé, ${duration}, ${mo} Mo`,
  waiting: "La vidéo est gardée dans le téléphone.",
  abandon: "Abandonner la rue",
  abandonOffline: "Pour abandonner une rue, revenez d’abord sur le Wi-Fi du serveur.",
  abandonFailed: (name: string) =>
    `Le serveur n’a pas libéré ${theStreet(name)}. La rue reste à vous, la vidéo aussi.`,
  confirmTitle: (name: string) => `Abandonner ${theStreet(name)} ?`,
  confirmVideo: (duration: string) =>
    `La vidéo de l’aller, ${duration}, sera effacée du téléphone. La rue redeviendra libre pour tout le monde.`,
  confirmNoVideo: "La rue redeviendra libre pour tout le monde.",
  keep: "Garder la rue",
  confirmErase: "Effacer et abandonner",
  emptyTitle: "Aucune rue réservée",
  emptyBody: "Choisissez un trait orange sur la carte : la rue vous sera gardée le temps de la filmer.",
  openMap: "Ouvrir la carte",

  cameraStartTitle: "Placez-vous au point A",
  cameraStartBody: "Face à la rue, le téléphone droit. L’enregistrement s’arrête à 1 minute.",
  cameraWalkTitle: "Marchez jusqu’au point B",
  cameraElapsed: (duration: string) => `sur ${duration}`,
  cameraOut: "Aller",
  cameraStop: "Terminer l’aller",
  cameraSaving: "La vidéo s’enregistre…",
  recording: (duration: string) => `Enregistrement, ${duration}`,
  deniedTitle: "Vialo n’a pas accès à la caméra",
  deniedBody:
    "Autorisez-la dans les réglages du téléphone, rubrique Autorisations. Votre rue reste réservée.",
  openSettings: "Ouvrir les réglages",
  brokenTitle: "La caméra ne s’ouvre pas",
  brokenBody: "Fermez les autres applications qui l’utilisent. Votre rue reste réservée.",
  failedTitle: "La vidéo n’a pas été gardée",
  failedBody: "Vérifiez qu’il reste de la place dans le téléphone, puis recommencez. Votre rue reste réservée.",
  restart: "Recommencer",
  savedTitle: (name: string) => `${name}, aller filmé`,
  savedBody: (duration: string, mo: number) =>
    `La vidéo est dans le téléphone : ${duration}, ${mo} Mo. Ne désinstallez pas l’application avant son arrivée sur le serveur.`,
  savedReason: {
    stopped: null,
    limit: "L’enregistrement s’est arrêté à la limite de 1 minute.",
    interrupted: "L’enregistrement s’est arrêté quand l’écran a été quitté.",
    storage: "Le téléphone n’a plus de place : la vidéo s’arrête là.",
  } as Record<"stopped" | "limit" | "interrupted" | "storage", string | null>,
  seeMissions: "Voir Mes missions",

  accountTitle: "Compte",
  accountServer: "Serveur",
  accountChange: "Changer l’adresse",
};

export type Texts = typeof fr;

const en: Texts = {
  tabs: { map: "Map", missions: "My missions", account: "Account" },
  toFilm: (count) => `${count} to film`,
  back: "Back",
  close: "Close",

  addressTitle: "Link the phone to your server",
  addressBody:
    "Vialo runs on a computer, at home. Put the phone on the same Wi-Fi, then type the address of that computer.",
  addressLabel: "Server address",
  addressHelp: "You only type it once.",
  addressInvalid: "Write the address like 192.168.1.20:8000.",
  addressConnect: "Connect",
  addressSilentTitle: "No answer at this address",
  addressSilent: (host) => `Nothing answers at ${host}.`,
  addressCheck: "To check",
  addressChecks: [
    "The computer is on and Vialo is running on it.",
    "The phone is on the same Wi-Fi.",
    "The address is right, with the four digits after the colon.",
  ],
  retry: "Try again",

  mapLoading: "Looking for the server…",
  mapOfflineTitle: "The map needs the server",
  mapOfflineBody: (host) =>
    `The phone cannot find ${host}. This is expected in the street: the map comes back with your Wi-Fi.`,
  mapPagesTitle: "The map is not ready",
  mapPagesBody: "The server answers, but its page is missing. On the computer, run “npm run build” in front.",
  mapFilm: "Film a reserved street",
  mapAddress: "Address",

  missionsTitle: "My missions",
  online: "Server found",
  offline: "Offline: you can still film",
  checking: "Looking for the server…",
  toWalk: (metres, walk) => `${metres} m, about ${minutes(walk)} on foot`,
  filmOut: "Film the way there",
  refilmOut: "Film the way there again",
  filmed: (duration, mo) => `Way there filmed, ${duration}, ${mo} MB`,
  waiting: "The video is kept on the phone.",
  abandon: "Give up the street",
  abandonOffline: "To give up a street, first come back to the server’s Wi-Fi.",
  abandonFailed: (name) => `The server has not freed ${name}. The street is still yours, and so is the video.`,
  confirmTitle: (name) => `Give up ${name}?`,
  confirmVideo: (duration) =>
    `The video of the way there, ${duration}, will be deleted from the phone. The street will be free for everyone again.`,
  confirmNoVideo: "The street will be free for everyone again.",
  keep: "Keep the street",
  confirmErase: "Delete and give up",
  emptyTitle: "No street reserved",
  emptyBody: "Pick an orange line on the map: the street is kept for you while you film it.",
  openMap: "Open the map",

  cameraStartTitle: "Stand at point A",
  cameraStartBody: "Face the street, phone upright. Recording stops at 1 minute.",
  cameraWalkTitle: "Walk to point B",
  cameraElapsed: (duration) => `of ${duration}`,
  cameraOut: "Way there",
  cameraStop: "Finish the way there",
  cameraSaving: "Saving the video…",
  recording: (duration) => `Recording, ${duration}`,
  deniedTitle: "Vialo cannot use the camera",
  deniedBody: "Allow it in the phone settings, under Permissions. Your street stays reserved.",
  openSettings: "Open settings",
  brokenTitle: "The camera does not open",
  brokenBody: "Close the other apps that use it. Your street stays reserved.",
  failedTitle: "The video was not kept",
  failedBody: "Check that the phone has room left, then start again. Your street stays reserved.",
  restart: "Start again",
  savedTitle: (name) => `${name}, way there filmed`,
  savedBody: (duration, mo) =>
    `The video is on the phone: ${duration}, ${mo} MB. Do not uninstall the app before it reaches the server.`,
  savedReason: {
    stopped: null,
    limit: "Recording stopped at the 1 minute limit.",
    interrupted: "Recording stopped when you left the screen.",
    storage: "The phone is full: the video ends there.",
  },
  seeMissions: "See My missions",

  accountTitle: "Account",
  accountServer: "Server",
  accountChange: "Change the address",
};

export const TEXTS: Record<Lang, Texts> = { fr, en };
