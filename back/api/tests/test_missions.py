"""E01 : les rues du quartier, la réservation, l'abandon et les pages."""

import json
import math
from collections import Counter
from itertools import pairwise

import pytest
from fastapi.testclient import TestClient
from samples import write_video
from signed import session_headers

from vialo_api import reception, states
from vialo_api.app import STREETS_FILE, create_app
from vialo_api.models import Mission, new_id

STREET = {"type": "LineString", "coordinates": [[-3.95, 5.294], [-3.949, 5.294]]}


def features():
    return json.loads(STREETS_FILE.read_text(encoding="utf-8"))["features"]


@pytest.fixture
def streets(tmp_path):
    path = tmp_path / "rues.geojson"
    collection = [
        {"type": "Feature", "properties": {"name": name, "length_m": 111}, "geometry": STREET}
        for name in ("Rue A", "Rue B")
    ]
    path.write_text(json.dumps({"type": "FeatureCollection", "features": collection}), "utf-8")
    return path


@pytest.fixture
def client(storage, streets):
    with TestClient(create_app(storage, streets=streets)) as client:
        client.headers.update(session_headers(client))
        yield client


def first_id(client) -> str:
    return client.get("/api/missions").json()[0]["id"]


def state_of(client, mission_id) -> str:
    return client.get(f"/api/missions/{mission_id}").json()["state"]


def abandon(client, mission_id, token):
    return client.delete(
        f"/api/missions/{mission_id}/reservation", headers={"X-Reservation-Token": token}
    )


def metres(a, b) -> float:
    """Distance entre deux points (longitude, latitude) sur la sphère."""
    lon1, lat1, lon2, lat2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * 6_371_000 * math.asin(math.sqrt(h))


def test_the_repository_streets_are_short_pieces_of_the_neighbourhood():
    collection = json.loads(STREETS_FILE.read_text(encoding="utf-8"))
    assert "OpenStreetMap" in collection["attribution"]
    lines = [feature["geometry"]["coordinates"] for feature in features()]
    assert len(lines) > 10
    for feature, line in zip(features(), lines, strict=True):
        length = sum(metres(a, b) for a, b in pairwise(line))
        assert 0 < length <= 202, feature["properties"]["name"]
        assert feature["properties"]["length_m"] == pytest.approx(length, abs=2)
    names = [feature["properties"]["name"] for feature in features()]
    assert max(Counter(names).values()) == 1
    # Coupés aux carrefours : un point partagé avec une autre rue est toujours un bout.
    shared = Counter(tuple(point) for line in lines for point in set(map(tuple, line)))
    for line in lines:
        assert all(shared[tuple(point)] == 1 for point in line[1:-1])


def test_an_empty_database_gets_the_streets_of_the_repository(storage):
    with TestClient(create_app(storage)) as client:
        missions = client.get("/api/missions").json()

    assert [m["name"] for m in missions] == [f["properties"]["name"] for f in features()]
    assert [m["line"] for m in missions] == [f["geometry"] for f in features()]
    assert {m["state"] for m in missions} == {"free"}
    assert all(m["captures"] == [] and m["last_rejection"] is None for m in missions)


def test_a_trial_mission_does_not_block_the_streets_and_is_not_listed(
    tmp_path, storage, sessions, streets
):
    trial, _ = reception.deposit_videos(sessions, storage, [write_video(tmp_path / "a.mp4")])

    with TestClient(create_app(storage, streets=streets)) as client:
        missions = client.get("/api/missions").json()
        assert client.get(f"/api/missions/{trial}").status_code == 200
    with TestClient(create_app(storage, streets=streets)) as client:
        again = client.get("/api/missions").json()

    assert [m["name"] for m in missions] == ["Rue A", "Rue B"]
    assert [m["id"] for m in again] == [m["id"] for m in missions]


