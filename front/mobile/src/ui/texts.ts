/** Tous les textes de l'application, en français et en anglais. Les noms de rues ne sont pas
 * traduits. La carte a les siens dans `front/src/common/texts.ts`. */

import type { CreditName } from "../logic/credits.ts";
import type { Lang, Theme } from "../logic/preferences.ts";
import type { TrackState } from "../logic/tracking.ts";
import type { Direction, NoticeKind } from "../logic/types.ts";

/** Chaque langue se nomme dans la sienne. */
export const LANG_NAMES: Record<Lang, string> = { fr: "Français", en: "English" };

/** Un texte par état d'une rue filmée ; les nombres sont des mégaoctets. */
type PerState = Record<TrackState, (sent: number, total: number) => string>;

/** Ce que la caméra et « Mes missions » disent d'un sens, l'aller ou le retour. */
interface TakeTexts {
  film: string;
  refilm: string;
  startTitle: string;
  walkTitle: string;
  finishTitle: string;
  stop: string;
  side: string;
  tooShortBody: string;
  limitBody: string;
}

const KINDS: Record<string, string> = { Rue: "la rue", Avenue: "l’avenue", Boulevard: "le boulevard" };

/** « Rue des Manguiers » devient « la rue des Manguiers » au milieu d'une phrase. */
function theStreet(name: string): string {
  const [first, ...rest] = name.split(" ");
  return first in KINDS ? [KINDS[first], ...rest].join(" ") : name;
}

const minutes = (count: number) => `${count} ${count > 1 ? "minutes" : "minute"}`;

