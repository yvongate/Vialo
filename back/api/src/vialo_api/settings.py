"""Réglages : des variables d'environnement, complétées par le fichier `.env` à la racine.

Une variable d'environnement passe toujours avant `.env`. Les chemins relatifs partent de la
racine du projet, pour donner le même résultat quel que soit le dossier d'où l'on lance.
"""

import os
from collections.abc import Mapping
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[4]
ENV_FILE = PROJECT_ROOT / ".env"


class SettingsError(Exception):
    """Réglage absent ou inutilisable."""


def read_env_file(path: Path) -> dict[str, str]:
    """Lignes `NOM=valeur`. Les lignes vides et les commentaires `#` sont ignorés."""
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return {}
    values = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, _, value = line.partition("=")
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[name.strip().removeprefix("export ").strip()] = value
    return values


def load_env(environ: Mapping[str, str] | None = None) -> dict[str, str]:
    """Réglages en vigueur. Une valeur vide compte comme absente."""
    merged = read_env_file(ENV_FILE)
    merged.update(os.environ if environ is None else environ)
    return {name: value for name, value in merged.items() if value}


def resolve_path(value: str) -> Path:
    path = Path(value).expanduser()
    return (path if path.is_absolute() else PROJECT_ROOT / path).resolve()


def data_dir(env: Mapping[str, str]) -> Path:
    return resolve_path(env.get("VIALO_DATA_DIR") or "data/server")
