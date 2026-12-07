"""Token pictures cut for the round border: every creature's and person's picture in assets/imagens/ becomes a square
assets/tokens/recortes/<same name>.webp framed on what is drawn, so the ring never cuts a head or a tail.

    python -I tools/tokens.py [--sheet <folder>] [--only <id or name>,...]

The ring's shader fits a square picture to its inner circle. A picture that is not square was cut by it on the
short side: a wide creature lost its head and tail. Here the subject (what is not the white or empty ground) is found
and framed:
- a creature on an empty ground, as wide as tall or wider: the whole of it inside the circle;
- a figure much taller than wide (a person standing): the head and chest, from the top;
- a painting that fills the picture (no ground to tell the subject by): the square of the short side, from the top
  when tall, from the middle when wide.
`FRAMES` overrides a picture by hand: (center x, center y, side) as fractions of the width and height of the picture.
tools/build.mjs uses the cut for the token (`prototypeToken.texture.src`); the sheet keeps the whole picture.
"""
import json, re, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / "assets" / "imagens", ROOT / "assets" / "tokens" / "recortes"
DATA = ROOT / "src" / "data"
ROLL20 = re.compile(r"https://files\.d20\.io/images/(\d+)/")
SIDE, QUALITY = 512, 88
# Fixed by eye (fractions of width, height; side as a fraction of the short side)
FRAMES = {}


def subject(im):
    """The mask of what is drawn, or None for a painting that fills the picture (no plain ground to tell it by).
    The ground is the color of the border (transparent, white, cream, light gray…) when nearly all of it is one."""
    a = np.asarray(im.convert("RGBA")).astype(np.int16)
    alpha = a[..., 3] > 24
    edge = np.concatenate([a[:3].reshape(-1, 4), a[-3:].reshape(-1, 4), a[:, :3].reshape(-1, 4), a[:, -3:].reshape(-1, 4)])
    seen = edge[edge[:, 3] > 24]
    if len(seen) < 0.5 * len(edge):
        return alpha  # transparent ground
    ground = np.median(seen[:, :3], axis=0)
    near = np.abs(seen[:, :3] - ground).max(axis=1) <= 28
    if near.mean() < 0.8:
        return None
    return alpha & (np.abs(a[..., :3] - ground).max(axis=2) > 34)


def bbox(mask):
    """The box of the subject, ignoring stray specks (rows or columns with almost nothing)."""
    h, w = mask.shape
    rows, cols = mask.sum(axis=1), mask.sum(axis=0)
    ys = np.where(rows > max(2, w * 0.004))[0]
    xs = np.where(cols > max(2, h * 0.004))[0]
    if not len(ys) or not len(xs):
        return 0, 0, w, h
    return xs[0], ys[0], xs[-1] + 1, ys[-1] + 1


def frame(im, name):
    """(left, top, side) of the square to cut, in pixels (it may go past the picture: the rest is empty)."""
    w, h = im.size
    if name in FRAMES:
        cx, cy, s = FRAMES[name]
        side = s * min(w, h)
        return cx * w - side / 2, cy * h - side / 2, side
    mask = subject(im)
    if mask is None:
        side = min(w, h)
        return (w - side) / 2, (0 if h > w else (h - side) / 2), side
    x0, y0, x1, y1 = bbox(mask)
    bw, bh = x1 - x0, y1 - y0
    ratio = bh / max(bw, 1)
    if ratio > 1.45:
        # Taller than wide: from the top, as much of it as keeps it big (a person standing shows head and chest).
        # The column is the middle of what is drawn in the upper part
        f = np.interp(ratio, [1.45, 2.0, 2.8], [1.0, 0.85, 0.58])
        side = min(max(bw * 1.08, bh * f), bh * 1.04)
        band = mask[y0:y0 + max(1, int(side * 0.45)), :]
        cols = band.sum(axis=0)
        xs = np.where(cols > max(1, cols.max() * 0.05))[0]
        cx = (xs[0] + xs[-1] + 1) / 2 if len(xs) else (x0 + x1) / 2
        return cx - side / 2, y0 - side * 0.05, side
    # Whole subject inside the circle: the radius that holds nearly all of it, from the middle of its box
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    yy, xx = np.nonzero(mask[y0:y1, x0:x1])
    d = np.hypot(xx + x0 + 0.5 - cx, yy + y0 + 0.5 - cy)
    r = np.percentile(d, 99.6) if len(d) else max(bw, bh) / 2
    r = max(r, max(bw, bh) / 2 * 0.9) * 1.04
    return cx - r, cy - r, 2 * r


def cut(src):
    im = Image.open(src).convert("RGBA")
    left, top, side = frame(im, src.stem)
    canvas = Image.new("RGBA", (round(side), round(side)), (255, 255, 255, 0))
    canvas.paste(im, (round(-left), round(-top)), im)
    return canvas.resize((SIDE, SIDE), Image.LANCZOS)


def sheet(cuts, folder):
    """Contact sheets: each cut inside the circle the ring shows, to check by eye."""
    folder.mkdir(parents=True, exist_ok=True)
    T, per = 160, 48
    for k in range(0, len(cuts), per):
        page = cuts[k:k + per]
        img = Image.new("RGB", (8 * T, ((len(page) + 7) // 8) * (T + 14)), (200, 120, 110))
        dr = ImageDraw.Draw(img)
        for i, (name, c) in enumerate(page):
            x, y = (i % 8) * T, (i // 8) * (T + 14)
            disc = Image.new("RGBA", (T - 8, T - 8), (255, 255, 255, 255))
            disc.alpha_composite(c.resize((T - 8, T - 8), Image.LANCZOS))
            m = Image.new("L", disc.size, 0)
            ImageDraw.Draw(m).ellipse((0, 0, T - 9, T - 9), fill=255)
            img.paste(disc.convert("RGB"), (x + 4, y + 4), m)
            dr.text((x + 4, y + T - 4), name, fill=(0, 0, 0))
        img.save(folder / f"recortes-{k // per + 1:02d}.png")


def tokens():
    """Picture id → name, for the creatures of the Bestiary and the people (src/data)."""
    found = {}
    pairs = [(c["name"], c.get("img")) for c in json.loads((DATA / "bestiario.json").read_text(encoding="utf8"))["criaturas"]]
    pairs += list(json.loads((DATA / "retratos.json").read_text(encoding="utf8")).items())
    for name, url in pairs:
        m = ROLL20.match(url or "")
        if m and (SRC / f"{m.group(1)}.webp").exists():
            found.setdefault(m.group(1), name)
    return found


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cuts = []
    only = sys.argv[sys.argv.index("--only") + 1].split(",") if "--only" in sys.argv else None
    for iid, name in sorted(tokens().items(), key=lambda kv: kv[1]):
        if only and iid not in only and name not in only:
            continue
        c = cut(SRC / f"{iid}.webp")
        c.save(OUT / f"{iid}.webp", "WEBP", quality=QUALITY, method=4)
        cuts.append((f"{name[:20]} {iid}", c))
    print(f"{len(cuts)} recortes em {OUT.relative_to(ROOT)}")
    if "--sheet" in sys.argv:
        sheet(cuts, Path(sys.argv[sys.argv.index("--sheet") + 1]))


if __name__ == "__main__":
    main()
