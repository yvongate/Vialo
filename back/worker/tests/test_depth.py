"""Guidage par les distances : petites images calculées à la main."""

import numpy as np
import pytest
import torch

from vialo_worker import depth

SIZE = (40, 60)
K = np.array([[36.0, 0, 20], [0, 36, 30], [0, 0, 1]])
# Grille deux fois plus fine que l'image, coupée de 10 pixels en haut et en bas.
K_GRID = np.array([[72.0, 0, 40], [0, 72, 40], [0, 0, 1]])
GRID = (80, 80)


def slope(x, y):
    """Distance différente dans chaque direction : un décalage ou une inversion se voit."""
    return 2 + 0.02 * x + 0.05 * y


@pytest.fixture
def guide(tmp_path):
    v, u = np.mgrid[: GRID[0], : GRID[1]] + 0.5
    target = slope(u / 2, v / 2 + 10)
    target[:, :20] = 0  # distance inconnue
    depth.save(tmp_path / depth.FILE, target[None], K_GRID)
    return depth.DepthGuide.load(tmp_path / depth.FILE, torch.from_numpy(K).float(), SIZE)


@pytest.fixture
def surface():
    v, u = np.mgrid[: SIZE[1], : SIZE[0]] + 0.5
    return torch.from_numpy(slope(u, v)).float()


def test_exact_surface_has_no_error(guide, surface):
    solid = torch.ones_like(surface)
    assert guide.loss(0, surface, solid) < 0.003
    assert guide.gap(0, surface, solid) < 0.003
    assert guide.loss(0, surface.roll(4, 0), solid) > 0.03


def test_wrong_distance_is_measured_only_where_it_is_known(guide, surface):
    solid = torch.ones_like(surface)
    assert guide.loss(0, surface * 1.1, solid) == pytest.approx(0.1, abs=0.004)
    assert guide.gap(0, surface * 1.1, solid) == pytest.approx(0.1, abs=0.004)
    unknown = surface.clone()
    unknown[:, :9] = 50  # colonnes sans distance connue
    unknown[:9] = 50  # lignes hors de la grille
    assert guide.loss(0, unknown, solid) < 0.003


def test_transparent_surface_at_the_right_place_is_not_an_error(guide, surface):
    faint = torch.full_like(surface, 0.3)
    assert guide.loss(0, surface * faint, faint) < 0.003
    assert guide.gap(0, surface * faint, faint) == 1.0  # rien d'assez opaque pour juger
