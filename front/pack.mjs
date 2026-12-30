// Range une scène et la visionneuse dans une seule page HTML, à ouvrir sur un téléphone sans Internet.
// Usage : npm run pack -- salon
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "vite";

const name = process.argv[2] ?? "salon";
const data = new URL("../data/", import.meta.url);
const scene = new URL(`scenes/${name}/`, data);
const manifest = JSON.parse(await readFile(new URL("manifest.json", scene), "utf8"));
const splats = await readFile(new URL(manifest.scene_file, scene));

// La visite seule : la carte a besoin du serveur.
const { output } = await build({
  logLevel: "warn",
  build: {
    write: false,
    chunkSizeWarningLimit: 5000,
    // Les polices voyagent dans la page : un fichier ouvert seul ne peut rien aller chercher.
    assetsInlineLimit: () => true,
    rollupOptions: { input: "visite.html" },
  },
});
const scripts = output.filter((file) => file.type === "chunk");
if (scripts.length !== 1) throw new Error("La visionneuse doit tenir dans un seul script.");
const style = output.find((file) => file.fileName.endsWith(".css")).source;

// « </script » dans le code fermerait la balise trop tôt.
const safe = (text) => text.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");
const head = `<style>${style}</style>`;
const body = [
  `<script type="application/json" id="packed-manifest">${safe(JSON.stringify(manifest))}</script>`,
  `<script type="text/plain" id="packed-scene">${splats.toString("base64")}</script>`,
  `<script type="module">${safe(scripts[0].code)}</script>`,
].join("\n");
const page = output
  .find((file) => file.fileName === "visite.html")
  .source.replace(/<script[^>]*><\/script>|<link[^>]*rel="(?:stylesheet|modulepreload)"[^>]*>/g, "")
  // Des fonctions : un « $ » du code ne doit pas être interprété.
  .replace("</head>", () => `${head}</head>`)
  .replace("</body>", () => `${body}</body>`);

const folder = new URL("telephone/", data);
await mkdir(folder, { recursive: true });
await writeFile(new URL(`vialo-${name}.html`, folder), page);
console.log(`data/telephone/vialo-${name}.html : ${(page.length / 1e6).toFixed(1)} Mo`);
