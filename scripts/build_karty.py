#!/usr/bin/env python3
"""Build the "Karty pracy" (worksheets) pages from korepetycje/karty/sheets/*.json.

For every sheet <id>.json this writes korepetycje/karty/<id>/index.html: a small
static page with the title/description baked in (so a link sent to a student
has a proper preview) and the sheet data inlined as JSON. The shared engine
korepetycje/karty/karty.js renders it and checks the answers.

It also renders the sheet menu between `<!-- KARTY:START -->` /
`<!-- KARTY:END -->` in korepetycje/index.html, and writes
korepetycje/karty/index.html (redirect to that menu).

Sheet format: see korepetycje/karty/README.md.

Run with no arguments: `python3 scripts/build_karty.py`. Idempotent. If Node is
installed it then runs scripts/check_karty.js, which tests every answer key
against the real checker.
"""
import json
import re
import shutil
import subprocess
import sys
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KDIR = ROOT / "korepetycje" / "karty"
SHEETS = KDIR / "sheets"
SERIES_FILE = KDIR / "series.json"
PAGE = ROOT / "korepetycje" / "index.html"
SITE = "https://www.leongorecki.eu"

START = "<!-- KARTY:START -->"
END = "<!-- KARTY:END -->"
LF = chr(10)
CRLF = chr(13) + chr(10)

# track id -> (PL tab label, EN tab label, PL short label for the sheet header)
TRACKS = {
    "e8": ("Matematyka · E8", "Maths · Grade 8 exam", "Matematyka · Klasa 8"),
    "matura": ("Matematyka · Matura", "Maths · Matura", "Matematyka · Matura"),
    "fizyka": ("Fizyka", "Physics", "Fizyka"),
}
# words in a tab label that get a short form on phones (CSS: .kt-long / .kt-short)
TAB_SHORT = {"Matematyka": "Mat.", "Grade 8 exam": "Grade 8"}
LEVELS = {"PP", "PR"}
TYPES = {"num", "expr", "pow", "sci", "choice", "order", "self", "interval", "set"}

KATEX = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist"

BEACON = (
    '<script>\n'
    '(function(){var l=location;if(l.hostname==="localhost"||l.hostname==="127.0.0.1")return;\n'
    'var u="https://stats.leongorecki.eu/e",o={p:l.pathname,r:document.referrer,h:l.hostname};'
    'if(/(?:^|; )lg_me=1/.test(document.cookie))o.m=1;var b=JSON.stringify(o);\n'
    'try{if(navigator.sendBeacon&&navigator.sendBeacon(u,new Blob([b],{type:"text/plain"})))return}catch(e){}\n'
    'try{fetch(u,{method:"POST",body:b,keepalive:true,mode:"cors",headers:{"content-type":"text/plain"}})}catch(e){}})();\n'
    '</script>'
)


def e(s):
    return escape(str(s), quote=True)


def fail(msg):
    raise SystemExit(f"build_karty: {msg}")


