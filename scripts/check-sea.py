"""Exercise the standalone executable in an otherwise empty deployment."""
import http.cookiejar
import json
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

root = Path.cwd()
with tempfile.TemporaryDirectory() as temp:
    deploy = Path(temp) / "deployment"
    deploy.mkdir()
    binary = deploy / "payroll"
    shutil.copy2(root / "release/payroll", binary)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        receipt_port = sock.getsockname()[1]
    receipt_origin = f"http://127.0.0.1:{receipt_port}"
    (deploy / ".env").write_text(f"HOST=192.0.2.1\nPORT={port}\nRECEIPT_PORT={receipt_port}\nRECEIPT_HOST=127.0.0.1\n")
    for revision in (0, 1):
        server = subprocess.Popen([binary], cwd=temp, env={})
        try:
            for _ in range(100):
                if server.poll() is not None:
                    raise RuntimeError("SEA exited during startup")
                try:
                    with urllib.request.urlopen(origin, timeout=2) as response:
                        assert b'name="password"' in response.read()
                    break
                except urllib.error.HTTPError:
                    raise
                except urllib.error.URLError:
                    time.sleep(0.1)
            else:
                raise RuntimeError("SEA did not start")
            if revision == 0:
                public = root / ".output/public"
                for path in public.rglob("*"):
                    if path.is_file():
                        url = origin + "/" + urllib.parse.quote(path.relative_to(public).as_posix())
                        with urllib.request.urlopen(url) as response:
                            assert response.read() == path.read_bytes()
                password = (deploy / "data/initial-login.txt").read_text().splitlines()[1]

            for path in ("/", "/login", "/api/state", "/receipt-preview"):
                try:
                    urllib.request.urlopen(receipt_origin + path)
                    raise AssertionError("Employee port exposed " + path)
                except urllib.error.HTTPError as error:
                    assert error.code == 404
            with urllib.request.urlopen(receipt_origin + "/favicon.svg") as response:
                assert response.read() == (root / ".output/public/favicon.svg").read_bytes()

            client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            form = urllib.parse.urlencode({"username": "admin", "password": password}).encode()
            client.open(urllib.request.Request(origin + "/login", form, {"Origin": origin})).close()
            with client.open(origin + "/api/state") as response:
                state = json.load(response)
            assert state["rev"] == revision
            if revision == 0:
                request = urllib.request.Request(origin + "/api/state", json.dumps(state).encode(),
                                                 {"Origin": origin, "Content-Type": "application/json"})
                client.open(request).close()
        finally:
            server.terminate()
            server.wait(timeout=15)
    assert (deploy / "data/payroll.sqlite3").is_file()
    assert not (Path(temp) / "data").exists()
