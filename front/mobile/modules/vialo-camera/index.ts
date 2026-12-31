/** Le module de tournage (CameraX). La logique du tournage est dans `src/logic/filming.ts`. */
import { requireNativeModule, requireNativeView } from "expo";
import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

import type {
  CameraPort,
  CameraResult,
  Capabilities,
  Metering,
  SplitterPort,
} from "../../src/logic/filming.ts";
import type { Resources } from "../../src/logic/preparation.ts";

export type CameraHandle = CameraPort;

export interface CameraViewProps extends ViewProps {
  ref?: Ref<CameraHandle>;
  /** La caméra est ouverte : `record` peut être appelé. */
  onCameraReady: () => void;
  /** La pose choisie par la caméra, deux fois par seconde hors enregistrement. */
  onMetering: (event: NativeSyntheticEvent<Metering>) => void;
  /** L'orientation du téléphone pendant le tournage, d'après le gyroscope, cinq fois par seconde. */
  onTurn: (event: NativeSyntheticEvent<{ yawDegrees: number }>) => void;
  onRecordingFinished: (event: NativeSyntheticEvent<CameraResult>) => void;
  onCameraError: (event: NativeSyntheticEvent<{ message: string }>) => void;
}

/** L'aperçu de la caméra arrière ; `record` et `stop` passent par sa référence. */
export const CameraView = requireNativeView<CameraViewProps>("VialoCamera");

type CameraModule = SplitterPort & {
  getCapabilities(): Promise<Capabilities>;
  getResources(): Promise<Resources>;
  openStorageSettings(): Promise<void>;
};

const native = () => requireNativeModule<CameraModule>("VialoCamera");

export async function getCapabilities(): Promise<Capabilities> {
  return native().getCapabilities();
}

/** La place libre et la batterie. */
export async function getResources(): Promise<Resources> {
  return native().getResources();
}

/** La page du stockage, dans les réglages du téléphone. */
export async function openStorageSettings(): Promise<void> {
  return native().openStorageSettings();
}

/** La découpe d'une longue vidéo, sans réencodage. */
export const splitter: SplitterPort = {
  keyframes: async (videoUri) => native().keyframes(videoUri),
  split: async (videoUri, cutsMs, outputUris) => native().split(videoUri, cutsMs, outputUris),
};
