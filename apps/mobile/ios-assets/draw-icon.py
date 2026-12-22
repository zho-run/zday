"""画 App 图标：python apps/mobile/ios-assets/draw-icon.py（需要 Pillow）。

一个 z，右上角一个点是「此刻」。改样子就改这里再跑一遍，不手工改 PNG。
"""
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
SCALE = 4  # 先画大再缩小，边缘才平滑
BACKGROUND = "#1f3d36"
LETTER = "#f4efe4"
NOW = "#f2a541"


def draw_icon() -> Image.Image:
    image = Image.new("RGB", (SIZE * SCALE, SIZE * SCALE), BACKGROUND)
    pen = ImageDraw.Draw(image)

    def at(*points: tuple[int, int]) -> list[tuple[int, int]]:
        return [(x * SCALE, y * SCALE) for x, y in points]

    left, right, top, bottom, thick = 282, 742, 330, 762, 104
    pen.polygon(at((left, top), (right, top), (right, top + thick), (left, top + thick)), fill=LETTER)
    pen.polygon(at((left, bottom - thick), (right, bottom - thick), (right, bottom), (left, bottom)), fill=LETTER)
    pen.polygon(
        at((right - 150, top + thick - 1), (right, top + thick - 1), (left + 150, bottom - thick + 1), (left, bottom - thick + 1)),
        fill=LETTER,
    )
    pen.ellipse(at((right - 52, 170), (right + 52, 274)), fill=NOW)
    return image.resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    target = Path(__file__).with_name("AppIcon-1024.png")
    draw_icon().save(target, optimize=True)
    print(f"写好了：{target}")
