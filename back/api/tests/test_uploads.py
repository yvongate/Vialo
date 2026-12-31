"""E02-REQ-08 à 16 : le téléphone envoie ses vidéos par tus, puis suit son essai."""

import base64
import hashlib
import os
import socket
import threading
import time
from urllib.parse import urlsplit

import httpx
import pytest
import uvicorn
from fastapi.testclient import TestClient
from samples import box, brand_box, movie_box, mp4
from signed import session_headers
from sqlalchemy import select

from vialo_api import states
from vialo_api.app import create_app
from vialo_api.models import Capture
from vialo_api.network import is_local

TUS = {"Tus-Resumable": "1.0.0"}


def video(seconds: float = 46.0, size: int = 3 * 2**20) -> bytes:
    """Une vidéo valide de quelques mégaoctets, au contenu tiré au hasard."""
    return brand_box() + box(b"mdat", os.urandom(size)) + movie_box(seconds)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@pytest.fixture
def client(storage):
    with TestClient(create_app(storage)) as client:
        yield client


@pytest.fixture
def server(storage):
    """Un vrai serveur sur un port libre : il faut de vraies connexions pour les couper."""
    config = uvicorn.Config(create_app(storage), host="127.0.0.1", port=0, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started:
        time.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10) as client:
        yield client
    server.should_exit = True
    thread.join(timeout=10)


def reserve(client, rank: int = 0) -> dict:
    mission_id = client.get("/api/missions").json()[rank]["id"]
    answer = client.post(f"/api/missions/{mission_id}/reservation", headers=session_headers(client))
    assert answer.status_code == 201
    return {"mission_id": mission_id} | answer.json()


def fields(held: dict, **changes) -> dict:
    values = {
        "mission_id": held["mission_id"],
        "reservation_token": held["reservation_token"],
        "direction": "out",
        "position": "0",
        "segment_count": "1",
        "filename": "aller.mp4",
        "filetype": "video/mp4",
    }
    return {name: value for name, value in (values | changes).items() if value is not None}


def create(client, size: int | None, metadata: dict, headers=None, **options):
    encoded = ",".join(
        f"{name} {base64.b64encode(str(value).encode()).decode()}"
        for name, value in metadata.items()
    )
    sent = TUS | {"Upload-Metadata": encoded} | (headers or {})
    if size is not None:
        sent["Upload-Length"] = str(size)
    return client.post("/api/files", headers=sent, **options)


def path_of(answer) -> str:
    assert answer.status_code == 201, answer.text
    return urlsplit(answer.headers["location"]).path


def patch_headers(offset: int) -> dict:
    return TUS | {"Upload-Offset": str(offset), "Content-Type": "application/offset+octet-stream"}


def patch(client, url: str, offset: int, chunk: bytes):
    """Comme le client Java : un POST qui annonce un PATCH."""
    headers = patch_headers(offset) | {"X-HTTP-Method-Override": "PATCH"}
    return client.post(url, content=chunk, headers=headers)


def offset_of(client, url: str) -> int:
    answer = client.head(url, headers=TUS)
    assert answer.status_code == 200
    return int(answer.headers["upload-offset"])


def send(client, held: dict, data: bytes, **changes) -> None:
    url = path_of(create(client, len(data), fields(held, **changes)))
    assert patch(client, url, 0, data).status_code == 204


def essay(client, held: dict) -> dict:
    answer = client.get(f"/api/reservations/{held['reservation_id']}")
    assert answer.status_code == 200, answer.text
    return answer.json()


def received_videos(storage) -> list[bytes]:
    return [path.read_bytes() for path in storage.root.glob("captures/*/input/video.*")]


def files_in_uploads(storage) -> list:
    return [path for path in storage.uploads.glob("*") if path.is_file()]


