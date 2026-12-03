"""Bring the Roll20 pictures home: every files.d20.io link in src/data/*.json is downloaded once and saved as
assets/imagens/<Roll20 image id>.webp, so the compendiums never depend on Roll20 keeping the file.

    python -I tools/imagens.py <download folder>

The raw downloads stay in the folder given (outside the repository); a picture already converted is skipped, so the
script can be run again after new links appear. tools/build.mjs swaps each link for the local file (`localImage`).
"""
import json, re, sys, time, urllib.request
from pathlib import Path
from PIL import Image, ImageSequence

ROOT = Path(__file__).resolve().parent.parent
DATA, OUT = ROOT / "src" / "data", ROOT / "assets" / "imagens"
LINK = re.compile(r"https://files\.d20\.io/images/(\d+)/[^\"'\s)]+")
MAX_SIDE, QUALITY = 1024, 85


def links():
    found = {}
    for f in sorted(DATA.glob("*.json")):
        for m in LINK.finditer(f.read_text(encoding="utf8")):
            found.setdefault(m.group(1), m.group(0))
    return found


def biggest(url):
    """Roll20 keeps the same picture as thumb/med/max/original: ask for the original first."""
    base = re.sub(r"/(thumb|med|max|original)\.(\w+)(\?.*)?$", "", url)
    ext = re.search(r"\.(\w+)(\?.*)?$", url).group(1)
    return [f"{base}/original.{ext}", f"{base}/max.{ext}", url]


def fetch(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (image archiver)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        dest.write_bytes(r.read())


def convert(src, dest):
    with Image.open(src) as im:
        frames = getattr(im, "n_frames", 1)
        if frames > 1:  # animated: keep every frame
            shots = []
            for fr in ImageSequence.Iterator(im):
                fr = fr.convert("RGBA")
                fr.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
                shots.append(fr)
            shots[0].save(dest, "WEBP", save_all=True, append_images=shots[1:], quality=QUALITY,
                          duration=im.info.get("duration", 100), loop=0)
            return
        mode = "RGBA" if (im.mode in ("RGBA", "LA", "P") and ("transparency" in im.info or im.mode != "P")) else "RGB"
        im = im.convert(mode)
        im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        im.save(dest, "WEBP", quality=QUALITY, method=6)


def main():
    raw = Path(sys.argv[1]).resolve()
    raw.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    failed = []
    todo = links()
    for k, (iid, url) in enumerate(todo.items(), 1):
        dest = OUT / f"{iid}.webp"
        if dest.exists():
            continue
        src = raw / iid
        try:
            if not src.exists():
                for u in biggest(url):
                    try:
                        fetch(u, src)
                        break
                    except Exception:
                        time.sleep(0.3)
                else:
                    raise RuntimeError("nenhum tamanho baixou")
            convert(src, dest)
            print(f"{k}/{len(todo)} {iid}")
        except Exception as e:
            failed.append((iid, url, str(e)))
            print(f"! {iid} {url}: {e}")
    print(f"{len(todo)} links, {len(list(OUT.glob('*.webp')))} imagens locais, {len(failed)} falhas")
    for f in failed:
        print("FALHA", *f)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
