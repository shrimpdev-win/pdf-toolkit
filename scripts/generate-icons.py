"""
Generate PDF Toolkit v0.4.0 "Bindery" icons and Windows NSIS/WiX installer bitmaps.
Design consensus (3:0 unanimous):
  - Cobalt rounded square (#1F4BD8)
  - Crisp white page with folded top-right corner
  - 3-segment Result Ribbon (#5FD3BC, #FFC65C, #FFFFFF)
  - Simplified 16px & 24px variant inside icon.ico (no tiny fold, 2-segment ribbon)
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "src-tauri" / "icons"
INSTALLER_DIR = ROOT / "src-tauri" / "installer"

COBALT = (0x1F, 0x4B, 0xD8, 255)
COBALT_DARK = (0x15, 0x38, 0xA8, 255)
COBALT_EDGE = (0x3D, 0x67, 0xE8, 255)
WHITE = (255, 255, 255, 255)
FOLD = (0xC5, 0xD5, 0xFA, 255)
FOLD_SHADOW = (0x14, 0x31, 0x8F, 52)
LINE_MUTED = (0xC9, 0xD4, 0xD1, 255)
SEG_MINT = (0x5F, 0xD3, 0xBC, 255)
SEG_AMBER = (0xFF, 0xC6, 0x5C, 255)
SEG_WHITE = (0xFF, 0xFF, 0xFF, 255)

MAT_BG = (0xDC, 0xE2, 0xE1)
MAT_GRID = (0xCB, 0xD4, 0xD2)
CHROME_BG = (0xF8, 0xFA, 0xF9)
LINE_RGB = (0xCF, 0xD8, 0xD6)


def draw_mark(size: int, simplified: bool = False) -> Image.Image:
    """Render supersampled Bindery icon at exact pixel `size`."""
    scale = 8 if size <= 64 else 4
    w = size * scale
    img = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    pad = int(round(w * (0.04 if simplified else 0.05)))
    radius = int(round(w * 0.22))
    box = [pad, pad, w - pad - 1, w - pad - 1]

    # Subtle vertical cobalt richness via two-layer rounded rect
    d.rounded_rectangle(box, radius=radius, fill=COBALT)
    # Subtle lower depth band clipped via mask
    mask = Image.new("L", (w, w), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    grad = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    y0, y1 = box[1], box[3]
    for y in range(y0, y1 + 1):
        t = (y - y0) / max(1, (y1 - y0))
        r = int(round(COBALT[0] * (1 - t * 0.16) + COBALT_DARK[0] * (t * 0.16)))
        g = int(round(COBALT[1] * (1 - t * 0.16) + COBALT_DARK[1] * (t * 0.16)))
        b = int(round(COBALT[2] * (1 - t * 0.16) + COBALT_DARK[2] * (t * 0.16)))
        gd.line([(box[0], y), (box[2], y)], fill=(r, g, b, 255))
    img = Image.composite(grad, img, mask)
    d = ImageDraw.Draw(img)

    # Crisp 1px-equivalent inner rim highlight
    rim_w = max(1, int(round(w * 0.015)))
    d.rounded_rectangle(box, radius=radius, outline=COBALT_EDGE, width=rim_w)

    if simplified:
        # Simplified 16-24px mark: bold flat white page + bold 2-segment ribbon
        px0 = int(round(w * 0.24))
        px1 = int(round(w * 0.76))
        py0 = int(round(w * 0.17))
        py1 = int(round(w * 0.65))
        pr = max(2, int(round(w * 0.03)))
        d.rounded_rectangle([px0, py0, px1, py1], radius=pr, fill=WHITE)

        # 2-segment bottom ribbon
        ry0 = int(round(w * 0.73))
        ry1 = int(round(w * 0.85))
        gap = max(2, int(round(w * 0.045)))
        mid = (px0 + px1) // 2
        rr = max(2, int(round((ry1 - ry0) * 0.45)))
        d.rounded_rectangle([px0, ry0, mid - gap // 2, ry1], radius=rr, fill=SEG_MINT)
        d.rounded_rectangle([mid + gap // 2, ry0, px1, ry1], radius=rr, fill=SEG_AMBER)
    else:
        # Full Bindery mark: folded white page + subtle paper lines + 3-segment result ribbon
        px0 = int(round(w * 0.25))
        px1 = int(round(w * 0.75))
        py0 = int(round(w * 0.165))
        py1 = int(round(w * 0.685))
        fold = int(round(w * 0.155))
        corner_r = max(2, int(round(w * 0.025)))

        # Drop shadow behind paper
        sh = int(round(w * 0.018))
        shadow_poly = [
            (px0 + sh, py0 + sh),
            (px1 - fold + sh, py0 + sh),
            (px1 + sh, py0 + fold + sh),
            (px1 + sh, py1 + sh),
            (px0 + sh, py1 + sh),
        ]
        d.polygon(shadow_poly, fill=FOLD_SHADOW)

        # White paper polygon (sharp 2px-style corners matching Bindery "paper is sharp")
        paper_poly = [
            (px0, py0),
            (px1 - fold, py0),
            (px1, py0 + fold),
            (px1, py1),
            (px0, py1),
        ]
        d.polygon(paper_poly, fill=WHITE)

        # Folded dog-ear triangle
        fold_poly = [
            (px1 - fold, py0),
            (px1, py0 + fold),
            (px1 - fold, py0 + fold),
        ]
        d.polygon(fold_poly, fill=FOLD)

        # Crisp text ruling lines on paper (visible on >= 44px)
        if size >= 44:
            lx0 = int(round(px0 + (px1 - px0) * 0.16))
            lh = max(2, int(round(w * 0.032)))
            ly1 = int(round(py0 + (py1 - py0) * 0.48))
            ly2 = int(round(py0 + (py1 - py0) * 0.66))
            ly3 = int(round(py0 + (py1 - py0) * 0.82))
            d.rounded_rectangle([lx0, ly1, int(round(px1 - (px1 - px0) * 0.18)), ly1 + lh], radius=corner_r, fill=LINE_MUTED)
            d.rounded_rectangle([lx0, ly2, int(round(px1 - (px1 - px0) * 0.18)), ly2 + lh], radius=corner_r, fill=LINE_MUTED)
            d.rounded_rectangle([lx0, ly3, int(round(px1 - (px1 - px0) * 0.38)), ly3 + lh], radius=corner_r, fill=LINE_MUTED)

        # 3-segment Result Ribbon underneath paper
        rx0 = int(round(w * 0.21))
        rx1 = int(round(w * 0.79))
        ry0 = int(round(w * 0.755))
        ry1 = int(round(w * 0.845))
        rr = max(2, int(round((ry1 - ry0) * 0.5)))
        gap = max(2, int(round(w * 0.028)))
        total = rx1 - rx0 - gap * 2
        s1 = int(round(total * 0.42))
        s2 = int(round(total * 0.34))
        s3 = total - s1 - s2
        d.rounded_rectangle([rx0, ry0, rx0 + s1, ry1], radius=rr, fill=SEG_MINT)
        x2 = rx0 + s1 + gap
        d.rounded_rectangle([x2, ry0, x2 + s2, ry1], radius=rr, fill=SEG_AMBER)
        x3 = x2 + s2 + gap
        d.rounded_rectangle([x3, ry0, x3 + s3, ry1], radius=rr, fill=SEG_WHITE)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def save_svg_source():
    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1F4BD8"/>
      <stop offset="100%" stop-color="#1A3FC0"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="116" height="116" rx="28" fill="url(#bg)" stroke="#3D67E8" stroke-width="2"/>
  <path d="M32 21h44l20 20v47H32z" fill="#FFFFFF"/>
  <path d="M76 21v20h20z" fill="#C5D5FA"/>
  <rect x="42" y="53" width="42" height="4.5" rx="2.2" fill="#C9D4D1"/>
  <rect x="42" y="65" width="42" height="4.5" rx="2.2" fill="#C9D4D1"/>
  <rect x="42" y="76" width="28" height="4.5" rx="2.2" fill="#C9D4D1"/>
  <rect x="27" y="96" width="28" height="11" rx="5.5" fill="#5FD3BC"/>
  <rect x="59" y="96" width="23" height="11" rx="5.5" fill="#FFC65C"/>
  <rect x="86" y="96" width="15" height="11" rx="5.5" fill="#FFFFFF"/>
</svg>
"""
    (INSTALLER_DIR / "icon.svg").write_text(svg, encoding="utf-8")


