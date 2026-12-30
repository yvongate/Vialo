"""Lecture normalisée des vidéos de téléphone (AD-8)."""

from collections.abc import Iterator
from pathlib import Path

import av
import cv2
import numpy as np

from .contracts import Rejected

# Codes ITU-T H.273 portés par les vidéos.
TRC_PQ, TRC_HLG = 16, 18
MATRIX_BT709, MATRIX_BT601, MATRIX_BT2020 = 1, 5, 9
RANGE_FULL = 2

BT2020_TO_BT709 = np.array(
    [[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]],
    dtype=np.float32,
)
SDR_WHITE_NITS = 203.0  # blanc de référence HDR, ITU-R BT.2408


def read_frames(path: Path) -> Iterator[tuple[float, av.VideoFrame]]:
    """Donne (secondes depuis la première image, image) selon les horodatages réels."""
    try:
        with av.open(str(path)) as container:
            if not container.streams.video:
                raise Rejected("no_video", "Le fichier ne contient pas de vidéo.")
            stream = container.streams.video[0]
            stream.codec_context.thread_type = "AUTO"
            origin = None
            for frame in container.decode(stream):
                if frame.time is None:
                    continue
                origin = frame.time if origin is None else origin
                yield frame.time - origin, frame
    except av.error.InvalidDataError as error:
        raise Rejected("unreadable_video", "La vidéo est illisible ou abîmée.") from error


def is_hdr(frame: av.VideoFrame) -> bool:
    return int(frame.color_trc) in (TRC_PQ, TRC_HLG)


def _matrix(frame: av.VideoFrame) -> int:
    value = int(frame.colorspace)
    if value in (9, 10):
        return MATRIX_BT2020
    if value in (5, 6):
        return MATRIX_BT601
    if value == 1:
        return MATRIX_BT709
    return MATRIX_BT709 if min(frame.width, frame.height) >= 720 else MATRIX_BT601


def _hdr_to_sdr(rgb16: np.ndarray, trc: int) -> np.ndarray:
    """HDR (PQ ou HLG, BT.2020) vers sRGB 8 bits, blanc de référence à 1."""
    signal = rgb16.astype(np.float32) / 65535
    if trc == TRC_PQ:
        m1, m2, c1, c2, c3 = 0.1593017578125, 78.84375, 0.8359375, 18.8515625, 18.6875
        p = signal ** (1 / m2)
        nits = 10000 * (np.maximum(p - c1, 0) / (c2 - c3 * p)) ** (1 / m1)
    else:
        a, b, c = 0.17883277, 0.28466892, 0.55991073
        scene = np.where(signal <= 0.5, signal**2 / 3, (np.exp((signal - c) / a) + b) / 12)
        luma = scene @ np.array([0.2627, 0.6780, 0.0593], dtype=np.float32)
        nits = 1000 * scene * np.maximum(luma, 1e-6)[..., None] ** 0.2
    linear = np.maximum((nits / SDR_WHITE_NITS) @ BT2020_TO_BT709.T, 0)
    # Fidèle jusqu'à 0,8, puis compression douce des hautes lumières.
    knee = 0.8
    over = np.maximum(linear - knee, 0)
    linear = np.where(linear > knee, knee + (1 - knee) * over / (over + 1 - knee), linear)
    srgb = np.where(linear <= 0.0031308, 12.92 * linear, 1.055 * linear ** (1 / 2.4) - 0.055)
    return (np.clip(srgb, 0, 1) * 255 + 0.5).astype(np.uint8)


def to_upright_rgb(frame: av.VideoFrame, long_side: int) -> np.ndarray:
    """Image RGB 8 bits, dans le bon sens, réduite si elle dépasse `long_side`."""
    ratio = min(1.0, long_side / max(frame.width, frame.height))
    hdr = is_hdr(frame)
    rgb = frame.reformat(
        width=round(frame.width * ratio / 2) * 2,
        height=round(frame.height * ratio / 2) * 2,
        format="rgb48le" if hdr else "rgb24",
        src_colorspace=_matrix(frame),
        src_color_range=2 if int(frame.color_range) == RANGE_FULL else 1,
        dst_color_range=RANGE_FULL,
        interpolation="AREA",
    ).to_ndarray()
    if hdr:
        rgb = _hdr_to_sdr(rgb, int(frame.color_trc))
    # `rotation` est l'angle antihoraire à appliquer pour l'affichage.
    turns = round(frame.rotation / 90) % 4
    return np.ascontiguousarray(np.rot90(rgb, turns))


def thumbnail(frame: av.VideoFrame, long_side: int) -> np.ndarray:
    """Petite image en gris, dans le sens d'enregistrement."""
    ratio = min(1.0, long_side / max(frame.width, frame.height))
    return frame.reformat(
        width=round(frame.width * ratio / 2) * 2,
        height=round(frame.height * ratio / 2) * 2,
        format="gray",
        interpolation="AREA",
    ).to_ndarray()


def sharpness(frame: av.VideoFrame, long_side: int = 640) -> float:
    """Variance du laplacien à taille fixe, pour comparer des vidéos de définitions différentes."""
    return float(cv2.Laplacian(thumbnail(frame, long_side), cv2.CV_64F).var())


def slide(before: np.ndarray, after: np.ndarray) -> float:
    """Glissement de toute la vue entre deux petites images, en part de leur petit côté."""
    if before.shape != after.shape:
        return 0.0
    # Une fenêtre douce : sans elle, les bords de l'image comptent comme un motif immobile.
    window = cv2.createHanningWindow(before.shape[::-1], cv2.CV_32F)
    moved, _ = cv2.phaseCorrelate(before.astype(np.float32), after.astype(np.float32), window)
    return float(np.hypot(*moved)) / min(before.shape)


def write_jpeg(path: Path, rgb: np.ndarray) -> None:
    # 4:4:4 : ne pas dégrader une seconde fois les couleurs avant l'entraînement.
    quality = [cv2.IMWRITE_JPEG_QUALITY, 95]
    quality += [cv2.IMWRITE_JPEG_SAMPLING_FACTOR, cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]
    ok, data = cv2.imencode(".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), quality)
    if not ok:
        raise RuntimeError(f"Écriture impossible : {path.name}")
    path.write_bytes(data.tobytes())
