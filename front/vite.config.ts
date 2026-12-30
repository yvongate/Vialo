import { defineConfig } from "vite";

// Les scènes locales ne sont servies que sur ce PC : elles ne sont pas floutées et ne doivent
// jamais se retrouver dans le site construit par `npm run build`.
export default defineConfig(({ command }) => ({
  publicDir: command === "serve" ? "../data/scenes" : false,
  // Deux pages : la carte (`/`) et la visite (`/visite/<mission_id>`, servie par l'API).
  build: { rollupOptions: { input: { carte: "index.html", visite: "visite.html" } } },
  // En développement, `/visite/<mission_id>` montre la page de visite, comme sur le serveur.
  plugins: [
    {
      name: "vialo-visite",
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          const match = /^\/visite\/[^/?]+\/?(\?.*)?$/.exec(request.url ?? "");
          if (match) request.url = `/visite.html${match[1] ?? ""}`;
          next();
        });
      },
    },
  ],
  // En développement, `vialo-api serve` répond à côté.
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
}));
