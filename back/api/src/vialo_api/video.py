"""Vérification d'une vidéo avant tout calcul : MP4 ou MOV lisible, durée (AD-8).

On lit seulement la structure du fichier (les « boîtes » ISO 14496-12), sans décoder les images :
le worker le fait ensuite. La vidéo n'est jamais modifiée.
"""

import struct
from collections.abc import Iterator
from pathlib import Path
from typing import BinaryIO

# Petite tolérance : un téléphone arrêté à 60 s enregistre quelques images de plus.
MAX_DURATION_S = 60.5
# Une table d'index dépasse rarement quelques mégaoctets.
MAX_INDEX_BYTES = 64 * 1024 * 1024
# Premières boîtes possibles : « ftyp », ou les anciens MOV qui n'en ont pas.
FIRST_BOXES = {b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip", b"pnot"}
# Même conteneur, mais ce ne sont ni des MP4 ni des MOV (3GP, images HEIF et AVIF).
OTHER_BRANDS = (b"3g", b"hei", b"mif", b"msf", b"avi")


class VideoRefused(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _unsupported() -> VideoRefused:
    return VideoRefused("unsupported_format", "Le fichier n'est pas une vidéo MP4 ou MOV.")


def _unreadable() -> VideoRefused:
    return VideoRefused("unreadable_video", "La vidéo est illisible ou abîmée.")


def _header(data: bytes, available: int) -> tuple[bytes, int, int]:
    """Type, taille de l'en-tête et taille totale d'une boîte."""
    if len(data) < 8:
        raise _unreadable()
    size, kind = struct.unpack(">I4s", data[:8])
    header = 8
    if size == 1:
        if len(data) < 16:
            raise _unreadable()
        size = struct.unpack(">Q", data[8:16])[0]
        header = 16
    elif size == 0:  # jusqu'à la fin
        size = available
    if size < header or size > available:  # boîte impossible ou fichier coupé
        raise _unreadable()
    return kind, header, size


def _children(data: bytes) -> Iterator[tuple[bytes, bytes]]:
    offset = 0
    while len(data) - offset >= 8:
        kind, header, size = _header(data[offset : offset + 16], len(data) - offset)
        yield kind, data[offset + header : offset + size]
        offset += size


def _child(data: bytes, *path: bytes) -> bytes | None:
    for name in path:
        data = next((body for kind, body in _children(data) if kind == name), None)
        if data is None:
            return None
    return data


def _top_level(file: BinaryIO, length: int) -> Iterator[tuple[bytes, int, int]]:
    """(type, début du contenu, taille du contenu) des boîtes du fichier."""
    offset = 0
    while length - offset >= 8:
        file.seek(offset)
        kind, header, size = _header(file.read(16), length - offset)
        yield kind, offset + header, size - header
        offset += size


def _read(file: BinaryIO, start: int, size: int) -> bytes:
    if size > MAX_INDEX_BYTES:
        raise _unreadable()
    file.seek(start)
    return file.read(size)


def _full_box(body: bytes) -> tuple[int, int]:
    """Version et drapeaux."""
    return body[0], int.from_bytes(body[1:4], "big")


def _video_track(moov: bytes) -> tuple[int, int, float, int]:
    """(numéro de piste, unités par seconde, durée en secondes, nombre d'images indexées)."""
    for kind, track in _children(moov):
        if kind != b"trak":
            continue
        handler = _child(track, b"mdia", b"hdlr")
        if handler is None or handler[8:12] != b"vide":
            continue
        tkhd, mdhd = _child(track, b"tkhd"), _child(track, b"mdia", b"mdhd")
        if tkhd is None or mdhd is None:
            raise _unreadable()
        track_id = struct.unpack_from(">I", tkhd, 20 if _full_box(tkhd)[0] == 1 else 12)[0]
        if _full_box(mdhd)[0] == 1:
            scale, duration = struct.unpack_from(">IQ", mdhd, 20)
            unknown = 2**64 - 1
        else:
            scale, duration = struct.unpack_from(">II", mdhd, 12)
            unknown = 2**32 - 1
        if scale == 0:
            raise _unreadable()
        table = _child(track, b"mdia", b"minf", b"stbl")
        sizes = None
        if table is not None:
            sizes = _child(table, b"stsz") or _child(table, b"stz2")
        count = struct.unpack_from(">I", sizes, 8)[0] if sizes else 0
        return track_id, scale, 0.0 if duration == unknown else duration / scale, count
    raise VideoRefused("no_video", "Le fichier ne contient pas de vidéo.")


def _default_sample_duration(moov: bytes, track_id: int) -> int:
    mvex = _child(moov, b"mvex")
    for kind, body in _children(mvex or b""):
        if kind == b"trex" and struct.unpack_from(">I", body, 4)[0] == track_id:
            return struct.unpack_from(">I", body, 12)[0]
    return 0


def _fragment_end(moof: bytes, track_id: int, default: int, position: int) -> tuple[int, int]:
    """Pour un MP4 en fragments : (fin de ce fragment en unités de la piste, images)."""
    count = 0
    for kind, traf in _children(moof):
        if kind != b"traf":
            continue
        tfhd = _child(traf, b"tfhd")
        if tfhd is None or struct.unpack_from(">I", tfhd, 4)[0] != track_id:
            continue
        flags = _full_box(tfhd)[1]
        sample = default
        if flags & 0x000008:
            offset = 8 + (8 if flags & 0x01 else 0) + (4 if flags & 0x02 else 0)
            sample = struct.unpack_from(">I", tfhd, offset)[0]
        tfdt = _child(traf, b"tfdt")
        if tfdt is not None:
            wide = ">Q" if _full_box(tfdt)[0] == 1 else ">I"
            position = struct.unpack_from(wide, tfdt, 4)[0]
        for name, run in _children(traf):
            if name != b"trun":
                continue
            run_flags = _full_box(run)[1]
            samples = struct.unpack_from(">I", run, 4)[0]
            offset = 8 + (4 if run_flags & 0x01 else 0) + (4 if run_flags & 0x04 else 0)
            fields = [bit for bit in (0x100, 0x200, 0x400, 0x800) if run_flags & bit]
            if run_flags & 0x100:
                step = 4 * len(fields)
                if offset + step * samples > len(run):
                    raise _unreadable()
                position += sum(
                    struct.unpack_from(">I", run, offset + step * n)[0] for n in range(samples)
                )
            else:
                position += sample * samples
            count += samples
    return position, count


def _duration(file: BinaryIO, length: int) -> float:
    boxes = list(_top_level(file, length))
    if not boxes:
        raise _unsupported()
    moov_box = next(((start, size) for kind, start, size in boxes if kind == b"moov"), None)
    if moov_box is None:
        raise _unreadable()
    moov = _read(file, *moov_box)
    track_id, scale, seconds, images = _video_track(moov)
    default = _default_sample_duration(moov, track_id)
    position = 0
    for kind, start, size in boxes:
        if kind != b"moof":
            continue
        position, count = _fragment_end(_read(file, start, size), track_id, default, position)
        images += count
        seconds = max(seconds, position / scale)
    if images == 0 or seconds <= 0 or not any(kind == b"mdat" for kind, _, _ in boxes):
        raise _unreadable()
    return seconds


def check_video(path: Path) -> float:
    """Durée en secondes, ou `VideoRefused` avec un code et un message."""
    length = path.stat().st_size
    with path.open("rb") as file:
        start = file.read(12)
        if len(start) < 12 or start[4:8] not in FIRST_BOXES:
            raise _unsupported()
        if start[4:8] == b"ftyp" and start[8:12].startswith(OTHER_BRANDS):
            raise _unsupported()
        try:
            seconds = _duration(file, length)
        except (struct.error, IndexError) as error:
            raise _unreadable() from error
    if seconds > MAX_DURATION_S:
        raise VideoRefused("video_too_long", "La vidéo dépasse 60 secondes.")
    return seconds
