/** Les jetons de DESIGN.md pour l'application. Les couleurs sont celles de
 * `front/styles/tokens.css` : un test vérifie qu'elles ne s'en écartent pas. */

const light = {
  accent: "#ff7a1f",
  accentText: "#13231c",
  accentLine: "#e65c00",
  accentSoft: "#ffe8d6",
  bg: "#ffffff",
  surface: "#edf1ee",
  surfaceFloat: "#ffffff",
  text: "#13231c",
  textDim: "#48584f",
  textFaint: "#5c6b63",
  border: "#d3dcd6",
  borderField: "#8b9891",
  danger: "#b3261e",
  dangerSoft: "#fbe7e4",
  success: "#0b7a4b",
  successFill: "#0b7a4b",
  successSoft: "#dcf0e5",
  successText: "#075c38",
  reserved: "#87938c",
  record: "#ff4b3e",
  focus: "#1b66d1",
  scrim: "rgba(19, 35, 28, 0.6)",
  mapGround: "#e9eeea",
  mapBuilding: "#dae2dd",
  mapRoad: "#fbfcfb",
  mapGreen: "#cfe3d3",
  /** L'action principale : encre sur fond clair, blanc sur fond sombre. */
  primary: "#13231c",
  primaryText: "#ffffff",
};

export type Colors = typeof light;

const dark: Colors = {
  ...light,
  accentLine: "#ff7a1f",
  accentSoft: "#3a2616",
  bg: "#0f1c16",
  surface: "#1d2e26",
  surfaceFloat: "#283d33",
  text: "#ffffff",
  textDim: "#b9c7bf",
  textFaint: "#a3b3aa",
  border: "#33473d",
  borderField: "#7f9087",
  danger: "#ff9b90",
  dangerSoft: "#44201c",
  success: "#4fd897",
  successSoft: "#143a29",
  successText: "#8fe8bc",
  scrim: "rgba(0, 0, 0, 0.6)",
  mapGround: "#13231c",
  mapBuilding: "#1d2e26",
  mapRoad: "#2a3d34",
  mapGreen: "#173529",
  primary: "#ffffff",
  primaryText: "#13231c",
};

/** La caméra : sombre dans les deux thèmes. */
const immersive: Colors = {
  ...light,
  bg: "#0f1c16",
  surface: "#1d2e26",
  text: "#ffffff",
  textDim: "#b9c7bf",
  textFaint: "#b9c7bf",
  border: "#4a5c53",
  success: "#4fd897",
  accentLine: "#ff7a1f",
  primary: "#ffffff",
  primaryText: "#13231c",
};

export const palettes = { light, dark, immersive };

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32 } as const;
export const radius = { plate: 9, control: 14, card: 18, sheet: 24, camera: 28 } as const;
export const size = { touch: 48, button: 56, icon: 24, record: 80 } as const;

export const fonts = {
  regular: "Barlow-Regular",
  medium: "Barlow-Medium",
  semibold: "Barlow-SemiBold",
  display: "BarlowSemiCondensed-Bold",
};

export const type = {
  screen: { fontFamily: fonts.display, fontSize: 36, lineHeight: 41, letterSpacing: -0.36 },
  title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32 },
  subtitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 25 },
  figure: { fontFamily: fonts.display, fontSize: 26, lineHeight: 29 },
  action: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 20 },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23 },
  detail: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21 },
  tab: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 18 },
};
