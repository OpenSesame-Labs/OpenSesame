"""Independent loopback Flask-Security-Too application with real SQLite commits."""

import os
import secrets
import sys
import tempfile
import threading
import time
from contextlib import ExitStack
from wsgiref.simple_server import make_server

from flask import Flask, redirect, request, session
from flask_login import user_logged_in
from flask_mail import Mail
from flask_security import (
    RoleMixin, SQLAlchemyUserDatastore, Security, UserMixin, auth_required,
    current_user, hash_password,
)
from flask_security.recoverable import reset_password_token_status
from flask_sqlalchemy import SQLAlchemy
from jinja2 import ChoiceLoader, DictLoader

from auth_service import Concurrent, EMAIL, HOST, Quiet, emit, start_mail

# The application has stable profile URLs. The security extension still owns
# validation, CSRF, password policy, persistence, sessions and SMTP delivery.
TEMPLATES = {
    "security/login_user.html": """
    <form method=post>
      {% set f = login_user_form %}{{ f.hidden_tag() }}
      {{ f.email.label }}{{ f.email(autocomplete="username") }}
      {{ f.password.label }}{{ f.password(autocomplete="current-password") }}
      <button type=submit>Sign in</button>
    </form>""",
    "security/reset_password.html": """
    <form method=post>
      {% set f = reset_password_form %}{{ f.hidden_tag() }}
      <label>New password {{ f.password(autocomplete="new-password") }}</label>
      <label>Confirm new password {{ f.password_confirm(autocomplete="new-password") }}</label>
      <button type=submit>Reset password</button>
    </form>""",
}


def run(case):
    with ExitStack() as stack:
        root = stack.enter_context(tempfile.TemporaryDirectory())
        port, inbox = start_mail(stack)
        auto = bool(case % 2)
        mounted = bool(case & 2)
        prefix = "/identity" if mounted else ""
        login, forgot, change = prefix + "/login", prefix + "/reset", "/renew"
        app = Flask(__name__)
        app.config.update(
            SECRET_KEY=secrets.token_hex(), SECURITY_PASSWORD_SALT=secrets.token_hex(),
            SQLALCHEMY_DATABASE_URI=f"sqlite:///{root}/identity.db",
            SECURITY_RECOVERABLE=True, SECURITY_URL_PREFIX=prefix,
            SECURITY_AUTO_LOGIN_AFTER_RESET=auto, SECURITY_POST_RESET_VIEW="/done",
            SECURITY_POST_LOGIN_VIEW="/account/", SECURITY_SEND_PASSWORD_RESET_NOTICE_EMAIL=True,
            SECURITY_EMAIL_VALIDATOR_ARGS={"test_environment": True, "check_deliverability": False},
            MAIL_SERVER=HOST, MAIL_PORT=port, SECURITY_EMAIL_SENDER="sender@example.test",
        )
        app.jinja_loader = ChoiceLoader([DictLoader(TEMPLATES), app.jinja_loader])
        Mail(app)
        db = SQLAlchemy(app)
        memberships = db.Table("memberships", db.Column("user_id", db.ForeignKey("user.id")),
                         db.Column("role_id", db.ForeignKey("role.id")))

        class Role(db.Model, RoleMixin):
            id = db.Column(db.Integer, primary_key=True)
            name = db.Column(db.String, unique=True)

        class User(db.Model, UserMixin):
            id = db.Column(db.Integer, primary_key=True)
            email = db.Column(db.String, unique=True)
            password = db.Column(db.String)
            active = db.Column(db.Boolean)
            fs_uniquifier = db.Column(db.String, unique=True, nullable=False)
            roles = db.relationship(Role, secondary=memberships)

        store = SQLAlchemyUserDatastore(db, User, Role)
        Security(app, store)
        with app.app_context():
            db.create_all()
            original = hash_password(sys.stdin.readline().strip())
            user = store.create_user(email=EMAIL, password=original)
            db.session.commit()
            uid = user.id

        @app.before_request
        def observe():
            if request.method == "POST":
                event = {forgot: "requests", login: "attempts", change: "submissions"}.get(request.path)
                if event:
                    emit(event=event)
                if request.path == change:
                    time.sleep(min(2, max(0, int(os.getenv("AUTH_COMMIT_DELAY_MS", "0"))) / 1000))
            elif request.path == login:
                emit(event="loginViews")
            elif request.endpoint == "security.reset_password":
                # Exchange only a valid email link for a signed, HttpOnly
                # session. Let the framework handle expired and used tokens.
                token = request.view_args["token"]
                expired, invalid, owner = reset_password_token_status(token)
                if owner and not expired and not invalid:
                    session["renew"] = token
                    emit(event="redemptions")
                    return redirect(change)

        @app.route(change, methods=["GET", "POST"])
        def renew():
            if "renew" not in session:
                return redirect(forgot)
            return app.view_functions["security.reset_password"](token=session["renew"])

        @app.get("/done")
        def done():
            session.pop("renew", None)
            return "Password updated"

        @app.get("/account/")
        @auth_required("session")
        def account():
            if current_user.id != uid:
                return "Wrong account", 403
            emit(event="accountViews")
            return f'<p>{EMAIL}</p><a href="{prefix}/logout">Sign out</a>'

        @user_logged_in.connect_via(app)
        def logged_in(sender, user, **kwargs):
            if user.id == uid and user.password != original:
                emit(event="logins" if request.path == login else "automaticSessions")

        def observed(env, respond):
            response = app(env, respond)
            if env["REQUEST_METHOD"] == "POST" and env["PATH_INFO"] == change:
                with app.app_context():
                    if db.session.get(User, uid).password != original:
                        emit(event="changed")
            return response

        with make_server(HOST, 0, observed, server_class=Concurrent, handler_class=Quiet) as server:
            origin = f"http://{HOST}:{server.server_port}"
            emit(origin=origin, inbox=inbox, forgot=origin + forgot,
                 standard=dict(change=origin + change, login=origin + login, account=origin + "/account/"),
                 site="flask-" + ("auto" if auto else "manual") + ("-mounted" if mounted else "-root"))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            sys.stdin.read()
            server.shutdown()


if __name__ == "__main__":
    run(int(sys.argv[1]))
