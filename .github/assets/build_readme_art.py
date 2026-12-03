"""Builds the README artwork in .github/assets/readme/ from the raw screenshots.

    python3 .github/assets/build_readme_art.py

- framed screenshots: rounded corners + thin gray frame (GitHub does not round images)
- detail crops of each workspace
- gray section banners with the white star glyph
"""
import math
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "screenshots")
OUT = os.path.join(HERE, "readme")
os.makedirs(OUT, exist_ok=True)

FRAME = (58, 59, 64)
PAD = 10
RADIUS = 18


def framed(img, name, max_w=1600):
    img = img.convert("RGB")
    if img.width > max_w:
        img = img.resize((max_w, round(img.height * max_w / img.width)), Image.LANCZOS)
    w, h = img.width + PAD * 2, img.height + PAD * 2
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    plate = Image.new("RGBA", (w, h), FRAME + (255,))
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), RADIUS + PAD, fill=255)
    canvas.paste(plate, (0, 0), mask)
    inner = Image.new("L", img.size, 0)
    ImageDraw.Draw(inner).rounded_rectangle((0, 0, img.width - 1, img.height - 1), RADIUS, fill=255)
    canvas.paste(img, (PAD, PAD), inner)
    canvas.save(os.path.join(OUT, f"{name}.png"), optimize=True)


def shot(name):
    return Image.open(os.path.join(SRC, f"{name}.png"))


# full workspaces
for n in ["hub", "coding", "cli-fast", "studio", "proxy", "profile"]:
    framed(shot(n), n)

# detail crops (coordinates in the 1920-wide originals)
CROPS = {
    "hub-star": ("hub", (780, 330, 1140, 660)),
    "coding-composer": ("coding", (600, 880, 1360, 1030)),
    "coding-side": ("coding", (1688, 50, 1920, 760)),
    "coding-workspaces": ("coding", (45, 45, 270, 270)),
    "cli-claude": ("cli-fast", (1302, 50, 1912, 980)),
    "cli-codex": ("cli-fast", (684, 50, 1296, 980)),
    "proxy-auth": ("proxy", (648, 150, 1272, 870)),
    "proxy-api": ("proxy", (12, 150, 640, 870)),
    "profile-relief": ("profile", (315, 112, 1590, 750)),
    "profile-activity": ("profile", (322, 780, 1590, 1035)),
    "studio-timeline": ("studio", (0, 860, 1478, 1031)),
    "studio-chat": ("studio", (1478, 40, 1920, 1031)),
}
for name, (src, box) in CROPS.items():
    framed(shot(src).crop(box), name)


# section banners
CHARS = ["0", "1", "1", "0", "*", "·"]


def dots(cx, cy, scale):
    parts = []
    for a in range(8):
        ang = a * math.pi / 4 - math.pi / 2
        for r, d, op in [(6.2, 2.3, 1), (9.6, 1.9, 0.8), (12.6, 1.5, 0.55), (15.4, 1.1, 0.35)]:
            x, y = cx + math.cos(ang) * r * scale, cy + math.sin(ang) * r * scale
            s = d * scale
            parts.append(f'<rect x="{x - s / 2:.2f}" y="{y - s / 2:.2f}" width="{s:.2f}" height="{s:.2f}" fill="#fff" fill-opacity="{op}"/>')
    parts.append(f'<circle cx="{cx}" cy="{cy}" r="{3.2 * scale:.2f}" fill="#fff"/>')
    parts.append(f'<circle cx="{cx}" cy="{cy}" r="{9 * scale:.2f}" fill="url(#g)"/>')
    return "".join(parts)


FONT = "'JetBrains Mono','SFMono-Regular',Menlo,Consolas,monospace"
SANS = "Inter,'Segoe UI',Helvetica,Arial,sans-serif"


def banner(slug, num, title, sub):
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 132" width="1200" height="132" role="img" aria-label="{title}">
  <defs>
    <linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a3b40"/><stop offset="1" stop-color="#25262a"/></linearGradient>
    <radialGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="132" rx="22" fill="url(#p)"/>
  <rect x=".5" y=".5" width="1199" height="131" rx="21.5" fill="none" stroke="#fff" stroke-opacity=".08"/>
  {dots(76, 66, 2.6)}
  <text x="146" y="58" font-family="{FONT}" font-size="15" fill="#9fa0a6" letter-spacing="3">{num}</text>
  <text x="146" y="94" font-family="{SANS}" font-weight="700" font-size="36" fill="#ffffff">{title}</text>
  <text x="1164" y="94" text-anchor="end" font-family="{FONT}" font-size="15" fill="#9fa0a6">{sub}</text>
</svg>
"""
    open(os.path.join(OUT, f"banner-{slug}.svg"), "w", encoding="utf-8").write(svg)


BANNERS = [
    ("hub", "00 · HUB", "One window. Five workspaces.", "the star map of your work"),
    ("coding", "01 · CODING", "Agents that ship real code", "chats · sub-agents · memory · runners"),
    ("cli", "02 · CLI-FAST", "Every CLI agent, side by side", "up to 9 terminals · 3×3"),
    ("studio", "03 · STUDIO", "Video, cut from a sentence", "timeline · style books · dev mode"),
    ("proxy", "04 · PROXY", "All your models, one endpoint", "60+ providers · OAuth · MCP"),
    ("profile", "05 · PROFILE", "How you really work", "tokens · streaks · activity relief"),
    ("inside", "06 · UNDER THE HOOD", "Built for long, real sessions", "tools · safety · reliability"),
    ("start", "07 · QUICK START", "Running in a minute", "Windows · Linux · source"),
]
for b in BANNERS:
    banner(*b)

BANNERS_RU = [
    ("hub", "00 · ХАБ", "Одно окно. Пять пространств.", "звёздная карта вашей работы"),
    ("coding", "01 · CODING", "Агенты, которые пишут настоящий код", "чаты · сабагенты · память · ранеры"),
    ("cli", "02 · CLI-FAST", "Все CLI-агенты рядом", "до 9 терминалов · 3×3"),
    ("studio", "03 · STUDIO", "Видео из одной фразы", "таймлайн · книги стиля · dev mode"),
    ("proxy", "04 · PROXY", "Все модели — один адрес", "60+ провайдеров · OAuth · MCP"),
    ("profile", "05 · PROFILE", "Как вы работаете на самом деле", "токены · серии · рельеф активности"),
    ("inside", "06 · ПОД КАПОТОМ", "Для долгих настоящих сессий", "инструменты · защита · надёжность"),
    ("start", "07 · БЫСТРЫЙ СТАРТ", "Запуск за минуту", "Windows · Linux · исходники"),
]
for slug, num, title, sub in BANNERS_RU:
    banner(f"{slug}-ru", num, title, sub)

print("ok", sorted(os.listdir(OUT)))
