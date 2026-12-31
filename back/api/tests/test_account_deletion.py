"""E06-REQ-12 et 13 : supprimer son compte sans effacer ses rues."""

import hashlib
import json
import sqlite3
from contextlib import closing
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from samples import write_report, write_scene
from test_accounts import (
    PASSWORD,
    STREET,
    account_of_mission,
    bearer,
    register,
    sign_in,
    signed_in,
    together,
)
from test_uploads import create, digest, essay, fields, patch, path_of, send, video

from vialo_api import accounts, publication, states
from vialo_api.app import create_app
from vialo_api.models import Account, LoginSession, PasswordReset, Task


@pytest.fixture
def client(tmp_path, storage):
    path = tmp_path / "rues.geojson"
    collection = [
        {"type": "Feature", "properties": {"name": name, "length_m": 111}, "geometry": STREET}
        for name in ("Rue A", "Rue B", "Rue C", "Rue D")
    ]
    path.write_text(json.dumps({"type": "FeatureCollection", "features": collection}), "utf-8")
    with TestClient(create_app(storage, streets=path)) as client:
        yield client


def streets(client) -> list[dict]:
    return client.get("/api/missions").json()


def reserve(client, headers, rank: int) -> dict:
    mission_id = streets(client)[rank]["id"]
    answer = client.post(f"/api/missions/{mission_id}/reservation", headers=headers)
    assert answer.status_code == 201, answer.text
    return {"mission_id": mission_id} | answer.json()


def delete(client, headers, password=PASSWORD):
    return client.post("/api/accounts/me/deletion", headers=headers, json={"password": password})


def outcome(answer):
    return answer.status_code, answer.json()["code"]


