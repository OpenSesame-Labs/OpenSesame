"""Local FastAPI Users application using its password manager, JWT and SQL store."""
import asyncio
import secrets
import smtplib
import socket
import sys
import tempfile
from contextlib import ExitStack
from email.message import EmailMessage

import uvicorn
from fastapi import FastAPI, Depends, Form, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.security import OAuth2PasswordRequestForm
from fastapi_users import BaseUserManager, UUIDIDMixin, exceptions
from fastapi_users.authentication import JWTStrategy
from fastapi_users_db_sqlalchemy import SQLAlchemyBaseUserTableUUID, SQLAlchemyUserDatabase
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase
from starlette.middleware.sessions import SessionMiddleware

from auth_service import HOST, EMAIL, start_mail, emit


class Base(DeclarativeBase):
    pass


class Account(SQLAlchemyBaseUserTableUUID, Base):
    pass


async def serve(stack):
    root = stack.enter_context(tempfile.TemporaryDirectory())
    port, inbox = start_mail(stack)
    listener = stack.enter_context(socket.socket())
    listener.bind((HOST, 0))
    origin = f"http://{HOST}:{listener.getsockname()[1]}"
    engine = create_async_engine(f"sqlite+aiosqlite:///{root}/db")
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    strategy = JWTStrategy(secret=secrets.token_hex(), lifetime_seconds=600)

    class Manager(UUIDIDMixin, BaseUserManager):
        reset_password_token_secret = secrets.token_hex()

        async def on_after_forgot_password(self, user, token, request=None):
            msg = EmailMessage()
            msg["From"], msg["To"] = "support@example.test", user.email
            msg["Subject"] = "Account recovery"
            msg.set_content(f"Reset password\n{origin}/recover/{token}")
            with smtplib.SMTP(HOST, port, timeout=4) as smtp:
                smtp.send_message(msg)

    def manager(session):
        return Manager(SQLAlchemyUserDatabase(session, Account))

    async def dependency():
        async with sessions() as session:
            yield manager(session)

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with sessions() as session:
        store = manager(session)
        initial = store.password_helper.hash(sys.stdin.readline().strip())
        owner = await store.user_db.create(dict(email=EMAIL, hashed_password=initial))
        uid = owner.id

    app = FastAPI()
    app.add_middleware(SessionMiddleware, secret_key=secrets.token_hex(), same_site="lax")

    @app.get("/help")
    async def help_page():
        return HTMLResponse('<form method=post><label>Work email<input name=email type=email required></label>'
                            '<button>Send recovery email</button></form>')

    @app.post("/help")
    async def help_request(request: Request, email: str = Form(), users=Depends(dependency)):
        emit(event="requests")
        await users.forgot_password(await users.get_by_email(email), request)
        return HTMLResponse("Check your email")

    class TokenAccepted(Exception):
        pass

    class CheckOnly(Manager):
        # Run the framework's token checks without allowing a GET to write.
        async def _update(self, user, update_dict):
            raise TokenAccepted

    @app.get("/recover/{key}")
    async def redeem(key: str, request: Request, users=Depends(dependency)):
        try:
            await CheckOnly(users.user_db).reset_password(key, secrets.token_urlsafe())
        except exceptions.InvalidResetPasswordToken:
            return HTMLResponse("Invalid link")
        except TokenAccepted:
            pass
        else:
            raise RuntimeError("Unexpected reset manager behavior")
        request.session["key"] = key
        emit(event="redemptions")
        return RedirectResponse("/profile/reset", 303)

    @app.get("/profile/reset")
    async def edit(request: Request):
        if not request.session.get("key"):
            return HTMLResponse("Invalid link")
        return HTMLResponse("""<form method=post>
        <label>New password<input autocomplete=new-password type=password name=first required></label>
        <label>Confirm new password<input autocomplete=new-password type=password name=second required></label>
        <button>Change password</button></form>""")

    @app.post("/profile/reset")
    async def save(request: Request, first: str = Form(), second: str = Form(), users=Depends(dependency)):
        emit(event="submissions")
        if first != second:
            return HTMLResponse("Mismatch", 400)
        await users.reset_password(request.session.pop("key"), first, request)
        async with sessions() as session:
            if (await manager(session).get(uid)).hashed_password != initial:
                emit(event="changed")
        return HTMLResponse("Updated")

    @app.get("/signin")
    async def signin():
        emit(event="loginViews")
        return HTMLResponse("""<form method=post>
        <label>Email<input autocomplete=username type=email name=username required></label>
        <label>Password<input autocomplete=current-password type=password name=password required></label>
        <button>Sign in</button></form>""")

    @app.post("/signin")
    async def login(form: OAuth2PasswordRequestForm = Depends(), users=Depends(dependency)):
        emit(event="attempts")
        user = await users.authenticate(form)
        if not user or user.id != uid or user.hashed_password == initial:
            return HTMLResponse("Rejected", 403)
        result = RedirectResponse("/me", 303)
        result.set_cookie("access", await strategy.write_token(user), httponly=True, samesite="strict")
        emit(event="logins")
        return result

    @app.get("/me")
    async def account(request: Request, users=Depends(dependency)):
        user = await strategy.read_token(request.cookies.get("access"), users)
        if not user or user.id != uid:
            return HTMLResponse("Denied", 403)
        emit(event="accountViews")
        return HTMLResponse(f"<article>{EMAIL}</article><a href='/logout'>Log out</a>")

    server = uvicorn.Server(uvicorn.Config(app, log_level="critical", access_log=False))
    task = asyncio.create_task(server.serve(sockets=[listener]))
    while not server.started and not task.done():
        await asyncio.sleep(.01)
    if task.done():
        raise RuntimeError("ASGI server failed")
    emit(origin=origin, inbox=inbox, forgot=origin + "/help", site="fastapi-users",
         standard=dict(change=origin+"/profile/reset", login=origin+"/signin", account=origin+"/me"))
    await asyncio.to_thread(sys.stdin.read)
    server.should_exit = True
    await task
    await engine.dispose()


if __name__ == "__main__":
    with ExitStack() as stack:
        asyncio.run(serve(stack))
