"""No leftovers: every module, name, action, CSS class and icon is needed. Mostly reads the sources."""

import re
from collections import Counter
from pathlib import Path

from conftest import ROOT

FRONTEND = ROOT / "frontend"
TESTS = Path(__file__).parent
NAME = r"[A-Za-z_$][\w$]*"


def without_comments(source):
    return re.sub(r"/\*.*?\*/|^\s*//.*?$", "", source, flags=re.S | re.M)


SOURCES = {p: without_comments(p.read_text()) for p in sorted((FRONTEND / "js").rglob("*.js"))}
CODE = "\n".join(SOURCES.values())
HTML = (FRONTEND / "index.html").read_text()
CSS = without_comments((FRONTEND / "app.css").read_text())


def imports(source):
    """(imported names, path) of every import statement"""
    return re.findall(r"^import\b\s*(?:\{([^}]*)\}\s*from\s*)?'([^']+)'", source, re.M)


def test_every_module_is_loaded_from_main():
    reached, open_files = set(), [FRONTEND / "js/main.js"]
    while open_files:
        file = open_files.pop()
        if file not in reached:
            reached.add(file)
            open_files += [(file.parent / path).resolve() for _, path in imports(SOURCES[file])]
    assert sorted(str(p.relative_to(FRONTEND)) for p in set(SOURCES) - reached) == []


def test_exports_are_unique_and_used():
    """Everything else that nobody uses is found by ESLint"""
    exports = Counter(re.findall(rf"^export (?:async )?(?:function|const|let|class)\*? ({NAME})", CODE, re.M))
    assert len(exports) > 300
    assert [name for name, count in exports.items() if count > 1] == []
    imported = {
        part.split(" as ")[0].strip()
        for source in SOURCES.values()
        for names, _ in imports(source)
        for part in names.split(",")
    }
    in_tests = set(re.findall(NAME, "\n".join(p.read_text() for p in TESTS.glob("*.py") if p != Path(__file__))))
    assert sorted(set(exports) - imported - in_tests) == []


def test_actions_have_a_button_and_a_handler(app):
    handled = set(app.js("Object.keys(ACTIONS)"))
    assert len(handled) > 150
    used = set(re.findall(r'data-act="([\w-]+)"', CODE + HTML))
    # The setup wizard handles its own actions (wizardAct)
    assert sorted(a for a in used - handled if not a.startswith("wz")) == []
    # Names that the code fills in later are written there as quoted strings
    unbuttoned = handled - used
    assert sorted(a for a in unbuttoned if not re.search(rf"['\"`]{re.escape(a)}['\"`]", CODE)) == []


def test_css_classes_are_used():
    classes = set(re.findall(r"\.([a-zA-Z][\w-]*)", re.sub(r"\{[^{}]*\}", "{}", CSS)))
    assert len(classes) > 100
    # The code builds the tone classes (`t-${tone}`)
    checked = {c for c in classes if not (c.startswith("t-") and "t-${" in CODE)}
    assert sorted(checked - set(re.findall(r"[a-zA-Z][\w-]*", CODE + HTML))) == []


def test_icons_are_used():
    table = re.search(r"^const ICON_PATHS = \{.*?^\};", CODE, re.M | re.S)[0]
    icons = re.findall(r"(\w+):\s*'M", table)
    assert len(icons) > 20 and [i for i, count in Counter(icons).items() if count > 1] == []
    rest = CODE.replace(table, "") + HTML

    def is_named(icon):
        return re.search(rf"['\"`]{icon}['\"`]", rest)

    # ico() picks the bold and filled variants (_b, _f) itself, so the base name is enough
    assert [i for i in icons if not (is_named(i) or is_named(re.sub(r"_[bf]$", "", i)))] == []
