"""Generate a formal Grok-style Desk Pet app icon (1024 PNG)."""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "desk-pet.png"


def capsule(img: Image.Image, x: float, y: float, w: int, h: int, angle: float) -> None:
    tile = Image.new("RGBA", (w + 8, h + 8), (0, 0, 0, 0))
    td = ImageDraw.Draw(tile)
    td.rounded_rectangle([4, 4, w + 3, h + 3], radius=w // 2, fill=(255, 255, 255, 255))
    rot = tile.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    ox = int(x - rot.width / 2)
    oy = int(y - rot.height / 2)
    img.alpha_composite(rot, (ox, oy))


def main() -> None:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Dark rounded plate — reads as a proper Windows app tile
    margin = 48
    draw.rounded_rectangle(
        [margin, margin, SIZE - margin, SIZE - margin],
        radius=220,
        fill=(18, 22, 34, 255),
    )

    # Grok Bot body: flat saturated blue squircle
    pad = 150
    draw.rounded_rectangle(
        [pad, pad, SIZE - pad, SIZE - pad],
        radius=210,
        fill=(29, 140, 255, 255),  # #1D8CFF
    )

    # Soft highlight — formal depth, not cartoon gloss
    hi = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    ImageDraw.Draw(hi).ellipse([180, 170, 620, 520], fill=(255, 255, 255, 36))
    img = Image.alpha_composite(img, hi)

    cx, cy = SIZE // 2, SIZE // 2 - 24
    spread = 98
    eye_w, eye_h = 56, 152
    tilt = 16
    capsule(img, cx - spread, cy, eye_w, eye_h, tilt)
    capsule(img, cx + spread, cy, eye_w, eye_h, -tilt)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    img.save(OUT, "PNG")
    print(f"wrote {OUT} {img.size}")


if __name__ == "__main__":
    main()
