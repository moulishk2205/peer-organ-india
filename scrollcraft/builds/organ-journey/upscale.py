"""4x upscale of the source photos with Real-ESRGAN (x4plus), locally on the CPU, in overlapping tiles.
Usage: python -I upscale.py   (reads source/*.jpg, writes source-4x/*.png)"""
import sys, time
from pathlib import Path
import numpy as np, torch
from PIL import Image
from spandrel import ModelLoader

HERE = Path(__file__).parent
model = ModelLoader().load_from_file(str(HERE / 'models' / 'RealESRGAN_x4plus.pth')).eval()
torch.set_num_threads(max(1, torch.get_num_threads()))
OUT = HERE / 'source-4x'; OUT.mkdir(exist_ok=True)
TILE, PAD, S = 160, 16, 4

def run(img: np.ndarray) -> np.ndarray:
    h, w, _ = img.shape
    x = torch.from_numpy(img).permute(2, 0, 1).float().div(255).unsqueeze(0)
    out = torch.zeros(1, 3, h * S, w * S)
    for y0 in range(0, h, TILE):
        for x0 in range(0, w, TILE):
            y1, x1 = min(y0 + TILE, h), min(x0 + TILE, w)
            ya, xa, yb, xb = max(0, y0 - PAD), max(0, x0 - PAD), min(h, y1 + PAD), min(w, x1 + PAD)
            with torch.inference_mode():
                t = model(x[:, :, ya:yb, xa:xb])
            out[:, :, y0 * S:y1 * S, x0 * S:x1 * S] = t[:, :, (y0 - ya) * S:(y0 - ya + y1 - y0) * S, (x0 - xa) * S:(x0 - xa + x1 - x0) * S]
    return (out.clamp(0, 1)[0].permute(1, 2, 0).numpy() * 255 + 0.5).astype(np.uint8)

for name in sys.argv[1:] or ['heart', 'kidney', 'liver', 'lungs']:
    t0 = time.time()
    img = np.array(Image.open(HERE / 'source' / f'{name}.jpg').convert('RGB'))
    res = run(img)
    Image.fromarray(res).save(OUT / f'{name}.png')
    print(name, img.shape[:2], '->', res.shape[:2], f'{time.time() - t0:.0f}s', flush=True)
