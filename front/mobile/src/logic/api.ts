/** Les appels de l'application à l'API (docs/contract.yaml). */
import type { Line } from "./types.ts";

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

export interface Api {
  ping(): Promise<void>;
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
