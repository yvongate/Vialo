/** Le module de tournage (CameraX). La logique du tournage est dans `src/logic/filming.ts`. */
import { requireNativeModule, requireNativeView } from "expo";
import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

import type { CameraPort, CameraResult, Capabilities, Metering } from "../../src/logic/filming.ts";

export type CameraHandle = CameraPort;

export interface CameraViewProps extends ViewProps {
  ref?: Ref<CameraHandle>;
  /** La caméra est ouverte : `record` peut être appelé. */
  onCameraReady: () => void;
  /** La pose choisie par la caméra, deux fois par seconde hors enregistrement. */
  onMetering: (event: NativeSyntheticEvent<Metering>) => void;
  onRecordingFinished: (event: NativeSyntheticEvent<CameraResult>) => void;
  onCameraError: (event: NativeSyntheticEvent<{ message: string }>) => void;
}

/** L'aperçu de la caméra arrière ; `record` et `stop` passent par sa référence. */
export const CameraView = requireNativeView<CameraViewProps>("VialoCamera");

export async function getCapabilities(): Promise<Capabilities> {
  const module = requireNativeModule<{ getCapabilities(): Promise<Capabilities> }>("VialoCamera");
  return module.getCapabilities();
}
