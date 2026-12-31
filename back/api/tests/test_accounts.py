"""E06 : créer un compte, se connecter, réserver connecté, et le pseudo sur la rue."""

import json
import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient
from samples import write_video

from vialo_api import reception, states
from vialo_api.app import create_app
from vialo_api.models import Account, Mission, new_id

PASSWORD = "motdepasse-tres-secret"
STREET = {"type": "LineString", "coordinates": [[-3.95, 5.294], [-3.949, 5.294]]}


@pytest.fixture
def client(tmp_path, storage):
    path = tmp_path / "rues.geojson"
    collection = [
        {"type": "Feature", "properties": {"name": name, "length_m": 111}, "geometry": STREET}
        for name in ("Rue A", "Rue B")
    ]
    path.write_text(json.dumps({"type": "FeatureCollection", "features": collection}), "utf-8")
    with TestClient(create_app(storage, streets=path)) as client:
        yield client


def register(client, pseudo="kofi.b", password=PASSWORD):
    return client.post("/api/accounts", json={"pseudo": pseudo, "password": password})


def sign_in(client, pseudo="kofi.b", password=PASSWORD):
    return client.post("/api/sessions", json={"pseudo": pseudo, "password": password})


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def signed_in(client, pseudo="kofi.b") -> dict:
    assert register(client, pseudo).status_code == 201
    return bearer(sign_in(client, pseudo).json()["token"])


def first_mission(client) -> dict:
    return client.get("/api/missions").json()[0]


def reserve(client, headers=None):
    return client.post(f"/api/missions/{first_mission(client)['id']}/reservation", headers=headers)


def everything_on_disk(storage) -> bytes:
    """La base et son journal, tels quels."""
    return b"".join(path.read_bytes() for path in storage.root.glob("db.sqlite*"))


def test_a_pseudo_is_taken_once_and_no_password_is_kept_in_clear(client, storage, sessions):
    assert register(client).status_code == 201

    for pseudo in ("kofi.b", "Kofi.B", "  kofi.b "):
        again = register(client, pseudo, "un-autre-mot-de-passe")
        assert (again.status_code, again.json()["code"]) == (409, "pseudo_taken"), pseudo

    with closing(sqlite3.connect(storage.database)) as base:
        rows = base.execute("SELECT pseudo, password_hash FROM account").fetchall()
    assert [pseudo for pseudo, _ in rows] == ["kofi.b"]
    assert rows[0][1].startswith("$argon2id$")
    assert PASSWORD.encode() not in everything_on_disk(storage)
    # Le refus n'a rien changé : le premier mot de passe ouvre toujours, pas l'autre.
    assert sign_in(client).status_code == 201
    assert sign_in(client, password="un-autre-mot-de-passe").status_code == 401


@pytest.mark.parametrize(
    "pseudo",
    ["", "ab", "a" * 21, "kofi b", "ko\nfi", "\u043aofi", "am\u00e9lie", ".kofi", "<b>kofi</b>"],
)
def test_a_pseudo_that_could_mislead_is_refused(client, pseudo):
    answer = register(client, pseudo)
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid_pseudo")


@pytest.mark.parametrize("password", ["", "1234567", "a" * 129])
def test_a_password_too_short_or_too_long_is_refused_without_an_account(client, password):
    answer = register(client, password=password)
    assert (answer.status_code, answer.json()["code"]) == (422, "invalid_password")
    assert register(client).status_code == 201


def test_the_limits_of_pseudo_and_password_are_accepted(client):
    assert register(client, "abc", "12345678").status_code == 201
    assert register(client, "a" * 20, "a" * 128).status_code == 201
    assert sign_in(client, "a" * 20, "a" * 128).status_code == 201


def test_right_credentials_give_a_token_kept_only_as_a_fingerprint(client, storage):
    register(client, "Kofi.B")

    answer = sign_in(client, "kofi.b")

    assert answer.status_code == 201
    body = answer.json()
    assert set(body) == {"token", "pseudo"} and body["pseudo"] == "Kofi.B"
    assert len(body["token"]) >= 40
    assert body["token"].encode() not in everything_on_disk(storage)
    assert sign_in(client).json()["token"] != body["token"]


def test_wrong_credentials_get_the_same_answer_in_every_case(client):
    register(client)
    cases = [
        ("kofi.b", "mauvais-mot-de-passe"),
        ("inconnu", PASSWORD),
        ("inconnu", "mauvais-mot-de-passe"),
        ("kofi.b", ""),
        ("kofi.b", "a" * 5000),
        ("' OR 1=1 --", PASSWORD),
    ]

    answers = [sign_in(client, pseudo, password) for pseudo, password in cases]

    assert {answer.status_code for answer in answers} == {401}
    assert len({answer.content for answer in answers}) == 1
    assert answers[0].json()["code"] == "bad_credentials"


