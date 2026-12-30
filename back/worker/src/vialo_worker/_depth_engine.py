"""Modèle de distances : Depth Pro 2 (voir THIRD_PARTY.md)."""

from depth_pro_2 import PRESETS, DepthPro2

__all__ = ["build_network"]

SIZES = {384: "depthpro2-s", 768: "depthpro2-b", 1024: "depthpro2-l", 1280: "depthpro2-h"}


def build_network(width: int) -> DepthPro2:
    """Réseau de la taille des poids (`width`), sans l'estimation de la focale : on la connaît."""
    preset = PRESETS[SIZES[width]]
    return DepthPro2(
        backbone_preset=preset.backbone_preset,
        reassembled_blocks=preset.reassembled_blocks,
        cross_frame_blocks=preset.cross_frame_blocks,
        dims_reassemble=preset.dims_reassemble,
        dim_decoder=preset.dim_decoder,
        fov=False,
    )
