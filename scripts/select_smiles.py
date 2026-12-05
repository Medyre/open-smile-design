# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy", "pillow"]
# ///
"""Pick photos that show a real smile, for the panel and for tuning.

Writes name lists (no pixels) into $SMILE_PRIVATE_FIXTURES/panel/:
  easyportrait-smile.txt  - real faces, chosen by their teeth/lip masks
  sfhq-smile-candidates.txt - synthetic faces, chosen by a crude bright-band
                              test; a person confirms them on a contact sheet
                              and the confirmed ones go to sfhq-smile.txt

A real smile here: the teeth span at least 60 % of the mouth width, the
opening is at least 0.16 of its width tall, teeth cover at least 35 % of the
lips+teeth area, and both eyes are visible with similar areas (near frontal).

Run: uv run scripts/select_smiles.py [--sfhq-limit 2000]
"""

import argparse
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image

LIPS, TEETH, EYE_L, EYE_R = 7, 8, 5, 6


def easyportrait_score(mask: np.ndarray):
    teeth = mask == TEETH
    mouth = teeth | (mask == LIPS)
    if teeth.sum() < 4000 or mouth.sum() == 0:
        return None
    ty, tx = np.nonzero(teeth)
    my, mx = np.nonzero(mouth)
    mouth_w = mx.max() - mx.min() + 1
    teeth_w = tx.max() - tx.min() + 1
    teeth_h = ty.max() - ty.min() + 1
    el, er = (mask == EYE_L).sum(), (mask == EYE_R).sum()
    if min(el, er) == 0 or min(el, er) / max(el, er) < 0.6:
        return None
    width_share = teeth_w / mouth_w
    height_ratio = teeth_h / teeth_w
    area_share = teeth.sum() / mouth.sum()
    if width_share < 0.6 or height_ratio < 0.16 or area_share < 0.35:
        return None
    return width_share * area_share


def sfhq_score(path: Path):
    im = Image.open(path).convert("RGB")
    w, h = im.size
    # Aligned faces: the mouth sits near the lower middle of the frame.
    box = (int(0.30 * w), int(0.64 * h), int(0.70 * w), int(0.88 * h))
    a = np.asarray(im.crop(box).resize((200, 120))).astype(np.float32) / 255
    r, g = a[..., 0], a[..., 1]
    mx, mn = a.max(axis=2), a.min(axis=2)
    sat = (mx - mn) / np.maximum(mx, 1e-3)
    red = r - g
    lip = red > max(np.quantile(red, 0.85), 0.12)
    pale = (mx > 0.42) & (red < 0.07) & (sat < 0.32)
    # A tooth pixel has lip within 18 rows above and 24 rows below it.
    up = np.zeros_like(lip)
    down = np.zeros_like(lip)
    for k in range(1, 19):
        up[k:] |= lip[:-k]
    for k in range(1, 25):
        down[:-k] |= lip[k:]
    teeth = pale & up & down
    if teeth.sum() < 250:
        return None
    cols = teeth.any(axis=0)
    xs = np.nonzero(cols)[0]
    span = (xs.max() - xs.min() + 1) / teeth.shape[1]
    fill = cols.sum() / (xs.max() - xs.min() + 1)
    if span < 0.28 or fill < 0.7:
        return None
    return float(teeth.sum())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sfhq-limit", type=int, default=5000)
    args = ap.parse_args()
    root = os.environ.get("SMILE_PRIVATE_FIXTURES")
    if not root:
        sys.exit("Set SMILE_PRIVATE_FIXTURES")
    root = Path(root).expanduser()
    out = root / "panel"
    out.mkdir(exist_ok=True)

    ep = root / "faces-easyportrait"
    picked = []
    for png in sorted((ep / "val").glob("*.png")):
        if not (ep / f"{png.stem}.jpg").exists():
            continue
        s = easyportrait_score(np.asarray(Image.open(png)))
        if s is not None:
            picked.append((s, png.stem))
    picked.sort(reverse=True)
    (out / "easyportrait-smile.txt").write_text("".join(f"{n}\n" for _, n in picked))
    print(f"easyportrait: {len(picked)} smiles")

    cands = []
    for jpg in sorted((root / "faces-sfhq").glob("*.jpg"))[: args.sfhq_limit]:
        s = sfhq_score(jpg)
        if s is not None:
            cands.append((s, jpg.name))
    cands.sort(reverse=True)
    (out / "sfhq-smile-candidates.txt").write_text("".join(f"{n}\n" for _, n in cands))
    print(f"sfhq: {len(cands)} candidates")


if __name__ == "__main__":
    main()
