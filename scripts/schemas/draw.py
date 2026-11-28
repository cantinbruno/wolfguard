"""Petite bibliothèque SVG pour les schémas : boîtes, flèches étiquetées, diagrammes de séquence."""
import html

TONES = {
    'blue': ('#2563eb', '#eaf1ff'), 'green': ('#0f9d63', '#e5f7ee'), 'amber': ('#c27803', '#fff4dc'),
    'red': ('#d1394a', '#fde9ec'), 'violet': ('#7c4dff', '#f0ebff'), 'slate': ('#334766', '#e8edf5'),
    'gray': ('#8793a8', '#f1f3f7'),
}
INK, MUTED, LINE = '#0f1d33', '#52627d', '#c9d3e6'
FONT = "font-family=\"'Segoe UI','Inter',Arial,sans-serif\""


def esc(text):
    return html.escape(str(text), quote=False)


def text_width(text, size, bold=False):
    return len(text) * size * (0.58 if bold else 0.53)


class Canvas:
    def __init__(self, width, height, title, subtitle=''):
        self.w, self.h = width, height
        self.parts = []
        self.defs = []
        self.add(f'<rect width="{width}" height="{height}" fill="#f3f6fb"/>')
        self.add(f'<text x="48" y="64" {FONT} font-size="40" font-weight="750" fill="{INK}">{esc(title)}</text>')
        if subtitle:
            self.add(f'<text x="48" y="104" {FONT} font-size="21" fill="{MUTED}">{esc(subtitle)}</text>')
        self.marker_tones = set()

    def add(self, part):
        self.parts.append(part)

    def marker(self, color):
        key = color.strip('#')
        if key not in self.marker_tones:
            self.marker_tones.add(key)
            self.defs.append(f'<marker id="m{key}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="{color}"/></marker>')
        return f'url(#m{key})'

    # ---- éléments de base
    def label(self, x, y, text, size=18, color=INK, bold=False, anchor='start'):
        weight = 'font-weight="700"' if bold else ''
        text = str(text)
        if '**' in text:
            pieces = text.split('**')
            inner = ''.join(f'<tspan font-weight="700">{esc(p)}</tspan>' if i % 2 else esc(p) for i, p in enumerate(pieces))
        else:
            inner = esc(text)
        self.add(f'<text x="{x}" y="{y}" {FONT} font-size="{size}" {weight} fill="{color}" text-anchor="{anchor}" xml:space="preserve">{inner}</text>')

    def lines(self, x, y, items, size=18, color=INK, gap=None, anchor='start'):
        gap = gap or size * 1.4
        for i, item in enumerate(items):
            bold = item.startswith('**')
            self.label(x, y + i * gap, item, size, color, False, anchor)

    def zone(self, x, y, w, h, title, tone='slate', dashed=False):
        c, bg = TONES[tone]
        dash = ' stroke-dasharray="10 7"' if dashed else ''
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="22" fill="{bg}" fill-opacity=".55" stroke="{c}" stroke-width="2.5"{dash}/>')
        self.add(f'<text x="{x + 22}" y="{y + 36}" {FONT} font-size="21" font-weight="700" fill="{c}" letter-spacing="1">{esc(title.upper())}</text>')

    def box(self, x, y, w, h, title, lines=(), tone='blue', size=18, title_size=21):
        c, bg = TONES[tone]
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="#fff" stroke="{c}" stroke-width="2.5"/>')
        self.add(f'<path d="M{x} {y + 14}a14 14 0 0 1 14 -14h{w - 28}a14 14 0 0 1 14 14v{title_size + 16 - 14}h-{w}z" fill="{bg}"/>')
        self.add(f'<line x1="{x}" y1="{y + title_size + 16}" x2="{x + w}" y2="{y + title_size + 16}" stroke="{c}" stroke-opacity=".35"/>')
        self.label(x + 16, y + title_size + 3, title, title_size, INK, True)
        for i, line in enumerate(lines):
            self.label(x + 16, y + title_size + 16 + 28 + i * size * 1.45, line, size, INK)

    def pill(self, x, y, w, h, text, tone='blue', size=18, bold=True):
        c, bg = TONES[tone]
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{h / 2}" fill="{bg}" stroke="{c}" stroke-width="2"/>')
        self.label(x + w / 2, y + h / 2 + size * 0.35, text, size, INK, bold, 'middle')

    def cylinder(self, x, y, w, h, title, lines=(), tone='slate'):
        c, bg = TONES[tone]
        ry = 16
        self.add(f'<path d="M{x} {y + ry}v{h - 2 * ry}a{w / 2} {ry} 0 0 0 {w} 0v-{h - 2 * ry}" fill="#fff" stroke="{c}" stroke-width="2.5"/>')
        self.add(f'<ellipse cx="{x + w / 2}" cy="{y + ry}" rx="{w / 2}" ry="{ry}" fill="{bg}" stroke="{c}" stroke-width="2.5"/>')
        self.label(x + w / 2, y + ry * 2 + 28, title, 21, INK, True, 'middle')
        for i, line in enumerate(lines):
            self.label(x + w / 2, y + ry * 2 + 58 + i * 26, line, 17, MUTED, False, 'middle')

    def arrow(self, points, label='', tone='slate', dashed=False, both=False, label_at=0.5, size=17, width=3, lines=None):
        """Flèche orthogonale passant par `points`; l'étiquette est posée sur le segment le plus long."""
        c = TONES[tone][0] if tone in TONES else tone
        d = 'M' + ' L'.join(f'{px} {py}' for px, py in points)
        dash = ' stroke-dasharray="11 8"' if dashed else ''
        start = f' marker-start="{self.marker(c)}"' if both else ''
        self.add(f'<path d="{d}" fill="none" stroke="{c}" stroke-width="{width}" stroke-linejoin="round"{dash} marker-end="{self.marker(c)}"{start}/>')
        if label or lines:
            seg = max(range(len(points) - 1), key=lambda i: abs(points[i + 1][0] - points[i][0]) + abs(points[i + 1][1] - points[i][1]))
            (x1, y1), (x2, y2) = points[seg], points[seg + 1]
            mx, my = x1 + (x2 - x1) * label_at, y1 + (y2 - y1) * label_at
            rows = lines or [label]
            wmax = max(text_width(r, size) for r in rows) + 18
            hh = len(rows) * size * 1.35 + 8
            self.add(f'<rect x="{mx - wmax / 2}" y="{my - hh / 2}" width="{wmax}" height="{hh}" rx="8" fill="#fff" stroke="{c}" stroke-opacity=".5"/>')
            for i, r in enumerate(rows):
                self.label(mx, my - hh / 2 + size * 1.05 + 4 + i * size * 1.35, r, size, INK, False, 'middle')

    def tag(self, cx, cy, rows, tone='slate', size=16, bold_first=False):
        c = TONES[tone][0]
        wmax = max(text_width(r, size, bold_first and i == 0) for i, r in enumerate(rows)) + 20
        hh = len(rows) * size * 1.35 + 10
        self.add(f'<rect x="{cx - wmax / 2}" y="{cy - hh / 2}" width="{wmax}" height="{hh}" rx="8" fill="#fff" stroke="{c}" stroke-opacity=".6"/>')
        for i, r in enumerate(rows):
            self.label(cx, cy - hh / 2 + size * 1.05 + 5 + i * size * 1.35, r, size, INK, bold_first and i == 0, 'middle')

    def note(self, x, y, w, text_lines, tone='amber', size=17):
        c, bg = TONES[tone]
        h = len(text_lines) * size * 1.45 + 22
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{bg}" stroke="{c}" stroke-width="2"/>')
        for i, line in enumerate(text_lines):
            self.label(x + 14, y + 12 + size + i * size * 1.45, line, size, INK)
        return h

    # ---- diagramme de séquence
    def sequence(self, participants, steps, top=150, row=62, tones=None):
        """participants: [(clé, titre, x)]; steps: ('msg', de, vers, texte, {dashed, tone}) | ('note', clé, texte) |
        ('frame', titre, hauteur_en_lignes) | ('gap', n)."""
        xs = {k: x for k, _, x in participants}
        height = 0
        # calcule la hauteur totale
        y = top + 92
        layout = []
        for step in steps:
            if step[0] == 'gap':
                y += step[1] * row
            elif step[0] == 'frame':
                layout.append((step, y))
                y += 40
            elif step[0] == 'end':
                layout.append((step, y))
                y += 24
            elif step[0] == 'msg':
                layout.append((step, y))
                y += row
            elif step[0] == 'note':
                layout.append((step, y))
                y += row * (0.9 + 0.35 * (len(step[2].split('\n')) - 1))
        bottom = y + 20
        for key, title, x in participants:
            tone = (tones or {}).get(key, 'slate')
            c, bg = TONES[tone]
            tw = max(text_width(title, 21, True) + 40, 150)
            self.add(f'<line x1="{x}" y1="{top + 54}" x2="{x}" y2="{bottom}" stroke="{c}" stroke-opacity=".55" stroke-width="2.5" stroke-dasharray="3 7"/>')
            self.add(f'<rect x="{x - tw / 2}" y="{top}" width="{tw}" height="54" rx="12" fill="{bg}" stroke="{c}" stroke-width="2.5"/>')
            self.label(x, top + 34, title, 21, INK, True, 'middle')
        frame_stack = []
        for step, sy in layout:
            kind = step[0]
            if kind == 'frame':
                frame_stack.append((step[1], sy, step[2]))
            elif kind == 'end':
                title, y0, _ = frame_stack.pop()
                left = min(xs.values()) - 90
                right = max(xs.values()) + 90
                self.add(f'<rect x="{left}" y="{y0 - 14}" width="{right - left}" height="{sy - y0 + 10}" rx="12" fill="none" stroke="#8793a8" stroke-width="2" stroke-dasharray="8 6"/>')
                tw = text_width(title, 17, True) + 24
                self.add(f'<rect x="{left}" y="{y0 - 14}" width="{tw}" height="28" rx="8" fill="#334766"/>')
                self.label(left + 12, y0 + 5, title, 17, '#fff', True)
            elif kind == 'msg':
                _, a, b, txt, opts = step
                tone = opts.get('tone', 'slate')
                c = TONES[tone][0]
                x1, x2 = xs[a], xs[b]
                if a == b:
                    self.add(f'<path d="M{x1} {sy - 8}h60v34h-60" fill="none" stroke="{c}" stroke-width="3" marker-end="{self.marker(c)}"/>')
                    self.label(x1 + 72, sy + 14, txt, 18, INK)
                    continue
                dash = ' stroke-dasharray="9 7"' if opts.get('dashed') else ''
                self.add(f'<line x1="{x1}" y1="{sy + 16}" x2="{x2}" y2="{sy + 16}" stroke="{c}" stroke-width="3"{dash} marker-end="{self.marker(c)}"/>')
                self.label((x1 + x2) / 2, sy + 8, txt, 18, INK, False, 'middle')
            elif kind == 'note':
                _, key, txt = step
                rows = txt.split('\n')
                tone = (tones or {}).get(key, 'amber')
                width = max(text_width(r, 17) for r in rows) + 30
                x = max(xs[key] - width / 2, min(xs.values()) - 76)
                self.note(x, sy - 6, width, rows, 'amber')
        return bottom

    def render(self):
        return f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.w}" height="{self.h}" viewBox="0 0 {self.w} {self.h}"><defs>{"".join(self.defs)}</defs>{"".join(self.parts)}</svg>'
