/** La barre du téléphone, sur les écrans clairs qui entourent la caméra. */
import { StatusBar } from "react-native";

import { useUi } from "../context.ts";

export function LightStatusBar() {
  const { scheme } = useUi();
  return <StatusBar barStyle={scheme === "dark" ? "light-content" : "dark-content"} />;
}
