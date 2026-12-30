"""Retrouve l'image nette derrière plusieurs images étalées par le mouvement.

Chaque image est la même vue nette, étalée à sa façon : ce que l'une a effacé, une autre l'a gardé.
On les superpose, puis on cherche l'image nette qui, étalée comme chacune d'elles, les redonne
toutes. Là où une voisine n'est pas d'accord (objet qui bouge, reflet), elle ne compte pas.

Rien n'est inventé : aucun réseau de neurones, seulement les images de la vidéo.
"""

from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import torch
import torch.nn.functional as F
from torch import Tensor

from .motion import Photo


@dataclass(frozen=True)
class RestorationSettings:
    # Écart toléré entre deux images étalées de la même façon, en niveaux de gris sur 255. Là où
    # l'image est contrastée, un petit décalage coûte cher : on y tolère un peu plus.
    doubt: float = 6.5
    doubt_reach: float = 1.5
    doubt_share: float = 0.2
    # Prudence face au bruit : plus elle est grande, moins l'image est accentuée.
    caution: float = 0.054
    # Un écart plus large que cette fréquence est un changement de lumière, pas du flou.
    lowest: float = 0.012
    rounds: int = 2
    tile: int = 128
    # En dessous, un contour est pris pour une ride laissée par le calcul, en niveaux sur 255.
    ripple: float = 2.0
    ripple_rounds: int = 5
    # Écart habituel entre le flou d'une image et celui qu'on lui suppose, en pixels de l'image en
    # demi-taille ; et entre la durée de pose devinée et la vraie, en proportion.
    surprise: float = 1.5
    exposure_surprise: float = 1.0
    adjustments: int = 2
    # Poids maximal des images passées dans cette durée, car le téléphone peut la changer. Une image
    # apporte 2 à 7.
    memory: float = 30.0


@dataclass(frozen=True)
class View:
    """Une image, superposée à celle qu'on corrige."""

    photo: Photo
    move: np.ndarray  # où se trouve chaque point dans `photo`, en pixels d'écart
    velocity: np.ndarray  # sa vitesse pendant la pose, en pixels par seconde


