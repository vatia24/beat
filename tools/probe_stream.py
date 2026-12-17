"""Local yt-dlp → FFmpeg smoke test. Requires yt-dlp and imageio-ffmpeg."""
import io
import subprocess
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import imageio_ffmpeg


def fixture():
    data = io.BytesIO()
    with wave.open(data, "wb") as audio:
        audio.setparams((1, 2, 48000, 0, "NONE", "PCM"))
        audio.writeframes((b"\x00\x40" + bytes(95998)) * 20)
    return data.getvalue()


class Track(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(self.server.track)))
        self.end_headers()
        try:
            for pos in range(0, len(self.server.track), 24000):
                self.wfile.write(self.server.track[pos:pos + 24000])
                time.sleep(0.1)
        except (ConnectionResetError, BrokenPipeError):
            pass


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Track)
    server.track = fixture()
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/beat.wav"
    start = time.monotonic()
    source = subprocess.Popen(
        [sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist",
         "--no-cache-dir", "--quiet", "--proxy", "", "-o", "-", url],
        stdout=subprocess.PIPE,
    )
    decoder = None
    try:
        decoder = subprocess.Popen(
            [imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error", "-i", "pipe:0",
             "-ar", "48000", "-ac", "1", "-f", "s16le", "pipe:1"],
            stdin=source.stdout, stdout=subprocess.PIPE,
        )
        source.stdout.close()
        first = decoder.stdout.read(5 * 48000 * 2)
        seconds = time.monotonic() - start
        progressive = source.poll() is None
        rest, _ = decoder.communicate(timeout=30)
        if source.wait(timeout=5) or decoder.returncode or first + rest != server.track[44:]:
            raise RuntimeError("PCM mismatch or process failure")
        if not progressive or len(first) != 480000:
            raise RuntimeError("No five-second buffer before source finished")
        print(f"PASS: 5s PCM ready in {seconds:.2f}s before EOF, 20s PCM byte-identical")
    finally:
        for proc in (decoder, source):
            if proc and proc.poll() is None:
                proc.kill()
                proc.wait()
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