def validate(sheet, path):
    w = path.name
    for k in ("id", "track", "title", "description", "tasks"):
        if k not in sheet:
            fail(f"{w}: missing {k!r}")
    if sheet["id"] != path.stem:
        fail(f"{w}: id {sheet['id']!r} must match the file name")
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", sheet["id"]):
        fail(f"{w}: id must be lowercase-with-dashes")
    if sheet["track"] not in TRACKS:
        fail(f"{w}: track must be one of {sorted(TRACKS)}")
    if "series" in sheet:
        ser = SERIES.get(sheet["series"])
        if not ser:
            fail(f"{w}: series {sheet['series']!r} is not in korepetycje/karty/series.json")
        if ser["track"] != sheet["track"]:
            fail(f"{w}: series {sheet['series']!r} belongs to track {ser['track']!r}")
        if not isinstance(sheet.get("order"), int):
            fail(f"{w}: a sheet in a series needs an integer 'order' (its part number)")
    for lv in sheet.get("levels", []):
        if lv not in LEVELS:
            fail(f"{w}: bad level {lv!r}")
    if not sheet["tasks"]:
        fail(f"{w}: no tasks")
    # "\frac" written with one backslash in JSON becomes a form feed + "rac", etc.
    bad = re.search(r"[\x07\x08\x0b\x0c]", json.dumps(sheet, ensure_ascii=False))
    if bad or re.search(r"\\[fb](?![a-z])|\\u000[78bc]", json.dumps(sheet)):
        fail(f"{w}: control character in text (a LaTeX command with a single backslash, e.g. \\frac -> \\\\frac)")
    for ti, t in enumerate(sheet["tasks"], 1):
        if not t.get("parts"):
            fail(f"{w}: task {ti} has no parts")
        for pi, p in enumerate(t["parts"]):
            where = f"{w}: task {ti}{'abcdefghijklmnopqrstuvwxyz'[pi]})"
            ans = p.get("answers")
            if not ans:
                fail(f"{where}: no answers (use type 'self' for show-the-solution parts)")
            for a in ans:
                ty = a.get("type")
                if ty not in TYPES:
                    fail(f"{where}: bad answer type {ty!r}")
                if ty != "self" and "key" not in a:
                    fail(f"{where}: {ty} answer without key")
                if ty == "choice":
                    if not isinstance(a.get("options"), list) or not isinstance(a["key"], int) \
                            or not 0 <= a["key"] < len(a["options"]):
                        fail(f"{where}: choice needs options and an index key")
                if ty == "order":
                    items = a.get("items")
                    if not isinstance(items, list) or sorted(a["key"]) != list(range(len(items))):
                        fail(f"{where}: order key must be a permutation of item indices")
                if ty == "set" and not isinstance(a.get("key"), list):
                    fail(f"{where}: set key must be a list of numbers ([] = no solutions)")
                if ty == "interval" and not isinstance(a.get("key"), str):
                    fail(f"{where}: interval key must be a string, e.g. '(-inf;-2)u<3;inf)'")
                if ty == "self" and not p.get("solution"):
                    fail(f"{where}: self answer needs a solution")


def load():
    sheets = []
    for path in sorted(SHEETS.glob("*.json")):
        s = json.loads(path.read_text(encoding="utf-8"))
        validate(s, path)
        sheets.append(s)
    return sheets


def plural(n, one, few, many):
    t, h = n % 10, n % 100
    return f"{n} " + (one if n == 1 else few if 2 <= t <= 4 and not 12 <= h <= 14 else many)


SERIES = json.loads(SERIES_FILE.read_text(encoding="utf-8")) if SERIES_FILE.exists() else {}


def series_parts(sheets, sid):
    return sorted((s for s in sheets if s.get("series") == sid), key=lambda s: s["order"])


def series_url(sid):
    return f"{SITE}/korepetycje/#seria-{sid}"


def series_nav(s, sheets, where="góra"):
    """Static nav above and below a sheet in a series: series name, part, prev / next."""
    sid = s.get("series")
    if not sid:
        return ""
    ser = SERIES[sid]
    parts = series_parts(sheets, sid)
    i = parts.index(s)
    prev = parts[i - 1] if i > 0 else None
    nxt = parts[i + 1] if i + 1 < len(parts) else None
    total = ser.get("parts", len(parts))

    def link(x, cls, arrow_left):
        if not x:
            return f'<span class="ksn-{cls} is-off"></span>'
        t = f'{x["order"]}. {e(x["title"])}'
        inner = f'← {t}' if arrow_left else f'{t} →'
        return f'<a class="ksn-{cls}" href="/korepetycje/karty/{e(x["id"])}/">{inner}</a>'

    return (f'<nav class="ks-series" aria-label="Seria: {e(ser["title"])} ({where})">'
            f'<a class="ksn-up" href="/korepetycje/#seria-{e(sid)}">Seria: {e(ser["title"])} · część {s["order"]}/{total}</a>'
            f'{link(prev, "prev", True)}{link(nxt, "next", False)}</nav>')


def counts(s):
    return len(s["tasks"]), sum(len(t["parts"]) for t in s["tasks"])


def sheet_url(s):
    return f"{SITE}/korepetycje/karty/{s['id']}/"