def test_a_reserved_mission_cannot_be_reserved_twice(client, storage, sessions):
    mission_id = first_id(client)

    first = client.post(f"/api/missions/{mission_id}/reservation")

    assert first.status_code == 201
    body = first.json()
    assert set(body) == {"reservation_id", "reservation_token"}
    assert state_of(client, mission_id) == "reserved"
    second = client.post(f"/api/missions/{mission_id}/reservation")
    assert second.status_code == 409
    assert second.json()["code"] == "mission_not_free" and second.json()["message"]
    with sessions.begin() as session:
        mission = session.get_one(Mission, mission_id)
        assert mission.reservation_id == body["reservation_id"]
        # Seule l'empreinte du jeton est gardée.
        assert body["reservation_token"] not in mission.reservation_token_hash
    for answer in (client.get("/api/missions"), client.get(f"/api/missions/{mission_id}")):
        assert body["reservation_token"] not in answer.text


def test_only_the_right_token_frees_the_mission(client):
    mission_id = first_id(client)
    old = client.post(f"/api/missions/{mission_id}/reservation").json()["reservation_token"]

    wrong = abandon(client, mission_id, "faux")
    assert wrong.status_code == 403 and wrong.json()["code"] == "bad_reservation"
    assert client.delete(f"/api/missions/{mission_id}/reservation").status_code == 422
    assert state_of(client, mission_id) == "reserved"

    assert abandon(client, mission_id, old).status_code == 204
    assert state_of(client, mission_id) == "free"
    twice = abandon(client, mission_id, old)
    assert twice.status_code == 409 and twice.json()["code"] == "mission_not_reserved"

    client.post(f"/api/missions/{mission_id}/reservation")
    assert abandon(client, mission_id, old).status_code == 403
    assert state_of(client, mission_id) == "reserved"


def test_a_mission_in_computation_cannot_be_abandoned(client, storage, sessions, tmp_path):
    mission_id = first_id(client)
    token = client.post(f"/api/missions/{mission_id}/reservation").json()["reservation_token"]
    with sessions.begin() as session:
        reservation_id = session.get_one(Mission, mission_id).reservation_id
    reception.receive_capture(
        sessions,
        storage,
        source=write_video(tmp_path / "a.mp4"),
        mission_id=mission_id,
        reservation_id=reservation_id,
        direction="out",
        position=0,
        segment_count=1,
    )

    answer = abandon(client, mission_id, token)

    assert answer.status_code == 409 and answer.json()["code"] == "mission_not_reserved"
    assert state_of(client, mission_id) == "computing"


def test_a_reservation_without_token_cannot_be_abandoned_from_outside(client, sessions):
    mission_id = first_id(client)
    states.reserve_mission(sessions, mission_id)  # la commande de dépôt n'a pas de jeton

    assert abandon(client, mission_id, "").status_code in (403, 422)
    assert abandon(client, mission_id, "devine").status_code == 403
    assert state_of(client, mission_id) == "reserved"


KEY = "cle-tiree-au-hasard-0123456789"


def reserve_with_key(client, mission_id, key=KEY, **headers):
    return client.post(
        f"/api/missions/{mission_id}/reservation", headers={"X-Reservation-Key": key} | headers
    )


def test_a_lost_reservation_answer_is_given_again_with_the_same_key(client):
    mission_id = first_id(client)
    first = reserve_with_key(client, mission_id)

    again = reserve_with_key(client, mission_id)

    assert again.status_code == 201 and again.json() == first.json()
    assert KEY not in again.text and state_of(client, mission_id) == "reserved"
    assert abandon(client, mission_id, again.json()["reservation_token"]).status_code == 204
    # Libre puis réservée à nouveau : un autre essai, un autre jeton.
    renewed = reserve_with_key(client, mission_id).json()
    assert renewed["reservation_id"] != first.json()["reservation_id"]
    assert renewed["reservation_token"] != first.json()["reservation_token"]


