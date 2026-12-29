"""Start one real PocketBase server for the disposable provider lab."""
import json
import os
import socket
import subprocess
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from auth_service import HOST, EMAIL

# The stock request-password-reset endpoint sends SMTP. Configure the fixture
# link to point to the local customer application and provide a read-only
# check for that one test user's ticket when the person follows the link.
HOOKS = """
onBootstrap((e) => {
    e.next();
    const settings=e.app.settings();
    settings.smtp.enabled=true;
    settings.smtp.host="127.0.0.1";
    settings.smtp.port=Number($os.getenv("LAB_SMTP"));
    settings.smtp.tls=false;
    settings.meta.senderAddress="recovery@example.test";
    settings.meta.appURL=$os.getenv("LAB_ORIGIN");
    e.app.save(settings);
    const users=e.app.findCollectionByNameOrId("users");
    users.resetPasswordTemplate.body="<p>Reset password</p><p>{APP_URL}/recover?code={TOKEN}</p>";
    e.app.save(users);
});
routerAdd("POST", "/lab/check", (e) => {
    try {
        const record=$app.findAuthRecordByToken(e.requestInfo().body.code, "passwordReset");
        if (record.email()==="person@example.test") return e.noContent(204);
    } catch {}
    return e.noContent(400);
});
"""


def start(stack, root, origin, port, password):
    hooks = Path(root, "pb_hooks")
    hooks.mkdir()
    (hooks / "lab.pb.js").write_text(HOOKS)
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        address = f"{HOST}:{sock.getsockname()[1]}"
    server = stack.enter_context(subprocess.Popen(
        [os.environ.get("AUTH_POCKETBASE", "pocketbase"), "serve", "--dev=false",
         "--dir", str(Path(root, "pb_data")), "--hooksDir", str(hooks),
         "--http", address, "--hooksWatch=false", "--origins", origin],
        cwd=root, env={"PATH": os.environ["PATH"], "LAB_SMTP": str(port), "LAB_ORIGIN": origin},
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
    stack.callback(server.terminate)
    base = f"http://{address}"
    for _ in range(100):
        if server.poll() is not None:
            raise RuntimeError("PocketBase stopped")
        try:
            with urlopen(base + "/api/health", timeout=1) as health:
                if health.status == 200:
                    break
        except URLError:
            time.sleep(.1)

    def post(action, **fields):
        url = base + ("/lab/check" if action == "check" else "/api/collections/users/" + action)
        request = Request(url, data=json.dumps(fields).encode(),
                          headers={"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=8) as reply:
                return reply.status in (200, 204)
        except HTTPError as err:
            err.close()
            return False

    if not post("records", email=EMAIL, password=password, passwordConfirm=password):
        raise RuntimeError("Could not create the local PocketBase user")

    def run(op, value=None, new=None):
        if op == "issue":
            return post("request-password-reset", email=EMAIL)
        if op == "valid":
            return post("check", code=value)
        if op == "login":
            return post("auth-with-password", identity=EMAIL, password=value)
        if op == "reset":
            return post("confirm-password-reset", token=value, password=new, passwordConfirm=new)
        raise ValueError(op)

    return run