def test_a_video_sent_in_pieces_arrives_identical_and_is_computed(storage, sessions, client):
    held = reserve(client)
    data = video()
    place = {"latitude": "5.2945", "longitude": "-3.95"}

    url = path_of(create(client, len(data), fields(held, **place)))
    half = len(data) // 2
    assert patch(client, url, 0, data[:half]).status_code == 204
    assert offset_of(client, url) == half
    assert essay(client, held)["state"] == "reserved"
    assert client.patch(url, content=data[half:], headers=patch_headers(half)).status_code == 204

    [arrived] = received_videos(storage)
    assert digest(arrived) == digest(data)
    assert files_in_uploads(storage) == []
    assert client.head(url, headers=TUS).status_code == 404
    tracked = essay(client, held)
    assert tracked["mission_id"] == held["mission_id"]
    assert tracked["state"] == "computing" and tracked["rejection"] is None
    assert [(c["direction"], c["position"], c["task_state"]) for c in tracked["captures"]] == [
        ("out", 0, "queued")
    ]
    with sessions.begin() as session:
        capture = session.scalars(select(Capture)).one()
        assert (capture.latitude, capture.longitude) == (5.2945, -3.95)


def test_the_mission_waits_for_every_piece(storage, client):
    held = reserve(client)

    send(client, held, video(size=100), segment_count="2")
    assert essay(client, held)["state"] == "reserved"
    again = create(client, 10, fields(held, segment_count="2"))
    send(client, held, video(size=100), segment_count="2", position="1")

    assert again.status_code == 409 and again.json()["code"] == "already_received"
    assert essay(client, held)["state"] == "computing"
    assert len(received_videos(storage)) == 2


@pytest.mark.parametrize(
    "changes",
    [
        {"reservation_token": "un-faux-jeton"},
        {"mission_id": "11111111-1111-4111-8111-111111111111"},
    ],
)
def test_an_upload_without_the_reservation_is_refused(storage, client, changes):
    held = reserve(client)

    answer = create(client, 100, fields(held, **changes))

    assert answer.status_code == 403 and answer.json()["code"] == "bad_reservation"
    assert files_in_uploads(storage) == [] and received_videos(storage) == []


def test_an_abandoned_street_takes_no_more_video(storage, client):
    held = reserve(client)
    client.delete(
        f"/api/missions/{held['mission_id']}/reservation",
        headers={"X-Reservation-Token": held["reservation_token"]},
    )

    answer = create(client, 100, fields(held))

    assert answer.status_code == 403 and answer.json()["code"] == "bad_reservation"
    assert client.get(f"/api/reservations/{held['reservation_id']}").status_code == 404


@pytest.mark.parametrize(
    "changes",
    [
        {"position": "+0"},
        {"position": " 0"},
        {"position": "0_0"},
        {"position": "1"},  # il n'y a qu'un morceau : le rang 0
        {"segment_count": "0"},
        {"segment_count": "1.0"},
        {"direction": "aller"},
        {"filetype": "video/webm"},
        {"filetype": None},
        {"filename": None},
        {"latitude": "nan"},
        {"mission_id": "rue-a"},
    ],
)
def test_malformed_upload_information_is_refused(storage, client, changes):
    held = reserve(client)

    answer = create(client, 100, fields(held, **changes))

    assert answer.status_code == 422 and answer.json()["code"] == "bad_metadata", answer.text
    assert files_in_uploads(storage) == []


def test_what_reception_would_never_see_is_refused(storage, client):
    held = reserve(client)

    empty = create(client, 0, fields(held))
    unsized = create(client, None, fields(held), headers={"Upload-Defer-Length": "1"})
    joined = create(client, 100, fields(held), headers={"Upload-Concat": "partial"})
    with_bytes = create(client, 3, fields(held), content=b"abc")

    assert [a.status_code for a in (empty, unsized, joined, with_bytes)] == [422] * 4
    assert files_in_uploads(storage) == []


