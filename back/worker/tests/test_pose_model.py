"""Replis du modèle de position, sans GPU ni poids."""

import numpy as np
import pytest
import torch

from vialo_worker import pose_model


def result(value=1.0):
    return {"c2w": np.full((1, 3, 4), value), "depth": np.ones((1, 2, 2))}


@pytest.fixture
def calls(monkeypatch):
    seen = []
    monkeypatch.setattr(torch.cuda, "get_device_capability", lambda: (7, 5))
    monkeypatch.setattr(torch.cuda, "empty_cache", lambda: None)

    def install(behaviour):
        def infer(images, checkpoint, dtype, window):
            seen.append((dtype, window))
            return behaviour(dtype, window)

        monkeypatch.setattr(pose_model, "_infer", infer)
        return seen

    return install


def test_t4_uses_float16_with_the_full_window(calls):
    seen = calls(lambda dtype, window: result())
    output = pose_model.predict([], None)
    assert seen == [(torch.float16, 64)]
    assert (str(output["precision"]), int(output["window"])) == ("float16", 64)


def test_low_memory_shortens_the_window(calls):
    def behaviour(dtype, window):
        if window > 16:
            raise torch.cuda.OutOfMemoryError
        return result()

    seen = calls(behaviour)
    assert int(pose_model.predict([], None)["window"]) == 16
    assert seen == [(torch.float16, 64), (torch.float16, 32), (torch.float16, 16)]


def test_overflow_goes_straight_to_float32(calls):
    seen = calls(lambda dtype, window: result(np.nan if dtype == torch.float16 else 1.0))
    assert str(pose_model.predict([], None)["precision"]) == "float32"
    assert seen == [(torch.float16, 64), (torch.float32, 16)]


def test_gives_up_with_a_clear_message(calls):
    calls(lambda dtype, window: result(np.nan))
    with pytest.raises(RuntimeError, match="n'aboutit pas"):
        pose_model.predict([], None)
