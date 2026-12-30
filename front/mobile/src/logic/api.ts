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

export interface Api {
  ping(): Promise<void>;
  reservation(reservationId: string): Promise<Essay>;
  mission(id: string): Promise<MissionInfo>;
  reserve(id: string): Promise<{ reservationId: string; token: string }>;
  abandon(id: string, token: string): Promise<void>;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function createApi(server: string, fetcher: Fetch, timeoutMs = TIMEOUT_MS): Api {
  async function call(path: string, init: RequestInit = {}): Promise<unknown> {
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
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  const path = (id: string) => `/api/missions/${encodeURIComponent(id)}`;
  /** Un autre service à cette adresse répond aussi 200 : la forme de la réponse compte. */
  const unexpected = () => new ApiError(200, "bad_response");

  return {
    async ping() {
      if (!Array.isArray(await call("/api/missions"))) throw unexpected();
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
      } | null;
      if (
        typeof body?.name !== "string" ||
        typeof body.length_m !== "number" ||
        !Array.isArray(body.line?.coordinates)
      ) {
        throw unexpected();
      }
      return { name: body.name, lengthM: body.length_m, line: body.line.coordinates as Line };
    },
    async reserve(id) {
      const body = (await call(`${path(id)}/reservation`, { method: "POST" })) as {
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
