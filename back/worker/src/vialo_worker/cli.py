"""Commande `vialo-worker` : enchaîne les étapes et écrit toujours report.json."""

import argparse
import contextlib
import json
import shutil
import sys
import traceback
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path

from pydantic import ValidationError

from . import completion, frames, poses
from .contracts import Capture, Manifest, Rejected, Report
from .stages import file_digest, run_stage, stage_key

EXIT_CODES = {"succeeded": 0, "partial": 0, "failed": 1, "rejected": 2}
STAGES = ("frames", "deblur", "poses", "depth", "splats", "export")
# Sur le salon d'essai : 28,6 dB pour une bonne scène, 13,4 dB pour une scène effondrée.
MIN_PSNR_DB = 20.0
# Ce que chaque qualité change ; les autres réglages gardent leur valeur par défaut.
QUALITIES = {
    "standard": {"frames": {}, "splats": {}},
    "max": {
        "frames": {"long_side": 1920},
        "splats": {"iterations": 30_000, "max_splats": 2_000_000},
    },
}


class InvalidInput(Exception):
    """Mauvais appel ou machine inadaptée : la vidéo n'est pas en cause."""


def find_video(folder: Path) -> Path:
    videos = [
        p for p in folder.iterdir() if p.stem == "video" and p.suffix.lower() in (".mp4", ".mov")
    ]
    if len(videos) != 1:
        raise Rejected("video_missing", "Il faut un seul fichier video.mp4 ou video.mov.")
    return videos[0]


def require_gpu(checkpoint: Path | None) -> Path:
    try:
        import torch
    except ImportError as error:
        raise InvalidInput("PyTorch est absent. Sur ce PC, ajoutez `--until frames`.") from error
    if not torch.cuda.is_available():
        raise InvalidInput("Aucun GPU NVIDIA. Sur ce PC, ajoutez `--until frames`.")
    if checkpoint is None or not checkpoint.is_file():
        raise InvalidInput("Indiquez les poids du modèle de position avec `--checkpoint`.")
    return checkpoint


def reconstruct(
    source: Path,
    output: Path,
    work: Path,
    report: Report,
    checkpoint: Path | None,
    until: str,
    quality: str,
    save_dir: Path | None,
    depth_weight: float | None,
    depth_checkpoint: Path | None,
    deblurring: bool,
) -> None:
    capture = Capture.model_validate_json((source / "capture.json").read_text(encoding="utf-8"))
    report.capture_id = capture.capture_id
    video = find_video(source)
    if until != "frames":
        checkpoint = require_gpu(checkpoint)  # échoue avant tout calcul inutile
        if depth_checkpoint and not depth_checkpoint.is_file():
            raise InvalidInput("Les poids du modèle de distances sont introuvables.")

    key = file_digest(video)

    def step(name: str, version: int, settings: dict, body) -> Path:
        nonlocal key
        key = stage_key(name, version, settings, key)
        folder, stage = run_stage(work, name, key, body)
        report.stages.append(stage)
        return folder

    frame_settings = frames.FrameSettings(**QUALITIES[quality]["frames"])
    images = step(
        frames.NAME,
        frames.VERSION,
        asdict(frame_settings),
        lambda out: frames.extract(video, out, frame_settings),
    )
    if until == "frames":
        return

    from . import deblur, depth_model, export, pose_model, splats  # demandent PyTorch

    if deblurring:
        deblur_settings = deblur.DeblurSettings()
        filmed = images
        images = step(  # mêmes fichiers que l'étape précédente, en plus net
            deblur.NAME,
            deblur.VERSION,
            asdict(deblur_settings),
            lambda out: deblur.sharpen(video, filmed, out, deblur_settings),
        )
        if (images / deblur.PREVIEW).exists():
            shutil.copyfile(images / deblur.PREVIEW, output / deblur.PREVIEW)
    if until == "deblur":
        return

    pose_settings = poses.PoseSettings()
    height = capture.camera_height_m
    cameras = step(
        poses.NAME,
        poses.VERSION,
        {**asdict(pose_settings), "camera_height_m": height, "model": checkpoint.name},
        lambda out: poses.estimate(
            images, out, pose_settings, height, lambda files: pose_model.predict(files, checkpoint)
        ),
    )
    if (cameras / "frames.json").exists():
        images = cameras  # mêmes fichiers, mais redressés
    if until == "poses":
        return

    if depth_checkpoint:
        completion_settings = completion.CompletionSettings()
        poses_only = cameras
        cameras = step(  # mêmes fichiers que l'étape des poses, en plus complet
            completion.NAME,
            completion.VERSION,
            {**asdict(completion_settings), "model": depth_checkpoint.name},
            lambda out: completion.complete(
                images,
                poses_only,
                out,
                completion_settings,
                lambda files: depth_model.predict(files, depth_checkpoint),
            ),
        )
        # Visible tout de suite : l'entraînement qui suit est long.
        shutil.copyfile(cameras / completion.PREVIEW, output / completion.PREVIEW)
    if until == "depth":
        return

    guidance = {} if depth_weight is None else {"depth_weight": depth_weight}
    splat_settings = splats.SplatSettings(**QUALITIES[quality]["splats"], **guidance)

    def train(out: Path) -> dict:
        # Ici, `key` est déjà la clé de l'étape en cours.
        progress = splats.Progress(save_dir / "entrainement.pt", key) if save_dir else None
        return splats.train(images, cameras, out, splat_settings, progress=progress)

    trained = step(splats.NAME, splats.VERSION, asdict(splat_settings), train)
    score = report.stages[-1].metrics["psnr_holdout_aligned"]
    if score < MIN_PSNR_DB:
        raise Rejected(
            "low_quality",
            f"La scène 3D ne ressemble pas assez à la vidéo ({score} dB, minimum {MIN_PSNR_DB}).",
        )
    if until == "splats":
        return

    exported = step(
        export.NAME, export.VERSION, {}, lambda out: export.export(images, trained, out)
    )
    publish(capture, exported, trained, output)


