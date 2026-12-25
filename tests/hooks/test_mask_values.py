"""Tests for .github/scripts/mask_values.py: private values must not show up in workflow logs."""

import os
import subprocess
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / ".github/scripts/mask_values.py"

TFVARS = """
# zone_name = "commented.example"
zone_name          = "example.org"
owner_email        = "owner@example.org"  # login
app_subdomain      = "money"
monthly_budget_usd = 10
bank_sync_enabled  = true
personen = {
  alice = "alice@example.org"
  "carol" : "carol@example.org",
}
people = { dave42 = "dave@example.org", al = "al@example.org" }
"""

BACKEND_HCL = """
bucket       = "my-tfstate-123456789012"
key          = "prod/terraform.tfstate"
region       = "eu-central-1"
encrypt      = true
use_lockfile = true
"""


def masked(tfvars=TFVARS, backend=BACKEND_HCL):
    env = {**os.environ, "TFVARS": tfvars, "BACKEND_HCL": backend}
    out = subprocess.run([sys.executable, str(SCRIPT)], env=env, capture_output=True, text=True, check=True).stdout
    assert all(line.startswith("::add-mask::") for line in out.splitlines())
    return {line.removeprefix("::add-mask::") for line in out.splitlines()}


def test_values_and_map_keys_are_masked():
    assert masked() >= {
        "example.org",
        "owner@example.org",
        "money",
        "alice",
        "alice@example.org",
        "carol",
        "carol@example.org",
        "dave42",
        "dave@example.org",
        "al@example.org",
        "my-tfstate-123456789012",
        "prod/terraform.tfstate",
    }


def test_addresses_of_the_app_are_masked():
    assert masked() >= {
        "money.example.org",
        "https://money.example.org",
        "https://api.money.example.org",
        "api-alice.money.example.org",
    }


def test_names_are_masked_however_short():
    assert "al" in masked()


def test_short_values_settings_and_the_region_stay_visible():
    assert not masked() & {"10", "true", "eu-central-1", "zone_name", "personen", "bucket", "commented.example"}


def test_percent_is_escaped():
    assert "a%25bcd" in masked('x = "a%bcd"', "")
