"""Split the final 2D illustration into animation layers.

Produces transparent limbs, underarm fill patches, hand-drawn strike arms,
and eyelid overlays. Requires Pillow + numpy. Input is the 540x800 artwork.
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


ARM_POLYGONS = {
    "left": [
        [(206, 479), (186, 480), (168, 486), (153, 495), (143, 509), (138, 523),
         (138, 537), (144, 548), (157, 555), (176, 561), (196, 561), (204, 552),
         (210, 538), (214, 520), (214, 500)],
        [(140, 540), (162, 541), (170, 552), (171, 568), (164, 579), (155, 589),
         (140, 590), (121, 582), (116, 570), (118, 558), (127, 554), (135, 550)],
    ],
    "right": [
        [(334, 479), (354, 480), (372, 486), (387, 495), (397, 509), (402, 523),
         (402, 537), (396, 548), (383, 555), (364, 561), (344, 561), (336, 552),
         (330, 538), (326, 520), (326, 500)],
        [(400, 540), (378, 541), (370, 552), (369, 568), (376, 579), (385, 589),
         (400, 590), (419, 582), (424, 570), (422, 558), (413, 554), (405, 550)],
    ],
}


def polygon_mask(polygons, scale=3):
    """Anti-aliased filled polygons in original image coordinates."""
    m = Image.new("L", (W * scale, H * scale), 0)
    draw = ImageDraw.Draw(m)
    for poly in polygons:
        draw.polygon([(round(x * scale), round(y * scale)) for x, y in poly], fill=255)
    small = m.resize((W, H), Image.Resampling.LANCZOS)
    return np.asarray(small) > 24


def build_underarm(arr, arm_l, arm_r):
    """Fill the arm holes with nearby hair texture, blending into dark navy cloth."""
    rgb = arr[..., :3].astype(np.float32)
    alpha = arr[..., 3]
    fill = rgb.copy()
    navy = np.array([42, 60, 112], dtype=np.float32)
    for mask, side in ((arm_l, "left"), (arm_r, "right")):
        ys, xs = np.where(mask)
        xmin, xmax = xs.min(), xs.max()
        for y in range(ys.min(), ys.max() + 1):
            row_xs = np.where(mask[y])[0]
            for x in row_xs:
                if side == "left":
                    sx = 2 * xmin - x
                    k = int(np.clip(sx, 0, W - 1))
                    while k < W - 1 and alpha[y, k] < 240:
                        k += 1
                    t = np.clip((x - (xmin + 34)) / 55, 0, 1)
                else:
                    sx = 2 * xmax - x
                    k = int(np.clip(sx, 0, W - 1))
                    while k > 0 and alpha[y, k] < 240:
                        k -= 1
                    t = np.clip(((xmax - 39) - x) / 55, 0, 1)
                col = rgb[y, k] if alpha[y, k] >= 240 else navy
                fill[y, x] = col * (1 - t) + navy * t
    blurred = Image.fromarray(np.clip(fill, 0, 255).astype(np.uint8), "RGB").filter(ImageFilter.GaussianBlur(0.8))
    fill = np.asarray(blurred).astype(np.float32)
    result = {}
    for side, mask in (("left", arm_l), ("right", arm_r)):
        layer = arr.copy()
        layer[..., :3] = fill.astype(np.int16)
        layer = np.where(mask[..., None], layer, 0)
        result[side] = layer
    return result


def build_limbs(arr):
    rgb = arr[..., :3]
    alpha = arr[..., 3] > 120

    def near_color(target, tol):
        t = np.array(target)
        return np.sqrt(((rgb - t) ** 2).sum(axis=2)) < tol

    skin = (rgb[..., 0] > 210) & (rgb[..., 1] > 140) & (rgb[..., 1] < 235) & (rgb[..., 2] < 220) & (rgb[..., 0] - rgb[..., 2] > 25)
    white = (rgb.min(axis=-1) > 165) & ((rgb.max(axis=-1) - rgb.min(axis=-1)) < 60)

    arm_l = polygon_mask(ARM_POLYGONS["left"]) & (arr[..., 3] > 0)
    arm_r = polygon_mask(ARM_POLYGONS["right"]) & (arr[..., 3] > 0)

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

    # The underarm layers cover these holes when the arms leave the rest pose.
    base = arr.copy()
    base[arm_l | arm_r | leg_l | leg_r, 3] = 0
    underarm = build_underarm(arr, arm_l, arm_r)
    return {
        "armL": arm_l, "armR": arm_r, "legL": leg_l, "legR": leg_r,
        "body": base, "underarm": underarm,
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


def build_strike_arms():
    """Draw a clearly extended left straight-punch arm; right is its mirror."""
    scale = 4
    x0, y0, x1, y1 = 20, 430, 250, 560
    pw, ph = x1 - x0, y1 - y0
    bg = Image.new("RGBA", (pw * scale, ph * scale), (0, 0, 0, 0))
    d = ImageDraw.Draw(bg)

    def P(x, y):
        return ((x - x0) * scale, (y - y0) * scale)

    sleeve = [
        (207, 457), (186, 453), (160, 454), (137, 458), (116, 463), (103, 469),
        (105, 488), (126, 495), (148, 505), (170, 519), (187, 527), (204, 523),
        (216, 507), (221, 485), (215, 467),
    ]
    pts = [P(*p) for p in sleeve]
    d.polygon(pts, fill=(17, 39, 79, 255))
    inner_mask = Image.new("L", bg.size, 0)
    ImageDraw.Draw(inner_mask).polygon(
        [P(196, 462), P(179, 458), P(158, 459), P(138, 463), P(118, 469), P(108, 475),
         P(110, 486), P(130, 491), P(150, 500), P(170, 513), P(187, 521), P(201, 518),
         P(210, 505), P(214, 485), P(210, 468)], fill=255)
    g = np.zeros((bg.height, bg.width, 4), dtype=np.uint8)
    top = np.array([82, 116, 177], dtype=np.float32)
    mid = np.array([57, 88, 152], dtype=np.float32)
    bot = np.array([33, 55, 110], dtype=np.float32)
    mask_arr = np.asarray(inner_mask)
    ys = np.arange(bg.height)[:, None]
    ty = np.clip((ys - (452 - y0) * scale) / ((527 - 452) * scale), 0, 1)
    col = np.where(ty < 0.5, top * (1 - ty * 2) + mid * (ty * 2), mid * (1 - (ty - 0.5) * 2) + bot * ((ty - 0.5) * 2))
    g[..., :3] = np.broadcast_to(np.clip(col, 0, 255).astype(np.uint8)[:, None, :], (bg.height, bg.width, 3))
    g[..., 3] = mask_arr
    bg = Image.alpha_composite(bg, Image.fromarray(g, "RGBA"))
    hi = Image.new("RGBA", bg.size, (0, 0, 0, 0))
    hd = ImageDraw.Draw(hi)
    hd.line([P(186, 462), P(160, 464), P(136, 468), P(120, 474)], fill=(124, 158, 214, 150), width=int(3.2 * scale), joint="curve")
    hi = hi.filter(ImageFilter.GaussianBlur(1.2 * scale))
    ha = np.asarray(hi).copy()
    ha[..., 3] = (ha[..., 3].astype(np.float32) * (mask_arr.astype(np.float32) / 255.0)).astype(np.uint8)
    bg = Image.alpha_composite(bg, Image.fromarray(ha, "RGBA"))
    d = ImageDraw.Draw(bg)
    d.line(pts + [pts[0]], fill=(15, 36, 72, 255), width=int(2.4 * scale), joint="curve")

    cuff_poly = [(94, 459), (109, 463), (115, 495), (100, 493), (91, 488), (90, 470)]
    cpts = [P(*p) for p in cuff_poly]
    d.polygon(cpts, fill=(243, 248, 255, 255))
    d.line(cpts + [cpts[0]], fill=(25, 50, 91, 255), width=int(2.3 * scale), joint="curve")
    d.line([P(103, 468), P(108, 493)], fill=(176, 205, 235, 220), width=int(4.5 * scale))

    fc = (63, 478)
    rx, ry = 25, 23

    def ell(cx, cy, rx_, ry_, fill):
        d.ellipse([P(cx - rx_, cy - ry_), P(cx + rx_, cy + ry_)], fill=fill)

    outline = (82, 38, 40, 255)
    ell(fc[0], fc[1], rx, ry, outline)
    ell(fc[0], fc[1], rx - 3, ry - 3, (249, 211, 198, 255))
    ell(fc[0] + 5, fc[1] + 6, rx - 8, ry - 8, (241, 173, 162, 255))
    ell(fc[0] - 2, fc[1] - 2, rx - 10, ry - 10, (255, 236, 223, 255))
    ell(79, 488, 10, 8, outline)
    ell(79, 487.5, 7, 5.5, (248, 201, 188, 255))
    ell(77, 486, 4, 3, (255, 232, 219, 255))
    for kx, ky, kw in ((66, 464, 7), (71, 469, 8), (74, 476, 8)):
        d.line([P(kx, ky), P(kx + kw, ky - 4)], fill=(196, 139, 129, 230), width=int(1.6 * scale))
    d.line([P(53, 491), P(64, 496)], fill=(195, 138, 128, 200), width=int(1.5 * scale))

    patch = bg.resize((pw, ph), Image.Resampling.LANCZOS)
    left_single = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    left_single.alpha_composite(patch, (x0, y0))
    # Second arm crosses from the right shoulder to the same side; both fists
    # stay visible and read as one two-handed punch.
    cross = left_single.transform(
        (W, H), Image.AFFINE,
        (1 / 1.45, 0, 196 - 347 / 1.45, 0, 1, -12),
        resample=Image.Resampling.BICUBIC,
    )
    punch_left = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    punch_left.alpha_composite(left_single)
    punch_left.alpha_composite(cross)
    punch_right = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    punch_right.alpha_composite(punch_left.transpose(Image.Transpose.FLIP_LEFT_RIGHT), (3, 0))
    return punch_left, punch_right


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
    for side in ("left", "right"):
        save_layer(f"underarm-{side}", parts["underarm"][side])
    punch_l, punch_r = build_strike_arms()
    punch_l.save(OUT / "punch-left.png", optimize=True)
    punch_r.save(OUT / "punch-right.png", optimize=True)
    hair = build_hair_mask(arr)
    for kind, name in (("closed", "eyes-blink"), ("half", "eyes-half"), ("happy", "eyes-happy")):
        build_eye_overlay(kind, hair).save(OUT / f"{name}.png", optimize=True)
    manifest = {
        "canvas": [W, H],
        "source": "assets/pet/xiaoxi-2x.png",
        "generator": "scripts/build-rig-assets.py",
        "layers": [
            "leg-left", "leg-right", "body", "underarm-left", "underarm-right",
            "arm-left", "arm-right", "punch-left", "punch-right",
            "eyes-blink", "eyes-half", "eyes-happy",
        ],
        "pivots": {"armLeft": [196, 494], "armRight": [347, 494], "legLeft": [236, 675], "legRight": [309, 675]},
        "note": "Static illustration cut into independent layers plus clean underarm fill and dedicated strike arms; authoring/manual redraw can replace any layer later.",
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("Rig assets written to", OUT)


if __name__ == "__main__":
    main()