def files(storage) -> dict[str, str]:
    """Tout ce que le serveur a sur le disque, hors la base : envois, vidéos, scènes."""
    return {
        path.relative_to(storage.root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in storage.root.rglob("*")
        if path.is_file() and not path.name.startswith("db.sqlite")
    }


def database(storage) -> str:
    with closing(sqlite3.connect(storage.database)) as base:
        return "\n".join(base.iterdump())


def publish(sessions, storage) -> None:
    """La tâche la plus ancienne aboutit, comme après un calcul."""
    task = states.claim_next_task(sessions)
    output = write_scene(storage.output(task.capture_id), task.capture_id)
    write_report(output, task.capture_id)
    assert publication.close_task(sessions, storage, task.id) == "succeeded"


def test_the_streets_stay_without_the_pseudo_and_the_reservations_are_freed(
    client, storage, sessions
):
    kofi = signed_in(client, "kofi.b")
    other_phone = bearer(sign_in(client).json()["token"])
    aminata = signed_in(client, "aminata.k")
    accounts.create_reset_code(sessions, "kofi.b")
    accounts.create_reset_code(sessions, "aminata.k")

    done = reserve(client, kofi, 0)
    send(client, done, video(size=1000))
    publish(sessions, storage)
    computing = reserve(client, kofi, 1)
    send(client, computing, video(size=1000))
    # Réservée, avec un morceau sur deux déjà reçu.
    reserved = reserve(client, kofi, 2)
    send(client, reserved, video(size=1000), segment_count="2")
    neighbor = reserve(client, aminata, 3)

    before = streets(client)
    assert [(s["state"], s["author"]) for s in before] == [
        ("done", "kofi.b"),
        ("computing", "kofi.b"),
        ("reserved", None),
        ("reserved", None),
    ]
    scene = f"/api/scenes/{before[0]['captures'][0]['scene_id']}/scene.spz"
    served = client.get(scene).content
    on_disk = files(storage)
    assert len([name for name in on_disk if "/input/video." in name]) == 3

    answer = delete(client, kofi)

    assert (answer.status_code, answer.content) == (204, b"")
    # Ni vidéo, ni scène, ni aucun autre fichier : rien de retiré, de changé ou d'ajouté.
    assert files(storage) == on_disk
    assert client.get(scene).content == served

    after = streets(client)
    assert [(s["state"], s["author"]) for s in after] == [
        ("done", None),
        ("computing", None),
        ("free", None),
        ("reserved", None),
    ]
    assert after[0]["captures"] == before[0]["captures"]
    assert after[1]["captures"] == before[1]["captures"]
    assert after[2]["captures"] == [] and after[2]["last_rejection"] is None
    assert after[3] == before[3]
    # Le téléphone suit toujours ses essais partis ; l'essai libéré n'est plus connu.
    assert essay(client, done)["state"] == "done"
    assert essay(client, computing)["state"] == "computing"
    assert client.get(f"/api/reservations/{reserved['reservation_id']}").status_code == 404

    with sessions.begin() as session:
        assert [a.pseudo for a in session.query(Account)] == ["aminata.k"]
        [only] = session.query(Account)
        assert [s.account_id for s in session.query(LoginSession)] == [only.id]
        assert [r.account_id for r in session.query(PasswordReset)] == [only.id]
    assert account_of_mission(sessions, neighbor["mission_id"]) == only.id

    for session_of_kofi in (kofi, other_phone):
        refused = client.post(f"/api/missions/{after[2]['id']}/reservation", headers=session_of_kofi)
        assert outcome(refused) == (401, "session_required")
        assert outcome(delete(client, session_of_kofi)) == (401, "session_required")
    assert outcome(sign_in(client)) == (401, "bad_credentials")
    # Un envoi qui part ensuite d'un autre téléphone du compte est refusé.
    late = fields(reserved, position="1", segment_count="2")
    assert outcome(create(client, 10, late)) == (403, "bad_reservation")

    # La rue en calcul aboutit, toujours sans pseudo.
    publish(sessions, storage)
    finished = streets(client)[1]
    assert (finished["state"], finished["author"]) == ("done", None)
    # Le pseudo redevient libre ; le nouveau compte n'hérite d'aucune rue.
    signed_in(client, "kofi.b")
    assert [s["author"] for s in streets(client)] == [None] * 4
    # La rue libérée se réserve à nouveau.
    assert reserve(client, aminata, 2)["mission_id"] == reserved["mission_id"]


@pytest.mark.parametrize(
    "password",
    [
        "mauvais-mot-de-passe",
        "",
        PASSWORD + " ",
        PASSWORD.upper(),
        "a" * 5000,
        "abcdefgh\ud800",
        "le-mot-de-passe-d-aminata",
    ],
)
def test_a_wrong_password_changes_nothing(client, storage, sessions, password):
    register(client, "aminata.k", "le-mot-de-passe-d-aminata")
    headers = signed_in(client)
    held = reserve(client, headers, 0)
    send(client, held, video(size=100), segment_count="2")
    accounts.create_reset_code(sessions, "kofi.b")
    before, on_disk = database(storage), files(storage)

    # Écrit à la main : un caractère incomplet ne passe pas par `json=`.
    answer = client.post(
        "/api/accounts/me/deletion",
        headers=headers | {"Content-Type": "application/json"},
        content=json.dumps({"password": password}),
    )

    assert outcome(answer) == (403, "bad_password")
    assert database(storage) == before and files(storage) == on_disk
    assert essay(client, held)["state"] == "reserved"
    # La session, elle, reste ouverte : on peut réessayer.
    assert delete(client, headers).status_code == 204


@pytest.mark.parametrize(
    "headers",
    [None, {"Authorization": "Bearer devine"}, {"Authorization": "Bearer "}, "signed out"],
)
def test_without_a_session_the_password_deletes_nothing(client, storage, headers):
    phone = signed_in(client)
    reserve(client, phone, 0)
    if headers == "signed out":
        headers = bearer(sign_in(client).json()["token"])
        assert client.delete("/api/sessions", headers=headers).status_code == 204
    before = database(storage)

    answer = delete(client, headers)

    assert outcome(answer) == (401, "session_required")
    assert database(storage) == before


@pytest.mark.parametrize(
    "body", [None, {}, {"password": 12345678}, {"password": None}, {"mot_de_passe": PASSWORD}]
)
def test_a_malformed_deletion_changes_nothing_and_echoes_nothing(client, storage, body):
    headers = signed_in(client)
    before = database(storage)

    answer = client.post("/api/accounts/me/deletion", headers=headers, json=body)

    assert outcome(answer) == (422, "bad_request")
    assert PASSWORD not in answer.text
    assert database(storage) == before


def test_a_piece_still_being_sent_is_kept_when_it_arrives(client, storage, sessions):
    headers = signed_in(client)
    held = reserve(client, headers, 0)
    data = video(size=2000)
    url = path_of(create(client, len(data), fields(held)))
    assert patch(client, url, 0, data[:700]).status_code == 204

    assert delete(client, headers).status_code == 204
    taken = reserve(client, signed_in(client, "aminata.k"), 0)
    assert patch(client, url, 700, data[700:]).status_code == 204

    [arrived] = storage.root.glob("captures/*/input/video.mp4")
    assert digest(arrived.read_bytes()) == digest(data)
    # Elle ne change rien à la rue, reprise entre-temps, et rien n'est calculé.
    assert streets(client)[0]["state"] == "reserved"
    assert streets(client)[0]["captures"] == []
    assert essay(client, taken)["captures"] == []
    with sessions.begin() as session:
        assert session.query(Task).count() == 0


def test_a_failed_computation_can_still_be_retried(client, storage, sessions):
    headers = signed_in(client)
    send(client, reserve(client, headers, 0), video(size=100))
    task = states.claim_next_task(sessions)
    states.fail_task(sessions, task.id, "gpu", "Panne.")

    assert delete(client, headers).status_code == 204

    assert (streets(client)[0]["state"], streets(client)[0]["author"]) == ("computing", None)
    assert storage.input(task.capture_id).joinpath("video.mp4").is_file()
    states.retry_capture(sessions, task.capture_id)
    publish(sessions, storage)
    assert (streets(client)[0]["state"], streets(client)[0]["author"]) == ("done", None)


def test_everything_changes_together_or_not_at_all(client, storage, sessions, monkeypatch):
    headers = signed_in(client)
    reserve(client, headers, 0)
    before = database(storage)
    free = accounts.free_reservations

    def cut_after_the_streets(session, account_id):
        free(session, account_id)
        session.flush()
        raise RuntimeError("coupure")

    monkeypatch.setattr(accounts, "free_reservations", cut_after_the_streets)
    with pytest.raises(RuntimeError):
        delete(client, headers)

    assert database(storage) == before


def account_id(sessions) -> str:
    with sessions.begin() as session:
        return session.query(Account).one().id


def test_two_deletions_at_once_delete_once(client, sessions, monkeypatch):
    register(client)
    who = account_id(sessions)
    matches, both = accounts._matches, Barrier(2)

    def at_the_same_time(password_hash, password):
        found = matches(password_hash, password)
        both.wait(timeout=30)
        return found

    monkeypatch.setattr(accounts, "_matches", at_the_same_time)

    ends = together(2, lambda _: accounts.delete_account(sessions, who, PASSWORD))

    assert sorted(ends) == ["ok", "session_required"]


def test_a_password_changed_meanwhile_keeps_the_account(client, sessions, monkeypatch):
    headers = signed_in(client)
    reserve(client, headers, 0)
    code, _ = accounts.create_reset_code(sessions, "kofi.b")
    matches = accounts._matches

    def reset_meanwhile(password_hash, password):
        found = matches(password_hash, password)
        monkeypatch.setattr(accounts, "_matches", matches)
        accounts.reset_password(sessions, "kofi.b", code, "un-nouveau-mot-de-passe")
        return found

    monkeypatch.setattr(accounts, "_matches", reset_meanwhile)

    assert outcome(delete(client, headers)) == (403, "bad_password")
    assert streets(client)[0]["state"] == "reserved"
    assert sign_in(client, password="un-nouveau-mot-de-passe").status_code == 201


def test_no_session_opens_on_an_account_deleted_meanwhile(client, sessions, monkeypatch):
    register(client)
    who = account_id(sessions)
    matches = accounts._matches

    def deleted_meanwhile(password_hash, password):
        found = matches(password_hash, password)
        monkeypatch.setattr(accounts, "_matches", matches)
        accounts.delete_account(sessions, who, PASSWORD)
        return found

    monkeypatch.setattr(accounts, "_matches", deleted_meanwhile)

    assert outcome(sign_in(client)) == (401, "bad_credentials")
    with sessions.begin() as session:
        assert session.query(LoginSession).count() == 0


def test_a_reservation_that_crosses_the_deletion_is_refused(client, sessions, monkeypatch):
    headers = signed_in(client)
    mission_id = streets(client)[0]["id"]
    account_of = accounts.account_of

    def deleted_right_after(sessions, token):
        found = account_of(sessions, token)
        accounts.delete_account(sessions, found, PASSWORD)
        return found

    monkeypatch.setattr(accounts, "account_of", deleted_right_after)

    answer = client.post(f"/api/missions/{mission_id}/reservation", headers=headers)

    assert outcome(answer) == (401, "session_required")
    assert streets(client)[0]["state"] == "free"
