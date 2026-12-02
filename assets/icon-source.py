"""
The QR Laser Tag icon, "two friends": two friendly QR faces in team colours,
leaning in. This file draws every version from one source, so they match.

  full(HOUSE)        the standard icon (assets/icon.png, apps/mobile/assets/icon.png)
  full(CHI)          the CHI 2027 edition (apps/mobile/assets/icons/chi2027.png)
  foreground(...)    Android adaptive icon foregrounds (inside the 66 dp safe zone)
  monochrome(HOUSE)  Android themed icon (apps/mobile/assets/adaptive-monochrome.png)

Each returns SVG; render it at 1024 x 1024 to PNG (iOS icons with no
transparency). For a new conference edition, add a palette like CHI and
register the PNGs in apps/mobile/app.json (expo-alternate-app-icons).
"""
HOUSE = dict(bg="#e8f1fb", a="#f26b5b", b="#2a9d8f", ink="#1d3557", light="#ffffff", sparkles=False)
CHI   = dict(bg="#f4b32b", a="#f16667", b="#2a71ac", ink="#294270", light="#ffffff", sparkles=True)

def sparkle(cx, cy, s, fill):
    k = s * 0.16
    return f'<path d="M{cx} {cy-s}Q{cx+k} {cy-k} {cx+s} {cy}Q{cx+k} {cy+k} {cx} {cy+s}Q{cx-k} {cy+k} {cx-s} {cy}Q{cx-k} {cy-k} {cx} {cy-s}Z" fill="{fill}"/>'

def face(x, y, s, fill, ink, rot, look):
    cx, cy = x + s/2, y + s/2
    def eye(ex, ey, es=96):
        t = es*0.22; inner = es*0.38; off = look*es*0.14
        return (f'<rect x="{ex+t/2:.1f}" y="{ey+t/2:.1f}" width="{es-t:.1f}" height="{es-t:.1f}" rx="12" fill="none" stroke="{ink}" stroke-width="{t:.1f}"/>'
                f'<rect x="{ex+(es-inner)/2+off:.1f}" y="{ey+(es-inner)/2:.1f}" width="{inner:.1f}" height="{inner:.1f}" rx="6" fill="{ink}"/>')
    return (f'<g transform="rotate({rot} {cx} {cy})"><rect x="{x}" y="{y}" width="{s}" height="{s}" rx="{s*0.24:.1f}" fill="{fill}"/>'
            + eye(x+s*0.16, y+s*0.24) + eye(x+s*0.84-96, y+s*0.24)
            + f'<path d="M{x+s*0.28:.1f} {y+s*0.66:.1f}Q{x+s/2:.1f} {y+s*0.84:.1f} {x+s*0.72:.1f} {y+s*0.66:.1f}" fill="none" stroke="{ink}" stroke-width="{s*0.075:.1f}" stroke-linecap="round"/></g>')

def faces(p):
    out = face(118, 330, 420, p["a"], p["ink"], -7, 1) + face(486, 330, 420, p["b"], p["ink"], 7, -1)
    if p["sparkles"]:
        out += sparkle(512, 210, 74, p["light"]) + sparkle(804, 196, 40, p["ink"])
    return out

def svg(inner, bg=None):
    rect = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">{rect}{inner}</svg>'

def full(p):
    """The whole icon (iOS, the store, the README)."""
    return svg(faces(p), p["bg"])

def foreground(p, scale=0.64):
    """Android adaptive foreground: transparent, art inside the 66 dp safe zone of 108 dp."""
    return svg(f'<g transform="translate(512 548) scale({scale}) translate(-512 -548)">{faces(p)}</g>')

def monochrome(p, scale=0.64):
    """Android themed icon: one colour; the eyes and smiles are cut out so the system tint shows them."""
    m = dict(p, a="#ffffff", b="#ffffff", ink="#000000", light="#ffffff", sparkles=False)
    # A gap around the second face keeps the two faces apart in one colour
    gap = '<rect x="462" y="306" width="468" height="468" rx="112" fill="#000" transform="rotate(7 696 540)"/>'
    both = face(118, 330, 420, "#ffffff", "#000000", -7, 1) + gap + face(486, 330, 420, "#ffffff", "#000000", 7, -1)
    return svg(f'<defs><mask id="m"><rect width="1024" height="1024" fill="#000"/>{both}</mask></defs>'
               f'<g transform="translate(512 548) scale({scale}) translate(-512 -548)"><rect width="1024" height="1024" fill="#000000" mask="url(#m)"/></g>')
