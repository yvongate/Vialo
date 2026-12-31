/** Les appels de l'application à l'API (docs/contract.yaml). */
import type { Direction, Line } from "./types.ts";

export const TIMEOUT_MS = 6_000; // la page attend une réponse 15 s : deux appels y tiennent

/** Le serveur a répondu, et il refuse. */
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

/** Aucune réponse : hors du Wi-Fi, serveur éteint ou mauvaise adresse. */
export class Unreachable extends Error {}

export interface MissionInfo {
  name: string;
  lengthM: number;
  line: Line;
}

/** Ce que devient un essai : `GET /api/reservations/{id}`. */
export interface Essay {
  state: "reserved" | "computing" | "done" | "rejected";
  /** Code du refus. */
  rejection: string | null;
  /** Les morceaux que le serveur a reçus en entier. */
  captures: { direction: Direction; position: number; taskState: string | null }[];
}

/** Une rue filmée, sur la carte. */
export interface Street extends MissionInfo {
  id: string;
}

export interface Api {
  ping(): Promise<void>;
  createAccount(pseudo: string, password: string): Promise<void>;
  openSession(pseudo: string, password: string): Promise<{ pseudo: string; token: string }>;
  /** Change le mot de passe avec un code de secours ; le serveur ouvre une nouvelle session. */
  resetPassword(pseudo: string, code: string, password: string): Promise<{ pseudo: string; token: string }>;
  closeSession(sessionToken: string): Promise<void>;
  /** Supprime le compte de la session, contre son mot de passe. */
  deleteAccount(sessionToken: string, password: string): Promise<void>;
  /** Le nombre de rues en calcul ou faites qui portent ce pseudo. */
  countStreetsOf(pseudo: string): Promise<number>;
  /** Les rues faites qui portent ce pseudo. */
  streetsOf(pseudo: string): Promise<Street[]>;
  reservation(reservationId: string): Promise<Essay>;
  /** `state` : libre, réservée, en calcul ou faite ; `null` si le serveur ne le dit pas. */
  mission(id: string): Promise<MissionInfo & { state: string | null }>;
  /** `key` : redemander avec elle rend la même réservation (`X-Reservation-Key`). */
  reserve(id: string, sessionToken: string, key?: string): Promise<{ reservationId: string; token: string }>;
  abandon(id: string, token: string): Promise<void>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function createApi(server: string, fetcher: Fetch, timeoutMs = TIMEOUT_MS): Api {
  /** `expected` : le seul statut de réussite accepté, quand la suite efface des données. */
  async function call(path: string, init: RequestInit = {}, expected?: number): Promise<unknown> {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      let response: Response;
      let body: unknown = null;
      try {
        response = await fetcher(`${server}${path}`, { ...init, signal: abort.signal });
        if (response.status !== 204) {
          const text = await response.text();
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
        }
      } catch {
        throw new Unreachable(server);
      }
      if (!response.ok) {
        const code = (body as { code?: unknown } | null)?.code;
        throw new ApiError(response.status, typeof code === "string" ? code : `http_${response.status}`);
      }
      if (expected !== undefined && response!.status !== expected) throw unexpected();
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  const path = (id: string) => `/api/missions/${encodeURIComponent(id)}`;
  /** Un autre service à cette adresse répond aussi 200 : la forme de la réponse compte. */
  const unexpected = () => new ApiError(200, "bad_response");
  const bearer = (sessionToken: string) => ({ Authorization: `Bearer ${sessionToken}` });
  const post = (body: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  /** La session que le serveur vient d'ouvrir. */
  const opened = (answer: unknown) => {
    const body = answer as { pseudo?: unknown; token?: unknown } | null;
    if (typeof body?.pseudo !== "string" || typeof body.token !== "string") throw unexpected();
    return { pseudo: body.pseudo, token: body.token };
  };

  return {
    async ping() {
      if (!Array.isArray(await call("/api/missions"))) throw unexpected();
    },
    async createAccount(pseudo, password) {
      await call("/api/accounts", post({ pseudo, password }));
    },
    async openSession(pseudo, password) {
      return opened(await call("/api/sessions", post({ pseudo, password })));
    },
    async resetPassword(pseudo, code, password) {
      return opened(await call("/api/accounts/password-reset", post({ pseudo, code, password })));
    },
    async closeSession(sessionToken) {
      await call("/api/sessions", { method: "DELETE", headers: bearer(sessionToken) });
    },
    async deleteAccount(sessionToken, password) {
      const init = post({ password });
      const headers = { ...init.headers, ...bearer(sessionToken) };
      await call("/api/accounts/me/deletion", { ...init, headers }, 204);
    },
    async countStreetsOf(pseudo) {
      const body = await call("/api/missions");
      if (!Array.isArray(body)) throw unexpected();
      // Le serveur ne signe que les rues en calcul ou faites.
      return (body as Record<string, unknown>[]).filter((mission) => mission?.author === pseudo).length;
    },
    async streetsOf(pseudo) {
      const body = await call("/api/missions");
      if (!Array.isArray(body)) throw unexpected();
      return (body as Record<string, unknown>[])
        .filter((mission) => mission?.state === "done" && mission.author === pseudo)
        .map(({ id, name, length_m, line }) => ({
          id: id as string,
          name: name as string,
          lengthM: length_m as number,
          line: (line as { coordinates: Line }).coordinates,
        }));
    },
    async reservation(reservationId) {
      const body = (await call(`/api/reservations/${encodeURIComponent(reservationId)}`)) as {
        state?: unknown;
        rejection?: { code?: unknown } | null;
        captures?: unknown;
      } | null;
      // Une vidéo s'efface sur la foi de cette réponse : rien d'approximatif.
      const state = body?.state;
      if (
        (state !== "reserved" && state !== "computing" && state !== "done" && state !== "rejected") ||
        !Array.isArray(body?.captures)
      ) {
        throw unexpected();
      }
      const captures = (body.captures as Record<string, unknown>[]).map((capture) => {
        const { direction, position, task_state: task } = capture ?? {};
        if ((direction !== "out" && direction !== "back") || typeof position !== "number") {
          throw unexpected();
        }
        return { direction, position, taskState: typeof task === "string" ? task : null } as const;
      });
      const code = body.rejection?.code;
      return { state, rejection: typeof code === "string" ? code : null, captures };
    },
    async mission(id) {
      const body = (await call(path(id))) as {
        name?: unknown;
        length_m?: unknown;
        line?: { coordinates?: unknown };
        state?: unknown;
      } | null;
      if (
        typeof body?.name !== "string" ||
        typeof body.length_m !== "number" ||
        !Array.isArray(body.line?.coordinates)
      ) {
        throw unexpected();
      }
      const state = typeof body.state === "string" ? body.state : null;
      return { name: body.name, lengthM: body.length_m, line: body.line.coordinates as Line, state };
    },
    async reserve(id, sessionToken, key) {
      const headers = { ...bearer(sessionToken), ...(key ? { "X-Reservation-Key": key } : null) };
      const init = { method: "POST", headers };
      const body = (await call(`${path(id)}/reservation`, init)) as {
        reservation_id?: unknown;
        reservation_token?: unknown;
      } | null;
      if (typeof body?.reservation_id !== "string" || typeof body.reservation_token !== "string") {
        throw unexpected();
      }
      return { reservationId: body.reservation_id, token: body.reservation_token };
    },
    async abandon(id, token) {
      await call(`${path(id)}/reservation`, {
        method: "DELETE",
        headers: { "X-Reservation-Token": token },
      });
    },
  };
}
