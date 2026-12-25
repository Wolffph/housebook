"""Tests for scripts/browser_tests.py: the frontend tests in several parts at once."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("browser_tests", ROOT / "scripts" / "browser_tests.py")
browser_tests = importlib.util.module_from_spec(spec)
spec.loader.exec_module(browser_tests)


def test_every_file_is_in_exactly_one_part():
    files = sorted((ROOT / "tests" / "frontend").glob("test_*.py"))
    assert len(files) > 20
    for n in (1, 2, 4, 100):
        parts = browser_tests.split(files, n)
        assert sorted(f for p in parts for f in p) == files and len(parts) == min(n, len(files)) and all(parts)
        sizes = [sum(f.stat().st_size for f in p) for p in parts]
        assert n > 4 or max(sizes) < 1.1 * min(sizes)


def test_one_failing_part_fails_the_run(tmp_path, capfd):
    good, bad = tmp_path / "test_good.py", tmp_path / "test_bad.py"
    good.write_text("def test_a():\n    pass\n")
    bad.write_text("def test_b():\n    assert 1 == 2, 'fails on purpose'\n")
    assert browser_tests.run([good, bad], 2) == 1
    output = capfd.readouterr().out
    assert "fails on purpose" in output and "1 passed" in output and "1 failed" in output
    assert browser_tests.run([good], 2) == 0


def test_run_without_test_files_fails():
    assert browser_tests.run([], 2) == 1


def test_makefile_and_workflows_use_the_script():
    """One test file after another would exceed the time limit of the GitHub workflows."""
    for file in ("Makefile", ".github/workflows/test.yml"):
        text = (ROOT / file).read_text()
        assert "scripts/browser_tests.py" in text and "pytest -q tests/frontend" not in text, file
    assert "browser_tests.py ${{ matrix.share }}" in text and "share: [1/2, 2/2]" in text
    for file in (".github/workflows/ci.yml", ".github/workflows/deploy.yml"):
        assert "uses: ./.github/workflows/test.yml" in (ROOT / file).read_text(), file
