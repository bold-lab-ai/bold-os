#!/usr/bin/env python3
"""
GPU server telemetry reporter for BOLD.OS (gpu-servers.html).

Zero third-party dependencies (Python 3 standard library only). Collects per-GPU
utilization, VRAM, temperature, power, active compute jobs (user, Docker container,
uptime, per-process VRAM), and host CPU/RAM/disk/uptime metrics, then POSTs
heartbeats to BOLD.OS's `gpuHeartbeat` Cloud Function.

Supports two modes:

1. Local single-host mode (run on each GPU server via cron or systemd):
    export BOLD_GPU_TOKEN="bold_gpu_..."
    python3 scripts/gpu-report.py --server-id bold-h100-01 --once
    python3 scripts/gpu-report.py --server-id bold-h100-01 --interval 60

2. Centralized multi-node SSH collector mode (run on a head/login node):
   Fetches the cluster's registered server IDs and hostnames from BOLD.OS
   Firestore using the cluster reporter key (no hardcoded node lists needed),
   polls all nodes concurrently over SSH, and pushes heartbeats (including
   immediate `agentStatus: "error"` reports when a node is unreachable):
    export BOLD_GPU_TOKEN="bold_gpu_..."
    python3 scripts/gpu-report.py --cluster my-cluster --once
    python3 scripts/gpu-report.py --cluster my-cluster --interval 60

   Or target explicit SSH hosts directly (e.g. for dry runs):
    python3 scripts/gpu-report.py --ssh-hosts node1,node2 --dry-run
    python3 scripts/gpu-report.py --ssh-hosts server-a=node1.internal,server-b=node2.internal --dry-run
"""

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_URL = "https://europe-west2-bold-d7ff2.cloudfunctions.net/gpuHeartbeat"
MIN_INTERVAL_SECONDS = 15
_SECTION_RE = re.compile(r"<<<([A-Z_]+)>>>")
_CGROUP_ID_RE = re.compile(r"[/\-]([a-f0-9]{64})(?:\.scope)?$")
_HEX_RE = re.compile(r"^[a-f0-9]+$")
_NA_TOKENS = frozenset({"", "N/A", "[N/A]", "[NOT SUPPORTED]", "NONE"})


