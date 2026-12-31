/** Faux serveur (docs/contract.yaml), fausse mémoire du téléphone et fausse caméra. */
import type {
  CameraPort,
  CameraResult,
  RecordOptions,
  SplitterPort,
  VideoFiles,
} from "../src/logic/filming.ts";
import type { StateStorage, Store } from "../src/logic/store.ts";

export const RUE_A = "11111111-1111-4111-8111-111111111111";
export const RUE_B = "22222222-2222-4222-8222-222222222222";
export const SERVER = "http://192.168.1.20:8000";
/** Une session que le faux serveur connaît déjà. */
export const SESSION = { server: SERVER, pseudo: "kofi.b", token: "session-de-kofi.b" };

/** Le téléphone d'une personne connectée. */
export function signIn(store: Store): Store {
  store.setServer(SERVER);
  store.setSession(SESSION);
  return store;
}

export function fakeServer() {
  const missions = new Map(
    [
      [RUE_A, "Rue des Manguiers"],
      [RUE_B, "Rue des Pêcheurs"],
    ].map(([id, name]) => [
      id,
      { name, token: null as string | null, by: null as string | null, key: null as string | null },
    ]),
  );
  /** Ce que rend `GET /api/reservations/{id}`. */
  const essays = new Map<
    string,
    {
      state: "reserved" | "computing" | "done" | "rejected";
      rejection: { code: string; message: string } | null;
      captures: { direction: string; position: number; task_state: string | null }[];
    }
  >();
  /** Par pseudo en minuscules, comme le serveur. */
  const accounts = new Map([["kofi.b", { pseudo: SESSION.pseudo, password: "mot-de-passe" }]]);
  const server = {
    essays,
    missions,
    /** Les jetons des sessions ouvertes. */
    sessions: new Set([SESSION.token]),
    /** Le code de secours en cours, par pseudo en minuscules. */
    resetCodes: new Map<string, { code: string; isExpired: boolean }>(),
    /** Ce que rend `GET /api/missions`. */
    listed: [] as unknown[],
    online: true,
    /** L'adresse à laquelle il répond : la box peut en donner une autre. */
    address: SERVER,
    calls: [] as string[],
    isFree: (id: string) => missions.get(id)!.token === null,
    /** Une autre personne réserve la rue. */
    take: (id: string) => void (missions.get(id)!.token = "jeton-d-une-autre"),
    async fetch(url: string, init: RequestInit = {}): Promise<Response> {
      const method = init.method ?? "GET";
      const path = url.replace(server.address, "");
      server.calls.push(`${method} ${path}`);
      if (!server.online || !url.startsWith(server.address)) throw new TypeError("Network request failed");
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
      const refuse = (status: number, code: string) => json(status, { code, message: code });
      if (path === "/api/missions") return json(200, server.listed);
      const [, , resource, id, reservation] = path.split("/");
      const headers = (init.headers ?? {}) as Record<string, string>;
      const bearer = headers.Authorization?.replace(/^Bearer /, "") ?? "";
      if (resource === "accounts" && id === "me" && reservation === "deletion") {
        const known = [...accounts.values()].find((a) => bearer.endsWith(a.pseudo));
        if (!server.sessions.has(bearer) || !known) return refuse(401, "session_required");
        if (JSON.parse(init.body as string).password !== known.password) return refuse(403, "bad_password");
        accounts.delete(known.pseudo.toLowerCase());
        for (const token of server.sessions) {
          if (token.endsWith(known.pseudo)) server.sessions.delete(token);
        }
        for (const [missionId, mission] of missions) {
          if (mission.by !== known.pseudo) continue;
          mission.token = mission.by = null;
          essays.delete(`essai-${missionId}`);
        }
        return new Response(null, { status: 204 });
      }
      if (resource === "accounts" && id === "password-reset") {
        const { pseudo, code, password } = JSON.parse(init.body as string);
        const name = pseudo.trim().toLowerCase();
        const known = accounts.get(name);
        const reset = server.resetCodes.get(name);
        if (password.length < 8) return refuse(422, "invalid_password");
        if (!known || reset?.code !== code) return refuse(401, "bad_reset_code");
        if (reset!.isExpired) return refuse(410, "reset_code_expired");
        server.resetCodes.delete(name);
        known.password = password;
        for (const token of server.sessions) {
          if (token.endsWith(known.pseudo)) server.sessions.delete(token);
        }
        const token = `session-neuve-de-${known.pseudo}`;
        server.sessions.add(token);
        return json(201, { token, pseudo: known.pseudo });
      }
      if (resource === "accounts" || (resource === "sessions" && method === "POST")) {
        const { pseudo, password } = JSON.parse(init.body as string);
        const known = accounts.get(pseudo.toLowerCase());
        if (resource === "accounts") {
          if (known) return refuse(409, "pseudo_taken");
          accounts.set(pseudo.toLowerCase(), { pseudo, password });
          return new Response(null, { status: 201 });
        }
        if (known?.password !== password) return refuse(401, "bad_credentials");
        const token = `session-${server.sessions.size}-de-${known.pseudo}`;
        server.sessions.add(token);
        return json(201, { token, pseudo: known.pseudo });
      }
      if (resource === "sessions") {
        server.sessions.delete(bearer);
        return new Response(null, { status: 204 });
      }
      if (resource === "reservations") {
        const essay = essays.get(id);
        return essay ? json(200, { mission_id: id.slice("essai-".length), ...essay }) : refuse(404, "not_found");
      }
      const mission = missions.get(id);
      if (!mission) return refuse(404, "not_found");
      if (!reservation) {
        const line = { type: "LineString", coordinates: [[-3.95, 5.294], [-3.949, 5.295]] };
        const state = mission.token ? "reserved" : "free";
        return json(200, { id, name: mission.name, length_m: 180, line, state, captures: [] });
      }
      if (method === "POST") {
        if (!server.sessions.has(bearer)) return refuse(401, "session_required");
        const by = [...accounts.values()].find((a) => bearer.endsWith(a.pseudo))?.pseudo ?? null;
        const key = headers["X-Reservation-Key"] ?? null;
        // La même demande rejouée : la même réservation.
        if (mission.token && key && mission.key === key && mission.by === by) {
          return json(201, { reservation_id: `essai-${id}`, reservation_token: mission.token });
        }
        if (mission.token) return refuse(409, "mission_not_free");
        mission.token = `jeton-${id.slice(0, 4)}`;
        mission.by = by;
        mission.key = key;
        essays.set(`essai-${id}`, { state: "reserved", rejection: null, captures: [] });
        return json(201, { reservation_id: `essai-${id}`, reservation_token: mission.token });
      }
      if (!mission.token) return refuse(409, "mission_not_reserved");
      const token = headers["X-Reservation-Token"];
      if (token !== mission.token) return refuse(403, "bad_reservation");
      mission.token = mission.by = null;
      essays.delete(`essai-${id}`);
      return new Response(null, { status: 204 });
    },
  };
  return server;
}

