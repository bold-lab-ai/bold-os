"""Unit tests for scripts/gpu-report.py (parsing, SSH target specs, error payloads)."""

import importlib.util
import pathlib
import subprocess
import unittest
from unittest import mock

SCRIPT_PATH = pathlib.Path(__file__).resolve().parent.parent / "scripts" / "gpu-report.py"
spec = importlib.util.spec_from_file_location("gpu_report", SCRIPT_PATH)
gpu_report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gpu_report)

SAMPLE_POLL_OUTPUT = """\
0, GPU-aaaa-1111, NVIDIA A40, 82, 32000, 46068, 67, 210.5, 300.0
1, GPU-bbbb-2222, NVIDIA A40, 0, 512, 46068, 33, [N/A], [N/A]
<<<COMPUTE_APPS>>>
1010, GPU-aaaa-1111, 20000
2020, GPU-aaaa-1111, 11500
<<<DOCKER_PS>>>
1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef\talice_train\tAbout 3 hours ago
<<<CGROUPS>>>
1010\t12:devices:/docker/1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef
2020
<<<PS>>>
1010 alice
2020 bob
<<<HOST>>>
hostname=gpu-node-01.internal
loadavg=4.25 3.80 2.10 1/200 1234
cores=64
uptime=86400.5 12345.0
disk=42%
MemTotal:       263841232 kB
MemAvailable:   190000000 kB
"""


class GpuReportTests(unittest.TestCase):
    def test_parse_remote_output_with_docker_and_bare_jobs(self):
        gpus, hostname, host = gpu_report.parse_remote_output(SAMPLE_POLL_OUTPUT, include_jobs=True)
        self.assertEqual(hostname, "gpu-node-01.internal")
        self.assertEqual(len(gpus), 2)

        g0, g1 = gpus[0], gpus[1]
        self.assertEqual(g0["index"], 0)
        self.assertEqual(g0["utilPct"], 82)
        self.assertEqual(g0["memUsedMb"], 32000)
        self.assertEqual(g0["powerW"], 210.5)
        self.assertEqual(g0["powerLimitW"], 300.0)
        self.assertEqual(g0["processes"], 2)
        self.assertEqual(len(g0["jobs"]), 2)
        self.assertEqual(g0["jobs"][0], {
            "pid": 1010,
            "user": "alice",
            "container": "alice_train",
            "memMb": 20000,
            "uptime": "About 3 hours ago",
        })
        self.assertEqual(g0["jobs"][1], {
            "pid": 2020,
            "user": "bob",
            "container": "",
            "memMb": 11500,
        })

        self.assertEqual(g1["processes"], 0)
        self.assertNotIn("jobs", g1)
        self.assertNotIn("powerW", g1)
        self.assertEqual(host["cpuCores"], 64)
        self.assertEqual(host["cpuLoad1"], 4.25)
        self.assertEqual(host["diskUsedPct"], 42)
        self.assertEqual(host["uptimeSec"], 86400)
        self.assertGreater(host["memTotalGb"], 250)

    def test_parse_remote_output_without_jobs(self):
        gpus, _, _ = gpu_report.parse_remote_output(SAMPLE_POLL_OUTPUT, include_jobs=False)
        self.assertEqual(gpus[0]["processes"], 2)
        self.assertNotIn("jobs", gpus[0])

    def test_parse_ssh_host_specs(self):
        specs = gpu_report.parse_ssh_host_specs(["node-a=node-a.example.org,node-b.example.org"])
        self.assertEqual(specs, [
            {"id": "node-a", "ssh_host": "node-a.example.org", "hostname": "node-a.example.org"},
            {"id": "node-b", "ssh_host": "node-b.example.org", "hostname": "node-b.example.org"},
        ])

    def test_poll_remote_target_handles_timeout_as_error_payload(self):
        with mock.patch.object(
            gpu_report.subprocess,
            "run",
            side_effect=subprocess.TimeoutExpired(cmd=["ssh"], timeout=10),
        ):
            payload = gpu_report.poll_remote_target(
                {"id": "node-01", "ssh_host": "node-01.internal", "hostname": "node-01.internal"},
                ssh_timeout=10,
            )
        self.assertEqual(payload["serverId"], "node-01")
        self.assertEqual(payload["agentStatus"], "error")
        self.assertIn("timed out", payload["error"])
        self.assertEqual(payload["gpus"], [])


if __name__ == "__main__":
    unittest.main()
