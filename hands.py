"""
N.O.V.A. Windows Screen Pointer & Careful Driver (zero paid deps).
Uses Pillow for screenshots/pointer arrows and Windows ctypes SendInput for input.
Always supports {"fake": true} so automated tests NEVER move the real mouse.

Protocol: single JSON object on stdin -> single JSON object on stdout.
"""
import base64
import ctypes
import io
import json
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageGrab
    HAS_PIL = True
except Exception:
    HAS_PIL = False

IS_WIN = sys.platform == "win32"


class POINT(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


def get_cursor():
    if not IS_WIN:
        return {"x": 0, "y": 0}
    pt = POINT()
    ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
    return {"x": int(pt.x), "y": int(pt.y)}


def make_pointer_png(x: int, y: int, label: str = ""):
    if not HAS_PIL:
        return None
    shot = ImageGrab.grab()
    w, h = shot.size
    draw = ImageDraw.Draw(shot)
    x = max(0, min(w - 1, int(x)))
    y = max(0, min(h - 1, int(y)))
    # Crisp emerald target ring + diagonal pointer arrow
    r = 18
    draw.ellipse((x - r, y - r, x + r, y + r), outline="#22d3ee", width=4)
    draw.line((x + 56, y + 56, x + 6, y + 6), fill="#ff5a36", width=6)
    draw.polygon([(x + 2, y + 2), (x + 20, y + 6), (x + 6, y + 20)], fill="#ff5a36")
    if label:
        safe_label = str(label)[:40]
        draw.rectangle((x + 24, y - 34, x + 36 + len(safe_label) * 7, y - 8), fill="#0e1116", outline="#22d3ee")
        draw.text((x + 30, y - 28), safe_label, fill="#ededef")
    shot.thumbnail((1280, 720))
    bio = io.BytesIO()
    shot.save(bio, format="PNG")
    return "data:image/png;base64," + base64.b64encode(bio.getvalue()).decode("ascii")


def move_cursor_win(x: int, y: int):
    if not IS_WIN:
        return False
    ctypes.windll.user32.SetCursorPos(int(x), int(y))
    return True


def click_win(button: str = "left"):
    if not IS_WIN:
        return False
    down, up = (0x0002, 0x0004) if button == "left" else (0x0008, 0x0010)
    ctypes.windll.user32.mouse_event(down, 0, 0, 0, 0)
    ctypes.windll.user32.mouse_event(up, 0, 0, 0, 0)
    return True


def handle(req: dict) -> dict:
    action = str(req.get("action") or "").lower().strip()
    fake = bool(req.get("fake", True))

    if action == "cursor":
        return {"ok": True, "fake": fake, "cursor": get_cursor()}

    if action == "shot":
        if fake:
            return {"ok": True, "fake": True, "note": "Fake screenshot simulated (no screen captured)."}
        if not HAS_PIL:
            return {"ok": False, "error": "Pillow is not installed. Run: pip install pillow"}
        img = ImageGrab.grab()
        img.thumbnail((1280, 720))
        bio = io.BytesIO()
        img.save(bio, format="PNG")
        return {
            "ok": True,
            "fake": False,
            "imageDataUrl": "data:image/png;base64," + base64.b64encode(bio.getvalue()).decode("ascii"),
            "width": img.width,
            "height": img.height,
        }

    if action == "point":
        x = int(req.get("x", 0))
        y = int(req.get("y", 0))
        label = str(req.get("label", ""))
        if fake:
            return {"ok": True, "fake": True, "pointed": {"x": x, "y": y, "label": label}}
        data_url = make_pointer_png(x, y, label)
        if not data_url:
            return {"ok": False, "error": "Pillow is required for point screenshots."}
        return {"ok": True, "fake": False, "pointed": {"x": x, "y": y, "label": label}, "imageDataUrl": data_url}

    if action == "move":
        x = int(req.get("x", 0))
        y = int(req.get("y", 0))
        if fake:
            return {"ok": True, "fake": True, "moved": {"x": x, "y": y}}
        ok = move_cursor_win(x, y)
        return {"ok": ok, "fake": False, "moved": {"x": x, "y": y}}

    if action == "click":
        x = req.get("x")
        y = req.get("y")
        button = str(req.get("button", "left"))
        if fake:
            return {"ok": True, "fake": True, "clicked": {"x": x, "y": y, "button": button}}
        if x is not None and y is not None:
            move_cursor_win(int(x), int(y))
        ok = click_win(button)
        return {"ok": ok, "fake": False, "clicked": {"x": x, "y": y, "button": button}}

    if action == "type":
        text = str(req.get("text", ""))
        if fake:
            return {"ok": True, "fake": True, "typed": len(text)}
        return {"ok": False, "error": "Live typing requires explicit user confirmation in desktop driver."}

    return {"ok": False, "error": f"Unknown hands action: {action}"}


def main():
    try:
        raw = sys.stdin.read().strip()
        req = json.loads(raw) if raw else {}
        res = handle(req)
    except Exception as exc:
        res = {"ok": False, "error": str(exc)}
    sys.stdout.write(json.dumps(res) + "\n")
    sys.stdout.flush()


if __name__ == "__main__":
    main()