export function fakeStorage(): StateStorage & { content: string | null; broken: boolean } {
  const storage = {
    content: null as string | null,
    broken: false,
    read: () => (storage.content === null ? [] : [storage.content]),
    write(content: string) {
      if (storage.broken) throw new Error("disque plein");
      storage.content = content;
    },
  };
  return storage;
}

export function fakeFiles() {
  const present = new Set<string>();
  const files = {
    present,
    videoUri: (mission: string, name: string) => `file:///videos/${mission}/${name}`,
    delete: (mission: string, name: string) => void present.delete(`${mission}/${name}`),
    deleteMission(mission: string) {
      for (const path of present) if (path.startsWith(`${mission}/`)) present.delete(path);
    },
  } satisfies VideoFiles & { present: Set<string>; deleteMission(mission: string): void };
  return files;
}

/** Une découpe sans vidéo : des images clés toutes les secondes, comme CameraX. */
export function fakeSplitter(files: ReturnType<typeof fakeFiles>) {
  const splitter = {
    durationMs: 0,
    broken: false,
    cuts: [] as number[],
    async keyframes(_uri: string) {
      return Array.from({ length: Math.ceil(splitter.durationMs / 1000) }, (_, i) => i * 1000);
    },
    async split(_uri: string, cutsMs: number[], outputUris: string[]) {
      for (const uri of outputUris) files.present.add(uri.replace("file:///videos/", ""));
      if (splitter.broken) throw new Error("disque plein");
      splitter.cuts = cutsMs;
      return outputUris.map(() => 1_000_000);
    },
  } satisfies SplitterPort & Record<string, unknown>;
  return splitter;
}

/** Une caméra qui ne s'arrête que si on le lui demande : la pire pour la limite de durée. */
export function fakeCamera(files: ReturnType<typeof fakeFiles>) {
  let startedAt = 0;
  const camera = {
    options: null as RecordOptions | null,
    onFinished: (_result: CameraResult): unknown => {},
    async record(options: RecordOptions) {
      camera.options = options;
      startedAt = Date.now();
      files.present.add(options.videoUri.replace("file:///videos/", ""));
      if (options.gyroUri) files.present.add(options.gyroUri.replace("file:///videos/", ""));
    },
    async stop() {
      const durationMs = Date.now() - startedAt;
      await camera.onFinished({
        durationMs,
        sizeBytes: durationMs * 2_000,
        reason: "stopped",
        gyroscope: camera.options!.gyroUri !== null,
      });
    },
  } satisfies CameraPort & Record<string, unknown>;
  return camera;
}