def render_sheet(s, sheets):
    short = TRACKS[s["track"]][2]
    data = json.dumps(s, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    url = sheet_url(s)
    title = f"{s['title']} · Karta pracy · Leon Górecki"
    nav = series_nav(s, sheets)
    nav_bottom = series_nav(s, sheets, "dół")
    return f"""<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8"/>
<meta content="width=device-width, initial-scale=1.0" name="viewport"/>
<title>{e(title)}</title>
<meta name="description" content="{e(s['description'])}"/>
<meta name="theme-color" content="#faf7f4"/>
<link rel="icon" href="/favicon.ico" sizes="any"/>
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"/>
<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
<link rel="canonical" href="{url}"/>
<meta property="og:type" content="website"/>
<meta property="og:title" content="{e(s['title'])} · Karta pracy"/>
<meta property="og:description" content="{e(s['description'])}"/>
<meta property="og:url" content="{url}"/>
<link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin/>
<link rel="preload" href="/assets/fonts/ibm-plex-mono-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin/>
<link rel="stylesheet" href="/korepetycje/style.css"/>
<link rel="stylesheet" href="{KATEX}/katex.min.css" integrity="sha384-nB0miv6/jRmo5UMMR1wu3Gz6NLsoTkbqJghGIsx//Rlm+ZU03BU6SQNC66uf4l5+" crossorigin="anonymous"/>
<link rel="stylesheet" href="/korepetycje/karty/karty.css"/>
<script defer src="{KATEX}/katex.min.js" integrity="sha384-7zkQWkzuo3B5mTepMUcHkMB5jZaolc2xDwL6VFqjFALcbeS9Ggm/Yr2r3Dy4lfFg" crossorigin="anonymous"></script>
<script defer src="{KATEX}/contrib/auto-render.min.js" integrity="sha384-43gviWU0YVjaDtb/GhzOouOXtZMP/7XUzwPTstBeZFe/+rCMvRwr4yROQP43s0Xk" crossorigin="anonymous"></script>
<script defer src="/korepetycje/karty/karty.js"></script>
</head>
<body>

<header class="k-header">
  <a href="/korepetycje/#karty-pracy" class="k-back">← Korepetycje</a>
  <div class="k-wordmark">Karta pracy <span class="k-sep">|</span> {e(short)}</div>
</header>

{nav}
<main class="ks-main" id="sheet">
  <noscript><p>Ta karta działa w przeglądarce z włączonym JavaScriptem.</p></noscript>
</main>
{nav_bottom}

<footer class="ks-foot">
  <span>Leon Górecki · <a href="/korepetycje/">Korepetycje z fizyki, matematyki i informatyki</a></span>
  <span>Twoje odpowiedzi zapisują się tylko w tej przeglądarce.</span>
</footer>

<script type="application/json" id="sheet-data">{data}</script>
{BEACON}
</body>
</html>
"""


def card_meta(s):
    nt, np_ = counts(s)
    lv = "".join(f'<span class="karta-lv">{e(x)}</span>' for x in s.get("levels", []))
    return (f'{lv}{plural(nt, "zadanie", "zadania", "zadań")} · '
            f'{plural(np_, "podpunkt", "podpunkty", "podpunktów")}'
            f'<span class="karta-prog" data-id="{e(s["id"])}" hidden></span>')


def render_card(s):
    return (f'    <li><a class="karta" href="/korepetycje/karty/{e(s["id"])}/" data-url="{e(sheet_url(s))}">\n'
            f'      <span class="karta-title">{e(s["title"])}</span>\n'
            f'      <span class="karta-desc">{e(s["description"])}</span>\n'
            f'      <span class="karta-meta">{card_meta(s)}</span>\n'
            f'    </a></li>')


def render_group(sid, ser, parts):
    """A series: one collapsible row that opens to its numbered sheets."""
    total = ser.get("parts", len(parts))
    levels = []
    for s in parts:
        for x in s.get("levels", []):
            if x not in levels:
                levels.append(x)
    lv = "".join(f'<span class="karta-lv">{e(x)}</span>' for x in levels)
    nt = sum(counts(s)[0] for s in parts)
    ready = f"{len(parts)} z {total} kart" if len(parts) < total else plural(total, "karta", "karty", "kart")
    items = []
    for s in parts:
        items.append(
            f'        <li><a class="karta karta-part" href="/korepetycje/karty/{e(s["id"])}/" data-url="{e(sheet_url(s))}">\n'
            f'          <span class="karta-num">{s["order"]}</span>\n'
            f'          <span class="karta-title">{e(s["title"])}</span>\n'
            f'          <span class="karta-meta">{card_meta(s)}</span>\n'
            f'        </a></li>')
    return (f'    <li class="karty-series-item">\n'
            f'      <details class="karty-series" id="seria-{e(sid)}">\n'
            f'        <summary class="karty-series-head" data-url="{e(series_url(sid))}">\n'
            f'          <span class="karta-title">{e(ser["title"])}</span>\n'
            f'          <span class="karta-desc">{e(ser["description"])}</span>\n'
            f'          <span class="karta-meta">{lv}Seria · {ready} · '
            f'{plural(nt, "zadanie", "zadania", "zadań")}</span>\n'
            f'        </summary>\n'
            f'        <ol class="karty-series-list">\n' + "\n".join(items) + '\n        </ol>\n'
            f'      </details>\n'
            f'    </li>')


def tab_label(text):
    """Escaped tab label; long words get a short twin shown only on phones."""
    out = e(text)
    for long, short in TAB_SHORT.items():
        out = out.replace(e(long), f'<span class="kt-long">{e(long)}</span><span class="kt-short">{e(short)}</span>')
    return out


def render_menu(sheets):
    tabs, panels = [], []
    for tid, (pl, en, _) in TRACKS.items():
        mine = [s for s in sheets if s["track"] == tid]
        mine.sort(key=lambda s: (s.get("order", 999), s.get("date", "")), reverse=False)
        tabs.append(
            f'  <button class="karty-tab" role="tab" id="ktab-{tid}" aria-controls="kpanel-{tid}" '
            f'aria-selected="false"><span data-pl>{tab_label(pl)}</span><span data-en>{tab_label(en)}</span></button>'
        )
        if mine:
            # standalone sheets and series groups, in one list sorted by order
            entries = [(s.get("order", 999), 0, s["id"], render_card(s)) for s in mine if "series" not in s]
            for sid, ser in SERIES.items():
                parts = [s for s in mine if s.get("series") == sid]
                if parts:
                    entries.append((ser.get("order", 999), 1, sid, render_group(sid, ser, sorted(parts, key=lambda s: s["order"]))))
            entries.sort(key=lambda x: x[:3])
            body = '  <ul class="karty-list">\n' + "\n".join(x[3] for x in entries) + "\n  </ul>"
        else:
            body = ('  <p class="karty-empty"><span data-pl>Wkrótce.</span>'
                    '<span data-en>Coming soon.</span></p>')
        panels.append(
            f'<div class="karty-panel" id="kpanel-{tid}" role="tabpanel" aria-labelledby="ktab-{tid}" hidden>\n'
            f"{body}\n</div>"
        )
    return ('<div class="karty-tabs" role="tablist">\n' + "\n".join(tabs) + "\n</div>\n"
            + "\n".join(panels))


REDIRECT = """<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8"/>
<title>Karty pracy · Leon Górecki</title>
<meta http-equiv="refresh" content="0; url=/korepetycje/#karty-pracy"/>
<link rel="canonical" href="https://www.leongorecki.eu/korepetycje/"/>
<meta name="robots" content="noindex"/>
</head>
<body>
<p><a href="/korepetycje/#karty-pracy">Karty pracy →</a></p>
</body>
</html>
"""


def main():
    sheets = load()
    ids = {s["id"] for s in sheets}

    for s in sheets:
        out = KDIR / s["id"] / "index.html"
        out.parent.mkdir(exist_ok=True)
        out.write_text(render_sheet(s, sheets), encoding="utf-8", newline=LF)
    # drop pages of sheets that no longer exist
    for d in KDIR.iterdir():
        if d.is_dir() and d.name != "sheets" and (d / "index.html").exists() and d.name not in ids:
            shutil.rmtree(d)
    (KDIR / "index.html").write_text(REDIRECT, encoding="utf-8", newline=LF)

    with open(PAGE, encoding="utf-8", newline="") as f:
        raw = f.read()
    crlf = CRLF in raw
    text = raw.replace(CRLF, LF)
    if START not in text or END not in text:
        fail(f"{PAGE}: missing {START}/{END} markers")
    pattern = re.compile(re.escape(START) + r".*?" + re.escape(END), re.DOTALL)
    new_text = pattern.sub(lambda _: f"{START}\n{render_menu(sheets)}\n{END}", text, count=1)
    if new_text != text:
        if crlf:
            new_text = new_text.replace(LF, CRLF)
        with open(PAGE, "w", encoding="utf-8", newline="") as f:
            f.write(new_text)
    print(f"build_karty: {len(sheets)} sheet(s) -> korepetycje/karty/")

    node = shutil.which("node")
    if node:
        r = subprocess.run([node, str(ROOT / "scripts" / "check_karty.js")])
        if r.returncode:
            sys.exit(r.returncode)
    else:
        print("build_karty: node not found, answer keys not tested")


if __name__ == "__main__":
    main()
