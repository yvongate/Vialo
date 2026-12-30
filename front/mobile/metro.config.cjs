// Les polices sont celles des pages web, dans front/fonts : Metro doit pouvoir les lire.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, "../fonts")];
// Vu de ce dossier, rien n'est installé au-dessus : on indique où sont les paquets.
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];

module.exports = config;
