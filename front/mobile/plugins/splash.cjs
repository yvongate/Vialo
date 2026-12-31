// L'écran de démarrage ne montre que l'icône, sur fond nuit (DESIGN.md), sans paquet de plus :
// Android 12 et plus prend les réglages `windowSplashScreen*`, les précédents le fond de fenêtre.
const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, withAndroidColors, withAndroidStyles, withDangerousMod } = require("expo/config-plugins");

const NIGHT = "#0F1C16";

const LAYERS = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item android:drawable="@color/splashscreen_background" />
  <item>
    <bitmap android:gravity="center" android:src="@drawable/vialo_splash_logo" />
  </item>
</layer-list>
`;

const splash = { name: "Theme.App.SplashScreen", parent: "AppTheme" };
const app = { name: "AppTheme", parent: "Theme.AppCompat.DayNight.NoActionBar" };
const ITEMS = [
  [splash, "android:windowBackground", "@drawable/vialo_splash"],
  [splash, "android:windowSplashScreenBackground", "@color/splashscreen_background"],
  [splash, "android:windowSplashScreenAnimatedIcon", "@drawable/vialo_splash_logo"],
  // Entre le démarrage et le premier écran, pas d'éclair blanc.
  [app, "android:windowBackground", "@color/splashscreen_background"],
];

const withImages = (config) =>
  withDangerousMod(config, [
    "android",
    (config) => {
      const res = path.join(config.modRequest.platformProjectRoot, "app/src/main/res");
      // 1152 px à quatre pixels par point : les 288 points d'une icône de démarrage.
      const logos = path.join(res, "drawable-xxxhdpi");
      fs.mkdirSync(logos, { recursive: true });
      fs.mkdirSync(path.join(res, "drawable"), { recursive: true });
      fs.copyFileSync(
        path.join(config.modRequest.projectRoot, "assets/splash-logo.png"),
        path.join(logos, "vialo_splash_logo.png"),
      );
      fs.writeFileSync(path.join(res, "drawable/vialo_splash.xml"), LAYERS);
      return config;
    },
  ]);

const withColor = (config) =>
  withAndroidColors(config, (config) => {
    config.modResults = AndroidConfig.Colors.assignColorValue(config.modResults, {
      name: "splashscreen_background",
      value: NIGHT,
    });
    return config;
  });

const withTheme = (config) =>
  withAndroidStyles(config, (config) => {
    for (const [parent, name, value] of ITEMS) {
      config.modResults = AndroidConfig.Styles.assignStylesValue(config.modResults, {
        add: true,
        parent,
        name,
        value,
      });
    }
    return config;
  });

module.exports = (config) => withTheme(withColor(withImages(config)));
