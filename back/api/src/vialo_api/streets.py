"""Les bouts de rue du quartier : le contenu de départ de la carte.

`missions.geojson` a été tiré une fois d'OpenStreetMap (© ses contributeurs, licence ODbL).
"""

import json
from pathlib import Path

from sqlalchemy import select

from .db import Sessions
from .models import Mission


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
