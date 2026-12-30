"""Les bouts de rue du quartier : le contenu de départ de la carte.

`missions.geojson` a été tiré une fois d'OpenStreetMap (© ses contributeurs, licence ODbL).
"""

import json
import math
from pathlib import Path

from sqlalchemy import select

from .db import Sessions
from .models import Mission


def _heading(a: list[float], b: list[float]) -> float:
    """Cap de a vers b (longitude, latitude), en degrés depuis le nord, dans le sens des aiguilles."""
    east = (b[0] - a[0]) * math.cos(math.radians(a[1]))
    return math.degrees(math.atan2(east, b[1] - a[1]))


def _leaving(line: list) -> dict[str, tuple[list, float]]:
    """Pour chaque bout d'un tracé : son point, et le cap de qui en part vers la rue."""
    if len(line) < 2:  # une mission d'essai n'a pas de tracé
        return {}
    return {
        "A": (line[0], _heading(line[0], line[1])),
        "B": (line[-1], _heading(line[-1], line[-2])),
    }


def shared_ends(line: list, other: list) -> list[tuple[str, str, float]]:
    """Les bouts communs à deux tracés : (bout de `line`, bout de `other`, virage en degrés).

    Les rues sont coupées aux carrefours : se toucher, c'est avoir un bout au même point. Le virage
    est celui de qui arrive à ce bout par `line` : 0 tout droit, positif à droite.
    """
    shared = []
    for end, (point, back) in _leaving(line).items():
        for other_end, (other_point, away) in _leaving(other).items():
            if point == other_point:
                # On arrive à l'opposé du cap de départ (`back`).
                turn = (away - back) % 360 - 180
                shared.append((end, other_end, round(turn, 1)))
    return shared


def load_streets(sessions: Sessions, path: Path) -> int:
    """Ajoute les rues du fichier si la base n'en a aucune, et rend le nombre ajouté.

    Les missions d'essai, sans tracé (`length_m` nul), ne comptent pas.
    """
    features = json.loads(path.read_text(encoding="utf-8"))["features"]
    with sessions.begin() as session:
        if session.scalars(select(Mission.id).where(Mission.length_m > 0).limit(1)).first():
            return 0
        session.add_all(
            Mission(
                name=feature["properties"]["name"],
                line_geojson=json.dumps(feature["geometry"]),
                length_m=feature["properties"]["length_m"],
            )
            for feature in features
        )
    return len(features)
