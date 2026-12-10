import os
import secrets
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv


PROJECT_ROOT = Path(__file__).resolve().parents[3]
ENV_FILE = PROJECT_ROOT / ".env"

load_dotenv(ENV_FILE)


def resolve_database_url():
    configured = (os.getenv("DATABASE_URL") or "").strip()
    if configured:
        return configured
    sqlite_override = (os.getenv("EHSA_SQLITE_PATH") or os.getenv("EHSA_DB_PATH") or "").strip()
    if sqlite_override:
        db_path = Path(sqlite_override).expanduser().resolve()
    else:
        db_path = (PROJECT_ROOT / "backend" / "data" / "ehsa-domain.sqlite").resolve()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return "sqlite:///" + db_path.as_posix()


def load_settings():
    max_upload = int(os.getenv("MAX_CONTENT_LENGTH", "16777216"))
    flask_env = (os.getenv("FLASK_ENV") or "development").strip().lower()
    is_prod = flask_env == "production"
    db_url = resolve_database_url()

    secret_key = (os.getenv("FLASK_SECRET_KEY") or "").strip()
    if not secret_key or secret_key == "replace-with-a-long-random-secret":
        if is_prod:
            raise RuntimeError("FLASK_SECRET_KEY must be set in production.")
        secret_key = "ehsa-dev-secret-key-change-in-production"

    qr_secret = (os.getenv("QR_SECRET_KEY") or "").strip()
    if not qr_secret or qr_secret == "replace-with-a-different-random-secret":
        if is_prod:
            raise RuntimeError("QR_SECRET_KEY must be set in production.")
        qr_secret = "ehsa-dev-qr-hmac-secret-change-in-production"

    engine_options = {"pool_pre_ping": True}
    if db_url.startswith("sqlite"):
        engine_options["connect_args"] = {"timeout": 15}

    return {
        "ENV": flask_env,
        "SECRET_KEY": secret_key,
        "QR_SECRET_KEY": qr_secret,
        "SQLALCHEMY_DATABASE_URI": db_url,
        "SQLALCHEMY_TRACK_MODIFICATIONS": False,
        "SQLALCHEMY_ENGINE_OPTIONS": engine_options,
        "SESSION_COOKIE_NAME": "__Host-ehsa_session" if is_prod else "ehsa_session",
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "SESSION_COOKIE_SECURE": is_prod,
        "PERMANENT_SESSION_LIFETIME": timedelta(hours=8),
        "UPLOAD_FOLDER": os.getenv(
            "UPLOAD_FOLDER",
            str(PROJECT_ROOT / "backend" / "uploads"),
        ),
        "MAX_CONTENT_LENGTH": max_upload,
        "COLLEGE_NAME": os.getenv(
            "EHSA_COLLEGE_NAME",
            "Govindrao Wanjari College of Engineering and Technology, Nagpur",
        ),
        "MSG91_AUTH_KEY": os.getenv("MSG91_AUTH_KEY", "").strip(),
        "MSG91_TEMPLATE_ID": os.getenv("MSG91_TEMPLATE_ID", "").strip(),
        "SMS_WEBHOOK_SECRET": os.getenv("SMS_WEBHOOK_SECRET", "").strip(),
    }