const capital = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}`;

/** « a », « a et b », « a, b et c », avec une majuscule. */
const listed = (words: string[], and: string) =>
  capital([words.slice(0, -1).join(", "), words.at(-1)].filter(Boolean).join(` ${and} `));

/** « La rue des Manguiers est prête », au début d'une notification. */
const streetIs = (name: string, state: "prêt" | "envoyé") =>
  `${capital(theStreet(name))} est ${state}${name.startsWith("Boulevard ") ? "" : "e"}`;

const fr = {
  tabs: { map: "Carte", missions: "Mes missions", account: "Compte" },
  toFilm: (count: number) => `${count} à filmer`,
  back: "Retour",
  close: "Fermer",

  intro: {
    skip: "Passer",
    next: "Continuer",
    start: "Commencer",
    page: (number: number) => `Page ${number} sur 3`,
    pages: [
      {
        title: "Votre quartier en 3D, rue par rue",
        body: "Les traits orange attendent d’être filmés. Choisissez-en un, il vous est réservé.",
      },
      {
        title: "Filmez-la en marchant, aller puis retour",
        body: "Six minutes suffisent, même sans connexion. La vidéo part quand vous retrouvez votre Wi-Fi.",
      },
      {
        title: "Elle se visite depuis la carte",
        body: "La rue passe au vert. On y avance pas à pas, comme si l’on y était.",
      },
    ],
  },

  beforeTitle: "Avant de filmer",
  gesturesTitle: "Quatre gestes pour une rue nette",
  gestures: [
    { title: "Le téléphone droit", body: "À hauteur des yeux, tenu à deux mains." },
    { title: "Un pas tranquille", body: "Avancez sans courir et sans vous arrêter longtemps." },
    { title: "Un côté, puis l’autre", body: "Le retour se filme sur l’autre trottoir." },
    {
      title: "Laissez passer les gens",
      body: "Les visages ne sont pas floutés. Et gardez un œil sur la circulation.",
    },
  ],
  understood: "J’ai compris",
  accessTitle: "Deux accès pour filmer",
  accessBody: "Android va vous poser deux questions. Voici à quoi elles servent.",
  accessCamera: {
    name: "La caméra",
    body: "Pour filmer la rue. Rien n’est filmé en dehors d’un tournage.",
    need: "Indispensable",
  },
  accessPlace: {
    name: "La position",
    body: "Pour compter les mètres pendant la marche, et noter où la vidéo commence.",
    need: "Facultative",
  },
  accessNext: "Continuer",
  freeRoom: "libres",
  neededRoom: "nécessaires",
  missingTitle: (mo: number) => `Il manque ${mo} Mo dans le téléphone`,
  missingBody:
    "La vidéo attend dans le téléphone jusqu’au retour sur le Wi-Fi. Libérez de la place avant de partir : la rue vous reste réservée.",
  manageStorage: "Gérer le stockage",
  checkAgain: "Vérifier à nouveau",
  batteryTitle: (percent: number) => `Batterie à ${percent} %`,
  batteryBody: (count: number) =>
    `Il faut environ ${minutes(count)} de caméra pour cette rue. Si le téléphone s’éteint, il faudra la refilmer.`,
  filmLater: "Filmer plus tard",
  filmAnyway: "Filmer quand même",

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
  online: "Serveur trouvé, envoi automatique",
  offline: "Hors connexion : vous pouvez filmer",
  checking: "Recherche du serveur…",
  toWalk: (metres: number, walk: number) => `${metres} m, aller puis retour, environ ${minutes(walk)}`,
  toReturn: "Aller filmé, reste le retour, sur l’autre côté de la rue.",
  take: {
    out: {
      film: "Filmer l’aller",
      refilm: "Refilmer l’aller",
      startTitle: "Placez-vous au point A",
      walkTitle: "Marchez jusqu’au point B",
      finishTitle: "Finissez l’aller",
      stop: "Terminer l’aller",
      side: "Aller",
      tooShortBody: "Il faut au moins 20 secondes de marche. Refilmez l’aller, votre rue reste réservée.",
      limitBody: "C’est le maximum pour un aller. Tout est gardé dans le téléphone.",
    },
    back: {
      film: "Filmer le retour",
      refilm: "Refilmer le retour",
      startTitle: "Placez-vous au point B",
      walkTitle: "Revenez au point A",
      finishTitle: "Finissez le retour",
      stop: "Terminer le retour",
      side: "Retour",
      tooShortBody: "Il faut au moins 20 secondes de marche. Refilmez le retour, l’aller est gardé.",
      limitBody: "C’est le maximum pour un retour. Tout est gardé dans le téléphone.",
    },
  } as Record<Direction, TakeTexts>,
  row: {
    waiting: () => "En attente du Wi-Fi",
    sending: (sent, total) => `Envoi, ${sent} Mo sur ${total}`,
    paused: (sent) => `Envoi coupé à ${sent} Mo`,
    computing: () => "La scène se construit",
    done: () => "Sur la carte",
    rejected: () => "Vidéo refusée, à refilmer",
    interrupted: () => "Calcul interrompu, votre vidéo est gardée sur le serveur",
    lost: () => "Réservation perdue, vidéo gardée dans le téléphone",
  } as PerState,
  trackTitle: {
    waiting: () => "La vidéo attend le Wi-Fi",
    sending: () => "La vidéo part vers le serveur",
    paused: (sent) => `Envoi en pause à ${sent} Mo`,
    computing: () => "La scène se construit",
    done: () => "La rue est sur la carte",
    rejected: () => "Vidéo refusée, rue à refilmer",
    interrupted: () => "Calcul interrompu",
    lost: () => "La réservation n’est plus reconnue",
  } as PerState,
  trackBody: {
    waiting: () =>
      "Elle partira toute seule quand le téléphone retrouvera le serveur. Ne désinstallez pas l’application d’ici là.",
    sending: () => "Vous pouvez vous servir du téléphone, l’envoi continue.",
    paused: () =>
      "La connexion a coupé. Rien n’est perdu : l’envoi reprendra ici même, sans repartir de zéro.",
    computing: (_, total) =>
      `Le serveur a tout reçu et le téléphone a libéré ${total} Mo. Comptez plusieurs heures, la rue passera au vert sur la carte.`,
    done: () => "Elle est passée au vert. Touchez-la sur la carte pour la visiter.",
    rejected: () => "La rue est redevenue libre pour tout le monde.",
    interrupted: () =>
      "Votre vidéo est gardée sur le serveur. Vous n’avez rien à refilmer : le calcul reprendra quand il sera relancé sur l’ordinateur.",
    lost: () =>
      "Le serveur ne reconnaît plus votre réservation de cette rue. La vidéo reste dans le téléphone tant que vous n’abandonnez pas la rue.",
  } as PerState,
  refusals: {
    no_motion: "La caméra a pivoté presque sans avancer.",
    not_enough_frames: "La vidéo est trop courte.",
    video_too_long: "La vidéo est trop longue.",
    unreadable_video: "Le fichier vidéo est abîmé.",
    no_video: "Le fichier reçu ne contient pas d’image.",
    unsupported_format: "Ce format de vidéo n’est pas pris en charge.",
    inconsistent_geometry: "Les images ne se raccordent pas entre elles.",
    low_quality: "Le résultat était trop flou pour être visité.",
  } as Record<string, string>,
  unknownRefusal: "Le serveur n’a pas pu en faire une scène.",
  tipsTitle: "Pour que ça marche",
  tips: [
    "Marchez d’un bout à l’autre, d’un pas normal.",
    "Gardez le téléphone droit, à hauteur des yeux.",
    "Tournez sur vous-même seulement quand Vialo le demande.",
  ],
  sizeUnit: "Mo",
  outOf: (total: number) => `sur ${total}`,
  offlineShort: "Hors connexion",
  cutShort: "Connexion coupée",
  steps: {
    reserved: "Réservée",
    filmed: "Filmée",
    sending: "Envoi au serveur",
    sent: "Envoyée au serveur",
    building: "Construction de la scène",
    built: "Scène construite",
    stopped: "Construction interrompue",
  },
  stepStates: { done: "fait", current: "en cours", todo: "à venir", paused: "en pause" },
  searchServer: "Chercher le serveur",
  retryNow: "Réessayer maintenant",
  seeMap: "Voir la carte",
  reserveAgain: "Réserver à nouveau",
  reserveTaken: "Une autre personne a réservé cette rue entre-temps.",
  reserveFailed: "La rue n’a pas pu être réservée. Vérifiez que le serveur répond.",
  backToMissions: "Revenir à Mes missions",
  abandon: "Abandonner la rue",
  abandonOffline: "Pour abandonner une rue, revenez d’abord sur le Wi-Fi du serveur.",
  abandonFailed: (name: string) =>
    `Le serveur n’a pas libéré ${theStreet(name)}. La rue reste à vous, la vidéo aussi.`,
  confirmTitle: (name: string) => `Abandonner ${theStreet(name)} ?`,
  confirmVideo: (duration: string, isBoth: boolean) =>
    `${isBoth ? `Les vidéos de l’aller et du retour, ${duration}, seront effacées` : `La vidéo de l’aller, ${duration}, sera effacée`} du téléphone. La rue redeviendra libre pour tout le monde.`,
  confirmNoVideo: "La rue redeviendra libre pour tout le monde.",
  keep: "Garder la rue",
  confirmErase: "Effacer et abandonner",
  emptyTitle: "Aucune rue réservée",
  emptyBody: "Choisissez un trait orange sur la carte : la rue vous sera gardée le temps de la filmer.",
  openMap: "Ouvrir la carte",

  cameraStartBody: "Face à la rue, le téléphone droit.",
  noDistance: "Sans la position, Vialo ne compte pas les mètres.",
  turnTitle: "Tournez sur vous-même",
  turnBody: "Un tour complet, lentement, sans avancer.",
  turnOf: "sur 360°",
  turnSkip: "Passer le tour",
  turnContinue: "Continuer",
  cameraSaving: "La vidéo s’enregistre…",
  tooShortTitle: "La vidéo est trop courte",
  uncutTitle: "La vidéo n’a pas pu être enregistrée",
  uncutBody: "Libérez de la place dans le téléphone, puis réessayez. La vidéo est encore là.",
  uncutMission: "La vidéo est filmée, mais pas encore enregistrée.",
  resumeTake: "Reprendre la vidéo",
  dropTitle: "Effacer cette vidéo ?",
  dropBody: "Elle sera effacée du téléphone et il faudra la refilmer. La rue reste à vous.",
  dropConfirm: "Effacer et refilmer",
  leaveTitle: "Quitter sans la vidéo ?",
  leaveBody:
    "Le téléphone ne peut pas la noter, sans doute faute de place. Si vous quittez, elle sera effacée et il faudra la refilmer.",
  leaveStay: "Rester",
  leaveConfirm: "Effacer et quitter",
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
  nearLimit: "Encore 2 minutes",
  limitTitle: "30 minutes filmées, la caméra s’arrête",
  keepAndReturn: "Garder et filmer le retour",
  keepTake: "Garder la vidéo",
  crossTitle: "Traversez, puis filmez le retour",
  crossBody: (duration: string) =>
    `L’aller est gardé dans le téléphone : ${duration}. Revenez au point A par l’autre côté de la rue.`,
  crossPause: "Faire une pause",
  crossNote: "Rien ne part avant la fin du retour. La rue reste à vous.",
  savedTitle: (name: string) => `${name}, filmée des deux côtés`,
  savedBody: (duration: string, mo: number) =>
    `La vidéo est dans le téléphone : ${duration}, ${mo} Mo. Elle partira seule quand le serveur répondra. Ne désinstallez pas l’application d’ici là.`,
  savedReason: {
    stopped: null,
    limit: "L’enregistrement s’est arrêté à la limite de 30 minutes.",
    interrupted: "L’enregistrement s’est arrêté quand l’écran a été quitté.",
    storage: "Le téléphone n’a plus de place : la vidéo s’arrête là.",
  } as Record<"stopped" | "limit" | "interrupted" | "storage", string | null>,
  seeMissions: "Voir Mes missions",

  accountTitle: "Compte",
  accountOut:
    "Un pseudo signe les rues que vous filmez. Il en faut un pour réserver ; visiter reste ouvert à tout le monde.",

  /** La rue au milieu d'une phrase, même quand son nom n'est pas encore connu. */
  aStreet: (name: string | null) => (name ? theStreet(name) : "cette rue"),
  signupTitle: "Un pseudo pour signer vos rues",
  signupBody: (street: string | null) =>
    `${street ? `Il en faut un pour réserver ${street}.` : "Il signe les rues que vous filmez."} Visiter reste ouvert à tout le monde.`,
  signinTitle: "Content de vous revoir",
  signinBody: (street: string | null) =>
    street ? `Connectez-vous pour réserver ${street}.` : "Connectez-vous pour réserver et signer vos rues.",
  pseudoLabel: "Pseudo",
  pseudoHelp: "Il sera visible sur la carte.",
  pseudoMissing: "Écrivez votre pseudo.",
  pseudoInvalid: "3 à 20 caractères : lettres sans accent, chiffres, points, tirets.",
  pseudoTaken: "Ce pseudo est déjà pris. Essayez-en un autre.",
  passwordLabel: "Mot de passe",
  passwordHelp:
    "8 caractères au moins. En cas d’oubli, la personne qui a installé Vialo vous donne un code.",
  passwordMissing: "Écrivez votre mot de passe.",
  passwordInvalid: "Choisissez 8 à 128 caractères.",
  showPassword: "Afficher le mot de passe",
  hidePassword: "Masquer le mot de passe",
  createAccount: "Créer le compte",
  createAndReserve: "Créer le compte et réserver",
  signIn: "Se connecter",
  signInAndReserve: "Se connecter et réserver",
  haveAccount: "J’ai déjà un compte",
  newAccount: "Créer un compte",
  signRefusedTitle: "Connexion refusée",
  signRefused: "Le pseudo ou le mot de passe est faux.",
  signSilentTitle: "Le serveur ne répond pas",
  signSilent: "Vérifiez que le téléphone est sur le même Wi-Fi que lui, puis réessayez.",
  signFailedTitle: "La demande n’a pas abouti",
  signFailed: "Réessayez dans un instant.",
  signedTitle: (pseudo: string) => `Vous êtes connecté, ${pseudo}`,
  forgotPassword: "Mot de passe oublié",
  resetTitle: "Choisissez un nouveau mot de passe",
  resetBody:
    "Demandez un code à la personne qui a installé Vialo sur l’ordinateur. Il sert une fois, pendant 15 minutes.",
  resetBodyExpired: "Le code vient de la personne qui a installé Vialo sur l’ordinateur.",
  codeLabel: "Code à six chiffres",
  codeMissing: "Écrivez les six chiffres du code.",
  codeRefused: "Le pseudo ou le code est faux. Après cinq codes faux, demandez-en un nouveau.",
  codeExpired: "Ce code a expiré. Demandez-en un nouveau.",
  newPasswordLabel: "Nouveau mot de passe",
  changeAndSignIn: "Changer et se connecter",
  changeAndReserve: "Changer et réserver",
  pseudoSigns: "Votre pseudo sur les rues que vous filmez.",
  myStreets: "Vos rues sur la carte",
  streetsLoading: "Recherche de vos rues…",
  streetsOffline: "La liste revient avec le serveur.",
  streetsEmpty: "Aucune de vos rues n’est encore sur la carte.",
  signOut: "Se déconnecter",

  deleteAccount: "Supprimer mon compte",
  deleteTitle: (pseudo: string) => `Supprimer le compte ${pseudo} ?`,
  deleteBody: "C’est définitif. Voici ce que cela change.",
  /** `count` : les rues signées, ou 0 quand le serveur ne l'a pas dit. */
  deleteKeepsStreets: (count: number) =>
    count === 1
      ? "Votre rue reste sur la carte, sans votre pseudo."
      : count > 1
        ? `Vos ${count} rues restent sur la carte, sans votre pseudo.`
        : "Vos rues filmées restent sur la carte, sans votre pseudo.",
  deleteKeepsVideos: "Les vidéos déjà reçues restent sur le serveur.",
  /** `names` : les rues réservées que ce téléphone connaît. */
  deleteFreesStreets: (names: string[]) => {
    if (names.length === 0) return "Les rues que vous avez réservées redeviennent libres.";
    if (names.length > 1) return `Vos ${names.length} rues réservées redeviennent libres.`;
    const street = theStreet(names[0]);
    return `${street[0].toUpperCase()}${street.slice(1)}, que vous avez réservée, redevient libre.`;
  },
  deleteErasesVideos: "Vos vidéos pas encore envoyées sont effacées du téléphone.",
  deletePasswordLabel: "Votre mot de passe",
  deleteBadPassword: "Ce mot de passe est faux.",
  deleteKeep: "Garder mon compte",
  deleteConfirm: "Supprimer définitivement",
  deleteSilent:
    "Rien n’est effacé du téléphone. Vérifiez qu’il est sur le même Wi-Fi que le serveur, puis réessayez.",
  deleteFailed: "Rien n’est effacé du téléphone. Réessayez dans un instant.",
  deleteSignedOutTitle: "Votre session est fermée",
  deleteSignedOut: "Rien n’est effacé du téléphone. Reconnectez-vous, puis recommencez.",

  notificationsTitle: "Notifications",
  noticeOptions: {
    ready: { name: "Ma rue est prête", body: "La scène est construite, on peut la visiter." },
    rejected: { name: "Ma vidéo est refusée", body: "Avec la raison et ce qu’il faut changer." },
    sent: { name: "L’envoi est terminé", body: "Le téléphone a libéré la place de la vidéo." },
  } as Record<NoticeKind, { name: string; body: string }>,
  noticeSummary: (on: NoticeKind[]) => {
    const names = { ready: "rues prêtes", rejected: "vidéos refusées", sent: "envois terminés" };
    return on.length ? listed(on.map((kind) => names[kind]), "et") : "Coupées";
  },
  noticeWifiTitle: "Sur le Wi-Fi du serveur",
  noticeWifi:
    "Vialo ne passe pas par Internet : les nouvelles arrivent quand le téléphone retrouve le serveur.",
  noticeBlockedTitle: "Android ne les autorise pas encore",
  noticeBlocked: "« Mes missions » donne les mêmes nouvelles.",
  noticeAllow: "Autoriser les notifications",
  offerTitle: "On vous prévient quand la rue est prête ?",
  offerBody:
    "Le calcul prend plusieurs heures. Une notification à la fin, une autre si la vidéo est refusée, rien de plus.",
  offerAccept: "Me prévenir",
  offerDecline: "Non merci",
  notices: {
    channel: "Nouvelles des rues",
    ready: { title: (name: string) => streetIs(name, "prêt"), body: "Touchez pour la visiter." },
    rejected: { title: (name: string) => `${name} à refilmer`, freed: "La rue est redevenue libre." },
    sent: {
      title: (name: string) => streetIs(name, "envoyé"),
      body: "Le téléphone a libéré la place de la vidéo.",
    },
  },

  settingsTitle: "Réglages",
  settingsSummary: "Serveur, notifications, langue, apparence",
  settingsApp: "L’application",
  settingsHelp: "Aide",
  language: "Langue",
  appearance: "Apparence",
  goodHabits: "Bien filmer",
  seeIntro: "Revoir la présentation",
  aboutVialo: "À propos de Vialo",
  likePhone: "Comme le téléphone",
  languageNote: "Les noms de rues restent tels quels.",
  themeNames: { light: "Clair", dark: "Sombre" } as Record<Theme, string>,
  themeHints: {
    phone: "Clair le jour, sombre le soir si Android le fait",
    light: "Le plus lisible en plein soleil",
    dark: "Pour la maison et le soir",
  },
  themeNote: "La caméra et la visite restent sombres dans tous les cas.",
  aboutTitle: "À propos",
  version: (number: string) => `Version ${number}`,
  privateTitle: "Vos rues restent chez vous",
  privateBody:
    "Les visages et les plaques ne sont pas floutés : les scènes ne s’ouvrent que sur le Wi-Fi du serveur.",
  builtOn: "Vialo s’appuie sur",
  creditRoles: {
    "LingBot-Map": "positions de la caméra",
    "Depth Pro 2": "distances",
    gsplat: "scène 3D",
    Spark: "affichage de la scène",
    "three.js": "3D sur le web",
    OpenStreetMap: "rues et carte",
    Barlow: "caractères",
    "MapLibre GL JS": "dessin de la carte",
    OpenFreeMap: "fond de carte",
    OpenMapTiles: "schéma des tuiles",
    "qrcode-generator": "code QR",
    Expo: "application",
    "React Native": "écrans natifs",
    React: "écrans natifs",
    "react-native-webview": "page de la carte",
    "expo-location": "position GPS",
    "expo-notifications": "notifications du téléphone",
    "expo-background-task": "réveil en arrière-plan",
    "expo-task-manager": "tâche de ce réveil",
    "tus-android-client": "envoi avec reprise",
    "tus-java-client": "envoi avec reprise",
    CameraX: "caméra",
    FastAPI: "serveur",
    tuspyserver: "réception des envois",
    Uvicorn: "serveur web",
    Pydantic: "vérification des données",
    SQLAlchemy: "base de données",
    Alembic: "migrations de la base",
    Pillow: "photo d’une rue",
    "argon2-cffi": "mots de passe",
    Boto3: "fichiers du calcul",
    "runpod-python": "calcul loué",
  } as Record<CreditName, string>,
  researchOnly: "recherche seulement",
  freeService: "service libre",
  seeCode: "Voir le code sur GitHub",
};

export type Texts = typeof fr;

const en: Texts = {
  tabs: { map: "Map", missions: "My missions", account: "Account" },
  toFilm: (count) => `${count} to film`,
  back: "Back",
  close: "Close",

  intro: {
    skip: "Skip",
    next: "Continue",
    start: "Get started",
    page: (number) => `Page ${number} of 3`,
    pages: [
      {
        title: "Your neighbourhood in 3D, street by street",
        body: "Orange lines are waiting to be filmed. Pick one, it is reserved for you.",
      },
      {
        title: "Film it on foot, there and back",
        body: "Six minutes are enough, even offline. The video leaves when you are back on your Wi-Fi.",
      },
      {
        title: "Visit it from the map",
        body: "The street turns green. You walk through it step by step, as if you were there.",
      },
    ],
  },

  beforeTitle: "Before filming",
  gesturesTitle: "Four habits for a sharp street",
  gestures: [
    { title: "Phone upright", body: "At eye level, held with both hands." },
    { title: "An easy pace", body: "Walk without running and without long stops." },
    { title: "One side, then the other", body: "The way back is filmed on the other pavement." },
    { title: "Let people pass", body: "Faces are not blurred. And keep an eye on the traffic." },
  ],
  understood: "Got it",
  accessTitle: "Two permissions to film",
  accessBody: "Android is going to ask you two questions. Here is what they are for.",
  accessCamera: {
    name: "The camera",
    body: "To film the street. Nothing is filmed outside a shoot.",
    need: "Required",
  },
  accessPlace: {
    name: "Your location",
    body: "To count the metres while you walk, and to note where the video starts.",
    need: "Optional",
  },
  accessNext: "Continue",
  freeRoom: "free",
  neededRoom: "needed",
  missingTitle: (mo) => `The phone is ${mo} MB short`,
  missingBody:
    "The video waits on the phone until you are back on the Wi-Fi. Free some room before leaving: the street stays reserved for you.",
  manageStorage: "Manage storage",
  checkAgain: "Check again",
  batteryTitle: (percent) => `Battery at ${percent}%`,
  batteryBody: (count) =>
    `This street needs about ${count} ${count > 1 ? "minutes" : "minute"} of camera. If the phone switches off, you will have to film it again.`,
  filmLater: "Film later",
  filmAnyway: "Film anyway",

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
  online: "Server found, sending is automatic",
  offline: "Offline: you can still film",
  checking: "Looking for the server…",
  toWalk: (metres, walk) => `${metres} m, there and back, about ${minutes(walk)}`,
  toReturn: "Way there filmed, the way back remains, on the other side of the street.",
  take: {
    out: {
      film: "Film the way there",
      refilm: "Film the way there again",
      startTitle: "Stand at point A",
      walkTitle: "Walk to point B",
      finishTitle: "Finish the way there",
      stop: "Finish the way there",
      side: "Way there",
      tooShortBody: "You need at least 20 seconds of walking. Film the way there again, your street stays reserved.",
      limitBody: "This is the most for the way there. Everything is kept on the phone.",
    },
    back: {
      film: "Film the way back",
      refilm: "Film the way back again",
      startTitle: "Stand at point B",
      walkTitle: "Walk back to point A",
      finishTitle: "Finish the way back",
      stop: "Finish the way back",
      side: "Way back",
      tooShortBody: "You need at least 20 seconds of walking. Film the way back again, the way there is kept.",
      limitBody: "This is the most for the way back. Everything is kept on the phone.",
    },
  },
  row: {
    waiting: () => "Waiting for the Wi-Fi",
    sending: (sent, total) => `Sending, ${sent} of ${total} MB`,
    paused: (sent) => `Sending stopped at ${sent} MB`,
    computing: () => "The scene is being built",
    done: () => "On the map",
    rejected: () => "Video refused, film again",
    interrupted: () => "Computation interrupted, your video is kept on the server",
    lost: () => "Reservation lost, video kept on the phone",
  },
  trackTitle: {
    waiting: () => "The video is waiting for the Wi-Fi",
    sending: () => "The video is going to the server",
    paused: (sent) => `Sending paused at ${sent} MB`,
    computing: () => "The scene is being built",
    done: () => "The street is on the map",
    rejected: () => "Video refused, film the street again",
    interrupted: () => "Computation interrupted",
    lost: () => "The reservation is no longer recognised",
  },
  trackBody: {
    waiting: () =>
      "It will leave on its own when the phone finds the server again. Do not uninstall the app until then.",
    sending: () => "You can use your phone, sending goes on.",
    paused: () => "The connection dropped. Nothing is lost: sending will resume here, not from zero.",
    computing: (_, total) =>
      `The server has everything and the phone has freed ${total} MB. Allow several hours, the street will turn green on the map.`,
    done: () => "It has turned green. Tap it on the map to visit it.",
    rejected: () => "The street is free for everyone again.",
    interrupted: () =>
      "Your video is kept on the server. There is nothing to film again: the computation will resume when it is restarted on the computer.",
    lost: () =>
      "The server no longer recognises your reservation of this street. The video stays on the phone until you give up the street.",
  },
  refusals: {
    no_motion: "The camera turned almost without moving forward.",
    not_enough_frames: "The video is too short.",
    video_too_long: "The video is too long.",
    unreadable_video: "The video file is damaged.",
    no_video: "The file received has no picture.",
    unsupported_format: "This video format is not supported.",
    inconsistent_geometry: "The pictures do not fit together.",
    low_quality: "The result was too blurry to be visited.",
  },
  unknownRefusal: "The server could not make a scene of it.",
  tipsTitle: "To make it work",
  tips: [
    "Walk from one end to the other, at a normal pace.",
    "Keep the phone upright, at eye level.",
    "Turn around only when Vialo asks you to.",
  ],
  sizeUnit: "MB",
  outOf: (total) => `of ${total}`,
  offlineShort: "Offline",
  cutShort: "Connection lost",
  steps: {
    reserved: "Reserved",
    filmed: "Filmed",
    sending: "Sending to the server",
    sent: "Sent to the server",
    building: "Building the scene",
    built: "Scene built",
    stopped: "Building interrupted",
  },
  stepStates: { done: "done", current: "in progress", todo: "to come", paused: "paused" },
  searchServer: "Look for the server",
  retryNow: "Try again now",
  seeMap: "See the map",
  reserveAgain: "Reserve again",
  reserveTaken: "Someone else has reserved this street in the meantime.",
  reserveFailed: "The street could not be reserved. Check that the server answers.",
  backToMissions: "Back to My missions",
  abandon: "Give up the street",
  abandonOffline: "To give up a street, first come back to the server’s Wi-Fi.",
  abandonFailed: (name) => `The server has not freed ${name}. The street is still yours, and so is the video.`,
  confirmTitle: (name) => `Give up ${name}?`,
  confirmVideo: (duration, isBoth) =>
    `${isBoth ? `The videos of the way there and back, ${duration},` : `The video of the way there, ${duration},`} will be deleted from the phone. The street will be free for everyone again.`,
  confirmNoVideo: "The street will be free for everyone again.",
  keep: "Keep the street",
  confirmErase: "Delete and give up",
  emptyTitle: "No street reserved",
  emptyBody: "Pick an orange line on the map: the street is kept for you while you film it.",
  openMap: "Open the map",

  cameraStartBody: "Face the street, phone upright.",
  noDistance: "Without your location, Vialo does not count the metres.",
  turnTitle: "Turn around on the spot",
  turnBody: "One full turn, slowly, without moving forward.",
  turnOf: "of 360°",
  turnSkip: "Skip the turn",
  turnContinue: "Continue",
  cameraSaving: "Saving the video…",
  tooShortTitle: "The video is too short",
  uncutTitle: "The video could not be saved",
  uncutBody: "Free some room on the phone, then try again. The video is still there.",
  uncutMission: "The video is filmed, but not saved yet.",
  resumeTake: "Finish saving the video",
  dropTitle: "Erase this video?",
  dropBody: "It will be erased from the phone and you will have to film it again. The street stays yours.",
  dropConfirm: "Erase and film again",
  leaveTitle: "Leave without the video?",
  leaveBody:
    "The phone cannot note it down, probably for lack of room. If you leave, it is erased and you will have to film again.",
  leaveStay: "Stay",
  leaveConfirm: "Erase and leave",
  recording: (duration) => `Recording, ${duration}`,
  deniedTitle: "Vialo cannot use the camera",
  deniedBody: "Allow it in the phone settings, under Permissions. Your street stays reserved.",
  openSettings: "Open settings",
  brokenTitle: "The camera does not open",
  brokenBody: "Close the other apps that use it. Your street stays reserved.",
  failedTitle: "The video was not kept",
  failedBody: "Check that the phone has room left, then start again. Your street stays reserved.",
  restart: "Start again",
  nearLimit: "2 minutes left",
  limitTitle: "30 minutes filmed, the camera stops",
  keepAndReturn: "Keep and film the way back",
  keepTake: "Keep the video",
  crossTitle: "Cross over, then film the way back",
  crossBody: (duration) =>
    `The way there is kept on the phone: ${duration}. Walk back to point A on the other side of the street.`,
  crossPause: "Take a break",
  crossNote: "Nothing is sent before the way back is done. The street stays yours.",
  savedTitle: (name) => `${name}, filmed on both sides`,
  savedBody: (duration, mo) =>
    `The video is on the phone: ${duration}, ${mo} MB. It will leave on its own when the server answers. Do not uninstall the app until then.`,
  savedReason: {
    stopped: null,
    limit: "Recording stopped at the 30 minute limit.",
    interrupted: "Recording stopped when you left the screen.",
    storage: "The phone is full: the video ends there.",
  },
  seeMissions: "See My missions",

  accountTitle: "Account",
  accountOut:
    "A username signs the streets you film. You need one to reserve; visiting stays open to everyone.",

  aStreet: (name) => name ?? "this street",
  signupTitle: "A username to sign your streets",
  signupBody: (street) =>
    `${street ? `You need one to reserve ${street}.` : "It signs the streets you film."} Visiting stays open to everyone.`,
  signinTitle: "Good to see you again",
  signinBody: (street) => (street ? `Sign in to reserve ${street}.` : "Sign in to reserve and sign your streets."),
  pseudoLabel: "Username",
  pseudoHelp: "It will be visible on the map.",
  pseudoMissing: "Type your username.",
  pseudoInvalid: "3 to 20 characters: letters without accents, digits, dots, dashes.",
  pseudoTaken: "This username is already taken. Try another one.",
  passwordLabel: "Password",
  passwordHelp:
    "At least 8 characters. If you forget it, the person who installed Vialo gives you a code.",
  passwordMissing: "Type your password.",
  passwordInvalid: "Choose 8 to 128 characters.",
  showPassword: "Show the password",
  hidePassword: "Hide the password",
  createAccount: "Create the account",
  createAndReserve: "Create the account and reserve",
  signIn: "Sign in",
  signInAndReserve: "Sign in and reserve",
  haveAccount: "I already have an account",
  newAccount: "Create an account",
  signRefusedTitle: "Sign-in refused",
  signRefused: "The username or the password is wrong.",
  signSilentTitle: "The server does not answer",
  signSilent: "Check that the phone is on the same Wi-Fi as the server, then try again.",
  signFailedTitle: "The request did not go through",
  signFailed: "Try again in a moment.",
  signedTitle: (pseudo) => `You are signed in, ${pseudo}`,
  forgotPassword: "Forgot password",
  resetTitle: "Choose a new password",
  resetBody:
    "Ask for a code from the person who installed Vialo on the computer. It works once, for 15 minutes.",
  resetBodyExpired: "The code comes from the person who installed Vialo on the computer.",
  codeLabel: "Six-digit code",
  codeMissing: "Type the six digits of the code.",
  codeRefused: "The username or the code is wrong. After five wrong codes, ask for a new one.",
  codeExpired: "This code has expired. Ask for a new one.",
  newPasswordLabel: "New password",
  changeAndSignIn: "Change and sign in",
  changeAndReserve: "Change and reserve",
  pseudoSigns: "Your username on the streets you film.",
  myStreets: "Your streets on the map",
  streetsLoading: "Looking for your streets…",
  streetsOffline: "The list comes back with the server.",
  streetsEmpty: "None of your streets is on the map yet.",
  signOut: "Sign out",

  deleteAccount: "Delete my account",
  deleteTitle: (pseudo) => `Delete the account ${pseudo}?`,
  deleteBody: "This is final. Here is what it changes.",
  deleteKeepsStreets: (count) =>
    count === 1
      ? "Your street stays on the map, without your username."
      : count > 1
        ? `Your ${count} streets stay on the map, without your username.`
        : "The streets you filmed stay on the map, without your username.",
  deleteKeepsVideos: "The videos already received stay on the server.",
  deleteFreesStreets: (names) =>
    names.length === 0
      ? "The streets you reserved become free."
      : names.length > 1
        ? `Your ${names.length} reserved streets become free.`
        : `${names[0]}, which you reserved, becomes free.`,
  deleteErasesVideos: "Your videos not sent yet are deleted from the phone.",
  deletePasswordLabel: "Your password",
  deleteBadPassword: "This password is wrong.",
  deleteKeep: "Keep my account",
  deleteConfirm: "Delete for good",
  deleteSilent:
    "Nothing is deleted from the phone. Check that it is on the same Wi-Fi as the server, then try again.",
  deleteFailed: "Nothing is deleted from the phone. Try again in a moment.",
  deleteSignedOutTitle: "Your session is closed",
  deleteSignedOut: "Nothing is deleted from the phone. Sign in again, then start over.",

  notificationsTitle: "Notifications",
  noticeOptions: {
    ready: { name: "My street is ready", body: "The scene is built, it can be visited." },
    rejected: { name: "My video is refused", body: "With the reason and what to change." },
    sent: { name: "Sending is done", body: "The phone has freed the room the video took." },
  },
  noticeSummary: (on) => {
    const names = { ready: "ready streets", rejected: "refused videos", sent: "finished uploads" };
    return on.length ? listed(on.map((kind) => names[kind]), "and") : "Off";
  },
  noticeWifiTitle: "On the server’s Wi-Fi",
  noticeWifi: "Vialo does not use the Internet: the news arrives when the phone finds the server again.",
  noticeBlockedTitle: "Android does not allow them yet",
  noticeBlocked: "“My missions” gives the same news.",
  noticeAllow: "Allow notifications",
  offerTitle: "Shall we tell you when the street is ready?",
  offerBody:
    "The computation takes several hours. One notification at the end, another if the video is refused, nothing more.",
  offerAccept: "Tell me",
  offerDecline: "No thanks",
  notices: {
    channel: "Street news",
    ready: { title: (name) => `${name} is ready`, body: "Tap to visit it." },
    rejected: { title: (name) => `Film ${name} again`, freed: "The street is free again." },
    sent: { title: (name) => `${name} has been sent`, body: "The phone has freed the room the video took." },
  },

  settingsTitle: "Settings",
  settingsSummary: "Server, notifications, language, appearance",
  settingsApp: "The app",
  settingsHelp: "Help",
  language: "Language",
  appearance: "Appearance",
  goodHabits: "Filming well",
  seeIntro: "Watch the introduction again",
  aboutVialo: "About Vialo",
  likePhone: "Same as the phone",
  languageNote: "Street names stay as they are.",
  themeNames: { light: "Light", dark: "Dark" },
  themeHints: {
    phone: "Light by day, dark at night if Android does",
    light: "Easiest to read in full sun",
    dark: "For indoors and evenings",
  },
  themeNote: "The camera and the visit are always dark.",
  aboutTitle: "About",
  version: (number) => `Version ${number}`,
  privateTitle: "Your streets stay at home",
  privateBody: "Faces and number plates are not blurred: the scenes only open on the server’s Wi-Fi.",
  builtOn: "Vialo is built on",
  creditRoles: {
    "LingBot-Map": "camera positions",
    "Depth Pro 2": "distances",
    gsplat: "3D scene",
    Spark: "scene display",
    "three.js": "3D on the web",
    OpenStreetMap: "streets and map",
    Barlow: "typeface",
    "MapLibre GL JS": "map drawing",
    OpenFreeMap: "map background",
    OpenMapTiles: "tile schema",
    "qrcode-generator": "QR code",
    Expo: "app",
    "React Native": "native screens",
    React: "native screens",
    "react-native-webview": "map page",
    "expo-location": "GPS position",
    "expo-notifications": "phone notifications",
    "expo-background-task": "background wake-up",
    "expo-task-manager": "the wake-up’s task",
    "tus-android-client": "resumable upload",
    "tus-java-client": "resumable upload",
    CameraX: "camera",
    FastAPI: "server",
    tuspyserver: "receives uploads",
    Uvicorn: "web server",
    Pydantic: "data checks",
    SQLAlchemy: "database",
    Alembic: "database migrations",
    Pillow: "street photo",
    "argon2-cffi": "passwords",
    Boto3: "computation files",
    "runpod-python": "rented computation",
  },
  researchOnly: "research only",
  freeService: "free service",
  seeCode: "See the code on GitHub",
};

export const TEXTS: Record<Lang, Texts> = { fr, en };
