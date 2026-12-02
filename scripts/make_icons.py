from pathlib import Path
from PIL import Image, ImageDraw

Path("app/icons").mkdir(parents=True, exist_ok=True)

def make(size, path):
    img = Image.new("RGB", (size, size), "#0E6B7A")
    d = ImageDraw.Draw(img)
    pts = [(0.12, 0.52), (0.34, 0.52), (0.42, 0.30), (0.54, 0.74), (0.62, 0.52), (0.88, 0.52)]
    d.line([(x * size, y * size) for x, y in pts], fill="white", width=int(size * 0.06), joint="curve")
    img.save(path)

make(192, "app/icons/icon-192.png")
make(512, "app/icons/icon-512.png")
print("icons created")