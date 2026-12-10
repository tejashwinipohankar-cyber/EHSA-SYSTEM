import os
import secrets

from flask import Flask
from werkzeug.security import generate_password_hash

from backend.app.config.settings import load_settings
from backend.app.extensions import db, migrate
from backend.config import get_database_path, is_production
from backend.routes.student_auth import student_auth
from backend.student_database import close_db, initialize_database
from backend.app.routes.admin_students import admin_students
from backend.app.routes.registrations import registrations
from backend.app.routes.seat_lookup import seat_lookup


def create_app(test_config=None):
    app = Flask(__name__)
    app.config.from_mapping(
        EHSA_DB_PATH=str(get_database_path()),
        EHSA_ADMIN_DB_PATH=str(get_database_path()),
        EHSA_ADMIN_COOKIE_NAME=(
            "__Host-ehsa_admin_session"
            if is_production()
            else "ehsa_admin_session"
        ),
        COLLEGE_NAME="Govindrao Wanjari College of Engineering and Technology, Nagpur",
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
    app.config.update(load_settings())

    if test_config:
        app.config.update(test_config)

    if app.config["SQLALCHEMY_DATABASE_URI"]:
        import backend.app.models

        db.init_app(app)
        migrate.init_app(app, db)
        if app.config["SQLALCHEMY_DATABASE_URI"].startswith("sqlite:"):
            with app.app_context():
                backend.app.models.StudentImportBatch.__table__.create(
                    bind=db.engine,
                    checkfirst=True,
                )

    initialize_database(
        app.config["EHSA_DB_PATH"],
        app.config["QR_SECRET_KEY"],
    )
    app.teardown_appcontext(close_db)
    app.register_blueprint(student_auth)
    app.register_blueprint(admin_students)
    app.register_blueprint(registrations)
    app.register_blueprint(seat_lookup)

    @app.get("/api/health")
    def health():
        return {
            "status": "ready",
            "service": "student-auth",
            "database": (
                "configured"
                if app.config["SQLALCHEMY_DATABASE_URI"]
                else "not-configured"
            ),
        }

    @app.get("/api/student/health")
    def student_health():
        return {"status": "ready", "service": "student-auth"}

    return app


if __name__ == "__main__":
    host = os.environ.get("STUDENT_API_HOST", "127.0.0.1")
    port = int(os.environ.get("STUDENT_API_PORT", "5001"))
    print("EHSA Flask student API listening on http://{}:{}".format(host, port))
    print("Use the Node.js frontend server at http://localhost:3000 for browser access.")
    create_app().run(host=host, port=port, debug=False, threaded=True)
