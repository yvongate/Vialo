"""Étape 4 : entraînement des Gaussian splats."""

import json
import math
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from torch import Tensor

from .depth import FILE as DEPTH_FILE
from .depth import DepthGuide

NAME = "splats"
VERSION = 5
SH_C0 = 0.28209479177387814
CHECK_EVERY = 1_000  # itérations entre deux contrôles de la qualité
MAX_DROP_DB = 3.0  # au-delà, la scène s'effondre : on garde la meilleure version

# (params, vue monde-vers-caméra 4x4, K, largeur, hauteur, degré SH) -> image HxWx3, infos
# infos["visible"] : chaque splat est-il à l'écran ? infos["alpha"] : opacité HxW.
# infos["depth"] : profondeur cumulée HxW ; la vraie distance vaut depth / alpha, en mètres.
Rasterizer = Callable[[dict[str, Tensor], Tensor, Tensor, int, int, int], tuple[Tensor, dict]]


@dataclass(frozen=True)
class SplatSettings:
    iterations: int = 10_000
    max_splats: int = 1_000_000
    sh_degree: int = 1
    holdout_every: int = 8
    pose_start: int = 500
    align_steps: int = 60
    # Guidage par les distances, dix fois plus faible à la fin. 0 le coupe. Pièce d'essai aux murs
    # unis : 1 réduit d'un tiers les points flottants, 3 n'apporte guère plus et adoucit l'image.
    depth_weight: float = 1.0
    seed: int = 0


