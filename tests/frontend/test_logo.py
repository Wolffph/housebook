"""The app icon: every icon exists and is used, the background has the colour of the main button, all PNGs show the
same picture, and masking cuts nothing off. The file names come from the places that name them."""

import base64
import json
import re

from conftest import ROOT

F = ROOT / "frontend"
HTML = (F / "index.html").read_text()
MANIFEST = json.loads((F / "manifest.webmanifest").read_text())["icons"]
SETUP = (F / "js/pages/setup.js").read_text()
MAIN_ICON = re.search(r'<img src="(icons/[^"]+)"', SETUP).group(1)

# Draws a file on a canvas of size n and returns the pixels and the natural size
DRAW = """const draw = async (url, n) => { const i = new Image(); i.src = url; await i.decode();
    const c = document.createElement('canvas'); c.width = c.height = n;
    const x = c.getContext('2d'); x.drawImage(i, 0, 0, n, n);
    return {d: x.getImageData(0, 0, n, n).data, w: i.naturalWidth, h: i.naturalHeight}; };"""


def data_url(name):
    mime = "image/svg+xml" if name.endswith(".svg") else "image/png"
    return f"data:{mime};base64," + base64.b64encode((F / name).read_bytes()).decode()


def test_every_icon_exists_and_is_used():
    sources = [F / "index.html", F / "manifest.webmanifest", F / "sw.js", *sorted((F / "js").rglob("*.js"))]
    named = {n for s in sources for n in re.findall(r"icons/[\w-]+\.\w+", s.read_text())}
    assert named == {f"icons/{p.name}" for p in (F / "icons").iterdir()}


def test_background_has_the_button_colour(browser):
    button = re.search(r":root\s*\{.*?--button:\s*(#[0-9a-f]{6})", (F / "app.css").read_text(), re.S).group(1)
    page = browser.new_page()
    corner = page.evaluate(
        f"async url => {{ {DRAW} return [...(await draw(url, 64)).d.slice(0, 3)]; }}", data_url(MAIN_ICON)
    )
    page.close()
    assert "#" + bytes(corner).hex() == button
    small = re.search(r'<link rel="icon" href="(icons/[^"]+\.svg)"', HTML).group(1)

    def colours(name):
        return set(re.findall(r'fill="(#[0-9a-f]{6})"', (F / name).read_text()))

    assert colours(small) == colours(MAIN_ICON)


def test_all_pngs_show_the_same_picture(browser):
    expected = {re.search(r'rel="apple-touch-icon" href="([^"]+)"', HTML).group(1): 180}
    expected.update({e["src"]: int(e["sizes"].split("x")[0]) for e in MANIFEST})
    page = browser.new_page()
    for name, n in expected.items():
        assert (F / name).read_bytes()[25] == 2, f"{name}: RGB without alpha channel"
        e = page.evaluate(
            f"""async ([svg, png, n]) => {{ {DRAW}
            const a = await draw(svg, n), p = await draw(png, n), corner = x => x.d.slice(0, 3).join();
            let opaque = true, differs = 0;
            for (let i = 0; i < p.d.length; i += 4) {{ opaque = opaque && p.d[i + 3] === 255;
                if ([0, 1, 2].some(k => Math.abs(a.d[i + k] - p.d[i + k]) > 30)) differs++; }}
            return {{w: p.w, h: p.h, opaque, background: corner(p) === corner(a), differs: differs / (n * n)}}; }}""",
            [data_url(MAIN_ICON), data_url(name), n],
        )
        assert (e["w"], e["h"], e["opaque"], e["background"]) == (n, n, True, True), name
        # Edges may be smoothed slightly differently per browser; a missing dot is 2.3 %, a missing notch 0.5 %
        assert e["differs"] < 0.001, name
    page.close()


def test_masking_cuts_nothing_off(browser):
    entry = next(e for e in MANIFEST if e.get("purpose") == "maskable")
    n = int(entry["sizes"].split("x")[0])
    page = browser.new_page()
    outermost = page.evaluate(
        f"""async ([url, n]) => {{ {DRAW}
        const {{d}} = await draw(url, n); let max = 0;
        for (let i = 0; i < d.length; i += 4) if ([0, 1, 2].some(k => d[i + k] !== d[k])) {{
            const p = i / 4; max = Math.max(max, Math.hypot(p % n + .5 - n / 2, Math.floor(p / n) + .5 - n / 2)); }}
        return max; }}""",
        [data_url(entry["src"]), n],
    )
    page.close()
    assert 0 < outermost <= 0.4 * n