@pytest.mark.parametrize("field", ["pseudo", "password"])
@pytest.mark.parametrize("path", ["/api/accounts", "/api/sessions"])
def test_a_broken_character_in_json_is_refused_without_a_crash(client, path, field):
    body = {"pseudo": "kofi.b", "password": PASSWORD} | {field: "abcdefgh\ud800"}
    answer = client.post(
        path, content=json.dumps(body), headers={"Content-Type": "application/json"}
    )
    assert answer.status_code < 500


def test_a_malformed_request_does_not_echo_the_password(client):
    answer = client.post("/api/sessions", json={"password": PASSWORD})
    assert answer.status_code == 422 and PASSWORD not in answer.text


@pytest.mark.parametrize(
    "headers",
    [
        None,
        {"Authorization": "Bearer devine"},
        {"Authorization": "Bearer "},
        {"Authorization": "devine"},
        {"Authorization": "Basic a29maS5iOm1vdA=="},
    ],
)
def test_a_reservation_without_a_session_is_refused(client, headers):
    register(client)

    answer = reserve(client, headers)

    assert (answer.status_code, answer.json()["code"]) == (401, "session_required")
    assert first_mission(client)["state"] == "free"


def test_the_fingerprint_of_a_token_does_not_open_a_session(client, storage):
    signed_in(client)
    with closing(sqlite3.connect(storage.database)) as base:
        stored = base.execute("SELECT token_hash FROM session").fetchone()[0]

    assert reserve(client, bearer(stored)).status_code == 401


def test_signing_out_closes_that_session_only(client):
    phone = signed_in(client)
    other = bearer(sign_in(client).json()["token"])

    assert client.delete("/api/sessions", headers=phone).status_code == 204
    assert client.delete("/api/sessions", headers=phone).status_code == 204
    assert client.delete("/api/sessions").status_code == 401

    assert reserve(client, phone).status_code == 401
    assert reserve(client, other).status_code == 201


def film(tmp_path, storage, sessions, mission_id, reservation_id, seconds=46.0):
    reception.receive_capture(
        sessions,
        storage,
        source=write_video(tmp_path / "a.mp4", seconds=seconds),
        mission_id=mission_id,
        reservation_id=reservation_id,
        direction="out",
        position=0,
        segment_count=1,
    )


def test_a_filmed_street_carries_the_pseudo_for_anyone(client, tmp_path, storage, sessions):
    headers = signed_in(client, "aminata.k")
    mission_id = first_mission(client)["id"]
    held = reserve(client, headers).json()
    # Réservée : on ne dit pas encore qui part la filmer.
    assert first_mission(client)["author"] is None

    film(tmp_path, storage, sessions, mission_id, held["reservation_id"])
    assert client.get(f"/api/missions/{mission_id}").json()["author"] == "aminata.k"

    task = states.claim_next_task(sessions)
    states.publish_scene(sessions, task.id, new_id())

    # Sans compte : la carte, la visite et ses voisines s'ouvrent.
    mission = client.get(f"/api/missions/{mission_id}").json()
    assert (mission["state"], mission["author"]) == ("done", "aminata.k")
    assert first_mission(client)["author"] == "aminata.k"
    assert client.get(f"/api/missions/{mission_id}/neighbors").status_code == 200
    other = client.get("/api/missions").json()[1]
    assert other["author"] is None


def account_of_mission(sessions, mission_id) -> str | None:
    with sessions.begin() as session:
        return session.get_one(Mission, mission_id).account_id


def test_a_street_abandoned_or_refused_forgets_who_reserved_it(client, tmp_path, storage, sessions):
    headers = signed_in(client)
    mission_id = first_mission(client)["id"]

    token = reserve(client, headers).json()["reservation_token"]
    assert account_of_mission(sessions, mission_id) is not None
    # L'abandon n'a besoin que du jeton de la réservation.
    answer = client.delete(
        f"/api/missions/{mission_id}/reservation", headers={"X-Reservation-Token": token}
    )
    assert answer.status_code == 204
    assert account_of_mission(sessions, mission_id) is None

    held = reserve(client, headers).json()
    film(tmp_path, storage, sessions, mission_id, held["reservation_id"], seconds=200)
    assert first_mission(client)["state"] == "free"
    assert account_of_mission(sessions, mission_id) is None


def test_deleting_an_account_in_the_database_keeps_the_street(client, sessions):
    """Ce que le schéma garantit : sessions effacées avec le compte, rue gardée."""
    headers = signed_in(client)
    mission_id = first_mission(client)["id"]
    assert reserve(client, headers).status_code == 201

    with sessions.begin() as session:
        session.delete(session.query(Account).one())

    assert first_mission(client)["state"] == "reserved"
    assert account_of_mission(sessions, mission_id) is None
    assert client.delete("/api/sessions", headers=headers).status_code == 204
    assert reserve(client, headers).status_code == 401