def slugify(value: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return s[:63].strip("-") or "gpu-server"


def parse_float(raw: str, default: float = 0.0) -> float:
    text = (raw or "").strip()
    if text.upper() in _NA_TOKENS:
        return default
    try:
        return float(text)
    except ValueError:
        return default


def resolve_container_id(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        return ""
    if _HEX_RE.fullmatch(text):
        return text
    m = _CGROUP_ID_RE.search(text)
    return m.group(1) if m else ""


def build_remote_poll_command(include_jobs: bool = True) -> str:
    """Single read-only shell command collecting GPU, job, and host telemetry."""
    parts = [
        "nvidia-smi --query-gpu=index,gpu_uuid,name,utilization.gpu,memory.used,"
        "memory.total,temperature.gpu,power.draw,power.limit --format=csv,noheader,nounits",
        "echo '<<<COMPUTE_APPS>>>'",
        "(nvidia-smi --query-compute-apps=pid,gpu_uuid,used_gpu_memory --format=csv,noheader,nounits 2>/dev/null || true)",
    ]
    if include_jobs:
        parts.extend([
            "echo '<<<DOCKER_PS>>>'",
            "(docker ps --no-trunc --format '{{.ID}}\t{{.Names}}\t{{.RunningFor}}' 2>/dev/null || true)",
            "echo '<<<CGROUPS>>>'",
            "for pid in $(nvidia-smi --query-compute-apps=pid --format=csv,noheader,nounits 2>/dev/null); do "
            "cid=$(cat /proc/$pid/cgroup 2>/dev/null | grep -oE '[a-f0-9]{64}' | head -1); "
            "if [ -n \"$cid\" ]; then printf '%s\\t%s\\n' \"$pid\" \"$cid\"; else echo \"$pid\"; fi; done",
            "echo '<<<PS>>>'",
            "pids=$(nvidia-smi --query-compute-apps=pid --format=csv,noheader,nounits 2>/dev/null | tr -s ' \\n' ','); "
            "[ -n \"$pids\" ] && ps -o pid=,user= -p \"${pids%,}\" 2>/dev/null || true",
        ])
    parts.extend([
        "echo '<<<HOST>>>'",
        "printf 'hostname=%s\\n' \"$(hostname -f 2>/dev/null || hostname 2>/dev/null || true)\"",
        "printf 'loadavg=%s\\n' \"$(cat /proc/loadavg 2>/dev/null || true)\"",
        "printf 'cores=%s\\n' \"$(nproc 2>/dev/null || true)\"",
        "printf 'uptime=%s\\n' \"$(cat /proc/uptime 2>/dev/null || true)\"",
        "printf 'disk=%s\\n' \"$(df -P / 2>/dev/null | awk 'NR==2 {print $5}')\"",
        "(awk '/^(MemTotal|MemAvailable|MemFree):/ {print $1, $2}' /proc/meminfo 2>/dev/null || true)",
    ])
    return " && ".join(parts)


def parse_host_section(text: str) -> tuple[str, dict]:
    """Parse <<<HOST>>> key/value lines into (detected_hostname, host_dict)."""
    detected_host = ""
    host: dict = {}
    mem_kb: dict[str, int] = {}

    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("hostname="):
            detected_host = line.split("=", 1)[1].strip()
        elif line.startswith("loadavg="):
            parts = line.split("=", 1)[1].strip().split()
            if len(parts) >= 1:
                v1 = parse_float(parts[0], -1.0)
                if v1 >= 0:
                    host["cpuLoad1"] = round(v1, 2)
            if len(parts) >= 2:
                v5 = parse_float(parts[1], -1.0)
                if v5 >= 0:
                    host["cpuLoad5"] = round(v5, 2)
        elif line.startswith("cores="):
            cores = int(parse_float(line.split("=", 1)[1], 0))
            if cores > 0:
                host["cpuCores"] = cores
        elif line.startswith("uptime="):
            parts = line.split("=", 1)[1].strip().split()
            if parts:
                up = parse_float(parts[0], -1.0)
                if up >= 0:
                    host["uptimeSec"] = int(up)
        elif line.startswith("disk="):
            raw_pct = line.split("=", 1)[1].strip().rstrip("%")
            pct = parse_float(raw_pct, -1.0)
            if 0 <= pct <= 100:
                host["diskUsedPct"] = round(pct)
        elif ":" in line:
            k, v = line.split(":", 1)
            toks = v.strip().split()
            if toks and toks[0].isdigit():
                mem_kb[k.strip()] = int(toks[0])

    total_kb = mem_kb.get("MemTotal", 0)
    avail_kb = mem_kb.get("MemAvailable", mem_kb.get("MemFree", 0))
    if total_kb > 0:
        host["memTotalGb"] = round(total_kb / (1024 * 1024), 1)
        host["memUsedGb"] = round(max(0, total_kb - avail_kb) / (1024 * 1024), 1)

    return detected_host, host


def parse_remote_output(text: str, include_jobs: bool = True) -> tuple[list[dict], str, dict]:
    """Parse multi-section poll output into (gpus, detected_hostname, host_dict)."""
    parts = _SECTION_RE.split(text or "")
    sections: dict[str, str] = {"GPU_INFO": parts[0]}
    for i in range(1, len(parts), 2):
        sections[parts[i]] = parts[i + 1] if i + 1 < len(parts) else ""

    if "COMPUTE_APPS" not in sections:
        raise ValueError("poll output missing <<<COMPUTE_APPS>>> section")

    gpus: list[dict] = []
    uuid_to_gpu: dict[str, dict] = {}
    for raw_line in sections["GPU_INFO"].splitlines():
        line = raw_line.strip()
        if not line:
            continue
        cols = [p.strip() for p in line.split(",")]
        if len(cols) < 7:
            raise ValueError(f"malformed GPU_INFO line: {line}")
        idx = int(parse_float(cols[0], len(gpus)))
        uuid = cols[1]
        gpu: dict = {
            "index": idx,
            "name": cols[2],
            "utilPct": round(parse_float(cols[3])),
            "memUsedMb": round(parse_float(cols[4])),
            "memTotalMb": round(parse_float(cols[5])),
            "tempC": round(parse_float(cols[6])),
            "processes": 0,
        }
        if len(cols) >= 8:
            pw = parse_float(cols[7], -1.0)
            if pw >= 0:
                gpu["powerW"] = round(pw, 1)
        if len(cols) >= 9:
            pl = parse_float(cols[8], -1.0)
            if pl >= 0:
                gpu["powerLimitW"] = round(pl, 1)
        gpus.append(gpu)
        if uuid:
            uuid_to_gpu[uuid] = gpu

    # Parse Docker containers, cgroup PID -> container ID, and PS PID -> username
    container_info: dict[str, tuple[str, str]] = {}
    for raw_line in sections.get("DOCKER_PS", "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        cols = line.split("\t")
        if len(cols) >= 3:
            container_info[cols[0].strip()] = (cols[1].strip(), cols[2].strip())

    pid_to_cid: dict[int, str] = {}
    for raw_line in sections.get("CGROUPS", "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        cols = line.split("\t", 1)
        try:
            pid = int(cols[0].strip())
        except ValueError:
            continue
        pid_to_cid[pid] = resolve_container_id(cols[1]) if len(cols) == 2 else ""

    pid_to_user: dict[int, str] = {}
    for raw_line in sections.get("PS", "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        cols = line.split()
        if len(cols) >= 2:
            try:
                pid_to_user[int(cols[0])] = cols[1]
            except ValueError:
                continue

    # Parse COMPUTE_APPS (pid, gpu_uuid, used_gpu_memory)
    for raw_line in sections["COMPUTE_APPS"].splitlines():
        line = raw_line.strip()
        if not line:
            continue
        cols = [p.strip() for p in line.split(",")]
        if len(cols) < 2:
            continue
        try:
            pid = int(cols[0])
        except ValueError:
            continue
        gpu_uuid = cols[1]
        mem_mb = round(parse_float(cols[2], 0.0)) if len(cols) >= 3 else 0
        gpu = uuid_to_gpu.get(gpu_uuid)
        if not gpu:
            continue
        gpu["processes"] += 1
        if include_jobs:
            cid = pid_to_cid.get(pid, "")
            cname, uptime = container_info.get(cid, ("", "")) if cid else ("", "")
            job = {
                "pid": pid,
                "user": pid_to_user.get(pid, str(pid)),
                "container": cname,
                "memMb": mem_mb,
            }
            if uptime:
                job["uptime"] = uptime
            gpu.setdefault("jobs", []).append(job)

    detected_host, host = parse_host_section(sections.get("HOST", ""))
    return gpus, detected_host, host


# ---------- Local single-host collectors ----------

def read_local_docker_containers() -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    try:
        res = subprocess.run(
            ["docker", "ps", "--no-trunc", "--format", "{{.ID}}\t{{.Names}}\t{{.RunningFor}}"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if res.returncode != 0:
            return out
        for line in res.stdout.splitlines():
            cols = line.strip().split("\t")
            if len(cols) >= 3:
                out[cols[0].strip()] = (cols[1].strip(), cols[2].strip())
    except Exception:
        pass
    return out


def read_local_pid_users(pids: list[int]) -> dict[int, str]:
    out: dict[int, str] = {}
    if not pids:
        return out
    try:
        pid_arg = ",".join(str(p) for p in sorted(set(pids)))
        res = subprocess.run(
            ["ps", "-o", "pid=,user=", "-p", pid_arg],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode != 0:
            return out
        for line in res.stdout.splitlines():
            cols = line.strip().split()
            if len(cols) >= 2:
                try:
                    out[int(cols[0])] = cols[1]
                except ValueError:
                    continue
    except Exception:
        pass
    return out


def read_local_pid_container_id(pid: int) -> str:
    path = f"/proc/{pid}/cgroup"
    if not os.path.exists(path):
        return ""
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                cid = resolve_container_id(line)
                if cid:
                    return cid
    except OSError:
        pass
    return ""


def read_gpu_compute_apps(include_jobs: bool = True) -> tuple[dict[str, int], dict[str, list[dict]]]:
    """Read active compute processes per GPU UUID (counts + optional job attribution)."""
    counts: dict[str, int] = {}
    raw_apps: list[tuple[int, str, int]] = []
    try:
        res = subprocess.run(
            [
                "nvidia-smi",
                "--query-compute-apps=pid,gpu_uuid,used_gpu_memory",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if res.returncode != 0:
            return counts, {}
        for line in res.stdout.splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 2 or not parts[1]:
                continue
            try:
                pid = int(parts[0])
            except ValueError:
                continue
            uuid = parts[1]
            mem_mb = round(parse_float(parts[2], 0.0)) if len(parts) >= 3 else 0
            counts[uuid] = counts.get(uuid, 0) + 1
            raw_apps.append((pid, uuid, mem_mb))
    except Exception:
        return counts, {}

    if not include_jobs or not raw_apps:
        return counts, {}

    users = read_local_pid_users([p for p, _, _ in raw_apps])
    containers = read_local_docker_containers()
    jobs_by_uuid: dict[str, list[dict]] = {}
    for pid, uuid, mem_mb in raw_apps:
        cid = read_local_pid_container_id(pid)
        cname, uptime = containers.get(cid, ("", "")) if cid else ("", "")
        job = {
            "pid": pid,
            "user": users.get(pid, str(pid)),
            "container": cname,
            "memMb": mem_mb,
        }
        if uptime:
            job["uptime"] = uptime
        jobs_by_uuid.setdefault(uuid, []).append(job)
    return counts, jobs_by_uuid


def collect_gpus(include_jobs: bool = True):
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

    proc_counts, jobs_by_uuid = read_gpu_compute_apps(include_jobs=include_jobs)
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
        gpu: dict = {
            "index": idx,
            "name": name,
            "utilPct": round(parse_float(parts[3])),
            "memUsedMb": round(parse_float(parts[4])),
            "memTotalMb": round(parse_float(parts[5])),
            "tempC": round(parse_float(parts[6])),
            "processes": proc_counts.get(uuid, 0),
        }
        if include_jobs and jobs_by_uuid.get(uuid):
            gpu["jobs"] = jobs_by_uuid[uuid]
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


def build_payload(server_id: str, hostname: str, include_jobs: bool = True) -> dict:
    gpus, err = collect_gpus(include_jobs=include_jobs)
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


# ---------- Multi-node SSH collector ----------

def parse_ssh_host_specs(specs: list[str]) -> list[dict]:
    """Parse --ssh-hosts specs ('host' or 'server-id=ssh-host') into target dicts."""
    targets: list[dict] = []
    seen: set[str] = set()
    for raw in specs or []:
        for piece in raw.split(","):
            item = piece.strip()
            if not item:
                continue
            if "=" in item:
                sid, ssh_host = [p.strip() for p in item.split("=", 1)]
                sid = slugify(sid)
            else:
                ssh_host = item
                sid = slugify(item.split(".")[0])
            if not ssh_host or sid in seen:
                continue
            seen.add(sid)
            targets.append({"id": sid, "ssh_host": ssh_host, "hostname": ssh_host})
    return targets


def poll_remote_target(
    target: dict,
    ssh_binary: str = "ssh",
    ssh_timeout: int = 10,
    include_jobs: bool = True,
) -> dict:
    """Poll one remote node over SSH and return a BOLD.OS gpuHeartbeat payload."""
    server_id = target["id"]
    ssh_host = target["ssh_host"]
    fallback_host = target.get("hostname") or ssh_host
    cmd = [
        ssh_binary,
        "-o", "BatchMode=yes",
        "-o", f"ConnectTimeout={max(1, int(ssh_timeout))}",
        ssh_host,
        build_remote_poll_command(include_jobs=include_jobs),
    ]
    try:
        res = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=max(5, int(ssh_timeout) + 5),
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {
            "serverId": server_id,
            "hostname": fallback_host,
            "agentStatus": "error",
            "error": f"SSH timed out after {ssh_timeout}s ({ssh_host})",
            "gpus": [],
        }
    except Exception as exc:
        return {
            "serverId": server_id,
            "hostname": fallback_host,
            "agentStatus": "error",
            "error": f"SSH failed ({ssh_host}): {exc}"[:300],
            "gpus": [],
        }

    if res.returncode != 0:
        err = (res.stderr or res.stdout or f"SSH exited with code {res.returncode}").strip()
        return {
            "serverId": server_id,
            "hostname": fallback_host,
            "agentStatus": "error",
            "error": err[:300],
            "gpus": [],
        }

    try:
        gpus, detected_host, host = parse_remote_output(res.stdout, include_jobs=include_jobs)
    except Exception as exc:
        return {
            "serverId": server_id,
            "hostname": fallback_host,
            "agentStatus": "error",
            "error": f"Parse error ({ssh_host}): {exc}"[:300],
            "gpus": [],
        }

    payload: dict = {
        "serverId": server_id,
        "hostname": detected_host or fallback_host,
        "agentStatus": "ok",
        "gpus": gpus,
    }
    if host:
        payload["host"] = host
    if gpus:
        payload["gpuModel"] = gpus[0].get("name", "")
    return payload


def fetch_cluster_targets(url: str, token: str, cluster: str = "", timeout: int = 15) -> list[dict]:
    """Fetch registered servers from BOLD.OS GET /gpuHeartbeat (authenticated with reporter key)."""
    query = f"?cluster={urllib.parse.quote(cluster)}" if cluster else ""
    req = urllib.request.Request(
        url + query,
        method="GET",
        headers={
            "Authorization": f"Bearer {token}",
            "User-Agent": "bold-gpu-report/2.0",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8", errors="replace") or "{}")
    servers = data.get("servers") or []
    targets = []
    for s in servers:
        sid = (s.get("id") or "").strip()
        hostname = (s.get("hostname") or "").strip()
        if not sid:
            continue
        ssh_host = hostname or sid
        targets.append({"id": sid, "ssh_host": ssh_host, "hostname": hostname or sid})
    return targets


def post_payload(url: str, token: str, payload: dict, timeout: int = 15) -> dict:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "bold-gpu-report/2.0",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw else {"ok": True}


def run_ssh_round(
    targets: list[dict],
    url: str,
    token: str,
    *,
    dry_run: bool = False,
    ssh_binary: str = "ssh",
    ssh_timeout: int = 10,
    concurrency: int = 16,
    include_jobs: bool = True,
) -> int:
    if not targets:
        print("No target servers found to poll.", file=sys.stderr)
        return 1

    payloads: list[dict] = []
    workers = max(1, min(concurrency, len(targets)))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = {
            pool.submit(poll_remote_target, t, ssh_binary, ssh_timeout, include_jobs): t
            for t in targets
        }
        for fut in as_completed(futs):
            payloads.append(fut.result())

    order = {t["id"]: i for i, t in enumerate(targets)}
    payloads.sort(key=lambda p: order.get(p["serverId"], 9999))

    if dry_run:
        print(json.dumps(payloads, indent=2))
        return 0

    sent = 0
    ok_nodes = 0
    err_nodes = 0
    http_failures = 0

    def _send(p: dict):
        return p, post_payload(url, token, p)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(_send, p) for p in payloads]
        for fut in as_completed(futs):
            try:
                p, _reply = fut.result()
                sent += 1
                if p.get("agentStatus") == "error":
                    err_nodes += 1
                else:
                    ok_nodes += 1
            except urllib.error.HTTPError as exc:
                http_failures += 1
                detail = exc.read().decode("utf-8", errors="replace")[:300]
                print(f"heartbeat HTTP {exc.code}: {detail}", file=sys.stderr)
            except Exception as exc:
                http_failures += 1
                print(f"heartbeat failed: {exc}", file=sys.stderr)

    print(f"sent {sent}/{len(payloads)} ({ok_nodes} ok, {err_nodes} node-error)")
    return 0 if http_failures == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Report GPU server status to BOLD.OS.")
    parser.add_argument(
        "--server-id",
        default=os.environ.get("BOLD_GPU_SERVER_ID") or slugify(socket.gethostname().split(".")[0]),
        help="Server ID as added on BOLD.OS's GPU servers page (single-host mode; default: hostname slug or $BOLD_GPU_SERVER_ID).",
    )
    parser.add_argument(
        "--hostname",
        default=socket.getfqdn(),
        help="Hostname reported with telemetry in single-host mode (default: local FQDN).",
    )
    parser.add_argument(
        "--cluster",
        default=os.environ.get("BOLD_GPU_CLUSTER", ""),
        help="Central SSH collector mode: fetch registered servers for this cluster ID from BOLD.OS and poll them over SSH.",
    )
    parser.add_argument(
        "--all-clusters",
        action="store_true",
        help="Central SSH collector mode: fetch all registered servers from BOLD.OS and poll them over SSH.",
    )
    parser.add_argument(
        "--ssh-hosts",
        action="append",
        default=[],
        help="Central SSH collector mode: explicit comma-separated SSH hosts ('host' or 'server-id=ssh-host').",
    )
    parser.add_argument("--ssh-binary", default="ssh", help="SSH binary to invoke in collector mode (default: ssh).")
    parser.add_argument("--ssh-timeout", type=int, default=10, help="Per-node SSH connect timeout in seconds (default: 10).")
    parser.add_argument("--concurrency", type=int, default=16, help="Max concurrent SSH polls (default: 16).")
    parser.add_argument(
        "--no-jobs",
        action="store_true",
        help="Omit per-GPU process/user/container job attribution and send counts only.",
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
    parser.add_argument("--once", action="store_true", help="Send a single heartbeat round and exit.")
    parser.add_argument("--interval", type=int, default=60, help="Seconds between heartbeats (default: 60, min: 15).")
    parser.add_argument("--dry-run", action="store_true", help="Print JSON payload(s) without sending.")
    args = parser.parse_args()

    include_jobs = not args.no_jobs
    ssh_mode = bool(args.cluster or args.all_clusters or args.ssh_hosts)
    token = os.environ.get(args.token_env, "").strip()

    if ssh_mode:
        if (args.cluster or args.all_clusters) and not token:
            print(f"error: set ${args.token_env} to fetch cluster servers from BOLD.OS.", file=sys.stderr)
            return 2
        if not args.dry_run and not token:
            print(f"error: set ${args.token_env} to a BOLD.OS GPU reporter key.", file=sys.stderr)
            return 2

        interval = max(MIN_INTERVAL_SECONDS, args.interval)
        while True:
            started = time.monotonic()
            try:
                if args.ssh_hosts:
                    targets = parse_ssh_host_specs(args.ssh_hosts)
                else:
                    targets = fetch_cluster_targets(args.url, token, cluster=args.cluster.strip().lower())
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", errors="replace")[:300]
                print(f"discovery HTTP {exc.code}: {detail}", file=sys.stderr)
                if args.once or args.dry_run:
                    return 1
                time.sleep(interval)
                continue
            except Exception as exc:
                print(f"discovery failed: {exc}", file=sys.stderr)
                if args.once or args.dry_run:
                    return 1
                time.sleep(interval)
                continue

            code = run_ssh_round(
                targets,
                args.url,
                token,
                dry_run=args.dry_run,
                ssh_binary=args.ssh_binary,
                ssh_timeout=args.ssh_timeout,
                concurrency=args.concurrency,
                include_jobs=include_jobs,
            )
            if args.once or args.dry_run:
                return code
            elapsed = time.monotonic() - started
            time.sleep(max(1.0, interval - elapsed))

    # Local single-host mode
    server_id = slugify(args.server_id)
    if args.dry_run:
        print(json.dumps(build_payload(server_id, args.hostname, include_jobs=include_jobs), indent=2))
        return 0

    if not token:
        print(f"error: set ${args.token_env} to a BOLD.OS GPU reporter key.", file=sys.stderr)
        return 2

    interval = max(MIN_INTERVAL_SECONDS, args.interval)
    while True:
        payload = build_payload(server_id, args.hostname, include_jobs=include_jobs)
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
