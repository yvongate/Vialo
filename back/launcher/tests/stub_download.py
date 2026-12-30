"""Remplace `download_model.sh` dans les tests.

Usage : python stub_download.py <dossier de contrôle> <pose|depth> <destination>
Chaque appel est noté dans `downloads.log`. Le fichier `download_fails` fait échouer la commande.
"""

import sys
from pathlib import Path


def main() -> None:
    control, model, target = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
    with (control / "downloads.log").open("a", encoding="utf-8") as log:
        log.write(model + "\n")
    if (control / "download_fails").exists():
        sys.exit(1)
    target.write_bytes(b"poids")


if __name__ == "__main__":
    main()
