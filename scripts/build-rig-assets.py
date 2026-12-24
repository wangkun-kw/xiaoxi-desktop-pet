"""Split the final 2D illustration into animation layers.

Produces transparent limbs, an inpainted body base and eyelid overlays.
Requires Pillow + numpy. Input is the 540x800 transparent pet artwork.
"""
from __future__ import annotations

import json
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "assets" / "pet" / "xiaoxi-2x.png"
OUT = ROOT / "assets" / "rig"
W, H = 540, 800


def load_art():
    im = Image.open(SRC).convert("RGBA")
    if im.size != (W, H):
        raise SystemExit(f"Expected {W}x{H} source artwork, got {im.size}")
    return np.asarray(im).astype(np.int16)


def flood(mask, seed):
    x0, y0 = seed
    if not mask[y0, x0]:
        raise ValueError(f"seed {seed} is not inside mask")
    seen = np.zeros_like(mask, dtype=bool)
    seen[y0, x0] = True
    q = deque([(y0, x0)])
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not seen[ny, nx]:
                seen[ny, nx] = True
                q.append((ny, nx))
    return seen


def seed_in(mask, box):
    x0, y0, x1, y1 = box
    for y in range(y0, y1):
        for x in range(x0, x1):
            if mask[y, x]:
                return x, y
    raise ValueError(f"no seed inside {box}")


def dilate(mask, n=1):
    m = mask.copy()
    for _ in range(n):
        p = np.pad(m, 1, constant_values=False)
        m = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
    return m


def fill_holes(mask):
    p = np.pad(mask, 1, constant_values=False)
    seen = np.zeros_like(p, dtype=bool)
    seen[0, 0] = True
    q = deque([(0, 0)])
    while q:
        y, x = q.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < p.shape[0] and 0 <= nx < p.shape[1] and not p[ny, nx] and not seen[ny, nx]:
                seen[ny, nx] = True
                q.append((ny, nx))
    return ~seen[1:-1, 1:-1]


def build_limbs(arr):
    rgb = arr[..., :3]
    alpha = arr[..., 3] > 120

    def near_color(target, tol):
        t = np.array(target)
        return np.sqrt(((rgb - t) ** 2).sum(axis=2)) < tol

    skin = (rgb[..., 0] > 210) & (rgb[..., 1] > 140) & (rgb[..., 1] < 235) & (rgb[..., 2] < 220) & (rgb[..., 0] - rgb[..., 2] > 25)
    white = (rgb.min(axis=-1) > 165) & ((rgb.max(axis=-1) - rgb.min(axis=-1)) < 60)

    sleeve_l = flood(near_color((64, 85, 145), 55) & alpha, (178, 515))
    sleeve_r = flood(near_color((60, 84, 146), 55) & alpha, (360, 510))
    cuff_l = flood(white & alpha, (150, 555))
    cuff_r = flood(white & alpha, seed_in(white & alpha, (390, 552, 410, 570)))
    hand_l = flood(skin & alpha, seed_in(skin & alpha, (133, 566, 156, 582)))
    hand_r = flood(skin & alpha, seed_in(skin & alpha, (389, 569, 418, 586)))

    arm_l = fill_holes(dilate(sleeve_l | cuff_l | hand_l, 12))
    arm_r = fill_holes(dilate(sleeve_r | cuff_r | hand_r, 12))
    rect_l = np.zeros((H, W), dtype=bool)
    rect_l[483:595, 120:214] = True
    rect_r = np.zeros((H, W), dtype=bool)
    rect_r[482:598, 332:429] = True
    arm_l &= rect_l
    arm_r &= rect_r

    thigh_l = flood(skin & alpha, (235, 685))
    thigh_r = flood(skin & alpha, (310, 685))
    sock_l = flood(white & alpha, (235, 720))
    sock_r = flood(white & alpha, (310, 720))
    shoe_l = alpha.copy()
    shoe_l[:744] = False
    shoe_l[784:] = False
    shoe_l[:, :190] = False
    shoe_l[:, 277:] = False
    shoe_l = flood(shoe_l, (235, 760))
    shoe_r = alpha.copy()
    shoe_r[:744] = False
    shoe_r[784:] = False
    shoe_r[:, :276] = False
    shoe_r[:, 355:] = False
    shoe_r = flood(shoe_r, (310, 760))
    leg_l = fill_holes(dilate(thigh_l | sock_l | shoe_l, 5))
    leg_r = fill_holes(dilate(thigh_r | sock_r | shoe_r, 5))
    leg_rect_l = np.zeros((H, W), dtype=bool)
    leg_rect_l[668:790, 190:277] = True
    leg_rect_r = np.zeros((H, W), dtype=bool)
    leg_rect_r[670:790, 276:365] = True
    leg_l &= leg_rect_l
    leg_r &= leg_rect_r

    # Patch the old arm area for when the limbs rotate away.
    base_rgb = arr[..., :3].astype(np.float32).copy()
    arms = arm_l | arm_r
    boundary = dilate(arms, 2) & ~arms & alpha
    base_rgb[arms] = arr[..., :3][boundary].mean(axis=0)
    for _ in range(450):
        avg = 0.25 * (np.roll(base_rgb, 1, 0) + np.roll(base_rgb, -1, 0) + np.roll(base_rgb, 1, 1) + np.roll(base_rgb, -1, 1))
        base_rgb[arms] = avg[arms]
    base = arr.copy()
    base[..., :3] = np.clip(base_rgb, 0, 255).astype(np.int16)
    base[leg_l | leg_r, 3] = 0
    return {
        "armL": arm_l, "armR": arm_r, "legL": leg_l, "legR": leg_r,
        "body": base,
    }


