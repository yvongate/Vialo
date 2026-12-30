/** Messages entre une page et l'application (docs/architecture-serveur.md, « Carte vers
 * application »). Dans un navigateur, il n'y a pas d'application : la page est en lecture seule.
 */

export type PageMessage =
  | { type: "ready" }
  | { type: "reserve" | "film" | "abandon"; mission_id: string };

export type AppMessage =
  | { type: "held"; mission_ids: string[] }
  | { type: "error"; mission_id: string; code: string };

/** La fenêtre, réduite à ce qui sert ici. */
export interface Host {
  ReactNativeWebView?: { postMessage(data: string): void };
  addEventListener(type: "message", listener: (event: Event) => void): void;
  document: { addEventListener(type: "message", listener: (event: Event) => void): void };
}

export interface App {
  send(message: PageMessage): void;
}

export function parseAppMessage(data: unknown): AppMessage | null {
  let value = data;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (typeof value !== "object" || value === null) return null;
  const { type, mission_ids, mission_id, code } = value as Record<string, unknown>;
  if (type === "held" && Array.isArray(mission_ids) && mission_ids.every((id) => typeof id === "string")) {
    return { type, mission_ids };
  }
  if (type === "error" && typeof mission_id === "string" && typeof code === "string") {
    return { type, mission_id, code };
  }
  return null;
}

/** `null` hors de l'application. */
export function connectApp(host: Host, onMessage: (message: AppMessage) => void): App | null {
  const webView = host.ReactNativeWebView;
  if (!webView) return null;
  // Sur Android, la WebView envoie ses messages au document et non à la fenêtre. Un même
  // événement qui remonte jusqu'à la fenêtre n'est traité qu'une fois.
  const seen = new WeakSet<Event>();
  const receive = (event: Event) => {
    if (seen.has(event)) return;
    seen.add(event);
    const message = parseAppMessage((event as MessageEvent).data);
    if (message) onMessage(message);
  };
  host.addEventListener("message", receive);
  host.document.addEventListener("message", receive);
  return { send: (message) => webView.postMessage(JSON.stringify(message)) };
}
