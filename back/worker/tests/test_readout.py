"""Images lues ligne par ligne devant un mur de synthèse : la photo prise d'un seul coup est connue."""

import json

import cv2
import numpy as np
import pytest

from vialo_worker import readout
from vialo_worker.motion import pixel_grid

READOUT_S = 0.02
WALL = cv2.GaussianBlur(
    np.random.default_rng(0).integers(0, 256, (700, 700, 3)).astype(np.float32), (0, 0), 3
)
WALL = ((WALL - WALL.min()) / np.ptp(WALL) * 255).astype(np.uint8)


def look(size, moves):
    """Photo du mur, chaque point étant vu après un déplacement de la vue (en pixels)."""
    places = pixel_grid(size[1], size[0]) + 150 - moves
    return cv2.remap(WALL, places.astype(np.float32), None, cv2.INTER_CUBIC)


def write(folder, images, size):
    (folder / "images").mkdir(parents=True)
    index = []
    for i, image in enumerate(images):
        item = {"file": f"images/{i:05d}.png", "width": size[0], "height": size[1]}
        (folder / item["file"]).write_bytes(cv2.imencode(".png", image[..., ::-1])[1].tobytes())
        index.append(item)
    return index


def measured(velocity, size):
    """Vitesse mesurée d'une image à la suivante, où le point n'est plus lu au même moment."""
    axis = int(size[0] > size[1])
    return velocity / (1 - velocity[axis] * READOUT_S / size[axis])


def gap(image, truth, part):
    left, top, right, bottom = part
    difference = (image.astype(float) - truth)[top:bottom, left:right]
    return float((difference**2).mean() ** 0.5)


@pytest.mark.parametrize("size", [(240, 320), (320, 240)], ids=["portrait", "paysage"])
@pytest.mark.parametrize("direction", [1, -1])
def test_an_image_read_line_by_line_becomes_straight(tmp_path, size, direction):
    velocity = np.float32([1500, 400]) * direction  # de la vue, en pixels par seconde
    # En portrait, le capteur lit les colonnes l'une après l'autre ; en paysage, les lignes.
    axis = int(size[0] > size[1])
    late = (pixel_grid(size[1], size[0])[..., axis, None] + 0.5) / size[axis] - 0.5
    bent = look(size, velocity * late * READOUT_S)
    truth = look(size, np.zeros(2, np.float32))
    index = write(tmp_path / "f", [bent, truth], size)
    speed = readout.still(2, size)
    speed[0] = measured(velocity, size)
    (tmp_path / "s").mkdir()
    count = readout.straighten_images(tmp_path / "f", tmp_path / "s", index, speed, READOUT_S)
    assert count == 1

    left, top, right, bottom = part = index[0]["filmed"]
    straight = cv2.imread(str(tmp_path / "s" / index[0]["file"]))[..., ::-1]
    assert gap(bent, truth, part) > 15
    assert gap(straight, truth, part) < 3
    # Quand la vue glisse dans le sens de la lecture, l'image est étirée : redressée, elle est plus
    # petite que le cadre. Dans l'autre sens, rien ne manque de ce côté.
    largest = velocity * READOUT_S / 2
    missing = np.array([[left, size[0] - right], [top, size[1] - bottom]])
    assert missing[axis] == pytest.approx(max(largest[axis], 0), abs=1.5)
    assert missing[1 - axis] == pytest.approx(abs(largest[1 - axis]), abs=1.5)

    # Une image immobile n'est pas retouchée.
    same = index[1]["file"]
    assert (tmp_path / "s" / same).read_bytes() == (tmp_path / "f" / same).read_bytes()
    assert "filmed" not in index[1]
    assert json.loads((tmp_path / "s" / "frames.json").read_text()) == index


def test_distances_are_straightened_like_the_images():
    """Un poteau filmé pendant que la vue glisse. La grille des distances est deux fois plus petite que
    l'image, et coupée en haut et en bas."""
    size = (300, 400)
    k_image = np.array([[270.0, 0, 150], [0, 270.0, 200], [0, 0, 1]])
    k_grid = np.array([[135.0, 0, 75], [0, 135.0, 60], [0, 0, 1]])
    speed = readout.still(1, size)
    speed[0] = measured(np.array([2000, 0]), size)
    maps = np.full((1, 120, 150), 4, np.float32)
    seen_at = 255.0  # bord gauche du poteau dans l'image filmée, lue après le milieu
    maps[0, :, int(seen_at / 2) :] = 1.5
    straight = readout.straighten_maps(maps, k_grid, k_image, size, speed, READOUT_S)[0]
    expected = seen_at - 2000 * READOUT_S * (seen_at / size[0] - 0.5)
    edge = np.flatnonzero(straight[60] == 1.5)[0] * 2
    assert edge == pytest.approx(expected, abs=2)
    # Au bord, le capteur n'a rien filmé : la distance y est inconnue.
    assert (straight[:, 0] == 0).all() and (straight[:, -1] == 0).all()
    assert set(np.unique(straight)) == {0, 1.5, 4}
