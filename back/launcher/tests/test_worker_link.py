"""Liaison avec le cœur : le worker parle-t-il encore la langue que le serveur attend ?

Le serveur n'est relié au worker que par la commande `vialo-worker`, ses codes de sortie et ses
fichiers (AD-1). Ce test lit `contracts.py` et `cli.py` comme du texte (aucun import) et les
compare à ce que le serveur écrit et attend. S'il échoue, c'est au serveur de suivre : ne pas
modifier `back/worker` pour le faire passer.
"""

import ast
import tomllib
from pathlib import Path
from typing import get_args

from vialo_api import formats, settings
from vialo_api.storage import Storage

from vialo_launcher.runners.local import STAGE_MARKER, WORKER_COMMAND, LocalRunner

WORKER = settings.PROJECT_ROOT / "back" / "worker"
CONTRACTS = WORKER / "src" / "vialo_worker" / "contracts.py"
CLI = WORKER / "src" / "vialo_worker" / "cli.py"
# Le serveur laisse report.json décider, mais ces codes restent le contrat de la commande.
EXIT_CODES = {"succeeded": 0, "partial": 0, "failed": 1, "rejected": 2}


def _assigned(tree: ast.Module, name: str):
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == name for target in node.targets
        ):
            try:
                return ast.literal_eval(node.value)
            except ValueError:
                return None
    return None


def _fields(classes: dict[str, ast.ClassDef], name: str) -> dict[str, ast.AnnAssign]:
    """Champs d'un modèle, ceux de ses parents compris."""
    node = classes.get(name)
    if node is None:
        return {}
    fields = {}
    for base in node.bases:
        if isinstance(base, ast.Name):
            fields |= _fields(classes, base.id)
    for item in node.body:
        if isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
            fields[item.target.id] = item
    return fields


def _is_required(field: ast.AnnAssign) -> bool:
    value = field.value
    if value is None:
        return True
    if isinstance(value, ast.Call) and getattr(value.func, "id", "") == "Field":
        return not value.args and not any(
            k.arg in ("default", "default_factory") for k in value.keywords
        )
    return False


def _literals(field: ast.AnnAssign | None) -> set:
    if field is None:
        return set()
    return {
        node.value
        for node in ast.walk(field.annotation)
        if isinstance(node, ast.Constant) and node.value is not None
    }


def _strings(tree: ast.Module, function: str) -> set[str]:
    """Textes écrits dans une fonction."""
    return {
        node.value
        for item in tree.body
        if isinstance(item, ast.FunctionDef) and item.name == function
        for node in ast.walk(item)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    }


def _options(tree: ast.Module) -> dict[str, bool]:
    """Options de la commande : nom -> obligatoire."""
    options = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and getattr(node.func, "attr", "") == "add_argument":
            first = node.args[0] if node.args else None
            if isinstance(first, ast.Constant):
                options[first.value] = any(
                    k.arg == "required" and getattr(k.value, "value", False) for k in node.keywords
                )
    return options


def _server_options() -> set[str]:
    runner = LocalRunner(Storage(Path("donnees")), ["worker"], Path("pose"), Path("distances"))
    return set(runner.arguments("morceau")[1::2])


def contract_differences(source: str) -> list[str]:
    tree = ast.parse(source)
    classes = {node.name: node for node in tree.body if isinstance(node, ast.ClassDef)}
    differences = []

    version = _assigned(tree, "SCHEMA_VERSION")
    if version != formats.SCHEMA_VERSION:
        differences.append(
            f"SCHEMA_VERSION vaut {version}, le serveur attend {formats.SCHEMA_VERSION}"
        )

    # Ce que le serveur écrit : le worker refuse un champ inconnu ou un champ obligatoire absent.
    for theirs, ours in (("Capture", formats.CaptureFile), ("GeoPoint", formats.Location)):
        fields = _fields(classes, theirs)
        written = set(ours.model_fields)
        if unknown := written - set(fields):
            differences.append(f"{theirs} ne connaît plus : {', '.join(sorted(unknown))}")
        missing = {name for name, field in fields.items() if _is_required(field)} - written
        if missing:
            differences.append(f"{theirs} exige en plus : {', '.join(sorted(missing))}")

    # Ce que le serveur lit.
    for theirs, ours in (("Report", formats.WorkerReport), ("Manifest", formats.SceneManifest)):
        if missing := set(ours.model_fields) - set(_fields(classes, theirs)):
            differences.append(f"{theirs} n'a plus : {', '.join(sorted(missing))}")
    statuses = _literals(_fields(classes, "Report").get("status"))
    expected = set(get_args(formats.WorkerReport.model_fields["status"].annotation))
    if statuses != expected:
        differences.append(
            f"états de report.json : {sorted(statuses)} au lieu de {sorted(expected)}"
        )
    return differences


