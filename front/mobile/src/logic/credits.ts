/** Les projets que l'écran « À propos » crédite (E08-REQ-10). `THIRD_PARTY.md` fait foi : un test
 * vérifie que les deux listes et leurs licences concordent. */

/** `research` et `freeService` sont écrits dans la langue de l'application. */
export const CREDITS = [
  ["LingBot-Map", "Apache 2.0"],
  ["Depth Pro 2", "research"],
  ["gsplat", "Apache 2.0"],
  ["Spark", "MIT"],
  ["three.js", "MIT"],
  ["OpenStreetMap", "ODbL 1.0"],
  ["Barlow", "OFL 1.1"],
  ["MapLibre GL JS", "BSD 3-Clause"],
  ["OpenFreeMap", "freeService"],
  ["OpenMapTiles", "CC BY 4.0"],
  ["qrcode-generator", "MIT"],
  ["Expo", "MIT"],
  ["React Native", "MIT"],
  ["React", "MIT"],
  ["react-native-webview", "MIT"],
  ["expo-location", "MIT"],
  ["expo-notifications", "MIT"],
  ["expo-background-task", "MIT"],
  ["expo-task-manager", "MIT"],
  ["tus-android-client", "MIT"],
  ["tus-java-client", "MIT"],
  ["CameraX", "Apache 2.0"],
  ["FastAPI", "MIT"],
  ["tuspyserver", "MIT"],
  ["Uvicorn", "BSD 3-Clause"],
  ["Pydantic", "MIT"],
  ["SQLAlchemy", "MIT"],
  ["Alembic", "MIT"],
  ["Pillow", "MIT-CMU"],
  ["argon2-cffi", "MIT"],
  ["Boto3", "Apache 2.0"],
  ["runpod-python", "MIT"],
] as const;

export type CreditName = (typeof CREDITS)[number][0];

export const CODE_URL = "https://github.com/yvongate/Vialo";
