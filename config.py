import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent


def get_database_path():
    configured_path = os.environ.get("EHSA_DB_PATH")
    if configured_path:
        return Path(configured_path).expanduser().resolve()
    return (PROJECT_ROOT / "backend" / "data" / "ehsa.sqlite").resolve()


def is_production():
    return os.environ.get("NODE_ENV", "").lower() == "production"
