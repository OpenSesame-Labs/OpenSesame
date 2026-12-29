"""Disposable public entry routes in front of stock auth views, no accounts."""
import json
import secrets
import sys
import threading
from wsgiref.simple_server import make_server, WSGIRequestHandler


def django_sites():
    from django.conf import settings
    settings.configure(
        SECRET_KEY=secrets.token_hex(), ROOT_URLCONF=__name__, ALLOWED_HOSTS=["127.0.0.1"],
        STATIC_URL="/static/", SESSION_ENGINE="django.contrib.sessions.backends.signed_cookies",
        DATABASES={"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}},
        INSTALLED_APPS=["django.contrib.admin", "django.contrib.auth", "django.contrib.sessions",
                        "django.contrib.messages", "django.contrib.contenttypes",
                        "django.contrib.staticfiles", "allauth", "allauth.account"],
        MIDDLEWARE=["django.contrib.sessions.middleware.SessionMiddleware",
                    "django.contrib.auth.middleware.AuthenticationMiddleware",
                    "django.contrib.messages.middleware.MessageMiddleware",
                    "allauth.account.middleware.AccountMiddleware"],
        TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates",
                    "APP_DIRS": True, "OPTIONS": {"context_processors": [
                        "django.template.context_processors.request",
                        "django.contrib.auth.context_processors.auth",
                        "django.contrib.messages.context_processors.messages"]}}],
    )
    from django.core.wsgi import get_wsgi_application
    app = get_wsgi_application()
    from django.contrib import admin
    from django.urls import path, include
    global urlpatterns
    urlpatterns = [path("desk/", admin.site.urls), path("accounts/", include("allauth.urls"))]
    return app


def flask_site():
    from flask import Flask
    from flask_sqlalchemy import SQLAlchemy
    from flask_security import Security, SQLAlchemyUserDatastore, RoleMixin, UserMixin

    app = Flask(__name__)
    app.config.update(SECRET_KEY=secrets.token_hex(), SECURITY_PASSWORD_SALT=secrets.token_hex(),
                      SQLALCHEMY_DATABASE_URI="sqlite://", SECURITY_URL_PREFIX="/members")
    db = SQLAlchemy(app)

    class Role(db.Model, RoleMixin):
        id = db.Column(db.Integer, primary_key=True)
        name = db.Column(db.String, unique=True)

    class User(db.Model, UserMixin):
        id = db.Column(db.Integer, primary_key=True)
        email = db.Column(db.String, unique=True)
        password = db.Column(db.String)
        active = db.Column(db.Boolean)
        fs_uniquifier = db.Column(db.String, unique=True)

    Security(app, SQLAlchemyUserDatastore(db, User, Role))
    with app.app_context():
        db.create_all()
    return app


class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass


def run(kind):
    goal = {"admin": "/desk/login/", "allauth": "/accounts/login/",
            "flask": "/members/login"}[kind]
    site = flask_site() if kind == "flask" else django_sites()
    routes = {}
    stats = {"goal": 0, "unexpected": 0, "posts": 0, "cookies": 0}

    def serve(env, respond):
        path = env["PATH_INFO"]
        if env["REQUEST_METHOD"] != "GET":
            stats["posts"] += 1
        if env.get("HTTP_COOKIE"):
            stats["cookies"] += 1
        if path == goal:
            stats["goal"] += 1
            return site(env, respond)
        if path not in routes:
            stats["unexpected"] += 1
            respond("404 Not Found", [])
            return [b"missing"]
        if routes[path] is None:
            respond("410 Gone", [("Content-Length", "0")])
            return [b""]
        respond("200 OK", [("Content-Type", "text/html"), ("Set-Cookie", "probe=1; Path=/")])
        return [routes[path].encode()]

    with make_server("127.0.0.1", 0, serve, handler_class=Quiet) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print(json.dumps({"origin": f"http://127.0.0.1:{server.server_port}", "goal": goal}), flush=True)
        for command in sys.stdin:
            data = json.loads(command)
            routes = data
            print(json.dumps(stats), flush=True)


if __name__ == "__main__":
    run(sys.argv[1])