def test_nobody_else_takes_a_reserved_street_back(client):
    mission_id = first_id(client)
    token = reserve_with_key(client, mission_id).json()["reservation_token"]
    credentials = {"pseudo": "voisin", "password": "mot-de-passe-du-voisin"}
    client.post("/api/accounts", json=credentials)
    other = client.post("/api/sessions", json=credentials).json()["token"]

    for answer in (
        reserve_with_key(client, mission_id, "une-autre-cle-0123456789"),
        client.post(f"/api/missions/{mission_id}/reservation"),
        reserve_with_key(client, mission_id, Authorization=f"Bearer {other}"),
    ):
        assert answer.status_code == 409 and answer.json()["code"] == "mission_not_free"
    assert abandon(client, mission_id, token).status_code == 204


def test_a_street_reserved_without_a_key_is_not_given_again(client):
    mission_id = first_id(client)
    client.post(f"/api/missions/{mission_id}/reservation")

    assert reserve_with_key(client, mission_id).status_code == 409


@pytest.mark.parametrize(
    "key", ["", "trop-courte", "avec des espaces dedans 0123456789", "a" * 129]
)
def test_a_weak_or_malformed_reservation_key_is_refused(client, key):
    mission_id = first_id(client)

    answer = reserve_with_key(client, mission_id, key)

    assert answer.status_code == 422 and answer.json()["code"] == "bad_request"
    assert state_of(client, mission_id) == "free"


@pytest.mark.parametrize("mission_id", ["11111111-1111-1111-1111-111111111111", "x"])
def test_unknown_missions_are_not_found(client, mission_id):
    for answer in (
        client.post(f"/api/missions/{mission_id}/reservation"),
        abandon(client, mission_id, "jeton"),
    ):
        assert answer.status_code == 404 and answer.json()["code"] == "not_found"


def test_the_api_serves_the_built_pages(tmp_path, storage, streets):
    pages = tmp_path / "dist"
    (pages / "assets").mkdir(parents=True)
    (pages / "index.html").write_text("<title>carte</title>", "utf-8")
    (pages / "visite.html").write_text("<title>visite</title>", "utf-8")
    (pages / "assets" / "page.js").write_text("export {}", "utf-8")

    with TestClient(create_app(storage, streets=streets, pages_dir=pages)) as client:
        home = client.get("/?lang=en&theme=dark")
        visit = client.get(f"/visite/{first_id(client)}")
        script = client.get("/assets/page.js")
        outside = client.get("/assets/..%2Findex.html")

    assert (home.status_code, home.text) == (200, "<title>carte</title>")
    assert home.headers["content-type"].startswith("text/html")
    assert (visit.status_code, visit.text) == (200, "<title>visite</title>")
    assert script.status_code == 200 and "javascript" in script.headers["content-type"]
    assert outside.status_code == 404


def test_a_shared_visit_link_opens_without_account_on_the_local_network_only(
    tmp_path, storage, streets
):
    pages = tmp_path / "dist"
    (pages / "assets").mkdir(parents=True)
    (pages / "visite.html").write_text("<title>visite</title>", "utf-8")
    app = create_app(storage, streets=streets, pages_dir=pages)

    with TestClient(app, client=("192.168.1.42", 5000)) as neighbour:
        link = f"/visite/{first_id(neighbour)}"
        assert neighbour.get(link).status_code == 200
    answer = TestClient(app, client=("8.8.8.8", 5000)).get(link)

    assert answer.status_code == 403 and answer.json()["code"] == "local_only"


def test_pages_not_built_say_how_to_build_them(tmp_path, storage, streets):
    with TestClient(create_app(storage, streets=streets, pages_dir=tmp_path / "absent")) as client:
        answer = client.get("/")
        assert answer.status_code == 503 and "npm run build" in answer.json()["message"]
        assert client.get("/api/missions").status_code == 200


