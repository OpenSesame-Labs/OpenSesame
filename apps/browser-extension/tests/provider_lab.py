"""One disposable, loopback-only application per upstream password broker."""
import json
import os
import secrets
import smtplib
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import ExitStack
from email.message import EmailMessage
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, quote, unquote
from wsgiref.simple_server import make_server

from auth_service import EMAIL, HOST, Concurrent, Quiet, emit, start_mail


def broker(stack, root, name, initial):
    args = [os.environ.get("AUTH_PHP", "php"), "tests/brokers.php", name]
    if name in ("djoser", "rest-registration"):
        args = [sys.executable, "tests/django_brokers.py", name]
    if name == "rodauth":
        args = [os.environ.get("AUTH_RUBY", "ruby"), "tests/rodauth_lab.rb"]
    proc = stack.enter_context(subprocess.Popen(
        args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
        env={**os.environ, "TMPDIR": root}))
    stack.callback(proc.stdin.close)

    def call(op, *values):
        proc.stdin.write(json.dumps([op, *values]) + "\n")
        proc.stdin.flush()
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError(f"{name} stopped during {op}")
        return json.loads(line)

    assert call("init", initial)
    return call


def run(name):
    with ExitStack() as stack:
        root = stack.enter_context(tempfile.TemporaryDirectory())
        port, inbox = start_mail(stack)
        initial = sys.stdin.readline().strip()
        prefix = "/" + name
        forgot, change, login, account = [prefix + p for p in (
            "/help", "/password", "/login", "/account")]
        nonce = secrets.token_hex()
        signed_in = secrets.token_hex()
        member = secrets.token_hex()
        ticket = None
        changed = False

        def event(value):
            emit(event=value)

        def app(env, respond):
            nonlocal ticket, changed
            path = env["PATH_INFO"]
            post = env["REQUEST_METHOD"] == "POST"
            cookies = SimpleCookie(env.get("HTTP_COOKIE", ""))

            def has(key, value):
                return key in cookies and cookies[key].value == value

            def html(text, status="200 OK"):
                respond(status, [("Content-Type", "text/html"), ("Cache-Control", "no-store")])
                return [text.encode()]

            def redirect(url, cookie):
                respond("303 See Other", [("Location", url),
                        ("Set-Cookie", cookie + "; HttpOnly; Path=/; SameSite=Lax")])
                return [b""]

            if env["HTTP_HOST"] != origin[7:] or (post and env.get("HTTP_ORIGIN") != origin):
                return html("Refused", "403 Forbidden")
            if post:
                size = int(env["CONTENT_LENGTH"])
                fields = parse_qs(env["wsgi.input"].read(size).decode())
            # Independently authenticated regular browser. The private check
            # after rotation must never accept this pre-reset session.
            if path == "/entry" and not changed:
                if not post:
                    return html('<form method=post><label>Fixture password<input type=password name=initial>'
                                '</label><button>Enter test workspace</button></form>')
                if not call("login", fields["initial"][0]):
                    return html("Rejected", "403 Forbidden")
                event("workspace")
                return redirect("/home", "workspace=" + member)
            if path in ("/home", "/preferences"):
                if not has("workspace", member) or changed:
                    return html("Access denied", "403 Forbidden")
                event("menu")
                return html("""<h1>Account portal</h1><main aria-busy=true></main><script>
                  const main=document.querySelector("main");
                  function step(label, action){
                    main.removeAttribute("aria-busy");
                    main.innerHTML="<nav><button>"+label+"</button><button>Help</button></nav>";
                    main.querySelector("button").onclick=action;
                  }
                  setTimeout(()=>{
                    if(location.pathname==='/home')
                      step('Account',()=>step('Settings',()=>location.assign('/preferences')));
                    else step('Security',()=>location.assign('DESTINATION'));
                  },220);
                </script>""".replace("DESTINATION", forgot))
            if path == forgot:
                if not post:
                    return html('<form method=post><label>Account email<input name=email type=email required>'
                                '</label><button>Send reset email</button></form>')
                if fields.get("email") != [EMAIL]:
                    return html("No account")
                event("requests")
                token = call("issue")
                if name == "pocketbase":
                    return html("Check your inbox" if token else "Mail failed")
                assert isinstance(token, str) and token
                msg = EmailMessage()
                msg["From"], msg["To"] = "recovery@example.test", EMAIL
                msg["Subject"] = "Password recovery"
                msg.set_content(f"Reset your password\n{origin}/recover?code={quote(token, safe='')}")
                with smtplib.SMTP(HOST, port, timeout=5) as smtp:
                    smtp.send_message(msg)
                return html("Check your inbox")
            if path == "/recover" and not post:
                code = unquote(env["QUERY_STRING"].removeprefix("code="))
                if not call("valid", code):
                    return html("Invalid link")
                ticket = code
                event("redemptions")
                return redirect(change, "pending=" + nonce)
            if path == change and ticket and has("pending", nonce):
                if not post:
                    return html('<form method=post><label>New password<input name=p type=password '
                                'autocomplete=new-password></label><label>Confirm new password'
                                '<input name=q type=password autocomplete=new-password></label>'
                                '<button>Save password</button></form>')
                event("submissions")
                time.sleep(min(2, int(os.environ.get("AUTH_COMMIT_DELAY_MS", "0")) / 1000))
                value = fields["p"][0]
                if value != fields["q"][0] or not call("reset", ticket, value):
                    return html("Rejected", "400 Bad Request")
                ticket = None
                changed = True
                event("changed")
                return html("Password updated")
            if path == login:
                if not post:
                    event("loginViews")
                    return html('<form method=post><label>Email<input type=email autocomplete=username '
                                'name=email></label><label>Password<input name=p type=password '
                                'autocomplete=current-password></label><button>Sign in</button></form>')
                event("attempts")
                if not changed or fields.get("email") != [EMAIL] or not call("login", fields["p"][0]):
                    return html("Rejected", "403 Forbidden")
                event("logins")
                return redirect(account, "member=" + signed_in)
            if path == account and has("member", signed_in):
                event("accountViews")
                return html(f"<p>{EMAIL}</p><button>Sign out</button>")
            return html("Not found", "404 Not Found")

        with make_server(HOST, 0, app, server_class=Concurrent, handler_class=Quiet) as server:
            origin = f"http://{HOST}:{server.server_port}"
            if name == "pocketbase":
                from pocketbase_lab import start
                call = start(stack, root, origin, port, initial)
            else:
                call = broker(stack, root, name, initial)
            emit(origin=origin, inbox=inbox, forgot=origin + forgot,
                 standard=dict(login=origin + login, change=origin + change, account=origin + account),
                 site=name)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            sys.stdin.read()
            server.shutdown()


if __name__ == "__main__":
    run(sys.argv[1])
