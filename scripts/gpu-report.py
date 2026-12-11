#!/usr/bin/env python3
"""
Lightweight GPU server telemetry reporter for BOLD.OS (gpu-servers.html).

Zero third-party dependencies (Python 3 standard library only). Collects GPU
utilization, VRAM, temperature, power, and active job counts from `nvidia-smi`
plus basic host CPU/RAM/disk metrics, and POSTs a heartbeat to BOLD.OS's
`gpuHeartbeat` Cloud Function.

Usage (one-shot, e.g. from cron every minute):
    export BOLD_GPU_TOKEN="bold_gpu_..."
    python3 scripts/gpu-report.py --server-id bold-h100-01 --once

Usage (continuous loop, e.g. under systemd):
    export BOLD_GPU_TOKEN="bold_gpu_..."
    python3 scripts/gpu-report.py --server-id bold-h100-01 --interval 60

Dry-run (prints JSON payload without sending):
    python3 scripts/gpu-report.py --server-id bold-h100-01 --dry-run
"""

import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

DEFAULT_URL = "https://europe-west2-bold-d7ff2.cloudfunctions.net/gpuHeartbeat"


def slugify(value: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return s[:63].strip("-") or "gpu-server"


def parse_float(raw: str, default: float = 0.0) -> float:
    text = (raw or "").strip()
    if not text or text.upper() in ("N/A", "[N/A]", "[NOT SUPPORTED]", "NONE"):
        return default
    try:
        return float(text)
    except ValueError:
        return default


def read_gpu_process_counts() -> dict:
    """Count active compute processes per GPU UUID without reading CLI args."""
    counts = {}
    try:
        res = subprocess.run(
            [
                "nvidia-smi",
                "--query-compute-apps=gpu_uuid,pid",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if res.returncode != 0:
            return counts
        for line in res.stdout.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) >= 2 and parts[0]:
                counts[parts[0]] = counts.get(parts[0], 0) + 1
    except Exception:
        pass
    return counts


def collect_gpus():
    """Return (gpus_list, error_message_or_none)."""
    try:
        res = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=index,uuid,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except FileNotFoundError:
        return [], "nvidia-smi not found on host"
    except subprocess.TimeoutExpired:
        return [], "nvidia-smi timed out"
    except Exception as exc:
        return [], f"nvidia-smi failed: {exc}"

    if res.returncode != 0:
        err = (res.stderr or res.stdout or f"exit code {res.returncode}").strip()
        return [], f"nvidia-smi error: {err[:240]}"

    proc_counts = read_gpu_process_counts()
    gpus = []
    for line in res.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 7:
            continue
        idx = int(parse_float(parts[0], len(gpus)))
        uuid = parts[1]
        name = parts[2]
        gpu = {
            "index": idx,
            "name": name,
            "utilPct": round(parse_float(parts[3])),
            "memUsedMb": round(parse_float(parts[4])),
            "memTotalMb": round(parse_float(parts[5])),
            "tempC": round(parse_float(parts[6])),
            "processes": proc_counts.get(uuid, 0),
        }
        if len(parts) >= 8:
            pw = parse_float(parts[7], -1.0)
            if pw >= 0:
                gpu["powerW"] = round(pw, 1)
        if len(parts) >= 9:
            pl = parse_float(parts[8], -1.0)
            if pl >= 0:
                gpu["powerLimitW"] = round(pl, 1)
        gpus.append(gpu)
    return gpus, None


def collect_host() -> dict:
    host = {}
    try:
        l1, l5, _ = os.getloadavg()
        host["cpuLoad1"] = round(l1, 2)
        host["cpuLoad5"] = round(l5, 2)
    except OSError:
        pass
    cores = os.cpu_count()
    if cores:
        host["cpuCores"] = cores

    if os.path.exists("/proc/meminfo"):
        try:
            info = {}
            with open("/proc/meminfo", "r", encoding="utf-8") as fh:
                for line in fh:
                    if ":" not in line:
                        continue
                    k, v = line.split(":", 1)
                    num = v.strip().split()[0]
                    if num.isdigit():
                        info[k.strip()] = int(num)
            total_kb = info.get("MemTotal", 0)
            avail_kb = info.get("MemAvailable", info.get("MemFree", 0))
            if total_kb > 0:
                host["memTotalGb"] = round(total_kb / (1024 * 1024), 1)
                host["memUsedGb"] = round(max(0, total_kb - avail_kb) / (1024 * 1024), 1)
        except OSError:
            pass

    try:
        du = shutil.disk_usage("/")
        if du.total > 0:
            host["diskUsedPct"] = round((du.used / du.total) * 100)
    except OSError:
        pass

    if os.path.exists("/proc/uptime"):
        try:
            with open("/proc/uptime", "r", encoding="utf-8") as fh:
                host["uptimeSec"] = int(float(fh.read().split()[0]))
        except (OSError, ValueError, IndexError):
            pass

    return host


def build_payload(server_id: str, hostname: str) -> dict:
    gpus, err = collect_gpus()
    payload = {
        "serverId": server_id,
        "hostname": hostname,
        "agentStatus": "error" if err else "ok",
        "gpus": gpus,
        "host": collect_host(),
    }
    if err:
        payload["error"] = err
    elif gpus:
        payload["gpuModel"] = gpus[0].get("name", "")
    return payload


def post_payload(url: str, token: str, payload: dict, timeout: int = 15) -> dict:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "bold-gpu-report/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw else {"ok": True}


def main() -> int:
    parser = argparse.ArgumentParser(description="Report GPU server status to BOLD.OS.")
    parser.add_argument(
        "--server-id",
        default=os.environ.get("BOLD_GPU_SERVER_ID") or slugify(socket.gethostname().split(".")[0]),
        help="Server ID as added on BOLD.OS's GPU servers page; unknown IDs are refused (default: hostname slug or $BOLD_GPU_SERVER_ID).",
    )
    parser.add_argument(
        "--hostname",
        default=socket.getfqdn(),
        help="Hostname reported with telemetry (default: local FQDN).",
    )
    parser.add_argument(
        "--url",
        default=os.environ.get("BOLD_GPU_URL", DEFAULT_URL),
        help="gpuHeartbeat Cloud Function URL.",
    )
    parser.add_argument(
        "--token-env",
        default="BOLD_GPU_TOKEN",
        help="Environment variable holding the reporter bearer token (default: BOLD_GPU_TOKEN).",
    )
    parser.add_argument("--once", action="store_true", help="Send a single heartbeat and exit.")
    parser.add_argument("--interval", type=int, default=60, help="Seconds between heartbeats (default: 60).")
    parser.add_argument("--dry-run", action="store_true", help="Print JSON payload without sending.")
    args = parser.parse_args()

    server_id = slugify(args.server_id)
    if args.dry_run:
        print(json.dumps(build_payload(server_id, args.hostname), indent=2))
        return 0

    token = os.environ.get(args.token_env, "").strip()
    if not token:
        print(f"error: set ${args.token_env} to a BOLD.OS GPU reporter key.", file=sys.stderr)
        return 2

    interval = max(15, args.interval)
    while True:
        payload = build_payload(server_id, args.hostname)
        try:
            reply = post_payload(args.url, token, payload)
            if args.once:
                print(json.dumps(reply))
                return 0
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:300]
            print(f"heartbeat HTTP {exc.code}: {detail}", file=sys.stderr)
            if args.once:
                return 1
        except Exception as exc:
            print(f"heartbeat failed: {exc}", file=sys.stderr)
            if args.once:
                return 1
        time.sleep(interval)


if __name__ == "__main__":
    sys.exit(main())
