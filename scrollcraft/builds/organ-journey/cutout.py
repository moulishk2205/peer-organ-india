"""Cut each organ photo out of its background and export a centred RGBA WebP.

Background = pixels connected to the image border that look like background:
  heart  : near-black
  others : low chroma and light (white studio backdrop, soft floor shadow, or a fake
           transparency checkerboard). The organs are saturated reds and pinks, so chroma
           separates them cleanly; the kidney's cream ureter is protected by a lower threshold.
Edges are eroded one pixel (removes the light halo), feathered, and colour-decontaminated.

If source-4x/<name>.png exists (made by upscale.py with Real-ESRGAN), it is used instead of the
original JPEG, and two sizes are exported: out/<name>.webp (900 px, phones) and out/hd/<name>.webp
(1600 px, desktop and high density screens).
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as ndi

SRC = Path(__file__).parent / 'source'
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / 'out'
OUT.mkdir(parents=True, exist_ok=True)
SIZES = {'': 900, 'hd': 1600}  # output canvases (square), by subfolder
UP = Path(__file__).parent / 'source-4x'
FILL = 0.82         # organ occupies this share of the canvas' longer side


def bg_candidates(rgb: np.ndarray, kind: str) -> np.ndarray:
    r, g, b = [rgb[..., i].astype(np.int16) for i in range(3)]
    mx = np.maximum(np.maximum(r, g), b)
    mn = np.minimum(np.minimum(r, g), b)
    chroma = mx - mn
    if kind == 'dark':
        return mx < 38
    # light, colourless backdrop (white, light grey checker, soft grey shadow)
    return (chroma < 16) & (mn > 150)


def cut(name: str, kind: str):
    up = UP / f'{name}.png'
    im = Image.open(up if up.exists() else SRC / f'{name}.jpg').convert('RGB')
    k = max(1, round(im.width / 520))  # 4 for the upscaled sources
    rgb = np.asarray(im)
    cand = bg_candidates(rgb, kind)
    # keep only background regions that touch the border (flood fill from the edges)
    lab, _ = ndi.label(cand)
    border = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, border[border > 0])
    fg = ~bg
    # the largest connected foreground blob is the organ; drop specks (watermark letters on the backdrop)
    flab, n = ndi.label(fg)
    if n > 1:
        sizes = ndi.sum(fg, flab, range(1, n + 1))
        keep = 1 + int(np.argmax(sizes))
        fg = flab == keep
    fg = ndi.binary_fill_holes(fg)
    fg = ndi.binary_erosion(fg, iterations=k)
    alpha = Image.fromarray((fg * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.1 * k))
    a = np.asarray(alpha).astype(np.float32) / 255.0
    # decontaminate: pull edge pixels away from the backdrop colour
    bgc = np.array([0, 0, 0] if kind == 'dark' else [255, 255, 255], dtype=np.float32)
    c = rgb.astype(np.float32)
    edge = (a > 0.02) & (a < 0.98)
    safe = np.clip(a, 0.35, 1.0)[..., None]
    c[edge] = np.clip((c[edge] - bgc * (1 - safe[edge])) / safe[edge], 0, 255)
    rgba = np.dstack([c.astype(np.uint8), (a * 255).astype(np.uint8)])
    out = Image.fromarray(rgba, 'RGBA')
    bbox = out.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
    out = out.crop(bbox)
    w, h = out.size
    for sub, size in SIZES.items():
        scale = (size * FILL) / max(w, h)
        o = out.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
        if k > 1:
            # a light unsharp mask on colour only, after the downscale
            rgb_s = o.convert('RGB').filter(ImageFilter.UnsharpMask(radius=1.0, percent=35, threshold=2))
            o = Image.merge('RGBA', (*rgb_s.split(), o.getchannel('A')))
        canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        canvas.paste(o, ((size - o.width) // 2, (size - o.height) // 2), o)
        d = OUT / sub if sub else OUT
        d.mkdir(parents=True, exist_ok=True)
        canvas.save(d / f'{name}.webp', 'WEBP', quality=92, method=6)
        if not sub:
            canvas.save(OUT / f'{name}-check.png')
        print(name, sub or 'base', 'source', im.size, 'organ', o.size, flush=True)

for name, kind in [('heart', 'dark'), ('kidney', 'light'), ('liver', 'light'), ('lungs', 'light')]:
    cut(name, kind)