def draw_cutting_mat_panel(width: int, height: int) -> Image.Image:
    img = Image.new("RGB", (width, height), MAT_BG)
    d = ImageDraw.Draw(img)
    step = 16
    for x in range(step, width, step):
        d.line([(x, 0), (x, height)], fill=MAT_GRID, width=1)
    for y in range(step, height, step):
        d.line([(0, y), (width, y)], fill=MAT_GRID, width=1)

    # Stacked crisp paper sheets
    cx = width // 2
    cy = int(height * 0.44)
    pw, ph = int(width * 0.56), int(height * 0.34)
    # Back sheet
    d.rectangle([cx - pw // 2 + 8, cy - ph // 2 - 8, cx + pw // 2 + 8, cy + ph // 2 - 8], fill=(239, 243, 242), outline=(186, 198, 195))
    # Front sheet
    d.rectangle([cx - pw // 2 - 4, cy - ph // 2 + 4, cx + pw // 2 - 4, cy + ph // 2 + 4], fill=(255, 255, 255), outline=(180, 192, 189))

    # Overlay Bindery mark
    mark = draw_mark(64, simplified=False)
    img.paste(mark, (cx - 32, cy - 32), mark)

    # Bottom 3-segment result ribbon
    rx0, rx1 = 20, width - 20
    ry0, ry1 = height - 26, height - 18
    total = rx1 - rx0 - 8
    s1 = int(total * 0.44)
    s2 = int(total * 0.33)
    d.rounded_rectangle([rx0, ry0, rx0 + s1, ry1], radius=4, fill=SEG_MINT[:3])
    d.rounded_rectangle([rx0 + s1 + 4, ry0, rx0 + s1 + 4 + s2, ry1], radius=4, fill=SEG_AMBER[:3])
    d.rounded_rectangle([rx0 + s1 + 4 + s2 + 4, ry0, rx1, ry1], radius=4, fill=COBALT[:3])
    return img


def generate_bitmaps():
    # NSIS header (150x57)
    hdr = Image.new("RGB", (150, 57), CHROME_BG)
    hd = ImageDraw.Draw(hdr)
    hd.line([(0, 56), (150, 56)], fill=LINE_RGB, width=1)
    m40 = draw_mark(40, simplified=False)
    hdr.paste(m40, (150 - 40 - 10, (57 - 40) // 2), m40)
    hdr.save(INSTALLER_DIR / "nsis-header.bmp", format="BMP")

    # NSIS sidebar (164x314)
    sb = draw_cutting_mat_panel(164, 314)
    sb.save(INSTALLER_DIR / "nsis-sidebar.bmp", format="BMP")

    # WiX banner (493x58)
    wb = Image.new("RGB", (493, 58), CHROME_BG)
    wd = ImageDraw.Draw(wb)
    wd.line([(0, 57), (493, 57)], fill=LINE_RGB, width=1)
    m42 = draw_mark(42, simplified=False)
    wb.paste(m42, (493 - 42 - 10, (58 - 42) // 2), m42)
    wb.save(INSTALLER_DIR / "wix-banner.bmp", format="BMP")

    # WiX dialog (493x312)
    wxd = Image.new("RGB", (493, 312), (255, 255, 255))
    left = draw_cutting_mat_panel(164, 312)
    wxd.paste(left, (0, 0))
    ImageDraw.Draw(wxd).line([(164, 0), (164, 312)], fill=LINE_RGB, width=1)
    wxd.save(INSTALLER_DIR / "wix-dialog.bmp", format="BMP")


def main():
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    INSTALLER_DIR.mkdir(parents=True, exist_ok=True)

    png_targets = {
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
        "StoreLogo.png": 50,
        "Square30x30Logo.png": 30,
        "Square44x44Logo.png": 44,
        "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89,
        "Square107x107Logo.png": 107,
        "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150,
        "Square284x284Logo.png": 284,
        "Square310x310Logo.png": 310,
    }
    for name, sz in png_targets.items():
        draw_mark(sz, simplified=(sz <= 24)).save(ICONS_DIR / name, format="PNG")

    draw_mark(1024, simplified=False).save(INSTALLER_DIR / "icon-1024.png", format="PNG")

    # Multi-resolution Windows icon.ico with dedicated simplified 16px & 24px frames
    ico_frames = [
        draw_mark(256, simplified=False),
        draw_mark(128, simplified=False),
        draw_mark(64, simplified=False),
        draw_mark(48, simplified=False),
        draw_mark(32, simplified=False),
        draw_mark(24, simplified=True),
        draw_mark(16, simplified=True),
    ]
    ico_frames[0].save(
        ICONS_DIR / "icon.ico",
        format="ICO",
        append_images=ico_frames[1:],
    )

    save_svg_source()
    generate_bitmaps()
    print("Generated Bindery icons and installer bitmaps successfully.")


if __name__ == "__main__":
    main()
