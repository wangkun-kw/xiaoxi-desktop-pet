"""Build transparent pet PNGs and Windows icons from the final 2D artwork.

Requires Python 3.10+ with Pillow and numpy.
"""
from __future__ import annotations

import json
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets" / "source" / "xiaoxi-2d-final.png"
PET_DIR = ROOT / "assets" / "pet"
TRAY_DIR = ROOT / "assets" / "tray"
BUILD_DIR = ROOT / "build"


def remove_white_background(image: Image.Image) -> Image.Image:
    rgba = image.convert("RGBA")
    arr = np.asarray(rgba, dtype=np.uint8).copy()
    rgb = arr[..., :3].astype(np.int16)
    mn = rgb.min(axis=2)
    mx = rgb.max(axis=2)
    # The source has a clean white background. Flood fill from the border so
    # white clothing details enclosed by the outline stay opaque.
    white_candidate = (mn >= 244) & ((mx - mn) <= 12)
    h, w = white_candidate.shape
    seen = np.zeros((h, w), dtype=bool)
    queue: deque[tuple[int, int]] = deque()
    for x in range(w):
        if white_candidate[0, x]:
            seen[0, x] = True
            queue.append((0, x))
        if white_candidate[h - 1, x] and not seen[h - 1, x]:
            seen[h - 1, x] = True
            queue.append((h - 1, x))
    for y in range(h):
        if white_candidate[y, 0] and not seen[y, 0]:
            seen[y, 0] = True
            queue.append((y, 0))
        if white_candidate[y, w - 1] and not seen[y, w - 1]:
            seen[y, w - 1] = True
            queue.append((y, w - 1))
    while queue:
        y, x = queue.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and not seen[ny, nx] and white_candidate[ny, nx]:
                seen[ny, nx] = True
                queue.append((ny, nx))
    # Soften the one-pixel rim against the removed background to avoid a white halo.
    padded = np.pad(seen, 1, constant_values=True)
    near_bg = (
        padded[:-2, 1:-1] | padded[2:, 1:-1] | padded[1:-1, :-2] | padded[1:-1, 2:]
    )
    rim = near_bg & ~seen & (mn > 185) & ((mx - mn) <= 36)
    alpha = np.full((h, w), 255, dtype=np.float32)
    alpha[seen] = 0
    ramp = np.clip((255 - mn.astype(np.float32)) / 70.0, 0.0, 1.0) * 255.0
    alpha[rim] = ramp[rim]
    arr[..., 3] = np.clip(alpha, 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def resize_height(image: Image.Image, height: int) -> Image.Image:
    width = round(image.width * height / image.height)
    return image.resize((width, height), Image.Resampling.LANCZOS)


def make_app_icon(pet: Image.Image) -> Image.Image:
    size = 512
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    top = np.array([224, 243, 255, 255], dtype=np.float32)
    bottom = np.array([143, 203, 240, 255], dtype=np.float32)
    t = np.linspace(0, 1, size)[:, None, None]
    grad_arr = (top * (1 - t) + bottom * t) * np.ones((size, size, 1))
    grad = Image.fromarray(grad_arr.astype(np.uint8), "RGBA")
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((10, 10, size - 11, size - 11), radius=116, fill=255)
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    icon.paste(grad, (0, 0), mask)
    head = pet.crop((0, 0, pet.width, int(pet.height * 0.63)))
    target_w = 470
    target_h = round(head.height * target_w / head.width)
    head = head.resize((target_w, target_h), Image.Resampling.LANCZOS)
    icon.alpha_composite(head, ((size - target_w) // 2, size - target_h + 18))
    # Respect the rounded silhouette after compositing.
    clipped = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    clipped.paste(icon, (0, 0), mask)
    return clipped


def main() -> int:
    if not SOURCE.exists():
        print(f"Missing source artwork: {SOURCE}", file=sys.stderr)
        return 1
    PET_DIR.mkdir(parents=True, exist_ok=True)
    TRAY_DIR.mkdir(parents=True, exist_ok=True)
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    source = Image.open(SOURCE)
    transparent = remove_white_background(source)
    p2 = resize_height(transparent, 800)
    p1 = resize_height(transparent, 400)
    p2.save(PET_DIR / "xiaoxi-2x.png", optimize=True)
    p1.save(PET_DIR / "xiaoxi-1x.png", optimize=True)
    app_icon = make_app_icon(transparent)
    app_icon.save(BUILD_DIR / "icon.png", optimize=True)
    app_icon.save(
        BUILD_DIR / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    tray_src = transparent.crop((0, 0, transparent.width, int(transparent.height * 0.6)))
    for name, dim in (("tray.png", 32), ("tray@2x.png", 64)):
        tray = Image.new("RGBA", (dim, dim), (0, 0, 0, 0))
        scaled = tray_src.copy()
        scaled.thumbnail((dim - 2, dim - 2), Image.Resampling.LANCZOS)
        tray.alpha_composite(scaled, ((dim - scaled.width) // 2, (dim - scaled.height) // 2))
        tray.save(TRAY_DIR / name, optimize=True)
    manifest = {
        "source": "assets/source/xiaoxi-2d-final.png",
        "sourceSize": [source.width, source.height],
        "pet2x": {"file": "assets/pet/xiaoxi-2x.png", "size": [p2.width, p2.height]},
        "pet1x": {"file": "assets/pet/xiaoxi-1x.png", "size": [p1.width, p1.height]},
        "alpha": "white background removed by border flood fill with soft rim",
        "generator": "scripts/build-assets.py",
    }
    (PET_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Built transparent pet assets from {source.width}x{source.height}")
    print(f"  {p1.width}x{p1.height}, {p2.width}x{p2.height}, icon.ico, tray icons")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
