"""Render both overlays in a disposable tree, without contacting Kubernetes."""

import importlib
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import yaml

import metabase_release as release

detect = importlib.import_module("detect-changes")


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        tree = tempfile.TemporaryDirectory()
        self.addCleanup(tree.cleanup)
        root = Path(tree.name) / "metabase"
        shutil.copytree("kustomization/metabase", root)
        setting = patch.object(release, "OVERLAYS", root / "overlays")
        setting.start()
        self.addCleanup(setting.stop)

    def test_promote(self):
        prod = release.manifest("prod")
        before = prod.read_bytes()
        for sha in ("1" * 40, "2" * 40):
            release.activate("dev", sha)
            self.assertEqual(before, prod.read_bytes())
            release.activate("prod", sha)
            before = prod.read_bytes()
            release.activate("prod", sha)
            self.assertEqual(before, prod.read_bytes())
            for env in ["dev", "prod"]:
                rendered = subprocess.check_output(
                    ["kubectl", "kustomize", release.manifest(env).parent], text=True
                )
                objects = {(obj["kind"], obj["metadata"]["name"]): obj
                           for obj in yaml.safe_load_all(rendered)}
                containers = {}
                for name, container in [("metabase", "app"), ("factor-analysis", "factor-analysis")]:
                    spec = objects["Deployment", name]["spec"]["template"]["spec"]
                    app, = spec["containers"]
                    self.assertEqual(app["name"], container)
                    self.assertEqual(app["image"], f"{release.REGISTRY}/{name}:sha-{sha}")
                    containers[container] = app
                service = objects["Service", "factor-analysis"]["spec"]
                policy = objects["NetworkPolicy", "factor-analysis"]["spec"]
                self.assertEqual(service["type"], "ClusterIP")
                self.assertEqual(service["selector"], policy["podSelector"]["matchLabels"])
                self.assertEqual(policy["ingress"][0]["from"], [{"podSelector": {
                    "matchLabels": objects["Deployment", "metabase"]["spec"]["selector"]["matchLabels"]}}])
                self.assertIn(("ConfigMap", "portfolio-gateway"), objects)
                gateway = {entry["name"]: entry for entry in containers["app"]["env"]}
                calculator = {entry["name"]: entry for entry in containers["factor-analysis"]["env"]}
                self.assertEqual(gateway["MB_PORTFOLIO_PROXY_ENABLED"]["value"], "true")
                self.assertEqual(gateway["MB_PORTFOLIO_PROXY_RESTRICTED"]["value"], "false")
                self.assertEqual(gateway["MB_FACTOR_ANALYSIS_URL"]["value"], "http://factor-analysis:8767")
                self.assertFalse(gateway["MB_PORTFOLIO_GATEWAY_URL"]["valueFrom"]["configMapKeyRef"]["optional"])
                self.assertFalse(calculator["DATABASE_DSN"]["valueFrom"]["secretKeyRef"]["optional"])
                self.assertNotIn("MAI_API_KEY", calculator)
                self.assertEqual(calculator["FACTOR_ANALYSIS_HOST"]["value"], "0.0.0.0")

    def test_tag_updates_do_not_rebuild(self):
        sha, revision = "a" * 40, "b" * 40
        release.activate("dev", sha)
        overlay = release.manifest("dev").read_text()

        def run_git(*args):
            if args[0] == "show":
                return subprocess.CompletedProcess(args, 0, overlay)
            if args[0] == "cat-file":
                return subprocess.CompletedProcess(args, int(not pinned))
            if args[0] == "diff":
                self.assertEqual(args[2:4], (sha, revision))
                paths = args[5:]
                return subprocess.CompletedProcess(
                    args, int(any(changed == path or changed.startswith(path + "/") for path in paths))
                )
            return subprocess.CompletedProcess(args, 0)

        with patch.object(detect, "git", run_git), patch.object(detect, "COMPONENTS", {"metabase": "metabase"}):
            pinned = False
            for changed in ("kustomization/metabase/overlays/dev/kustomization.yaml",
                            "factor-analysis/RELEASE_RU.md"):
                self.assertEqual(detect.select("push", revision)["include"], [])
            for changed in ("metabase/src/bridge.clj", "factor-analysis/portfolio-dashboard/src/app.py"):
                self.assertEqual(detect.select("push", revision)["include"][0]["name"], "metabase")
            pinned = True
            self.assertEqual(detect.select("push", revision)["include"], [])
            pinned = False
            overlay = overlay.replace(sha, "c" * 40, 1)
            with self.assertRaises(ValueError):
                detect.select("push", revision)

    def test_reject_stale_or_mixed_images(self):
        tested = "a" * 40
        release.activate("dev", tested)
        original = release.manifest("prod").read_bytes()
        for sha in ["latest", "a" * 7, "b" * 40]:
            with self.assertRaises(ValueError):
                release.activate("prod", sha)
        path = release.manifest("dev")
        path.write_text(path.read_text().replace(tested, "f" * 40, 1))
        with self.assertRaises(ValueError):
            release.activate("prod", tested)
        self.assertEqual(original, release.manifest("prod").read_bytes())


if __name__ == "__main__":
    unittest.main()
