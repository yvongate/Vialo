// Le serveur est sur le Wi-Fi local, en http (AD-12) : Android refuse le texte clair par défaut.
const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

module.exports = (config) =>
  withAndroidManifest(config, (manifest) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest.modResults);
    application.$["android:usesCleartextTraffic"] = "true";
    return manifest;
  });