def bezier(p0, c, p1, t):
    t = np.asarray(t)[:, None]
    p0, c, p1 = np.array(p0, float), np.array(c, float), np.array(p1, float)
    return (1 - t) ** 2 * p0 + 2 * (1 - t) * t * c + t ** 2 * p1


EYES = [
    {"name": "left", "cx": 208, "cy": 332, "rx": 41, "ry": 37, "outer": (166, 332), "inner": (249, 336), "lash_dir": -1},
    {"name": "right", "cx": 339, "cy": 331, "rx": 40, "ry": 37, "outer": (379, 329), "inner": (299, 336), "lash_dir": 1},
]
SS = 3


def build_hair_mask(arr):
    rgb = arr[..., :3]
    a = arr[..., 3]
    hair_like = (a > 100) & (rgb[..., 2] > rgb[..., 0] + 18) & (rgb[..., 1] > rgb[..., 0] + 5) & (rgb[..., 2] > 95)
    seen = flood(hair_like, (270, 230))
    return dilate(seen, 1)


def eye_mask(eye, ys, xs, kind):
    inside = ((xs[None, :] - eye["cx"]) / eye["rx"]) ** 2 + ((ys[:, None] - eye["cy"]) / eye["ry"]) ** 2 <= 1.0
    if kind in ("closed", "happy"):
        return inside
    outer, inner = eye["outer"], eye["inner"]
    ctrl = ((outer[0] + inner[0]) / 2, (outer[1] + inner[1]) / 2 + 7)
    pts = bezier(outer, ctrl, inner, np.linspace(0, 1, 130))
    order = np.argsort(pts[:, 0])
    line_y = np.interp(xs, pts[order, 0], pts[order, 1], left=10_000, right=10_000)
    return inside & (ys[:, None] <= line_y[None, :])