def cut_patch(client, url: str, data: bytes, sent: int) -> socket.socket:
    """Ouvre un PATCH qui annonce tout le fichier et n'en envoie que `sent` octets."""
    host, port = client.base_url.host, client.base_url.port
    connection = socket.create_connection((host, port), timeout=10)
    lines = [f"PATCH {url} HTTP/1.1", f"Host: {host}:{port}", f"Content-Length: {len(data)}"]
    lines += [f"{name}: {value}" for name, value in patch_headers(0).items()]
    connection.sendall(("\r\n".join(lines) + "\r\n\r\n").encode() + data[:sent])
    time.sleep(0.5)  # le temps que le serveur lise ce qui est parti
    return connection


@pytest.mark.parametrize("closes", [True, False], ids=["connexion fermée", "Wi-Fi muet"])
def test_a_cut_upload_resumes_from_the_last_byte_received(storage, server, closes):
    held = reserve(server)
    data = video()
    url = path_of(create(server, len(data), fields(held)))
    sent = len(data) // 3

    connection = cut_patch(server, url, data, sent)
    if closes:
        connection.close()
        time.sleep(0.5)

    # Sans fermeture, le serveur attend encore la suite : la demande suivante doit l'arrêter.
    resumed = offset_of(server, url)
    assert resumed == sent
    assert received_videos(storage) == []
    assert essay(server, held)["state"] == "reserved"
    assert patch(server, url, resumed, data[resumed:]).status_code == 204
    connection.close()

    [arrived] = received_videos(storage)
    assert digest(arrived) == digest(data)
    assert essay(server, held)["state"] == "computing"


def test_an_upload_the_server_forgot_is_created_again(storage, client):
    held = reserve(client)
    data = video(size=1000)
    url = path_of(create(client, len(data), fields(held)))
    patch(client, url, 0, data[:500])
    assert client.delete(url, headers=TUS).status_code == 204

    assert client.head(url, headers=TUS).status_code == 404
    assert patch(client, url, 500, data[500:]).status_code == 404
    send(client, held, data)

    assert received_videos(storage) == [data]
    assert essay(client, held)["state"] == "computing"


def test_a_refused_essay_stays_refused_after_the_street_is_taken_again(client):
    held = reserve(client)
    send(client, held, mp4(90))
    refused = essay(client, held)
    again = reserve(client)

    assert again["mission_id"] == held["mission_id"]
    assert refused["state"] == "rejected" and refused["rejection"]["code"] == "video_too_long"
    assert refused["rejection"]["message"]
    assert essay(client, held) == refused
    assert essay(client, again)["state"] == "reserved"


def test_a_failed_computation_shows_on_the_essay(sessions, client):
    held = reserve(client)
    send(client, held, video(size=100))
    task = states.claim_next_task(sessions)
    states.fail_task(sessions, task.id, "worker_crashed", "Panne.")

    tracked = essay(client, held)

    assert tracked["state"] == "computing"
    assert [c["task_state"] for c in tracked["captures"]] == ["failed"]


def test_a_video_stays_attached_to_its_essay_if_the_street_is_released(storage, client):
    held = reserve(client)
    data = video(size=1000)
    url = path_of(create(client, len(data), fields(held)))
    client.delete(
        f"/api/missions/{held['mission_id']}/reservation",
        headers={"X-Reservation-Token": held["reservation_token"]},
    )

    assert patch(client, url, 0, data).status_code == 204

    assert received_videos(storage) == [data]  # aucune vidéo reçue n'est perdue
    assert client.get(f"/api/missions/{held['mission_id']}").json()["state"] == "free"


def test_an_unknown_essay_is_not_found(client):
    for essay_id in ("11111111-1111-4111-8111-111111111111", "x"):
        answer = client.get(f"/api/reservations/{essay_id}")
        assert answer.status_code == 404 and answer.json()["code"] == "not_found"


def test_only_the_local_network_is_answered(storage):
    app = create_app(storage)
    for host in ("192.168.1.20", "10.0.0.3", "127.0.0.1", "fe80::1"):
        assert TestClient(app, client=(host, 5000)).get("/api/missions").status_code == 200, host
    for host in ("8.8.8.8", "2001:4860:4860::8888", "::ffff:8.8.8.8"):
        answer = TestClient(app, client=(host, 5000)).get("/api/missions")
        assert answer.status_code == 403 and answer.json()["code"] == "local_only", host
    assert is_local("172.16.4.1") and not is_local("172.32.0.1")