class Stack:
    """L'image à corriger, suivie de ses voisines, superposées en demi-taille."""

    def __init__(
        self, views: list[View], settings: RestorationSettings, device: str = "cuda"
    ) -> None:
        self.views, self.settings = views, settings
        height, width = views[0].photo.small.shape
        self.shift = torch.from_numpy(np.stack([view.move for view in views])).to(device)
        pace = torch.from_numpy(np.stack([view.velocity for view in views])).to(device)
        # Quelques points ont une vitesse aberrante : elle est ramenée à la plus grande des autres.
        speeds = pace.norm(dim=-1, keepdim=True)
        fastest = speeds[:, ::8, ::8].flatten(1).quantile(0.99, dim=1)
        self.pace = pace * (fastest[:, None, None, None] / speeds.clamp_min(1e-6)).clamp_max(1)
        self.pixels = _pixels(height, width, device)
        places = self.pixels + self.shift
        limit = torch.tensor([width - 2, height - 2], device=device)
        self.inside = ((places >= 1) & (places <= limit)).all(-1).float()
        limits = [min(view.photo.longest_s, 1.0) for view in views]
        self.longest = torch.tensor(limits, dtype=pace.dtype, device=device)
        self.added = np.zeros((len(views), 2))  # flou ajouté à celui qu'on suppose, en x et en y
        grays = torch.from_numpy(np.stack([view.photo.small for view in views])).to(device)
        self.aligned = _sample(grays[:, None].float(), places, (width, height), "bicubic")

    def expose(self, exposure_s: float) -> None:
        """Suppose cette durée de pose : chaque image est étalée selon sa vitesse.

        Sauf si ses contours sont trop fins pour cela : leur largeur dit alors son vrai flou.
        """
        self.capped = self.longest < exposure_s
        self.supposed = self.pace * self.longest.clamp_max(exposure_s)[:, None, None, None]
        added = torch.from_numpy(self.added).to(self.pace)
        self.blur = self.supposed + added[:, None, None]

    def gaps(self) -> tuple[Tensor, Tensor]:
        """Chaque voisine étalée comme l'image, moins l'image étalée comme la voisine.

        Si le mouvement et la durée de pose sont justes, il ne reste rien, et on le sait sans
        connaître l'image nette. Rend aussi l'image étalée comme chaque voisine.
        """
        blur = self.blur
        theirs = smear(self.aligned, blur[:1].expand_as(blur), self.pixels)
        ours = smear(self.aligned[:1], blur, self.pixels)
        gap = theirs - ours
        return gap - _gaussian(gap, 8), ours

    def trust(self) -> Tensor:
        """Confiance dans chaque point de chaque voisine, entre 0 et 1."""
        settings = self.settings
        gap, ours = self.gaps()
        doubt = _spread(gap, settings.doubt_reach)
        contrast = _spread(ours - _gaussian(ours, 3), 3)
        doubt = doubt / (settings.doubt + settings.doubt_share * contrast)
        # Au carré : une voisine qui montre autre chose ne laisse presque aucune trace.
        trust = self.inside / (1 + doubt[:, 0] ** 2) ** 2
        trust[0] = 1
        return trust

    def equations(self) -> np.ndarray:
        """Ce que les écarts disent du flou de chaque image, sous forme d'équations.

        Inconnues : le flou à ajouter à chaque image, en x et en y, puis l'allongement de la pose, en
        proportion. Dernière colonne : l'écart actuel.
        """
        count = len(self.aligned)
        # L'effet attendu vient d'une troisième image : le grain des deux autres ne le fausse pas.
        others = self.aligned[1:]
        third = torch.cat([self.aligned[:1], others.roll(len(others) // 2, 0)])
        expected = self._effects(third, third)
        expected = (expected - _gaussian(expected, 8)) * self.trust()[:, None]
        real = self._effects(self.aligned, self.aligned[:1])
        real = torch.cat([real, self.gaps()[0]], dim=1)
        products = torch.einsum("nphw,nqhw->npq", expected / expected[0, 0].numel(), real)
        products = products.double().cpu().numpy()
        # Sans grain, chaque tableau serait symétrique et positif : on enlève ce qui l'en écarte.
        square = products[:, :, :5]
        strength, axes = np.linalg.eigh((square + square.transpose(0, 2, 1)) / 2)
        products[:, :, :5] = (axes * strength.clip(0)[:, None]) @ axes.transpose(0, 2, 1)
        system = np.zeros((2 * count + 1, 2 * count + 2))
        for i in range(1, count):
            rows = [0, 1, 2 * i, 2 * i + 1, 2 * count]
            system[np.ix_(rows, [*rows, 2 * count + 1])] += products[i]
        return system

    def _effects(self, theirs: Tensor, ours: Tensor) -> Tensor:
        """Ce qui change dans les écarts quand un flou s'allonge d'un pixel.

        Celui de l'image (en x, en y), celui de la voisine (en x, en y), puis la pose, en proportion.
        """
        blur = self.blur
        first = blur[:1].expand_as(blur)
        half = 0.5 * torch.eye(2, device=blur.device)
        effects = [
            sign * (smear(images, by + step, self.pixels) - smear(images, by - step, self.pixels))
            for images, by, sign in ((theirs, first, 1), (ours, blur, -1))
            for step in half
        ]
        effects = torch.cat(effects, dim=1)
        # Une pose plus longue ne change rien au flou d'une image connu par ses contours.
        free = self.supposed * (~self.capped)[:, None, None, None]
        free = torch.cat([free[:1].expand_as(free), free], dim=-1)
        longer = (effects * free.permute(0, 3, 1, 2)).sum(1)
        return torch.cat([effects, longer[:, None]], dim=1)


class Exposure:
    """Durée de pose, déduite des images elles-mêmes et affinée de l'une à l'autre."""

    def __init__(self, guess_s: float, longest_s: float, settings: RestorationSettings) -> None:
        self.seconds, self.longest, self.settings = guess_s, longest_s, settings
        self.certainty = 1 / settings.exposure_surprise**2

    def learn(self, stack: Stack) -> None:
        """Ajuste la durée de pose, et le flou de chaque image de la pile.

        Un téléphone stabilise ses vidéos : le mouvement vu d'une image à l'autre n'est pas tout à
        fait celui qui les a étalées. On cherche donc le flou de chacune qui explique le mieux les
        écarts, sans trop s'éloigner de celui que sa vitesse ou ses contours annoncent.
        """
        start, lesson = self.seconds, 0.0
        tie = 1 / self.settings.surprise**2
        for _ in range(self.settings.adjustments):
            stack.expose(self.seconds)
            system = stack.equations()
            inner = system[:-1, :-2] + tie * np.eye(stack.added.size)
            longer, gap = system[:-1, -2], system[:-1, -1] + tie * stack.added.ravel()
            # Pour chaque durée possible, le meilleur flou de chaque image ; puis la durée.
            slope, best = np.linalg.solve(inner, np.c_[longer, -gap]).T
            lesson = system[-1, -2] - system[-1, :-2] @ slope
            pull = -system[-1, -1] - system[-1, :-2] @ best
            pull += self.certainty * np.log(start / self.seconds)
            change = np.clip(pull / (lesson + self.certainty), -0.3, 0.3)
            stack.added += (best - slope * change).reshape(-1, 2)
            self.seconds = float(min(self.seconds * np.exp(change), self.longest))
        stack.expose(self.seconds)
        self.certainty = min(self.certainty + lesson, self.settings.memory)


def restore(stack: Stack) -> np.ndarray:
    """Image nette, en couleurs, entre 0 et 1."""
    settings, device = stack.settings, stack.pixels.device
    colors = np.stack([view.photo.rgb for view in stack.views])
    height, width = colors.shape[1:3]

    def enlarge(values: Tensor) -> Tensor:
        """Demi-taille (N, C, h, w) vers taille réelle."""
        return F.interpolate(values, size=(height, width), mode="bilinear", align_corners=False)

    trust, inside = (enlarge(x[:, None]) for x in (stack.trust(), stack.inside))
    shift, blur = (
        2 * enlarge(x.permute(0, 3, 1, 2)).permute(0, 2, 3, 1) for x in (stack.shift, stack.blur)
    )
    pixels = _pixels(height, width, device)
    images = torch.from_numpy(colors).to(device).permute(0, 3, 1, 2).float() / 255
    images = _sample(images, pixels + shift, (width, height), "bicubic")
    tiles = _Tiles(blur, inside, settings)
    sharp = images[:1]
    for _ in range(settings.rounds):
        # Le flou change un peu dans un carré : chaque tour corrige l'erreur du précédent.
        sharp = sharp + unsmear((images - smear(sharp, blur, pixels)) * trust, tiles, settings)
    sharp = remove_ripples(sharp, tiles, settings)
    return sharp[0].clamp(0, 1).permute(1, 2, 0).cpu().numpy()


def smear(images: Tensor, blur: Tensor, pixels: Tensor) -> Tensor:
    """Ce qu'aurait vu un appareil qui bouge de `blur` (N, H, W, 2) pendant la pose."""
    height, width = images.shape[-2:]
    # Deux fois plus grande : la lecture entre deux pixels n'adoucit presque plus l'image.
    double = F.interpolate(images, scale_factor=2, mode="bicubic", align_corners=False)
    count = max(3, int(np.ceil(_longest(blur))))
    moments = (np.arange(count) + 0.5) / count - 0.5
    # Quelques instants au lieu d'une infinité : un peu plus écartés, ils étalent tout autant.
    moments *= count / np.sqrt(count**2 - 1)
    total = 0
    for moment in moments:
        places = pixels + float(moment) * blur
        total = total + _sample(double, places, (width, height), "bilinear")
    return total / count


def unsmear(gaps: Tensor, tiles: "_Tiles", settings: RestorationSettings) -> Tensor:
    """Correction de l'image nette qui explique le mieux les écarts `gaps` (N, C, H, W)."""
    square = tiles.fx**2 + tiles.fy**2
    caution = settings.caution * (square / 0.01 + 0.02)
    keep = 1 - torch.exp(-square / settings.lowest**2)

    def solve(pieces: Tensor, effect: Tensor, seen: Tensor) -> Tensor:
        spectrum = torch.fft.rfft2(pieces * tiles.soft)
        gain = keep / ((seen * effect**2).sum(1) + caution)
        sharp = (spectrum * effect[:, :, None]).sum(1) * gain[:, None]
        return torch.fft.irfft2(sharp, s=pieces.shape[-2:])

    return tiles.run(solve, gaps, "constant")


def remove_ripples(sharp: Tensor, tiles: "_Tiles", settings: RestorationSettings) -> Tensor:
    """Enlève les rides que la correction laisse le long des bords.

    Une fréquence effacée dans toutes les images ne se retrouve pas. Au lieu de la laisser mal
    devinée, on prend l'hypothèse la plus simple : peu de contours, mais francs.
    """
    across, down = (1 - torch.exp(-2j * torch.pi * f) for f in (tiles.fx, tiles.fy))
    steep = across.abs() ** 2 + down.abs() ** 2

    def solve(pieces: Tensor, effect: Tensor, seen: Tensor) -> Tensor:
        pieces = pieces[:, 0]
        middle = pieces.mean((2, 3), keepdim=True)
        now = (pieces - middle) * tiles.soft
        start = torch.fft.rfft2(now)
        known = (seen * effect**2).sum(1)[:, None]
        for _ in range(settings.ripple_rounds):
            dx, dy = now - now.roll(1, 3), now - now.roll(1, 2)
            size = (dx**2 + dy**2).sum(1, keepdim=True).sqrt()
            frank = (1 - settings.ripple / 255 / size.clamp_min(1e-9)).clamp_min(0)
            wanted = across.conj() * torch.fft.rfft2(dx * frank)
            wanted = wanted + down.conj() * torch.fft.rfft2(dy * frank)
            now = (known * start + wanted) / (known + steep + 1e-6)
            now = torch.fft.irfft2(now, s=pieces.shape[-2:])
        return now + middle

    return tiles.run(solve, sharp, "replicate")


class _Tiles:
    """Carrés qui se recouvrent, calculés séparément puis recollés sans couture.

    Le flou change d'un bout à l'autre de l'image, mais presque pas dans un carré : on l'y inverse
    d'un coup, fréquence par fréquence.
    """

    def __init__(self, blur: Tensor, seen: Tensor, settings: RestorationSettings) -> None:
        device, self.size = blur.device, blur.shape[1:3]
        self.core, ramp = settings.tile, settings.tile // 4
        self.margin = int(np.clip(np.ceil(_longest(blur) / 8) * 8, 32, 64))
        self.step, side = self.core - ramp, self.core + 2 * self.margin
        self.count = [-(-(size + ramp) // self.step) for size in self.size]
        ends = [
            (count - 1) * self.step + self.core - ramp - size
            for count, size in zip(self.count, self.size, strict=True)
        ]
        self.pad = (ramp, ends[1], ramp, ends[0])

        def average(values: Tensor, edge: str) -> Tensor:
            """Moyenne dans chaque carré : (N, C, H, W) vers (carrés, N, C)."""
            values = F.avg_pool2d(F.pad(values, self.pad, mode=edge), self.core, self.step)
            return values.flatten(2).permute(2, 0, 1)

        self.blur = average(blur.permute(0, 3, 1, 2), "replicate")
        # Part de ce carré que chaque voisine voit aussi. Au bord, il sort en partie de l'image.
        seen = average(seen, "constant") / average(torch.ones_like(seen), "constant")
        self.seen = seen[..., None]
        self.fy = torch.fft.fftfreq(side, device=device)[:, None]
        self.fx = torch.fft.rfftfreq(side, device=device)[None]
        self.soft, self.blend = _window(side, self.margin, device), _window(self.core, ramp, device)

    def run(self, solve: Callable, images: Tensor, edge: str) -> Tensor:
        """Passe à `solve` chaque carré (carrés, N, C, côté, côté), puis recolle les réponses.

        `solve` reçoit aussi l'effet du flou sur chaque fréquence, et la part visible du carré.
        """
        side = len(self.soft)
        padded = F.pad(images, [size + self.margin for size in self.pad], mode=edge)
        every = padded.unfold(2, side, self.step).unfold(3, side, self.step)
        inner = slice(self.margin, self.margin + self.core)
        answers = []
        batch = 32 if images.is_cuda else 8
        for part in torch.arange(len(self.blur), device=images.device).split(batch):
            pieces = every[:, :, part // self.count[1], part % self.count[1]].movedim(2, 0)
            blur = self.blur[part][..., None, None]
            effect = torch.sinc(self.fx * blur[:, :, 0] + self.fy * blur[:, :, 1])
            answers.append(solve(pieces, effect, self.seen[part])[..., inner, inner] * self.blend)
        height, width = self.size
        full = height + self.pad[2] + self.pad[3], width + self.pad[0] + self.pad[1]

        def paste(pieces: Tensor) -> Tensor:
            flat = pieces.flatten(1).T[None]
            whole = F.fold(flat, full, self.core, stride=self.step)
            return whole[..., self.pad[2] :, self.pad[0] :][..., :height, :width]

        whole = paste(torch.cat(answers))
        return whole / paste(self.blend.expand(len(self.blur), 1, -1, -1)).clamp_min(1e-6)


def _window(size: int, edge: int, device: str) -> Tensor:
    """Carré qui vaut 1, avec des bords doux de `edge` pixels."""
    rise = 0.5 - 0.5 * torch.cos(torch.pi * (torch.arange(edge, device=device) + 0.5) / edge)
    line = torch.cat([rise, torch.ones(size - 2 * edge, device=device), rise.flip(0)])
    return line[:, None] * line


def _pixels(height: int, width: int, device: str) -> Tensor:
    """Position (x, y) de chaque pixel."""
    y, x = torch.meshgrid(
        torch.arange(height, dtype=torch.float32, device=device),
        torch.arange(width, dtype=torch.float32, device=device),
        indexing="ij",
    )
    return torch.stack([x, y], dim=-1)


def _sample(images: Tensor, places: Tensor, size: tuple[int, int], mode: str) -> Tensor:
    """Valeur de chaque image (N ou 1, C, h, w) aux positions `places` (N, H, W, 2).

    Les positions sont en pixels d'une image de taille `size` (largeur, hauteur).
    """
    count, height, width = places.shape[:3]
    grid = (2 * places + 1) / torch.tensor(size, device=places.device) - 1
    options = {"mode": mode, "padding_mode": "border", "align_corners": False}
    if len(images) > 1:
        return F.grid_sample(images, grid, **options)
    # Une seule image lue de plusieurs façons : pas besoin de la recopier.
    seen = F.grid_sample(images, grid.reshape(1, count * height, width, 2), **options)
    return seen.reshape(-1, count, height, width).transpose(0, 1)


def _longest(blur: Tensor) -> float:
    """Longueur du flou, en pixels, sans quelques valeurs aberrantes."""
    return float(blur[:, ::8, ::8].norm(dim=-1).quantile(0.99))


def _gaussian(images: Tensor, reach: float) -> Tensor:
    radius = int(3 * reach + 1)
    axis = torch.arange(-radius, radius + 1, device=images.device, dtype=images.dtype)
    kernel = torch.exp(-0.5 * (axis / reach) ** 2)
    kernel = kernel / kernel.sum()
    flat = images.reshape(-1, 1, *images.shape[-2:])
    flat = F.pad(flat, (radius, radius, radius, radius), mode="replicate")
    flat = F.conv2d(F.conv2d(flat, kernel[None, None, None]), kernel[None, None, :, None])
    return flat.reshape(images.shape)


def _spread(images: Tensor, reach: float) -> Tensor:
    """Force des variations autour de chaque pixel."""
    return _gaussian(images**2, reach).sqrt()
