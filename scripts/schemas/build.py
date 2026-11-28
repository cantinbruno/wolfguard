"""Génère les schémas de documentation/ (PNG) à partir des définitions de posters.py.

Usage : python scripts/schemas/build.py   (nécessite Playwright pour Python et Chromium)
Chaque schéma est une page HTML autonome rendue en image ; seuls les PNG sont publiés dans documentation/.
"""
import html
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
from posters import POSTERS  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'documentation'
CSS = (Path(__file__).parent / 'style.css').read_text(encoding='utf-8')

esc = lambda text: html.escape(str(text), quote=False)
rich = lambda text: esc(text).replace('&lt;b&gt;', '<b>').replace('&lt;/b&gt;', '</b>').replace('&lt;br&gt;', '<br>').replace('&lt;code&gt;', '<code>').replace('&lt;/code&gt;', '</code>')


def node(item):
    tone = item.get('tone', 'blue')
    num = f'<span class="num">{esc(item["num"])}</span>' if item.get('num') else ''
    lines = ''.join(f'<li>{rich(line)}</li>' for line in item.get('lines', []))
    note = f'<p class="note">{rich(item["note"])}</p>' if item.get('note') else ''
    return f'<div class="node {tone}"><h3>{num}{rich(item["title"])}</h3>{("<ul>" + lines + "</ul>") if lines else ""}{note}</div>'


def block(part):
    kind = part['kind']
    if kind == 'flow':
        cells = []
        for index, item in enumerate(part['items']):
            cells.append(node(item))
            if index < len(part['items']) - 1:
                label = item.get('arrow', '')
                cells.append(f'<div class="arrow"><span>{rich(label)}</span><svg viewBox="0 0 60 24"><path d="M2 12h50M42 3l12 9-12 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div>')
        return f'<div class="flow">{"".join(cells)}</div>'
    if kind == 'grid':
        cols = part.get('cols', 3)
        return f'<div class="grid c{cols}">{"".join(node(item) for item in part["items"])}</div>'
    if kind == 'title':
        return f'<h2>{rich(part["text"])}</h2>'
    if kind == 'chips':
        return '<div class="chips">' + ''.join(f'<div class="chip {c.get("tone", "blue")}"><b>{rich(c["big"])}</b><span>{rich(c["small"])}</span></div>' for c in part['items']) + '</div>'
    if kind == 'table':
        head = ''.join(f'<th>{rich(h)}</th>' for h in part['head'])
        rows = ''.join('<tr>' + ''.join(f'<td>{rich(c)}</td>' for c in row) + '</tr>' for row in part['rows'])
        return f'<table><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table>'
    if kind == 'callout':
        return f'<div class="callout {part.get("tone", "amber")}">{rich(part["text"])}</div>'
    if kind == 'lanes':
        lanes = ''
        for lane in part['items']:
            lanes += f'<div class="lane"><div class="lane-title {lane.get("tone", "blue")}">{rich(lane["title"])}</div>' + ''.join(f'<div class="step">{rich(s)}</div>' for s in lane['steps']) + '</div>'
        return f'<div class="lanes">{lanes}</div>'
    raise ValueError(kind)


def page(poster):
    body = ''.join(block(part) for part in poster['parts'])
    return f'<!doctype html><meta charset="utf-8"><style>{CSS}</style><body><main><header><h1>{rich(poster["title"])}</h1><p>{rich(poster["subtitle"])}</p></header>{body}<footer>WolfGuard · documentation</footer></main></body>'


def main():
    OUT.mkdir(exist_ok=True)
    only = set(sys.argv[1:])
    with sync_playwright() as p:
        browser = p.chromium.launch()
        view = browser.new_page(device_scale_factor=2, viewport={'width': 1800, 'height': 900})
        for poster in POSTERS:
            if only and poster['file'] not in only:
                continue
            view.set_content(page(poster))
            view.locator('main').screenshot(path=str(OUT / f'{poster["file"]}.png'))
            print('ok', poster['file'])
        browser.close()


if __name__ == '__main__':
    main()
