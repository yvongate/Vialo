"""E03-REQ-02 : seuls les MP4 et MOV lisibles de 60,5 s au plus passent."""

import pytest
from samples import box, brand_box, fragmented_mp4, movie_box, mp4

from vialo_api.video import VideoRefused, check_video


def check(tmp_path, data: bytes) -> float:
    path = tmp_path / "video.mp4"
    path.write_bytes(data)
    return check_video(path)


@pytest.mark.parametrize(
    "data, seconds",
    [
        (mp4(46.0), 46.0),
        (mp4(60.5), 60.5),
        (mp4(12.0, brand=b"qt  "), 12.0),
        (mp4(30.0, version=1), 30.0),
        # Ancien MOV sans « ftyp », index après les images.
        (box(b"wide") + box(b"mdat", bytes(500)) + movie_box(20.0), 20.0),
        # Index avant les images, et quelques octets en trop à la fin.
        (brand_box() + movie_box(8.0) + box(b"mdat", bytes(500)) + b"\0\0\0", 8.0),
        (fragmented_mp4(50.0), 50.0),
        (fragmented_mp4(50.0, per_sample=False), 50.0),
    ],
)
def test_accepts_readable_videos(tmp_path, data, seconds):
    assert check(tmp_path, data) == pytest.approx(seconds, abs=0.01)


@pytest.mark.parametrize(
    "data", [mp4(60.6), mp4(90.0), fragmented_mp4(90.0), fragmented_mp4(90.0, per_sample=False)]
)
def test_refuses_videos_over_the_limit(tmp_path, data):
    with pytest.raises(VideoRefused) as refused:
        check(tmp_path, data)
    assert refused.value.code == "video_too_long"


@pytest.mark.parametrize(
    "data, code",
    [
        (b"ceci est un texte renomme en .mp4\n", "unsupported_format"),
        (b"", "unsupported_format"),
        (b"\x1a\x45\xdf\xa3" + bytes(200), "unsupported_format"),  # WebM
        # Même conteneur, mais ni MP4 ni MOV.
        (mp4(10, brand=b"3gp4"), "unsupported_format"),
        (mp4(10, brand=b"heic"), "unsupported_format"),
        (mp4(10, brand=b"avif"), "unsupported_format"),
        (mp4(10)[:1000], "unreadable_video"),  # coupé au milieu des images
        (mp4(10)[:-20], "unreadable_video"),  # index coupé
        (brand_box() + box(b"mdat", bytes(500)), "unreadable_video"),  # sans index
        (brand_box() + movie_box(10), "unreadable_video"),  # sans images
        (mp4(0), "unreadable_video"),
        (mp4(10, images=0), "unreadable_video"),
        (brand_box() + box(b"mdat") + box(b"moov", box(b"trak", b"abc" * 9)), "unreadable_video"),
        (mp4(10, handler=b"soun"), "no_video"),
    ],
)
def test_refuses_other_files(tmp_path, data, code):
    with pytest.raises(VideoRefused) as refused:
        check(tmp_path, data)
    assert refused.value.code == code
    assert refused.value.message
