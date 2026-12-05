"""Screenshots and an animated GIF of the masked demo (start it first with tools/demo/setup.sh).

Run: uv run --with playwright --with pillow python tools/demo/capture.py [OUT]   (default OUT: docs/demo)
It uses a Chromium build from Playwright's cache (CHROMIUM=path to override), so nothing is downloaded.
The page loads with fixed settings, and the login label is hidden.
"""
import glob
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:8790/"
OUT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "docs" / "demo")
EXE = os.environ.get("CHROMIUM") or sorted(glob.glob(os.path.expanduser(
    "~/.cache/ms-playwright/chromium-*/chrome-linux64/chrome")))[-1]
ARGS = ["--disable-webgl", "--disable-webgl2", "--font-render-hinting=none"]  # the DOM renderer: WebGL in software mode draws text at the wrong size
DESKTOP = {"width": 1440, "height": 880}
PHONE = {"width": 390, "height": 844}


def settings(**kw):
    base = {"theme": "system", "glass": True, "autoTake": True, "fontSize": 13, "notifyStatus": True, "keybar": "off"}
    base.update(kw)
    return json.dumps(base)


def prepare(page, theme="dark", glass=True, keybar="off"):
    page.add_init_script(f"""
        localStorage.setItem("rexweb.settings", {json.dumps(settings(theme=theme, glass=glass, keybar=keybar))});
        localStorage.removeItem("rexweb.tabs"); localStorage.removeItem("rexweb.folded");
    """)
    page.goto(URL)
    page.wait_for_selector(".node.window", timeout=15000)
    page.add_style_tag(content="#login { display: none !important; }")
    page.wait_for_timeout(800)


def open_window(page, server, session, window=0, wait=2500):
    page.evaluate("""([server, session, window]) => {
        const s = state.servers.get(server).sessions.find((x) => x.label === session);
        openWindow(server, s.session_id, s.windows[window].window_id);
    }""", [server, session, window])
    # Fit the panes once the layout is still, then give the programs time to draw again at the new size.
    page.wait_for_timeout(1200)
    page.evaluate("takeControl(state.tabs.get(state.active))")
    page.wait_for_timeout(wait)


def shot(page, name):
    """A screenshot as WebP (about a tenth of the PNG size, and GitHub shows it in a README)."""
    page.mouse.move(5, 870)
    page.wait_for_timeout(300)
    img = Image.open(io.BytesIO(page.screenshot()))
    img.save(OUT / f"{name}.webp", "WEBP", quality=88, method=6)
    print("saved", name, (OUT / f"{name}.webp").stat().st_size // 1024, "KiB")


def stills(browser):
    for theme in ("dark", "light"):
        ctx = browser.new_context(viewport=DESKTOP, device_scale_factor=2, color_scheme=theme)
        page = ctx.new_page()
        prepare(page, theme)
        open_window(page, "build-box", "graphics", wait=500)
        open_window(page, "studio", "infra", wait=500)
        open_window(page, "studio", "storefront")
        shot(page, f"storefront-{theme}")
        page.evaluate("openStatus()")
        page.wait_for_timeout(500)
        shot(page, f"status-{theme}")
        page.evaluate("closeStatus()")
        open_window(page, "build-box", "graphics", wait=4000)
        shot(page, f"graphics-{theme}")
        ctx.close()
    ctx = browser.new_context(viewport=DESKTOP, device_scale_factor=2, color_scheme="light")
    page = ctx.new_page()
    prepare(page, "light", glass=False)
    open_window(page, "studio", "storefront")
    shot(page, "storefront-light-solid")
    ctx.close()
    for theme in ("light", "dark"):
        ctx = browser.new_context(viewport=PHONE, device_scale_factor=3, is_mobile=True, has_touch=True, color_scheme=theme)
        page = ctx.new_page()
        prepare(page, theme, keybar="on")
        open_window(page, "studio", "storefront")
        shot(page, f"phone-{theme}")
        page.click("#toggle-side")
        page.wait_for_timeout(400)
        shot(page, f"phone-sidebar-{theme}")
        ctx.close()


def gif(browser):
    """A short tour: the storefront window, the status overview, a blocked deploy, the graphics, the themes."""
    tmp = Path(tempfile.mkdtemp())
    size = {"width": 1120, "height": 690}
    ctx = browser.new_context(viewport=size, device_scale_factor=1, color_scheme="dark", record_video_dir=str(tmp),
                              record_video_size=size)
    page = ctx.new_page()
    prepare(page, "dark")
    open_window(page, "studio", "storefront", wait=2500)
    page.click("#btn-status")
    page.wait_for_timeout(2200)
    page.locator(".sitem", has_text="staging").first.click()
    page.wait_for_timeout(2200)
    page.locator(".node.session", has_text="graphics").first.hover()
    page.wait_for_timeout(300)
    open_window(page, "build-box", "graphics", wait=3000)
    page.click('[data-theme-set="light"]')
    page.wait_for_timeout(1800)
    open_window(page, "studio", "storefront", wait=2200)
    page.locator(".node.session", has_text="docs").first.click()
    page.wait_for_timeout(1000)
    page.locator(".node.session", has_text="docs").first.click()
    page.wait_for_timeout(800)
    page.click('[data-theme-set="dark"]')
    page.wait_for_timeout(1500)
    video = page.video.path()
    ctx.close()
    pal = tmp / "palette.png"
    vf = "fps=10,scale=880:-1:flags=lanczos"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", "1.2", "-i", video, "-vf", f"{vf},palettegen=max_colors=128:stats_mode=diff", str(pal)], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", "1.2", "-i", video, "-i", str(pal),
                    "-lavfi", f"{vf} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", str(OUT / "tour.gif")], check=True)
    shutil.rmtree(tmp)
    print("saved tour.gif", (OUT / "tour.gif").stat().st_size // 1024, "KiB")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=EXE, args=ARGS)
        what = os.environ.get("ONLY", "stills,gif").split(",")
        if "stills" in what:
            stills(browser)
        if "gif" in what:
            gif(browser)
        browser.close()
