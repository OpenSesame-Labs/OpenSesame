"""Native Django API providers for the isolated password recovery lab."""
import json
import secrets
import sys

from django.conf import settings

EMAIL = "person@example.test"
provider = sys.argv[1]
settings.configure(
    SECRET_KEY=secrets.token_hex(), ALLOWED_HOSTS=["testserver"],
    INSTALLED_APPS=["django.contrib.auth", "django.contrib.contenttypes",
                    "rest_framework", "rest_framework.authtoken", "djoser", "rest_registration"],
    DATABASES={"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}},
    DJOSER={"PASSWORD_RESET_CONFIRM_URL": "new/{uid}/{token}"},
    REST_REGISTRATION={"RESET_PASSWORD_VERIFICATION_ENABLED": True,
                       "RESET_PASSWORD_VERIFICATION_ONE_TIME_USE": True,
                       "RESET_PASSWORD_VERIFICATION_URL": "/new"},
    TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True}],
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
)

import django
django.setup()
from django.contrib.auth import authenticate, get_user_model
from django.core import signing
from django.core.management import call_command
from djoser.email import PasswordResetEmail
from djoser.serializers import UidAndTokenSerializer
from djoser.views import UserViewSet
from rest_framework.test import APIRequestFactory
from rest_registration.api.views.reset_password import process_reset_password_data
from rest_registration.signers.reset_password import ResetPasswordSigner

call_command("migrate", verbosity=0, interactive=False)
factory = APIRequestFactory()


def exchange(op, *args):
    if op == "init":
        get_user_model().objects.create_user(username=EMAIL, email=EMAIL, password=args[0])
        return True
    if op == "login":
        return authenticate(username=EMAIL, password=args[0]) is not None
    user = get_user_model().objects.get(email=EMAIL)
    if provider == "djoser":
        if op == "issue":
            message = PasswordResetEmail(factory.get("/"), {"user": user})
            context = message.get_context_data()
            return json.dumps({key: context[key] for key in ["token", "uid"]})
        data = json.loads(args[0])
        if op == "valid":
            return UidAndTokenSerializer(data=data, context={"view": UserViewSet()}).is_valid()
        request = factory.post("/", {**data, "new_password": args[1]}, format="json")
        return UserViewSet.as_view({"post": "reset_password_confirm"})(request).status_code == 204
    if provider != "rest-registration":
        raise ValueError("unknown provider")
    if op == "issue":
        signer = ResetPasswordSigner({"user_id": str(user.pk)}, strict=False)
        return json.dumps(signer.get_signed_data())
    data = json.loads(args[0])
    if op == "valid":
        try:
            ResetPasswordSigner(data, strict=False).verify()
            return True
        except signing.BadSignature:
            return False
    process_reset_password_data({**data, "password": args[1], "password_confirm": args[1]})
    return True


for line in sys.stdin:
    print(json.dumps(exchange(*json.loads(line))), flush=True)
