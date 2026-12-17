"""Operator-only benchmark. No room endpoints, cookies or stored media."""
import argparse
import json
import re
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import imageio_ffmpeg
import psutil


def probe(video_id):
    result = dict(resolveMs=None, firstByteMs=None, firstPcmMs=None,
                  buffer5sMs=None, peakRssMiB=0, cpuSeconds=0)
    processes = []
    samples = {}
    errors = bytearray()
    done = threading.Event()
    goal = 48000 * 2 * 2 * 5
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    start = time.monotonic()

    def elapsed():
        return round((time.monotonic() - start) * 1000)

    def relay():
        try:
            with decoder.stdin:
                while block := source.stdout.read1(32768):
                    if result["firstByteMs"] is None:
                        result["firstByteMs"] = elapsed()
                    decoder.stdin.write(block)
        except (BrokenPipeError, OSError):
            pass

    def read_pcm():
        size = 0
        while size < goal:
            block = decoder.stdout.read1(min(goal - size, 32768))
            if not block:
                break
            if size == 0:
                result["firstPcmMs"] = elapsed()
            size += len(block)
        if size == goal:
            result["buffer5sMs"] = elapsed()
        done.set()

    def drain():
        while block := source.stderr.read1(4096):
            errors.extend(block)
            del errors[:-16384]

    with tempfile.TemporaryDirectory() as folder:
        marker = Path(folder) / "resolved"
        try:
            source = subprocess.Popen([
                sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist",
                "--no-cache-dir", "--no-progress", "--socket-timeout", "8",
                "--retries", "0", "--extractor-retries", "0", "-f", "bestaudio",
                "--print-to-file", "before_dl:%(id)s", str(marker), "--no-simulate",
                "-o", "-", "https://www.youtube.com/watch?v=" + video_id,
            ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
            processes.append(source)
            decoder = subprocess.Popen([
                ffmpeg, "-loglevel", "error", "-i", "pipe:0", "-t", "5",
                "-ar", "48000", "-ac", "2", "-f", "s16le", "pipe:1",
            ], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            processes.append(decoder)
            threads = [threading.Thread(target=fn, daemon=True) for fn in (drain, relay, read_pcm)]
            for thread in threads:
                thread.start()
            while not done.is_set() and elapsed() < 25000:
                if result["resolveMs"] is None and marker.exists():
                    result["resolveMs"] = elapsed()
                rss = 0
                for child in processes:
                    try:
                        parent = psutil.Process(child.pid)
                        for proc in [parent, *parent.children(recursive=True)]:
                            rss += proc.memory_info().rss
                            cpu = proc.cpu_times()
                            samples[proc.pid] = cpu.user + cpu.system
                    except psutil.Error:
                        continue
                result["peakRssMiB"] = max(result["peakRssMiB"], round(rss / 1048576, 1))
                done.wait(0.025)
            result["cpuSeconds"] = round(sum(samples.values()), 3)
            result["status"] = "timeout" if not done.is_set() else "incomplete"
        finally:
            for child in processes:
                if child.poll() is None:
                    try:
                        for sub in psutil.Process(child.pid).children(recursive=True):
                            sub.kill()
                    except psutil.Error:
                        pass
                    child.kill()
                child.wait()
        for thread in threads:
            thread.join(timeout=1)
    if result["buffer5sMs"] is not None:
        result["status"] = "ok"
    elif b"HTTP Error" in errors:
        code = re.search(rb"HTTP Error (\d+)", errors)
        if code:
            result["status"] = "http_" + code[1].decode()
    elif b"unavailable" in errors:
        result["status"] = "unavailable"
    result["challengeWarning"] = b"challenge solving failed" in errors
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("video_id", type=str)
    parser.add_argument("--runs", type=int, choices=range(1, 11), default=1)
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", args.video_id):
        parser.error("Expected an 11-character YouTube video ID")
    for attempt in range(args.runs):
        row = probe(args.video_id)
        print(json.dumps({"attempt": attempt + 1, **row}), flush=True)
        if row["status"] in ("http_403", "http_429", "unavailable"):
            break
