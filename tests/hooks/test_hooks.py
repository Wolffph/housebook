"""Tests for the Claude hooks in .claude/hooks/.

Every test runs in a throwaway repository. `make` is replaced by a stub that logs its target and exits with a
chosen code. So no real test suite runs and nothing is pushed.
"""

import json
import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
COMMIT_HOOK = ROOT / ".claude/hooks/pre-commit.sh"
PUSH_HOOK = ROOT / ".claude/hooks/pre-push.sh"
PUSH = "git " + "push"  # split so that searching the repository does not hit every test case
EMAIL = "1+someone@users.noreply.github.com"


def git(repo, *args):
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)


@pytest.fixture
def repo(tmp_path):
    r = tmp_path / "repo"
    r.mkdir()
    git(r, "init", "-q", "-b", "main")
    git(r, "config", "user.name", "Someone")
    git(r, "config", "user.email", EMAIL)
    (r / "README.md").write_text("Test\n")
    git(r, "add", "README.md")
    git(r, "commit", "-q", "-m", "Start")
    return r


@pytest.fixture
def make(tmp_path):
    """Stub for make: appends the target to make.log and exits with the code in make.code."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log, code = tmp_path / "make.log", tmp_path / "make.code"
    code.write_text("0")
    stub = bin_dir / "make"
    stub.write_text(f'#!/bin/sh\necho "$*" >> "{log}"\nexit $(cat "{code}")\n')
    stub.chmod(0o755)

    class Make:
        path = bin_dir

        def fail(self):
            code.write_text("2")

        def targets(self):
            return log.read_text().split() if log.exists() else []

    return Make()


def hook(script, command, repo, make, **env):
    # Outside GIT_* variables could point git at the real repository.
    clean = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    # No global or system git configuration: the tests decide which address is set.
    clean |= {"GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}
    environment = {**clean, "CLAUDE_PROJECT_DIR": str(repo), "PATH": f"{make.path}:{os.environ['PATH']}", **env}
    payload = json.dumps({"tool_input": {"command": command}})
    return subprocess.run(
        [str(script)], input=payload, text=True, capture_output=True, env=environment, cwd=repo
    ).returncode


# --- Hook before a commit --------------------------------------------------------


@pytest.mark.parametrize("command", ["git status", "git log --grep commit", "git diff commit", 'echo "git committed"'])
def test_commit_hook_ignores_other_commands(repo, make, command):
    assert hook(COMMIT_HOOK, command, repo, make) == 0
    assert make.targets() == []


def test_commit_hook_runs_only_fast_tests_and_lint(repo, make):
    assert hook(COMMIT_HOOK, 'git commit -m "x"', repo, make) == 0
    assert make.targets() == ["test-fast", "lint"]


@pytest.mark.parametrize(
    "command",
    ['git commit -m "x"', "git -C /x commit --amend", 'cd a && git commit -q -m "$(cat <<EOF\nx\nEOF\n)"'],
)
def test_commit_hook_blocks_on_failing_checks(repo, make, command):
    make.fail()
    assert hook(COMMIT_HOOK, command, repo, make) == 2


@pytest.mark.parametrize(
    "email",
    [
        "",
        "someone@example.org",
        "noreply@example.com",
        "@users.noreply.github.com",
        "1+ci[bot]@users.noreply.github.com",
        "a@users.noreply.github.com.example.org",
    ],
)
def test_commit_hook_blocks_private_or_bot_address(repo, make, email):
    git(repo, "config", "user.email", email)
    assert hook(COMMIT_HOOK, 'git commit -m "x"', repo, make) == 2
    assert make.targets() == []


def test_commit_hook_accepts_noreply_address_without_id(repo, make):
    git(repo, "config", "user.email", "someone@users.noreply.github.com")
    assert hook(COMMIT_HOOK, 'git commit -m "x"', repo, make) == 0


def test_commit_hook_blocks_add_and_commit_together(repo, make):
    assert hook(COMMIT_HOOK, 'git add -f a.xlsx && git commit -m "x"', repo, make) == 2


PRIVATE = [
    "data.xlsx",
    "secret.pem",
    ".env",
    "frontend/demo.json",
    "infra/prod/terraform.tfvars",
    "infra/prod/backend.hcl",
    "enablebanking-secret.json",
]


@pytest.mark.parametrize("file", PRIVATE)
def test_commit_hook_blocks_staged_private_file(repo, make, file):
    (repo / file).parent.mkdir(parents=True, exist_ok=True)
    (repo / file).write_text("x")
    git(repo, "add", "-f", file)
    assert hook(COMMIT_HOOK, 'git commit -m "x"', repo, make) == 2


@pytest.mark.parametrize("command", ['git commit -am "x"', 'git commit --all -m "x"', 'git commit -qa -m "x"'])
def test_commit_hook_blocks_commit_a_with_private_file(repo, make, command):
    (repo / "secret.pem").write_text("x")
    git(repo, "add", "-f", "secret.pem")
    git(repo, "commit", "-q", "-m", "before")
    (repo / "secret.pem").write_text("y")
    assert hook(COMMIT_HOOK, command, repo, make) == 2


def test_commit_hook_allows_normal_file(repo, make):
    (repo / "new.py").write_text("x")
    git(repo, "add", "new.py")
    assert hook(COMMIT_HOOK, 'git commit -m "x"', repo, make) == 0


# --- Hook before a push to main ----------------------------------------------------


@pytest.mark.parametrize(
    "command",
    [PUSH, f"{PUSH} -u origin work", f"{PUSH} origin --delete work", "git log main", f"{PUSH} origin HEAD"],
)
def test_push_hook_allows_work_branch(repo, make, command):
    git(repo, "checkout", "-q", "-b", "work")
    make.fail()
    assert hook(PUSH_HOOK, command, repo, make) == 0


@pytest.mark.parametrize(
    "command",
    [
        f"{PUSH} origin main",
        f"{PUSH} origin HEAD:main",
        f"{PUSH} -q origin main 2>&1 | tail -1",
        "git -C . push origin main",
        f"{PUSH} origin refs/heads/main",
        f"{PUSH} origin HEAD:refs/heads/main",
        f"{PUSH} origin +main",
        f"{PUSH} origin 'main'",
        f'{PUSH} origin "main"',
        "/usr/bin/git push origin main",
        "sh -c 'git push origin main'",
        f"{PUSH} --all origin",
        f"{PUSH} --mirror origin",
        f"{PUSH} -f origin work:main",
    ],
)
def test_push_hook_blocks_main_from_work_branch(repo, make, command):
    git(repo, "checkout", "-q", "-b", "work")
    assert hook(PUSH_HOOK, command, repo, make) == 2


@pytest.mark.parametrize("command", [f"{PUSH} origin main", PUSH, f"{PUSH} -u origin main"])
def test_push_hook_allows_basic_form_with_all_tests(repo, make, command):
    assert hook(PUSH_HOOK, command, repo, make) == 0
    assert make.targets() == ["test"]


@pytest.mark.parametrize(
    "command",
    [
        f"{PUSH} origin work:main",
        f"{PUSH} origin HEAD:main",
        f"git merge work && {PUSH} origin main",
        f"git checkout main && {PUSH} origin main",
    ],
)
def test_push_hook_blocks_special_forms_on_main(repo, make, command):
    assert hook(PUSH_HOOK, command, repo, make) == 2


def test_push_hook_blocks_uncommitted_change(repo, make):
    (repo / "README.md").write_text("changed\n")
    assert hook(PUSH_HOOK, PUSH, repo, make) == 2


def test_push_hook_blocks_untracked_file(repo, make):
    (repo / "new.txt").write_text("x")
    assert hook(PUSH_HOOK, f"{PUSH} origin main", repo, make) == 2


@pytest.mark.parametrize(
    "command",
    [PUSH, f"{PUSH} origin", f"{PUSH} origin HEAD", f"{PUSH} origin @", f"{PUSH} 2>&1", f"{PUSH} origin main"],
)
def test_push_hook_blocks_failing_tests_on_main(repo, make, command):
    make.fail()
    assert hook(PUSH_HOOK, command, repo, make) == 2
