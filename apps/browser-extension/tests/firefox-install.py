"""Install a temporary Firefox test copy. Only drive the setup UI."""
import json
import os
import pathlib
import sys
import tempfile
import zipfile
from selenium import webdriver
from selenium.webdriver.firefox.service import Service

options = webdriver.FirefoxOptions()
options.binary_location = os.environ["FIREFOX"]
options.add_argument("-headless")
options.set_preference("network.proxy.type", 0)
config = json.loads(sys.stdin.readline())
with tempfile.TemporaryDirectory() as tmp:
    path = tmp + "/addon.xpi"
    root = pathlib.Path(".output/firefox-mv3")
    with zipfile.ZipFile(path, "w") as archive:
        for f in root.rglob("*"):
            if f.name == "manifest.json":
                m = json.loads(f.read_text())
                m["background"]["scripts"].append("launch.js")
                m["permissions"].extend(m.pop("optional_permissions"))
                archive.writestr(f.name, json.dumps(m))
            elif f.name in ("options.html", "popup.html"):
                archive.writestr(f.name, f.read_text().replace(
                    "</body>", '<script src="setup.js"></script></body>'))
            elif f.is_file():
                archive.write(f, f.relative_to(root))
        archive.writestr("launch.js", """browser.runtime.onInstalled.addListener(() =>
          browser.tabs.create({url:browser.runtime.getURL('popup.html')}));""")
        script = pathlib.Path("tests/firefox-setup.js").read_text()
        archive.writestr("setup.js", "const config=" + json.dumps(config) + ";\n" + script)
    with webdriver.Firefox(options=options, service=Service(os.environ["GECKODRIVER"])) as browser:
        browser.execute("INSTALL_ADDON", {"path": path, "temporary": True, "allowPrivateBrowsing": True})
        sys.stdin.read()
