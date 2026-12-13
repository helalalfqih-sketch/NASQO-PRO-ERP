#!/usr/bin/env python3
"""Render actual exported PDF files for review, with no OCR and no data changes."""
from __future__ import annotations

import glob
import hashlib
import json
from pathlib import Path

import pymupdf

OUT = Path("qa-export-evidence/pdf-renders")
OUT.mkdir(parents=True, exist_ok=True)
results = []
for filename in ("inventory-north.pdf", "purchases-scoped.pdf"):
    paths = list(Path("test-results").glob(f"**/{filename}"))
    if len(paths) != 1:
        raise AssertionError(f"Expected one exported PDF file for {filename}, got {len(paths)}")
    path = paths[0]
    raw = path.read_bytes()
    assert raw.startswith(b"%PDF-") and b"%%EOF" in raw[-2048:], filename
    doc = pymupdf.open(path)
    if len(doc) < 1 or doc.is_encrypted:
        raise AssertionError(f"PDF unreadable: {filename}")
    rendered = []
    for index in range(min(2, len(doc))):
        page = doc[index]
        if not page.get_images(full=True):
            raise AssertionError(f"Exported document page has no rendered image content: {filename}/{index}")
        pix = page.get_pixmap(matrix=pymupdf.Matrix(1, 1), alpha=False)
        rgb = pix.samples
        samples = range(0, len(rgb) - 2, 60)
        nonwhite = sum(1 for p in samples if min(rgb[p:p + 3]) < 240)
        total = len(samples)
        fraction = nonwhite / max(1, total)
        if fraction < 0.002:
            raise AssertionError(f"Exported PDF appears blank: {filename}, page {index + 1}: {fraction}")
        png = OUT / f"{Path(filename).stem}-page-{index + 1}.png"
        pix.save(png)
        rendered.append({
            "page": index + 1, "width": pix.width, "height": pix.height,
            "nonWhiteSampleFraction": fraction,
            "pngSHA256": hashlib.sha256(png.read_bytes()).hexdigest(),
            "embeddedImages": len(page.get_images(full=True)),
        })
    results.append({
        "original": str(path), "pdfSHA256": hashlib.sha256(raw).hexdigest(),
        "pdfSize": len(raw), "pageCount": len(doc), "pagesRendered": rendered,
        "contentAcceptance": "VISUAL_RENDER_AND_NONBLANK_ONLY; exact monetary values separately verified from source-scoped XLSX and SQLite",
    })
    doc.close()

report = OUT / "pdf-render-manifest.json"
report.write_text(json.dumps({"source": "actual Playwright downloaded PDF bytes", "files": results}, indent=2, ensure_ascii=False), encoding="utf-8")
print(report.read_text(encoding="utf-8"))
