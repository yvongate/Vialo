"""Remplace `vialo-worker` dans les tests : mêmes dossiers, mêmes fichiers, sans calcul.

Usage : python stub_worker.py <dossier de contrôle> --input ... --output ... --work ...
Le dossier de contrôle contient `behaviour` (ce que doit faire le faux calcul), reçoit chaque
appel dans `calls.jsonl` et son numéro de processus dans `pid` et, pour « wait », attend le fichier
`release`.
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

from samples import write_report, write_scene


def main() -> None:
    control = Path(sys.argv[1])
    parser = argparse.ArgumentParser()
    for flag in ("--input", "--output", "--work"):
        parser.add_argument(flag, type=Path, required=True)
    for flag in ("--save-dir", "--checkpoint", "--depth-checkpoint"):
        parser.add_argument(flag, type=Path)
    parser.add_argument("--quality")
    args = parser.parse_args(sys.argv[2:])
    (control / "pid").write_text(str(os.getpid()), encoding="utf-8")

    behaviour = (control / "behaviour").read_text(encoding="utf-8")
    capture_id = json.loads((args.input / "capture.json").read_text(encoding="utf-8"))["capture_id"]
    frames = args.work / "frames"
    frames.mkdir(parents=True, exist_ok=True)
    (frames / "stage.json").write_text("{}", encoding="utf-8")
    args.save_dir.mkdir(parents=True, exist_ok=True)
    (args.save_dir / "entrainement.pt").write_bytes(b"sauvegarde")
    # En dernier : les essais attendent ce fichier, puis lisent l'étape.
    with (control / "calls.jsonl").open("a", encoding="utf-8") as calls:
        calls.write(json.dumps(sys.argv[2:]) + "\n")
    print(f"faux calcul : {behaviour}", flush=True)

    if behaviour == "wait":
        for _ in range(1200):  # une minute au plus
            if (control / "release").exists():
                break
            time.sleep(0.05)
        behaviour = "succeed"

    if behaviour == "crash":
        sys.exit(1)
    if behaviour == "reject":
        write_report(args.output, capture_id, "rejected", code="no_motion", message="Avancez.")
        sys.exit(2)
    if behaviour == "fail":
        write_report(args.output, capture_id, "failed", code="internal_error", message="boum")
        sys.exit(1)
    if behaviour != "no_manifest":
        write_scene(args.output, capture_id)
    write_report(args.output, capture_id)


if __name__ == "__main__":
    main()