@dataclass(frozen=True)
class Progress:
    """Entraînement en cours, sauvegardé de temps en temps dans un dossier durable.

    Les moments d'Adam ne sont pas gardés : le fichier est trois fois plus léger.
    """

    file: Path
    key: str  # clé de l'étape : la sauvegarde d'une autre vidéo ou d'autres réglages est ignorée
    every: int = 5_000

    def save(self, step: int, tensors: dict[str, Tensor]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        partial = self.file.with_suffix(".tmp")
        content = {name: value.detach().cpu() for name, value in tensors.items()}
        torch.save({"key": self.key, "step": step, "tensors": content}, partial)
        partial.replace(self.file)
        print(f"Entraînement sauvegardé à l'itération {step}.", flush=True)

    def load(self, device: str) -> tuple[int, dict[str, Tensor]] | None:
        if not self.file.is_file():
            return None
        try:
            saved = torch.load(self.file, map_location=device, weights_only=True)
        except Exception as error:  # noqa: BLE001 - fichier abîmé : mieux vaut recommencer
            print(f"Sauvegarde illisible, l'entraînement repart du début : {error}", flush=True)
            return None
        if saved["key"] != self.key:
            return None
        print(f"Reprise de l'entraînement à l'itération {saved['step']}.", flush=True)
        return saved["step"], saved["tensors"]


def gpu_rasterizer(params, viewmat, k, width, height, sh_degree):
    from ._render_engine import rasterization

    image, alpha, info = rasterization(
        means=params["means"],
        quats=params["quats"],
        scales=torch.exp(params["scales"]),
        opacities=torch.sigmoid(params["opacities"]),
        colors=torch.cat([params["sh0"], params["shN"]], dim=1),
        viewmats=viewmat[None],
        Ks=k[None],
        width=width,
        height=height,
        sh_degree=sh_degree,
        packed=False,
        render_mode="RGB+D",
    )
    maps = {"depth": image[0, ..., 3], "alpha": alpha[0, ..., 0]}
    return image[0, ..., :3], {**info, **maps, "visible": (info["radii"][0] > 0).all(-1)}


def ssim(a: Tensor, b: Tensor) -> Tensor:
    """SSIM moyen de deux images HxWx3 entre 0 et 1, fenêtre gaussienne de 11 pixels."""
    axis = torch.arange(11, device=a.device, dtype=a.dtype) - 5
    g = torch.exp(-(axis**2) / (2 * 1.5**2))
    g = g / g.sum()

    def blur(x: Tensor) -> Tensor:
        x = F.conv2d(x, g.view(1, 1, 11, 1).expand(3, 1, 11, 1), groups=3)
        return F.conv2d(x, g.view(1, 1, 1, 11).expand(3, 1, 1, 11), groups=3)

    x, y = a.permute(2, 0, 1)[None], b.permute(2, 0, 1)[None]
    mx, my = blur(x), blur(y)
    vx, vy, cov = blur(x * x) - mx**2, blur(y * y) - my**2, blur(x * y) - mx * my
    c1, c2 = 0.01**2, 0.03**2
    score = ((2 * mx * my + c1) * (2 * cov + c2)) / ((mx**2 + my**2 + c1) * (vx + vy + c2))
    return score.mean()


def psnr(a: Tensor, b: Tensor) -> float:
    return float(-10 * torch.log10(F.mse_loss(a.clamp(0, 1), b).clamp_min(1e-10)))


def rotation_from_vector(v: Tensor) -> Tensor:
    """Formule de Rodrigues, dérivable en zéro."""
    zero = torch.zeros_like(v[0])
    skew = torch.stack(
        [
            torch.stack([zero, -v[2], v[1]]),
            torch.stack([v[2], zero, -v[0]]),
            torch.stack([-v[1], v[0], zero]),
        ]
    )
    return torch.linalg.matrix_exp(skew)


def adjusted_view(w2c: Tensor, delta: Tensor) -> Tensor:
    """Petite correction de pose, exprimée dans le repère de la caméra."""
    rotation = rotation_from_vector(delta[:3])
    top = torch.cat([rotation @ w2c[:3, :3], (rotation @ w2c[:3, 3] + delta[3:])[:, None]], dim=1)
    return torch.cat([top, w2c[3:]], dim=0)


def expose(image: Tensor, exposure: Tensor) -> Tensor:
    """Gain et décalage par couleur : le téléphone change d'exposition en marchant."""
    return image * torch.exp(exposure[0]) + exposure[1]


def initial_params(points: Tensor, colors: Tensor, sh_degree: int) -> dict[str, Tensor]:
    count = len(points)
    # Taille de départ : distance typique entre voisins, estimée par densité de voxels.
    spacing = _neighbour_distance(points).clamp(1e-3, 0.2)
    rest = (sh_degree + 1) ** 2 - 1
    quats = torch.zeros(count, 4, device=points.device)
    quats[:, 0] = 1
    return {
        "means": points.clone(),
        "scales": torch.log(spacing * 0.5)[:, None].repeat(1, 3),
        "quats": quats,
        "opacities": torch.full((count,), math.log(0.5 / 0.5), device=points.device),
        "sh0": ((colors - 0.5) / SH_C0)[:, None, :],
        "shN": torch.zeros(count, rest, 3, device=points.device),
    }


def _neighbour_distance(points: Tensor, voxel: float = 0.1) -> Tensor:
    cells = torch.floor(points / voxel).long()
    _, inverse, counts = torch.unique(cells, dim=0, return_inverse=True, return_counts=True)
    # n points sur une surface qui traverse un voxel de côté v : écart d'environ v / racine(n).
    return voxel / torch.sqrt(counts[inverse].float())


def filmed(image: Tensor, item: dict) -> Tensor:
    """Une image redressée sans ses bords, que le capteur n'a pas filmés (voir `readout`)."""
    height, width = image.shape[:2]
    left, top, right, bottom = item.get("filmed", (0, 0, width, height))
    return image[top:bottom, left:right]


def load_images(frames: Path, index: list[dict]) -> Tensor:
    images = []
    for item in index:
        data = np.frombuffer((frames / item["file"]).read_bytes(), np.uint8)
        images.append(cv2.cvtColor(cv2.imdecode(data, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB))
    return torch.from_numpy(np.stack(images))


def train(
    frames: Path,
    poses: Path,
    out: Path,
    settings: SplatSettings,
    rasterize: Rasterizer = gpu_rasterizer,
    device: str = "cuda",
    use_mcmc: bool = True,
    progress: Progress | None = None,
) -> dict:
    start, saved = (progress and progress.load(device)) or (0, None)
    torch.manual_seed(settings.seed + start)
    index = json.loads((frames / "frames.json").read_text(encoding="utf-8"))
    images = load_images(frames, index)
    scene = np.load(poses / "scene.npz")
    count, height, width = images.shape[:3]
    w2c = torch.from_numpy(np.linalg.inv(scene["c2w"])).float().to(device)
    k = torch.from_numpy(scene["k"]).float().to(device)

    guide = DepthGuide.load(poses / DEPTH_FILE, k, (width, height))

    # Jamais une image ajoutée dans un virage : la mesure porte sur les mêmes instants sans elles.
    main = [i for i, item in enumerate(index) if not item.get("extra")]
    held = main[settings.holdout_every // 2 :: settings.holdout_every]
    training = [i for i in range(count) if i not in held]

    if saved is None:
        points = torch.from_numpy(scene["points"]).to(device)
        colors = torch.from_numpy(scene["colors"]).float().to(device) / 255
        if len(points) > settings.max_splats:
            choice = torch.randperm(len(points), device=device)[: settings.max_splats]
            points, colors = points[choice], colors[choice]
        saved = {
            **initial_params(points, colors, settings.sh_degree),
            "pose_deltas": torch.zeros(count, 6, device=device),
            "exposures": torch.zeros(count, 2, 3, device=device),
        }
    pose_deltas = torch.nn.Parameter(saved.pop("pose_deltas"))
    exposures = torch.nn.Parameter(saved.pop("exposures"))
    params = torch.nn.ParameterDict(
        {key: torch.nn.Parameter(value) for key, value in saved.items()}
    )

    centers = torch.from_numpy(scene["c2w"][:, :3, 3])
    extent = float((centers - centers.mean(0)).norm(dim=1).max()) * 1.1
    extent = min(max(extent, 1.0), 5.0)
    rates = {
        "means": 1.6e-4 * extent,
        "scales": 5e-3,
        "quats": 1e-3,
        "opacities": 5e-2,
        "sh0": 2.5e-3,
        "shN": 2.5e-3 / 20,
    }
    optimizers = {
        key: torch.optim.Adam([{"params": params[key], "lr": lr, "name": key}], eps=1e-15)
        for key, lr in rates.items()
    }
    camera_optimizer = torch.optim.Adam(
        [{"params": [pose_deltas], "lr": 1e-4}, {"params": [exposures], "lr": 1e-3}]
    )

    strategy = state = None
    if use_mcmc:
        from ._render_engine import SplatStrategy

        strategy = SplatStrategy(
            cap_max=settings.max_splats,
            refine_stop_iter=int(settings.iterations * 0.8),
            # Le bruit de position par défaut est prévu pour une scène de rayon 1. Il croît comme le
            # carré de l'échelle : en mètres, il disperserait les splats presque transparents.
            noise_lr=5e5 / extent**2,
        )
        strategy.check_sanity(params, optimizers)
        state = strategy.initialize_state()

    watched = training[:: max(1, len(training) // 10)]

    def quality() -> float:
        scores = []
        with torch.no_grad():
            for i in watched:
                view = adjusted_view(w2c[i], pose_deltas[i])
                image, _ = rasterize(params, view, k, width, height, settings.sh_degree)
                truth = filmed(images[i], index[i]).to(device).float() / 255
                scores.append(psnr(expose(filmed(image, index[i]), exposures[i]), truth))
        return float(np.mean(scores))

    best_score, best_step, best = -math.inf, 0, {}
    collapsed = False
    order: list[int] = []
    for step in range(start, settings.iterations):
        if progress and step > start and step % progress.every == 0:
            progress.save(step, {**params, "pose_deltas": pose_deltas, "exposures": exposures})
        decay = 0.01 ** (step / settings.iterations)
        optimizers["means"].param_groups[0]["lr"] = rates["means"] * decay
        camera_optimizer.param_groups[0]["lr"] = (
            1e-4 * decay if step >= settings.pose_start else 0.0
        )
        if not order:
            order = [training[i] for i in torch.randperm(len(training)).tolist()]
        i = order.pop()
        target = filmed(images[i], index[i]).to(device).float() / 255
        degree = min(settings.sh_degree, step // 1000)
        view = adjusted_view(w2c[i], pose_deltas[i])
        image, info = rasterize(params, view, k, width, height, degree)
        image = expose(filmed(image, index[i]), exposures[i])
        loss = 0.8 * F.l1_loss(image, target) + 0.2 * (1 - ssim(image, target))
        if settings.depth_weight:
            fade = 0.1 ** (step / settings.iterations)
            loss = loss + settings.depth_weight * fade * guide.loss(i, info["depth"], info["alpha"])
        # Pénalités sur les seuls splats à l'écran : Adam effacerait vite ceux qu'on ne voit pas.
        visible = info["visible"]
        loss = loss + 0.01 * (torch.sigmoid(params["opacities"]) * visible).mean()
        loss = loss + 0.01 * (torch.exp(params["scales"]).mean(1) * visible).mean() / extent
        # Garde l'ensemble centré : une dérive commune déplacerait toute la scène.
        loss = loss + 0.01 * exposures.mean(0).square().sum() + 0.1 * pose_deltas[i].square().sum()
        if not torch.isfinite(loss):
            raise RuntimeError(f"Entraînement instable à l'itération {step}.")
        loss.backward()
        for optimizer in (*optimizers.values(), camera_optimizer):
            optimizer.step()
            optimizer.zero_grad(set_to_none=True)
        if strategy:
            lr = optimizers["means"].param_groups[0]["lr"]
            strategy.step_post_backward(params, optimizers, state, step, info, lr=lr)
        if step % 500 == 0:
            print(
                f"entraînement {step}/{settings.iterations} perte {loss.item():.4f} "
                f"splats {len(params['means'])}",
                flush=True,
            )
        done = step + 1
        if done % CHECK_EVERY == 0 or done == settings.iterations:
            score = quality()
            print(f"qualité à l'itération {done} : {score:.1f} dB", flush=True)
            if score > best_score:
                best_score, best_step = score, done
                best = {key: value.detach().cpu().clone() for key, value in params.items()}
                best_cameras = pose_deltas.detach().clone(), exposures.detach().clone()
            elif score < best_score - MAX_DROP_DB:
                collapsed = True
                print(f"La qualité s'effondre : retour à l'itération {best_step}.", flush=True)
                break

    frozen = {key: value.to(device) for key, value in best.items()}
    pose_deltas, exposures = best_cameras
    final_w2c = torch.stack([adjusted_view(w2c[i], pose_deltas[i]) for i in range(count)]).detach()
    # Un splat qu'aucune image n'a montré est du hasard : le visiteur ne doit pas le voir.
    seen = torch.zeros(len(frozen["means"]), dtype=torch.bool, device=device)
    with torch.no_grad():
        for i in training:
            _, info = rasterize(frozen, final_w2c[i], k, width, height, settings.sh_degree)
            seen |= info["visible"]
    frozen = {key: value[seen] for key, value in frozen.items()}
    metrics = evaluate(
        frozen, images, index, held, final_w2c, k, settings, rasterize, guide, out / "previews"
    )
    metrics["psnr_train"] = round(best_score, 2)
    metrics["best_iteration"] = best_step
    metrics["collapsed"] = collapsed
    metrics["splats"] = len(frozen["means"])
    metrics["visible_splats"] = int((frozen["opacities"] > math.log(0.005 / 0.995)).sum())
    metrics["pose_shift_cm"] = round(float(pose_deltas[training, 3:].norm(dim=1).mean()) * 100, 2)

    torch.save(
        {
            "params": {key: value.cpu() for key, value in frozen.items()},
            "w2c": final_w2c.cpu(),
            "k": k.cpu(),
            "size": (width, height),
            "training": training,
            "sh_degree": settings.sh_degree,
        },
        out / "splats.pt",
    )
    return metrics


def evaluate(
    params, images, index, held, w2c, k, settings, rasterize, guide: DepthGuide, previews: Path
) -> dict:
    """Mesure le rendu sur des images jamais vues.

    `raw` : pose brute du modèle. `aligned` : pose et exposition recalées sur l'image, scène figée,
    pour mesurer la scène plutôt que l'erreur de pose.
    """
    previews.mkdir()
    degree = settings.sh_degree
    height, width = images.shape[1:3]
    raw, aligned, similarity, gaps = [], [], [], []
    shown = set(np.linspace(0, len(held) - 1, 8).astype(int).tolist())  # réparties sur le trajet
    for n, i in enumerate(held):
        truth = filmed(images[i], index[i]).to(k.device).float() / 255
        with torch.no_grad():
            image = rasterize(params, w2c[i], k, width, height, degree)[0]
            raw.append(psnr(filmed(image, index[i]), truth))
        delta = torch.zeros(6, device=k.device, requires_grad=True)
        exposure = torch.zeros(2, 3, device=k.device, requires_grad=True)
        optimizer = torch.optim.Adam(
            [{"params": [delta], "lr": 1e-3}, {"params": [exposure], "lr": 1e-2}]
        )
        for _ in range(settings.align_steps):
            view = adjusted_view(w2c[i], delta)
            image = rasterize(params, view, k, width, height, degree)[0]
            image = expose(filmed(image, index[i]), exposure)
            optimizer.zero_grad()
            F.l1_loss(image, truth).backward()
            optimizer.step()
        with torch.no_grad():
            view = adjusted_view(w2c[i], delta)
            image, info = rasterize(params, view, k, width, height, degree)
            gaps.append(guide.gap(i, info["depth"], info["alpha"]))
            image = expose(filmed(image, index[i]), exposure)
            aligned.append(psnr(image, truth))
            similarity.append(float(ssim(image.clamp(0, 1), truth)))
            if n in shown:
                # Troisième vue : 25 cm à droite et 15 degrés à gauche, comme un visiteur.
                shift = torch.tensor([0, 0.26, 0, -0.25, 0, 0], device=k.device)
                aside = rasterize(params, adjusted_view(view, shift), k, width, height, degree)[0]
                aside = expose(filmed(aside, index[i]), exposure)
                row = torch.cat([truth, image, aside], dim=1).clamp(0, 1)
                pixels = (row * 255).byte().cpu().numpy()
                data = cv2.imencode(".jpg", cv2.cvtColor(pixels, cv2.COLOR_RGB2BGR))[1]
                (previews / f"{i:05d}.jpg").write_bytes(data.tobytes())
    return {
        "holdout_images": len(held),
        "psnr_holdout_raw": round(float(np.mean(raw)), 2),
        "psnr_holdout_aligned": round(float(np.mean(aligned)), 2),
        "ssim_holdout_aligned": round(float(np.mean(similarity)), 3),
        "depth_gap_percent": round(float(np.median(gaps)) * 100, 1),
    }
