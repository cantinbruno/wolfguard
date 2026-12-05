"""Génère schema.png à la racine à partir de diagrams.py (Playwright pour Python et Chromium requis)."""
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
from diagrams import DIAGRAMS  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(device_scale_factor=1.5, viewport={'width': 2000, 'height': 1000})
        for name, build in DIAGRAMS:
            canvas = build()
            page.set_content(f'<html><body style="margin:0">{canvas.render()}</body></html>')
            page.locator('svg').screenshot(path=str(OUT / f'{name}.png'))
            print('ok', name, canvas.w, canvas.h)
        browser.close()


if __name__ == '__main__':
    main()
