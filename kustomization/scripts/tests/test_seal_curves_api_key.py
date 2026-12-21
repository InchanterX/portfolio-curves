"""Exercise curves API key sealing in isolation; never contact kubectl or a cluster."""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "seal-curves-api-key.sh"
GIT_BASH = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Git/bin/bash.exe"
BASH = str(GIT_BASH) if GIT_BASH.is_file() else shutil.which("bash")


@pytest.mark.skipif(not BASH, reason="Bash is required")
@pytest.mark.parametrize("environment", ["dev", "prod"])
@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_curves_key_sealing_isolated_and_failure_safe(tmp_path, environment, newline):
    """Seal only curves-api-key, keep plaintext out of output, and publish atomically."""
    script = tmp_path / "kustomization/scripts/seal-curves-api-key.sh"
    script.parent.mkdir(parents=True)
    shutil.copyfile(SCRIPT, script)
    overlay = tmp_path / f"kustomization/metabase/overlays/{environment}"
    overlay.mkdir(parents=True)
    (overlay / "kustomization.yaml").write_bytes(
        ("resources:" + newline + "- ../../base" + newline).encode()
    )
    tools = tmp_path / "bin"
    tools.mkdir()
    stubs = {
        "kubectl": (
            'printf "%s\\n" "$*" >> "$SEAL_LOG"\n'
            "printf '{\"kind\":\"Secret\"}\\n'\n"
        ),
        "openssl": "printf '%064d\\n' 0\n",
        "kubeseal": (
            'printf "%s\\n" "$*" >> "$SEAL_CONTROLLER_LOG"\n'
            'if [[ "$*" == *--fetch-cert* ]]; then printf "cert\\n"; exit 0; fi\n'
            'cat >/dev/null\n[[ "${FAIL_SEAL:-}" != 1 ]] || exit 1\n'
            "printf 'apiVersion: bitnami.com/v1alpha1\\nkind: SealedSecret\\nmetadata:\\n  name: mock\\n'\n"
        ),
    }
    for name, body in stubs.items():
        executable = tools / name
        executable.write_text("#!/usr/bin/env bash\n" + body, newline="\n")
        executable.chmod(0o755)
    api_key = "curves_api_key_1234567890"
    generated_key = "0" * 64

    def run(key_input=api_key, fail=False):
        command = 'export PATH="$PWD/bin:$PATH"; export SEAL_LOG="$PWD/seal.log"; '
        command += 'export SEAL_CONTROLLER_LOG="$PWD/controller.log"; '
        if fail:
            command += "export FAIL_SEAL=1; "
        command += "bash kustomization/scripts/seal-curves-api-key.sh " + environment
        return subprocess.run(
            [BASH, "-c", command],
            cwd=tmp_path,
            input=(key_input + "\n").encode(),
            capture_output=True,
            check=False,
        )

    def manifests():
        return {
            p.relative_to(tmp_path): p.read_bytes()
            for p in (tmp_path / "kustomization").rglob("*.yaml")
        }

    result = run()
    assert result.returncode == 0, result.stderr.decode()
    assert api_key.encode() not in result.stdout + result.stderr
    calls = (tmp_path / "seal.log").read_text().splitlines()
    assert len(calls) == 1
    assert f"--namespace curves-metabase-{environment} " in calls[0] + " "
    assert "--from-file=MB_CURVES_API_KEY=" in calls[0]
    assert api_key not in calls[0]
    assert "--controller-name sealed-secrets-controller --controller-namespace infrastructure-dev --fetch-cert" in (
        tmp_path / "controller.log"
    ).read_text()

    kustomization = (overlay / "kustomization.yaml").read_text().splitlines()
    assert kustomization.count("- curves-api-key.yaml") == 1
    initial = manifests()
    assert run().returncode == 0
    assert (overlay / "kustomization.yaml").read_text().splitlines().count(
        "- curves-api-key.yaml"
    ) == 1
    assert manifests() == initial
    assert run(fail=True).returncode != 0
    assert manifests() == initial

    generated = run(key_input="")
    assert generated.returncode == 0, generated.stderr.decode()
    assert generated_key.encode() in generated.stdout
    assert manifests() == initial