def publish(capture: Capture, exported: Path, trained: Path, output: Path) -> None:
    """Copie le résultat. manifest.json arrive en dernier : tant qu'il est absent ou vide,
    le résultat est incomplet."""
    data = json.loads((exported / "path.json").read_text(encoding="utf-8"))
    manifest = Manifest(
        capture_id=capture.capture_id,
        scene_file="scene.spz",
        path=data["path"],
        horizontal_fov_deg=data["horizontal_fov_deg"],
        vertical_fov_deg=data["vertical_fov_deg"],
        scale_source="estimated",
        location=capture.location,
        anonymized=False,
    )
    # Vidé, pas supprimé : dans un dossier partagé en ligne, un fichier créé par un autre compte
    # ne peut pas être recréé juste après sa suppression.
    if (output / "manifest.json").exists():
        (output / "manifest.json").write_bytes(b"")
    for name in ("scene.spz", "flythrough.mp4"):
        shutil.copyfile(exported / name, output / name)
    previews = output / "previews"
    shutil.copytree(trained / "previews", previews, dirs_exist_ok=True)
    current = {preview.name for preview in (trained / "previews").iterdir()}
    for preview in previews.iterdir():
        if preview.name not in current:  # aperçu d'une reconstruction précédente
            with contextlib.suppress(OSError):
                preview.unlink()
    (output / "manifest.json").write_text(manifest.model_dump_json(indent=2), encoding="utf-8")


def run(
    source: Path,
    output: Path,
    work: Path,
    checkpoint: Path | None = None,
    until: str = "export",
    quality: str = "standard",
    save_dir: Path | None = None,
    depth_weight: float | None = None,
    depth_checkpoint: Path | None = None,
    deblurring: bool = True,
) -> Report:
    output.mkdir(parents=True, exist_ok=True)
    work.mkdir(parents=True, exist_ok=True)
    report = Report(status="failed", finished_at=datetime.now(UTC))
    try:
        reconstruct(
            source,
            output,
            work,
            report,
            checkpoint,
            until,
            quality,
            save_dir,
            depth_weight,
            depth_checkpoint,
            deblurring,
        )
        report.status = "succeeded" if until == "export" else "partial"
    except Rejected as error:
        report.status, report.code, report.message = "rejected", error.code, error.message
    except (InvalidInput, FileNotFoundError, ValidationError) as error:
        report.code, report.message = "invalid_input", str(error)
    except Exception as error:  # noqa: BLE001 - toute panne doit finir dans report.json
        traceback.print_exc()
        report.code, report.message = "internal_error", f"{type(error).__name__}: {error}"
    report.finished_at = datetime.now(UTC)
    (output / "report.json").write_text(report.model_dump_json(indent=2), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Reconstruit une scène 3D à partir d'une vidéo.")
    parser.add_argument("--input", type=Path, required=True, help="video.* et capture.json")
    parser.add_argument("--output", type=Path, required=True, help="résultat")
    parser.add_argument("--work", type=Path, required=True, help="étapes reprenables")
    parser.add_argument("--checkpoint", type=Path, help="poids du modèle de position")
    parser.add_argument("--until", choices=STAGES, default="export", help="dernière étape")
    parser.add_argument("--quality", choices=QUALITIES, default="standard")
    parser.add_argument("--save-dir", type=Path, help="dossier durable : entraînement en cours")
    parser.add_argument("--depth-weight", type=float, help="guidage par les distances, 0 : aucun")
    parser.add_argument(
        "--depth-checkpoint", type=Path, help="poids du modèle de distances (facultatif)"
    )
    parser.add_argument(
        "--no-deblur",
        action="store_true",
        help="garder le flou et les déformations des virages, pour comparer",
    )
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    report = run(
        args.input,
        args.output,
        args.work,
        args.checkpoint,
        args.until,
        args.quality,
        args.save_dir,
        args.depth_weight,
        args.depth_checkpoint,
        not args.no_deblur,
    )
    print(report.model_dump_json(indent=2))
    sys.exit(EXIT_CODES[report.status])