def command_differences(source: str) -> list[str]:
    tree = ast.parse(source)
    differences = []

    options, ours = _options(tree), _server_options()
    if unknown := ours - set(options):
        differences.append(f"options disparues : {', '.join(sorted(unknown))}")
    if missing := {name for name, required in options.items() if required} - ours:
        differences.append(f"nouvelles options obligatoires : {', '.join(sorted(missing))}")
    if (codes := _assigned(tree, "EXIT_CODES")) != EXIT_CODES:
        differences.append(f"codes de sortie : {codes} au lieu de {EXIT_CODES}")
    if (stages := _assigned(tree, "STAGES")) != formats.STAGES:
        differences.append(f"étapes : {stages} au lieu de {formats.STAGES}")

    # Noms des fichiers échangés.
    for function, names in (
        ("find_video", {formats.VIDEO_STEM, *formats.VIDEO_SUFFIXES}),
        ("reconstruct", {formats.CAPTURE_FILE}),
        ("publish", {formats.MANIFEST_FILE, formats.SCENE_FILE, formats.PREVIEWS_DIR}),
        ("run", {formats.REPORT_FILE}),
    ):
        if missing := names - _strings(tree, function):
            differences.append(f"{function}() n'utilise plus : {', '.join(sorted(missing))}")
    return differences


def check(path: Path, differences: list[str]) -> None:
    assert not differences, (
        f"Le cœur a changé ({path.relative_to(settings.PROJECT_ROOT).as_posix()}) et le serveur "
        "doit suivre (back/api/src/vialo_api/formats.py, back/launcher) :\n- "
        + "\n- ".join(differences)
    )


def test_files_still_match_what_the_server_expects():
    check(CONTRACTS, contract_differences(CONTRACTS.read_text(encoding="utf-8")))


def test_command_still_matches_what_the_launcher_runs():
    check(CLI, command_differences(CLI.read_text(encoding="utf-8")))


def test_command_name_and_stage_marker():
    project = tomllib.loads((WORKER / "pyproject.toml").read_text(encoding="utf-8"))
    assert WORKER_COMMAND in project["project"]["scripts"], (
        f"Le cœur ne fournit plus la commande « {WORKER_COMMAND} »."
    )
    stages = (WORKER / "src" / "vialo_worker" / "stages.py").read_text(encoding="utf-8")
    assert _assigned(ast.parse(stages), "MARKER") == STAGE_MARKER, (
        "Le cœur ne marque plus une étape terminée avec le fichier attendu par le lanceur."
    )


def test_the_link_test_does_notice_a_change():
    """Sans ce contrôle, une lecture qui ne trouve rien passerait en silence."""
    contracts = CONTRACTS.read_text(encoding="utf-8")
    command = CLI.read_text(encoding="utf-8")
    changes = [
        (contract_differences, contracts, "SCHEMA_VERSION = 1", "SCHEMA_VERSION = 2"),
        (contract_differences, contracts, "camera_height_m:", "camera_height_cm:"),
        (contract_differences, contracts, '"succeeded", "partial"', '"done", "partial"'),
        (contract_differences, contracts, "scene_file: str", "scene_name: str"),
        (command_differences, command, '"--work"', '"--workdir"'),
        (command_differences, command, '"rejected": 2', '"rejected": 3'),
        (command_differences, command, '"splats", "export"', '"splats", "blur", "export"'),
        (command_differences, command, '"report.json"', '"rapport.json"'),
    ]
    for differences, source, before, after in changes:
        assert before in source, f"le texte « {before} » a disparu du cœur"
        assert differences(source.replace(before, after)), f"changement non vu : {after}"
