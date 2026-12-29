"""Exercise extension controls via a temporary test-only Firefox launcher."""
import json
import os
import queue
import secrets
import subprocess
import sys
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.firefox.service import Service


jobs = queue.Queue()
results = queue.Queue()
rows = []


class Driver(BaseHTTPRequestHandler):
    def do_GET(self):
        data = jobs.get(timeout=30)
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_POST(self):
        results.put(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args):
        pass


def test_copy(path, port):
    # Only the driver and launch code differ. No extra permissions.
    root = Path(".output/firefox-mv3")
    with zipfile.ZipFile(path, "w") as out:
        for file in root.rglob("*"):
            if not file.is_file():
                continue
            name = str(file.relative_to(root))
            if name == "manifest.json":
                manifest = json.loads(file.read_text())
                manifest["background"]["scripts"].append("test-open-options.js")
                out.writestr(name, json.dumps(manifest))
            elif name == "options.html":
                out.writestr(name, file.read_text().replace(
                    "</body>", '<script type="module" src="test-driver.js"></script></body>'))
            else:
                out.write(file, name)
        out.writestr("test-driver.js", f'globalThis.fixtureOrigin="http://127.0.0.1:{port}";\n'
                     + Path("tests/navigation-firefox-ui.js").read_text())
        out.writestr("test-open-options.js", """browser.runtime.onInstalled.addListener(() =>
          browser.tabs.create({url:browser.runtime.getURL("options.html")}));""")


def menu(path, label):
    return f'<a href="/docs">Help</a><a href="{path}">{label}</a><a href="/about">About</a>'


def exercise(kind, proc):
    config = json.loads(proc.stdout.readline())
    origin, goal = config["origin"], config["goal"]
    start, middle, old, new = ["/n" + secrets.token_hex(6) for _ in range(4)]
    initial = {start: menu(middle, "Sign in"), middle: menu(old, "Login"), old: menu(goal, "Log in")}
    changed = {**initial, middle: menu(new, "Sign in"), new: menu(goal, "Reader desk")}

    def load(data):
        proc.stdin.write(json.dumps(data) + "\n")
        proc.stdin.flush()
        return json.loads(proc.stdout.readline())

    def check(phase, data, expected):
        before = load(data)
        jobs.put(dict(url=origin + start, goal=origin + goal, phase=phase))
        row = results.get(timeout=25)
        print(kind, row, flush=True)
        assert row.get("steps") == expected and row.get("phase") == phase
        if phase == "challenge":
            assert load(data)["goal"] == before["goal"]
        rows.append(dict(kind=kind, **row))

    check("cold", initial, ["Local model"] * 3)
    check("replay", initial, ["Saved"] * 3)
    check("change", changed, ["Saved", "Local model", "Your choice"])
    check("reload", changed, ["Saved"] * 3)
    check("challenge", {**changed, new: "Verify you are human" + menu(goal, "Login")}, ["Saved"] * 2)
    check("original", initial, ["Saved"] * 3)
    stats = load({})
    assert stats["unexpected"] + stats["posts"] + stats["cookies"] == 0


def main():
    options = webdriver.FirefoxOptions()
    options.binary_location = os.environ["FIREFOX"]
    options.add_argument("-headless")
    service = Service(os.environ["GECKODRIVER"])
    with HTTPServer(("127.0.0.1", 0), Driver) as server, tempfile.TemporaryDirectory() as tmp:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        path = Path(tmp, "addon.xpi")
        test_copy(path, server.server_port)
        with webdriver.Firefox(options=options, service=service) as browser:
            browser.install_addon(str(path), temporary=True)
            for kind in ["admin", "allauth", "flask"]:
                proc = subprocess.Popen([sys.executable, "tests/navigation_service.py", kind],
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
                try:
                    exercise(kind, proc)
                finally:
                    proc.stdin.close()
                    proc.wait(timeout=5)
            jobs.put({"done": True})
    Path(sys.argv[1]).write_text(json.dumps(dict(
        scope="Firefox temporary install with test-only options launcher and UI driver, page reloads, simulated human actions",
        results=rows), indent=2))


if __name__ == "__main__":
    main()
