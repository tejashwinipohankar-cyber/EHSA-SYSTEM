import os
import secrets

from flask import Flask, jsonify
from werkzeug.security import generate_password_hash

from backend.config import get_database_path, is_production
from backend.routes.student_auth import student_auth
from backend.student_database import close_db, initialize_database


def create_app(test_config=None):
    qr_secret_key = (os.environ.get("QR_SECRET_KEY") or "").strip()
    if not qr_secret_key and is_production():
        raise RuntimeError("QR_SECRET_KEY must be set in production.")
    app = Flask(__name__)
    app.config.from_mapping(
        EHSA_DB_PATH=str(get_database_path()),
        QR_SECRET_KEY=qr_secret_key or "ehsa-dev-qr-hmac-secret-change-in-production",
        MAX_CONTENT_LENGTH=16 * 1024,
        STUDENT_COOKIE_NAME=(
            "__Host-ehsa_student_session"
            if is_production()
            else "ehsa_student_session"
        ),
        STUDENT_COOKIE_SECURE=is_production(),
        DUMMY_STUDENT_PASSWORD_HASH=generate_password_hash(
            secrets.token_urlsafe(32),
            method="scrypt",
        ),
    )
    if test_config:
        app.config.update(test_config)

    initialize_database(
        app.config["EHSA_DB_PATH"],
        app.config["QR_SECRET_KEY"],
    )
    app.teardown_appcontext(close_db)
    app.register_blueprint(student_auth)

    @app.get("/api/student/health")
    def health():
        return jsonify(status="ready", service="student-auth")

    return app


if __name__ == "__main__":
    host = os.environ.get("STUDENT_API_HOST", "127.0.0.1")
    port = int(os.environ.get("STUDENT_API_PORT", "5001"))
    print("EHSA Flask student API listening on http://{}:{}".format(host, port))
    print("Use the Node.js frontend server at http://localhost:3000 for browser access.")
    create_app().run(host=host, port=port, debug=False, threaded=True)
