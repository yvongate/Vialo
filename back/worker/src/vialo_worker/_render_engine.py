"""Moteur de rendu : gsplat (voir THIRD_PARTY.md)."""

from gsplat import rasterization
from gsplat.strategy import MCMCStrategy as SplatStrategy

__all__ = ["SplatStrategy", "rasterization"]
