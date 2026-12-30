/** La langue du téléphone et la place de ses barres, sans bibliothèque de plus. */
import { requireNativeModule } from "expo";

export interface Insets {
  top: number;
  bottom: number;
}

interface System {
  getLocale(): string;
  getInsets(): Promise<Insets>;
}

const system = () => requireNativeModule<System>("VialoSystem");

/** Par exemple `fr-FR`. */
export const getLocale = () => system().getLocale();

/** En points, comme les styles de l'application. */
export const getInsets = async () => system().getInsets();
