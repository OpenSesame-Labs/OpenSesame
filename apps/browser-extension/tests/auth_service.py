"""Disposable Django relying party. Use only via the loopback Chrome harness."""

import json
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
from contextlib import ExitStack
from urllib.request import urlopen
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

from django.conf import settings

HOST = "127.0.0.1"
EMAIL = "person@example.test"


def emit(**data):
    print(json.dumps(data), flush=True)


def start_mail(stack):
    with socket.socket() as smtp, socket.socket() as api:
        smtp.bind((HOST, 0))
        api.bind((HOST, 0))
        smtp_port, api_port = smtp.getsockname()[1], api.getsockname()[1]
    inbox = f"http://{HOST}:{api_port}"
    # Notify the harness only after the local SMTP server accepts mail.
    path = "/" + secrets.token_hex(24)

    def delivered(env, respond):
        if env["REQUEST_METHOD"] != "POST" or env["PATH_INFO"] != path:
            respond("404 Not Found", [])
            return []
        emit(event="delivered")
        respond("200 OK", [])
        return [b"ok"]

    listener = stack.enter_context(make_server(HOST, 0, delivered, handler_class=Quiet))
    worker = threading.Thread(target=listener.serve_forever, daemon=True)
    worker.start()
    stack.callback(listener.shutdown)
    proc = stack.enter_context(subprocess.Popen([
        os.environ.get("MAILPIT", "mailpit"), "--disable-version-check", "--quiet",
        "--webhook-url", f"http://{HOST}:{listener.server_port}{path}",
        "--smtp", f"{HOST}:{smtp_port}", "--listen", f"{HOST}:{api_port}",
    ], stdout=subprocess.DEVNULL, stdin=subprocess.DEVNULL))
    stack.callback(proc.terminate)
    for _ in range(100):
        if proc.poll() is not None:
            break
        try:
            with urlopen(inbox + "/readyz", timeout=1) as result:
                if result.status == 200:
                    return smtp_port, inbox
        except OSError:
            time.sleep(.05)
    raise RuntimeError("Mailpit unavailable")


def setup(root, port, provider, engine, rest):
    apps = ["django.contrib." + name for name in ("auth", "contenttypes", "sessions", "messages")]
    if rest:
        apps.extend(["rest_framework", "django_rest_passwordreset"])
    middleware = [
        "django.contrib.sessions.middleware.SessionMiddleware",
        "django.middleware.csrf.CsrfViewMiddleware",
        "django.contrib.auth.middleware.AuthenticationMiddleware",
        "django.contrib.messages.middleware.MessageMiddleware",
    ]
    backends = ["django.contrib.auth.backends.ModelBackend"]
    if provider:
        apps.extend(["allauth", "allauth.account"])
        middleware.append("allauth.account.middleware.AccountMiddleware")
        backends.append("allauth.account.auth_backends.AuthenticationBackend")
    # Django ships auth forms but requires application templates.
    form = """<!doctype html><title>Member portal</title>
    <form method="post">{% csrf_token %}{{ form.as_p }}
    <button type="submit">CAPTION</button></form>"""
    templates = {
        "registration/login.html": form.replace("CAPTION", "Sign in"),
        "registration/password_reset_form.html": form.replace("CAPTION", "Email reset link"),
        "registration/password_reset_done.html": "Check your inbox",
        "registration/password_reset_email.html":
            """{{ protocol }}://{{ domain }}{% url 'password_reset_confirm' uidb64=uid token=token %}""",
        "registration/password_reset_confirm.html":
            "{% if validlink %}" + form.replace("CAPTION", "Change password") + "{% else %}Invalid link{% endif %}",
        "registration/password_reset_complete.html": "Password updated",
    }
    settings.configure(
        SECRET_KEY=secrets.token_urlsafe(48), ALLOWED_HOSTS=[HOST],
        ROOT_URLCONF=__name__, INSTALLED_APPS=apps, MIDDLEWARE=middleware,
        SESSION_ENGINE="django.contrib.sessions.backends." + engine,
        SESSION_FILE_PATH=root,
        AUTHENTICATION_BACKENDS=backends, ACCOUNT_SESSION_REMEMBER=False,
        ACCOUNT_LOGIN_METHODS={"username"}, LOGIN_REDIRECT_URL="/account/",
        DATABASES={"default": {"ENGINE": "django.db.backends.sqlite3",
                               "NAME": os.path.join(root, "auth.sqlite3")}},
        EMAIL_BACKEND="django.core.mail.backends.smtp.EmailBackend",
        EMAIL_HOST=HOST, EMAIL_PORT=port, EMAIL_TIMEOUT=5, LANGUAGE_CODE="en",
        DEFAULT_FROM_EMAIL="support@example.test",
        AUTH_PASSWORD_VALIDATORS=[{"NAME": "django.contrib.auth.password_validation." + name}
                                  for name in ("MinimumLengthValidator", "CommonPasswordValidator",
                                               "UserAttributeSimilarityValidator", "NumericPasswordValidator")],
        TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates",
                    "OPTIONS": {"context_processors": ["django.template.context_processors.request",
                                                      "django.contrib.auth.context_processors.auth",
                                                      "django.contrib.messages.context_processors.messages"],
                                "loaders": [("django.template.loaders.locmem.Loader", templates),
                                            "django.template.loaders.app_directories.Loader"]}}],
    )
    import django
    django.setup()


