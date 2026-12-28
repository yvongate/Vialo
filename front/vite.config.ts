import { defineConfig } from "vite";

// Les scènes locales ne sont servies que sur ce PC : elles ne sont pas floutées et ne doivent
// jamais se retrouver dans le site construit par `npm run build`.
export default defineConfig(({ command }) => ({
  publicDir: command === "serve" ? "../data/scenes" : false,
}));
