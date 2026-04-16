from __future__ import annotations

from collections import deque
from pathlib import Path

from PIL import Image


REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_PUBLIC = REPO_ROOT / "apps" / "web" / "public"
TAURI_ICONS = REPO_ROOT / "apps" / "desktop" / "src-tauri" / "icons"
BRAND_DIR = REPO_ROOT / "docs" / "branding"
SOURCE_ICON = BRAND_DIR / "brand2.png"
MASTER_ICON = BRAND_DIR / "ghiaccio-app-icon-master.png"


def is_background(pixel: tuple[int, int, int, int]) -> bool:
    r, g, b, a = pixel
    if a == 0:
        return True
    brightness = (r + g + b) / 3
    max_delta = max(abs(r - g), abs(g - b), abs(r - b))
    return brightness >= 160 and max_delta <= 22


def remove_edge_background(image: Image.Image) -> Image.Image:
    rgba = image.convert("RGBA")
    width, height = rgba.size
    pixels = rgba.load()
    visited = set()
    queue: deque[tuple[int, int]] = deque()

    def enqueue(x: int, y: int) -> None:
        if (x, y) in visited:
            return
        if not is_background(pixels[x, y]):
            return
        visited.add((x, y))
        queue.append((x, y))

    for x in range(width):
        enqueue(x, 0)
        enqueue(x, height - 1)
    for y in range(height):
        enqueue(0, y)
        enqueue(width - 1, y)

    while queue:
        x, y = queue.popleft()
        r, g, b, _ = pixels[x, y]
        pixels[x, y] = (r, g, b, 0)
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < width and 0 <= ny < height:
                enqueue(nx, ny)

    return rgba


def find_foreground_bbox(image: Image.Image) -> tuple[int, int, int, int] | None:
    rgba = image.convert("RGBA")
    width, height = rgba.size
    pixels = rgba.load()
    min_x, min_y = width, height
    max_x, max_y = -1, -1

    for y in range(height):
        for x in range(width):
            r, g, b, a = pixels[x, y]
            if a == 0:
                continue
            brightness = (r + g + b) / 3
            max_delta = max(abs(r - g), abs(g - b), abs(r - b))
            if brightness >= 236 and max_delta <= 20:
                continue
            min_x = min(min_x, x)
            min_y = min(min_y, y)
            max_x = max(max_x, x)
            max_y = max(max_y, y)

    if max_x < min_x or max_y < min_y:
        return None
    return (min_x, min_y, max_x + 1, max_y + 1)


def trim_and_center(image: Image.Image, size: int = 1024, padding_ratio: float = 0.07) -> Image.Image:
    bbox = find_foreground_bbox(image)
    if bbox is None:
        return Image.new("RGBA", (size, size), (0, 0, 0, 0))

    pad_x = round((bbox[2] - bbox[0]) * 0.05)
    pad_y = round((bbox[3] - bbox[1]) * 0.05)
    padded_bbox = (
        max(0, bbox[0] - pad_x),
        max(0, bbox[1] - pad_y),
        min(image.width, bbox[2] + pad_x),
        min(image.height, bbox[3] + pad_y),
    )
    cropped = image.crop(padded_bbox)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    target = round(size * (1 - padding_ratio * 2))
    scale = min(target / cropped.width, target / cropped.height)
    resized = cropped.resize(
        (max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale))),
        Image.Resampling.LANCZOS,
    )

    offset = ((size - resized.width) // 2, (size - resized.height) // 2)
    canvas.alpha_composite(resized, offset)
    return canvas


def save_png(source: Image.Image, path: Path, size: int) -> None:
    resized = source.resize((size, size), Image.Resampling.LANCZOS)
    resized.save(path, format="PNG")


def main() -> None:
    if not SOURCE_ICON.exists():
        raise FileNotFoundError(f"Source icon not found: {SOURCE_ICON}")

    BRAND_DIR.mkdir(parents=True, exist_ok=True)

    source = Image.open(SOURCE_ICON)
    cleaned = remove_edge_background(source)
    master = trim_and_center(cleaned, size=1024)
    master.save(MASTER_ICON, format="PNG")

    web_sizes = {
        WEB_PUBLIC / "apple-touch-icon.png": 180,
        WEB_PUBLIC / "icon-192.png": 192,
        WEB_PUBLIC / "icon-512.png": 512,
    }
    for path, size in web_sizes.items():
        save_png(master, path, size)

    tauri_sizes = {
        TAURI_ICONS / "32x32.png": 32,
        TAURI_ICONS / "128x128.png": 128,
        TAURI_ICONS / "128x128@2x.png": 256,
        TAURI_ICONS / "Square30x30Logo.png": 30,
        TAURI_ICONS / "Square44x44Logo.png": 44,
        TAURI_ICONS / "Square71x71Logo.png": 71,
        TAURI_ICONS / "Square89x89Logo.png": 89,
        TAURI_ICONS / "Square107x107Logo.png": 107,
        TAURI_ICONS / "Square142x142Logo.png": 142,
        TAURI_ICONS / "Square150x150Logo.png": 150,
        TAURI_ICONS / "Square284x284Logo.png": 284,
        TAURI_ICONS / "Square310x310Logo.png": 310,
        TAURI_ICONS / "StoreLogo.png": 50,
        TAURI_ICONS / "icon.png": 512,
    }
    for path, size in tauri_sizes.items():
        save_png(master, path, size)

    ico_image = master.resize((256, 256), Image.Resampling.LANCZOS)
    ico_image.save(
        TAURI_ICONS / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    try:
        master.save(TAURI_ICONS / "icon.icns", format="ICNS")
    except Exception:
        pass

    print(f"Generated app icons from {SOURCE_ICON}")


if __name__ == "__main__":
    main()