@pytest.mark.parametrize("method", ["PATCH", "POST"])
def test_the_android_client_sends_its_bytes_without_announcing_their_length(
    method, storage, server
):
    """`HttpURLConnection` en flux : des morceaux « chunked », sans `Content-Length`."""
    held = reserve(server)
    data = video(size=200_000)
    url = path_of(create(server, len(data), fields(held)))
    half = len(data) // 2

    for start, end in ((0, half), (half, len(data))):
        headers = patch_headers(start) | {"Expect": "100-continue"}
        if method == "POST":  # quand le téléphone ne sait pas dire PATCH
            headers["X-HTTP-Method-Override"] = "PATCH"
        answer = server.request(method, url, content=iter([data[start:end]]), headers=headers)
        assert "content-length" not in answer.request.headers
        assert answer.status_code == 204, answer.text
        assert int(answer.headers["upload-offset"]) == end

    assert received_videos(storage) == [data]
    assert essay(server, held)["state"] == "computing"


def test_three_pieces_with_one_refused_free_the_street_and_show_no_scene(sessions, client):
    """E05-REQ-05 : même le morceau déjà calculé ne montre rien."""
    held = reserve(client)
    for position in ("0", "1", "2"):
        send(client, held, video(size=100), segment_count="3", position=position)
    assert essay(client, held)["state"] == "computing"
    first = states.claim_next_task(sessions)
    states.publish_scene(sessions, first.id, "33333333-3333-3333-3333-333333333333")
    assert essay(client, held)["captures"][0]["scene_id"] is not None

    second = states.claim_next_task(sessions)
    states.reject_task(sessions, second.id, "camera_not_moving", "La caméra n'avance pas.")

    refused = essay(client, held)
    assert refused["state"] == "rejected"
    assert refused["rejection"]["code"] == "camera_not_moving"
    assert [c["scene_id"] for c in refused["captures"]] == [None, None, None]
    mission = client.get(f"/api/missions/{held['mission_id']}").json()
    assert mission["state"] == "free" and mission["captures"] == []


def test_old_uploads_are_erased_at_startup(storage, client):
    held = reserve(client)
    data = video(size=1000)
    old = path_of(create(client, len(data), fields(held, segment_count="2")))
    patch(client, old, 0, data[:500])
    six_days_ago = time.time() - 6 * 24 * 60 * 60
    for path in files_in_uploads(storage):
        os.utime(path, (six_days_ago, six_days_ago))
    recent = path_of(create(client, len(data), fields(held, segment_count="2", position="1")))

    with TestClient(create_app(storage)) as restarted:
        assert restarted.head(old, headers=TUS).status_code == 404
        assert offset_of(restarted, recent) == 0
    kept = {path.name.split(".")[0] for path in files_in_uploads(storage)}
    assert kept == {recent.rsplit("/", 1)[1]}


def test_only_a_local_host_name_is_answered(storage):
    """Un site d'Internet qui fait pointer son nom vers le serveur ne lit rien."""
    client = TestClient(create_app(storage), client=("192.168.1.20", 5000))

    def get(host):
        return client.get("/api/missions", headers={"Host": host})

    for host in (
        "192.168.1.10:8000",
        "127.0.0.1:8000",
        "localhost:8000",
        "[::1]:8000",
        "[fe80::1]:8000",
        "mon-pc:8000",
        "Mon-PC.local.",
        "mon-pc.home:8000",
        socket.getfqdn(),
    ):
        assert get(host).status_code == 200, host
    for host in (
        "exemple.com:8000",
        "exemple.com",
        "localhost.exemple.com",
        "192.168.1.10.nip.io:8000",
        "8.8.8.8",
        "[2001:4860:4860::8888]:8000",
        "",
    ):
        answer = get(host)
        assert answer.status_code == 403 and answer.json()["code"] == "local_only", host
