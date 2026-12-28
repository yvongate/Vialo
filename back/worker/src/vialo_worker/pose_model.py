"""Modèle de position des caméras. Seul fichier Python qui connaît ce modèle."""

import gc
from pathlib import Path

import numpy as np

GRID, PATCH, SCALE_FRAMES = 518, 14, 8


def predict(images: list[Path], checkpoint: Path) -> dict[str, np.ndarray]:
    """Poses caméra-vers-monde, intrinsèques, profondeur et confiance de chaque image."""
    import torch

    # bfloat16 si la puce le gère, float16 sinon (T4).
    modern = torch.cuda.get_device_capability()[0] >= 8
    half = torch.bfloat16 if modern else torch.float16
    # Du réglage le plus précis au plus économe. La fenêtre est le nombre d'images gardées en mémoire.
    attempts = [(half, 64), (half, 32), (half, 16), (torch.float32, 16)]
    while attempts:
        dtype, window = attempts.pop(0)
        try:
            output = _infer(images, checkpoint, dtype, window)
        except torch.cuda.OutOfMemoryError:
            output = None
            print(f"Mémoire GPU insuffisante avec {dtype} et une fenêtre de {window}.", flush=True)
        # Hors du `except` : l'erreur en cours retiendrait la mémoire du modèle.
        gc.collect()
        torch.cuda.empty_cache()
        if output is None:
            continue
        if np.isfinite(output["c2w"]).all() and np.isfinite(output["depth"]).all():
            return {
                **output,
                "precision": np.array(str(dtype).removeprefix("torch.")),
                "window": np.array(window),
            }
        print(f"Résultats non finis en {dtype}, passage en float32.", flush=True)
        attempts = [a for a in attempts if a[0] == torch.float32]
    raise RuntimeError(
        "Le modèle de position n'aboutit pas sur ce GPU : mémoire ou précision insuffisante."
    )


def _infer(images: list[Path], checkpoint: Path, dtype, window: int) -> dict[str, np.ndarray]:
    import torch

    from .quiet import quiet

    with quiet():
        from ._pose_engine import PoseNetwork, decode_poses, load_images

        model = PoseNetwork(
            img_size=GRID,
            patch_size=PATCH,
            enable_3d_rope=True,
            max_frame_num=1024,
            kv_cache_sliding_window=window,
            kv_cache_scale_frames=SCALE_FRAMES,
            kv_cache_cross_frame_special=True,
            kv_cache_include_scale_frames=True,
            use_sdpa=True,
            camera_num_iterations=4,
        )
    weights = torch.load(checkpoint, map_location="cpu", weights_only=True, mmap=True)
    if "model" in weights:
        weights = weights["model"]
    model.load_state_dict(weights)  # refuse un fichier de poids incomplet
    del weights
    model.aggregator.to(dtype=dtype)
    model.cuda().eval()

    batch = load_images([str(p) for p in images], mode="crop", image_size=GRID, patch_size=PATCH)
    mixed = torch.autocast("cuda", dtype=dtype, enabled=dtype != torch.float32)
    with torch.inference_mode(), mixed:
        result = model.inference_streaming(
            batch,
            num_scale_frames=SCALE_FRAMES,
            keyframe_interval=(len(images) + 319) // 320,
            output_device=torch.device("cpu"),
        )
    c2w, k = decode_poses(result["pose_enc"].float(), batch.shape[-2:])
    return {
        "c2w": c2w[0].double().numpy(),
        "k": k[0].double().numpy(),
        "depth": result["depth"][0, ..., 0].float().numpy(),
        "confidence": result["depth_conf"][0].float().numpy(),
    }