def build_eye_overlay(kind, hair_mask):
    ys = (np.arange(H * SS) + 0.5) / SS
    xs = (np.arange(W * SS) + 0.5) / SS
    mask_hi = np.zeros((H * SS, W * SS), dtype=np.float32)
    for eye in EYES:
        mask_hi = np.maximum(mask_hi, eye_mask(eye, ys, xs, kind).astype(np.float32))
    mask = Image.fromarray((mask_hi * 255).astype(np.uint8), "L").resize((W, H), Image.Resampling.LANCZOS)
    mask_arr = np.asarray(mask).astype(np.float32)
    mask_arr[hair_mask] = 0
    mask = Image.fromarray(mask_arr.astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.9))

    top = np.array([251, 238, 221], dtype=np.float32)
    mid = np.array([253, 241, 224], dtype=np.float32)
    bottom = np.array([252, 223, 208], dtype=np.float32)
    skin_rgb = np.zeros((H, W, 3), dtype=np.float32)
    for y in range(H):
        if y < 332:
            k = np.clip((y - 290) / 42, 0, 1)
            skin_rgb[y, :, :] = top * (1 - k) + mid * k
        else:
            k = np.clip((y - 332) / 38, 0, 1)
            skin_rgb[y, :, :] = mid * (1 - k) + bottom * k
    skin = np.dstack([skin_rgb, np.asarray(mask, dtype=np.uint8)])
    overlay = Image.fromarray(skin.astype(np.uint8), "RGBA")

    lash = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    draw = ImageDraw.Draw(lash)
    lash_color = (72, 22, 27, 255)
    for eye in EYES:
        outer, inner = eye["outer"], eye["inner"]
        mid_y = (outer[1] + inner[1]) / 2
        if kind == "happy":
            ctrl = ((outer[0] + inner[0]) / 2, mid_y - 20)
        elif kind == "half":
            ctrl = ((outer[0] + inner[0]) / 2, mid_y + 7)
        else:
            ctrl = ((outer[0] + inner[0]) / 2, mid_y + 12)
        pts = bezier(outer, ctrl, inner, np.linspace(0, 1, 80)) * SS
        draw.line([tuple(p) for p in pts], fill=lash_color, width=5 * SS, joint="curve")
        d = eye["lash_dir"]
        if kind == "closed":
            for off, length in ((0.0, 10), (0.18, 8), (0.36, 6)):
                p = bezier(outer, ctrl, inner, np.array([off]))[0]
                draw.line([tuple(p * SS), tuple((p + np.array([d * length * 0.55, -length])) * SS)], fill=lash_color, width=4 * SS)
        elif kind == "happy":
            for off, length in ((0.0, 10), (0.2, 8), (0.42, 6)):
                p = bezier(outer, ctrl, inner, np.array([off]))[0]
                draw.line([tuple(p * SS), tuple((p + np.array([d * length * 0.5, -length])) * SS)], fill=lash_color, width=4 * SS)
        else:
            ox, oy = outer
            draw.line([(ox * SS, oy * SS), ((ox + d * 8) * SS, (oy - 7) * SS)], fill=lash_color, width=4 * SS)
    lash = lash.resize((W, H), Image.Resampling.LANCZOS)
    overlay.alpha_composite(lash)
    return overlay


def save_layer(name, data):
    Image.fromarray(np.asarray(data, dtype=np.uint8), "RGBA").save(OUT / f"{name}.png", optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    arr = load_art()
    parts = build_limbs(arr)
    for key, name in (("body", "body"), ("armL", "arm-left"), ("armR", "arm-right"), ("legL", "leg-left"), ("legR", "leg-right")):
        data = parts[key] if key == "body" else arr.copy()
        if key != "body":
            data = np.where(parts[key][..., None], arr, 0)
        save_layer(name, data)
    hair = build_hair_mask(arr)
    for kind, name in (("closed", "eyes-blink"), ("half", "eyes-half"), ("happy", "eyes-happy")):
        build_eye_overlay(kind, hair).save(OUT / f"{name}.png", optimize=True)
    manifest = {
        "canvas": [W, H],
        "source": "assets/pet/xiaoxi-2x.png",
        "generator": "scripts/build-rig-assets.py",
        "layers": ["leg-left", "leg-right", "body", "arm-left", "arm-right", "eyes-blink", "eyes-half", "eyes-happy"],
        "pivots": {"armLeft": [196, 494], "armRight": [347, 494], "legLeft": [236, 675], "legRight": [309, 675]},
        "note": "Static illustration cut into independent layers; authoring/manual redraw can replace any layer later.",
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Rig assets written to", OUT)


if __name__ == "__main__":
    main()
