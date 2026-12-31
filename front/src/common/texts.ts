/** Tous les textes des pages, en français et en anglais. Les noms de rues ne sont pas traduits. */
import type { Side } from "../visite/crossing.ts";
import type { Lang } from "./preferences.ts";

const KINDS: Record<string, string> = { Rue: "la rue", Avenue: "l’avenue", Boulevard: "le boulevard" };

/** « Rue des Manguiers » devient « la rue des Manguiers » au milieu d'une phrase. */
function theStreet(name: string): string {
  const [first, ...rest] = name.split(" ");
  return first in KINDS ? [KINDS[first], ...rest].join(" ") : name;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const SIDES_FR = { ahead: "tout droit", right: "à droite", left: "à gauche", behind: "derrière vous" };
const SIDES_EN = { ahead: "straight ahead", right: "on the right", left: "on the left", behind: "behind you" };

const fr = {
  pageTitle: "Vialo : la carte du quartier",
  district: "Cité Pangolin",
  mapLabel: "Carte des rues du quartier",
  streetsList: "Rues du quartier",
  loading: "Chargement des rues…",
  stale: "Serveur injoignable : la carte n’est peut-être plus à jour.",
  unreachableTitle: "La carte a besoin du serveur",
  unreachableBody: (host: string) =>
    `La page ne trouve pas ${host}. C’est normal hors du Wi-Fi du serveur : la carte revient avec lui.`,
  emptyTitle: "Aucune rue sur la carte",
  emptyBody: "Le serveur n’a pas encore chargé les rues du quartier.",
  retry: "Réessayer",
  done: (count: number, total: number) =>
    `${count > 1 ? "rues faites" : "rue faite"} sur ${total}`,
  status: {
    free: "À filmer",
    mine: "Réservée par vous",
    taken: "Réservée",
    computing: "En calcul",
    done: "Faite",
  },
  takenBySomeoneElse: "Réservée par quelqu’un d’autre",
  refusedMark: "dernière vidéo refusée",
  walk: (minutes: number) =>
    `Aller puis retour, environ ${minutes} ${minutes > 1 ? "minutes" : "minute"}`,
  close: "Fermer la fiche",
  freeInApp: "Une fois réservée, la rue vous attend : personne d’autre ne peut la prendre.",
  freeInBrowser: "Pour la filmer, ouvrez cette carte dans l’application Vialo.",
  mineText: "Vous pouvez partir sans Wi-Fi. Dans la rue, ouvrez Mes missions pour filmer.",
  takenText: "Quelqu’un est parti la filmer.",
  computingText:
    "La vidéo est arrivée. Le serveur construit la scène, comptez plusieurs heures. La rue passera au vert toute seule.",
  interruptedText: "Calcul interrompu, vidéo gardée sur le serveur : rien à refilmer.",
  reserve: "Réserver cette rue",
  reserving: "Réservation…",
  openMissions: "Ouvrir Mes missions",
  abandon: "Abandonner la rue",
  abandoning: "Abandon…",
  backToMap: "Revenir à la carte",
  confirmTitle: (name: string) => `Abandonner ${theStreet(name)} ?`,
  confirmBody:
    "Ce que vous avez déjà filmé sera effacé du téléphone. La rue redeviendra libre pour tout le monde.",
  keep: "Garder la rue",
  confirmAbandon: "Effacer et abandonner",
  refusedTitle: "La dernière vidéo a été refusée",
  refusals: {
    no_motion:
      "La caméra a pivoté presque sans avancer. Marchez d’un bout à l’autre, sans vous arrêter longtemps.",
    not_enough_frames: "La vidéo est trop courte.",
    video_too_long: "La vidéo est trop longue.",
    unreadable_video: "Le fichier vidéo est abîmé.",
    unsupported_format: "Le fichier n’est ni un MP4 ni un MOV.",
    inconsistent_geometry: "Les images ne se raccordent pas entre elles.",
    low_quality: "Le résultat était trop flou pour être visité.",
  } as Record<string, string>,
  visit: "Visiter la rue",
  share: "Partager",
  shareTitle: (name: string) => `Faites visiter ${theStreet(name)}`,
  shareText: "La personne à côté de vous scanne ce code, sur le même Wi-Fi que vous.",
  qrLabel: (name: string) => `Code QR de la visite : ${name}`,
  shareNoticeTitle: "Pas visible depuis Internet",
  shareNoticeBody:
    "Le lien ne s’ouvre que sur le Wi-Fi du serveur\u00a0: les visages et les plaques ne sont pas floutés.",
  copyLink: "Copier le lien",
  copied: "Lien copié.",
  copyFailed: "La copie n’a pas marché. Le lien est sélectionné\u00a0: copiez-le à la main.",
  closeShare: "Fermer le partage",
  scene3d: "Scène en 3D",
  loadingScene: "Chargement de la scène",
  cancel: "Annuler",
  privateScene: "Scène privée",
  filmedBy: "filmée par",
  by: (author: string) => `par ${author}`,
  fullscreen: "Plein écran",
  move: "Déplacement",
  position: "Position sur le trajet",
  forward: "Avancer",
  forwardTo: (end: "A" | "B") => `Avancer vers ${end}`,
  turnAround: "Demi-tour",
  turning: "Chargement de l’autre sens…",
  turnFailed: "L’autre sens ne se charge pas. Réessayez.",
  backward: "Reculer",
  streetEnd: "Bout de rue",
  lookAroundTitle: "Ici, regardez tout autour",
  lookAroundBody: "Glissez le doigt. Un tour complet a été filmé à cet endroit.",
  resumeWalk: "Reprendre la marche",
  crossing: (name: string, side: Side) => `${name}, ${SIDES_FR[side]}`,
  loadingPiece: "Chargement de la suite…",
  pieceFailed: "La suite de la rue ne se charge pas. Réessayez.",
  failureTitle: "Cette rue ne s’ouvre pas",
  failures: {
    missing: (name: string | null) =>
      `Le serveur ne trouve plus la scène de ${name ? theStreet(name) : "cette rue"}. Les autres rues vertes restent visitables.`,
    unreachable: (_name: string | null) =>
      "Le serveur ne répond pas. Vérifiez que vous êtes sur le même Wi-Fi que lui, puis réessayez.",
    version: (_name: string | null) => "Cette scène demande une version plus récente de Vialo.",
    display: (_name: string | null) =>
      "La scène n’a pas pu s’afficher sur cet appareil. Fermez d’autres applications, puis réessayez.",
  },
  tooLateTitle: "Trop tard pour celle-ci",
  tooLateBody: "La rue vient d’être prise : quelqu’un l’a réservée pendant que vous regardiez la fiche.",
  failedTitle: "La demande n’a pas abouti",
  failedBody: (name: string) => `${capital(theStreet(name))} n’a pas changé. Réessayez dans un instant.`,
  nearest: (name: string, metres: number) =>
    `Tout près, ${theStreet(name)} est libre : ${metres} m.`,
  see: (name: string) => `Voir ${theStreet(name)}`,
  photo: (name: string) => `Photo de ${theStreet(name)}`,
};

export type Texts = typeof fr;

const en: Texts = {
  pageTitle: "Vialo: the neighbourhood map",
  district: "Cité Pangolin",
  mapLabel: "Map of the neighbourhood streets",
  streetsList: "Neighbourhood streets",
  loading: "Loading streets…",
  stale: "Server unreachable: the map may be out of date.",
  unreachableTitle: "The map needs the server",
  unreachableBody: (host) =>
    `The page cannot find ${host}. This is expected away from the server’s Wi-Fi: the map comes back with it.`,
  emptyTitle: "No street on the map",
  emptyBody: "The server has not loaded the neighbourhood streets yet.",
  retry: "Try again",
  done: (count, total) => `${count === 1 ? "street" : "streets"} done out of ${total}`,
  status: {
    free: "To film",
    mine: "Reserved by you",
    taken: "Reserved",
    computing: "Processing",
    done: "Done",
  },
  takenBySomeoneElse: "Reserved by someone else",
  refusedMark: "last video refused",
  walk: (minutes) => `There and back, about ${minutes} ${minutes > 1 ? "minutes" : "minute"}`,
  close: "Close the card",
  freeInApp: "Once reserved, the street waits for you: nobody else can take it.",
  freeInBrowser: "To film it, open this map in the Vialo app.",
  mineText: "You can leave without Wi-Fi. In the street, open My missions to film.",
  takenText: "Someone has gone to film it.",
  computingText:
    "The video has arrived. The server is building the scene, which takes several hours. The street will turn green on its own.",
  interruptedText: "Processing stopped, the video is kept on the server: nothing to film again.",
  reserve: "Reserve this street",
  reserving: "Reserving…",
  openMissions: "Open My missions",
  abandon: "Give up the street",
  abandoning: "Giving up…",
  backToMap: "Back to the map",
  confirmTitle: (name) => `Give up ${name}?`,
  confirmBody:
    "What you have filmed will be deleted from the phone. The street will be free for everyone again.",
  keep: "Keep the street",
  confirmAbandon: "Delete and give up",
  refusedTitle: "The last video was refused",
  refusals: {
    no_motion:
      "The camera turned with hardly any movement forward. Walk from one end to the other, without long stops.",
    not_enough_frames: "The video is too short.",
    video_too_long: "The video is too long.",
    unreadable_video: "The video file is damaged.",
    unsupported_format: "The file is neither MP4 nor MOV.",
    inconsistent_geometry: "The images do not fit together.",
    low_quality: "The result was too blurry to be visited.",
  },
  visit: "Visit the street",
  share: "Share",
  shareTitle: (name) => `Show someone ${name}`,
  shareText: "The person next to you scans this code, on the same Wi-Fi as you.",
  qrLabel: (name) => `QR code of the visit: ${name}`,
  shareNoticeTitle: "Not visible from the Internet",
  shareNoticeBody: "The link only opens on the server’s Wi-Fi: faces and number plates are not blurred.",
  copyLink: "Copy the link",
  copied: "Link copied.",
  copyFailed: "Copying failed. The link is selected: copy it by hand.",
  closeShare: "Close sharing",
  scene3d: "3D scene",
  loadingScene: "Loading the scene",
  cancel: "Cancel",
  privateScene: "Private scene",
  filmedBy: "filmed by",
  by: (author) => `by ${author}`,
  fullscreen: "Full screen",
  move: "Movement",
  position: "Position along the way",
  forward: "Forward",
  forwardTo: (end) => `Forward to ${end}`,
  turnAround: "Turn back",
  turning: "Loading the other way…",
  turnFailed: "The other way does not load. Try again.",
  backward: "Back",
  streetEnd: "End of street",
  lookAroundTitle: "Look all around here",
  lookAroundBody: "Drag your finger. A full turn was filmed at this spot.",
  resumeWalk: "Resume walking",
  crossing: (name, side) => `${name}, ${SIDES_EN[side]}`,
  loadingPiece: "Loading what comes next…",
  pieceFailed: "The rest of the street does not load. Try again.",
  failureTitle: "This street does not open",
  failures: {
    missing: (name) =>
      `The server can no longer find the scene of ${name ?? "this street"}. The other green streets can still be visited.`,
    unreachable: () => "The server does not answer. Check that you are on its Wi-Fi, then try again.",
    version: () => "This scene needs a newer version of Vialo.",
    display: () => "This device could not show the scene. Close other apps, then try again.",
  },
  tooLateTitle: "Too late for this one",
  tooLateBody: "The street has just been taken: someone reserved it while you were reading.",
  failedTitle: "The request did not go through",
  failedBody: (name) => `${name} has not changed. Try again in a moment.`,
  nearest: (name, metres) => `Nearby, ${name} is free: ${metres} m.`,
  see: (name) => `See ${name}`,
  photo: (name) => `Photo of ${name}`,
};

export const TEXTS: Record<Lang, Texts> = { fr, en };