# E07 : les rues qui se touchent. CARREFOUR est le bout commun ; le reste part vers un point cardinal.
CARREFOUR = [-3.949, 5.294]
NEIGHBOURHOOD = {
    "Ouest": [[-3.950, 5.294], CARREFOUR],
    "Nord": [CARREFOUR, [-3.949, 5.295]],
    "Sud": [[-3.949, 5.293], CARREFOUR],
    "Est": [CARREFOUR, [-3.948, 5.294]],
    "Loin": [[-3.947, 5.294], [-3.946, 5.294]],
    # Passe par le carrefour sans y avoir de bout : ne le touche pas.
    "Travers": [[-3.9495, 5.2945], CARREFOUR, [-3.9485, 5.2935]],
}


@pytest.fixture
def junction(tmp_path, storage):
    path = tmp_path / "carrefour.geojson"
    collection = [
        {
            "type": "Feature",
            "properties": {"name": name, "length_m": 111},
            "geometry": {"type": "LineString", "coordinates": line},
        }
        for name, line in NEIGHBOURHOOD.items()
    ]
    path.write_text(json.dumps({"type": "FeatureCollection", "features": collection}), "utf-8")
    with TestClient(create_app(storage, streets=path)) as client:
        client.headers.update(session_headers(client))
        yield client, {m["name"]: m["id"] for m in client.get("/api/missions").json()}


def film(tmp_path, storage, sessions, mission_id):
    """La rue est filmée dans les deux sens, puis ses deux scènes sont publiées."""
    reservation_id = states.reserve_mission(sessions, mission_id)
    for direction in ("out", "back"):
        reception.receive_capture(
            sessions,
            storage,
            source=write_video(tmp_path / f"{direction}.mp4"),
            mission_id=mission_id,
            reservation_id=reservation_id,
            direction=direction,
            position=0,
            segment_count=2,
        )
    for _ in range(2):
        task = states.claim_next_task(sessions)
        states.publish_scene(sessions, task.id, new_id())


def neighbors(client, mission_id):
    answer = client.get(f"/api/missions/{mission_id}/neighbors")
    assert answer.status_code == 200
    return [(n["name"], n["end"], n["neighbor_end"], n["turn_deg"]) for n in answer.json()]


def test_only_done_streets_sharing_an_end_are_neighbours(junction, tmp_path, storage, sessions):
    client, ids = junction
    for name in ("Ouest", "Nord", "Loin", "Travers"):
        film(tmp_path, storage, sessions, ids[name])
    client.post(f"/api/missions/{ids['Sud']}/reservation")  # réservée : pas encore visitable

    # En arrivant vers l'est, le nord est à gauche.
    assert neighbors(client, ids["Ouest"]) == [("Nord", "B", "A", -90)]
    assert neighbors(client, ids["Loin"]) == []
    # En arrivant vers le sud, l'ouest est à droite.
    assert neighbors(client, ids["Nord"]) == [("Ouest", "A", "B", 90)]
    assert client.get(f"/api/missions/{ids['Nord']}/neighbors").json()[0] == {
        "mission_id": ids["Ouest"],
        "name": "Ouest",
        "end": "A",
        "neighbor_end": "B",
        "turn_deg": 90,
    }


def test_each_street_of_a_junction_is_given_with_its_side(junction, tmp_path, storage, sessions):
    client, ids = junction
    for name in ("Nord", "Sud", "Est"):
        film(tmp_path, storage, sessions, ids[name])

    assert neighbors(client, ids["Ouest"]) == [
        ("Nord", "B", "A", -90),
        ("Sud", "B", "B", 90),
        ("Est", "B", "A", 0),
    ]


@pytest.mark.parametrize("mission_id", ["11111111-1111-1111-1111-111111111111", "x"])
def test_neighbours_of_an_unknown_mission_are_not_found(client, mission_id):
    answer = client.get(f"/api/missions/{mission_id}/neighbors")
    assert answer.status_code == 404 and answer.json()["code"] == "not_found"


def test_a_trial_mission_has_no_neighbour(client, storage, sessions, tmp_path):
    trial, _ = reception.deposit_videos(sessions, storage, [write_video(tmp_path / "a.mp4")])
    assert neighbors(client, trial) == []