class Concurrent(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class Quiet(WSGIRequestHandler):
    # Paths can contain live one-use links.
    def log_message(self, *args):
        pass


def run():
    global urlpatterns
    case = int(sys.argv[1])
    rest = case in (30, 31)
    provider = not rest and case % 2 == 1
    engine = ("db", "signed_cookies", "cached_db")[case // 2 % 3]
    if case >= 20:
        engine = ("file", "cache")[case // 2 % 2]
    with ExitStack() as stack:
        root = stack.enter_context(tempfile.TemporaryDirectory())
        port, inbox = start_mail(stack)
        if case in (32, 33):
            subprocess.run(["node", "tests/better-auth.mjs", str(port), inbox], check=True)
            return
        setup(root, port, provider, engine, rest)
        from django.contrib.auth import get_user_model, user_logged_in
        from django.contrib.auth.decorators import login_required
        from django.contrib.auth.forms import AuthenticationForm
        from django.contrib.auth.views import LoginView
        from django.core.management import call_command
        from django.core.wsgi import get_wsgi_application
        from django.http import HttpResponse
        from django.urls import path, include, reverse
        from django.utils.http import urlsafe_base64_encode

        class Login(AuthenticationForm):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                self.fields["username"].widget.attrs["autocomplete"] = "username"

        @login_required
        def account(request):
            if request.user.pk != user.pk:
                return HttpResponse(status=403)
            emit(event="accountViews")
            logout = reverse("account_logout" if provider else "logout")
            from django.middleware.csrf import get_token
            return HttpResponse(f'<p>{request.user.email}</p><form action="{logout}" method="post">'
                                f'<input type=hidden name=csrfmiddlewaretoken value="{get_token(request)}">'
                                '<button>Sign out</button></form>')

        urlpatterns = [path("account/", account)]
        if provider:
            urlpatterns.append(path("members/", include("allauth.urls")))
        else:
            urlpatterns += [path("members/login/", LoginView.as_view(authentication_form=Login)),
                            path("members/", include("django.contrib.auth.urls"))]
        if rest:
            from django.core.mail import send_mail
            from django.dispatch import receiver
            from django.shortcuts import redirect
            from django.middleware.csrf import get_token
            from django.utils.html import format_html
            from django_rest_passwordreset.views import ResetPasswordRequestToken, ResetPasswordConfirm
            from django_rest_passwordreset.signals import reset_password_token_created
            from django_rest_passwordreset.serializers import ResetTokenSerializer

            @receiver(reset_password_token_created, weak=False)
            def deliver(sender, reset_password_token, **kwargs):
                send_mail("Password reset", origin + "/tickets/" + reset_password_token.key,
                          "support@example.test", [reset_password_token.user.email])

            def request_page(request):
                if request.method == "POST":
                    return ResetPasswordRequestToken.as_view()(request)
                return HttpResponse(format_html(
                    '<form method=post><input type=hidden name=csrfmiddlewaretoken value="{}">'
                    '<label>Email<input type=email name=email></label>'
                    '<button>Send reset link</button></form>', get_token(request)))

            def redeem(request, ticket):
                from django.http import Http404
                try:
                    if not ResetTokenSerializer(data={"token": ticket}).is_valid():
                        return HttpResponse("Invalid link")
                except Http404:
                    return HttpResponse("Invalid link")
                request.session["reset"] = ticket
                return redirect("/new-password")

            def confirm(request):
                ticket = request.session.get("reset")
                if not ticket:
                    return HttpResponse("Invalid link")
                if request.method == "POST":
                    if request.POST["confirm"] != request.POST["password"] or request.POST["token"] != ticket:
                        return HttpResponse("Rejected", status=400)
                    return ResetPasswordConfirm.as_view()(request)
                return HttpResponse(format_html(
                    '<form method=post><input type=hidden name=csrfmiddlewaretoken value="{}">'
                    '<input type=hidden name=token value="{}">'
                    '<label>New password<input type=password name=password autocomplete=new-password></label>'
                    '<label>Confirm new password<input type=password name=confirm autocomplete=new-password></label>'
                    '<button>Save password</button></form>', get_token(request), ticket))

            urlpatterns += [path("request", request_page), path("tickets/<str:ticket>", redeem),
                            path("new-password", confirm)]
        call_command("migrate", interactive=False, verbosity=0)
        user = get_user_model().objects.create_user(
            username=EMAIL, email=EMAIL, password=sys.stdin.readline().strip())
        if provider:
            from allauth.account.models import EmailAddress
            from allauth.account.utils import user_pk_to_url_str
            EmailAddress.objects.create(user=user, email=EMAIL, verified=True, primary=True)
            change = reverse("account_reset_password_from_key",
                             kwargs={"uidb36": user_pk_to_url_str(user), "key": "set-password"})
        else:
            change = reverse("password_reset_confirm", kwargs={
                "uidb64": urlsafe_base64_encode(str(user.pk).encode()), "token": "set-password"})
        login = reverse("account_login" if provider else "login")
        forgot = reverse("account_reset_password" if provider else "password_reset")
        if rest:
            forgot, change = "/request", "/new-password"
        original = user.password

        def logged_in(sender, user, request, **kwargs):
            if request.path == login and user.email == EMAIL and user.password != original:
                emit(event="logins")

        user_logged_in.connect(logged_in, weak=False)
        app = get_wsgi_application()

        def observed(env, respond):
            route = env["PATH_INFO"]
            post = env["REQUEST_METHOD"] == "POST"
            if post and route in (forgot, change, login):
                emit(event={forgot: "requests", change: "submissions", login: "attempts"}[route])
            if post and route == change:
                # Exercise slow writes without delaying the independent login request.
                time.sleep(min(2, max(0, int(os.environ.get("AUTH_COMMIT_DELAY_MS", "0"))) / 1000))
            if not post and route == login:
                emit(event="loginViews")
            response = app(env, respond)
            if not post and response.status_code in (301,302) and response.get("Location") in (change,origin + change):
                emit(event="redemptions")
            if post and route == change:
                user.refresh_from_db()
                if user.password != original:
                    emit(event="changed")
            return response

        with make_server(HOST, 0, observed, server_class=Concurrent, handler_class=Quiet) as server:
            origin = f"http://{HOST}:{server.server_port}"
            emit(origin=origin, inbox=inbox, forgot=origin + forgot,
                 standard=dict(change=origin + change, login=origin + login, account=origin + "/account/"),
                 site="drf-passwordreset" if rest else ("allauth" if provider else "django") + "-" + engine)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            sys.stdin.read()
            server.shutdown()


if __name__ == "__main__":
    run()
