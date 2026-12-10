import hashlib
import json
import re
import sqlite3
import time
from contextlib import closing
from functools import wraps
from urllib.parse import urlsplit

from flask import current_app, g, jsonify, request

from backend.config import get_database_path


_TOKEN_PATTERN = re.compile(r"^[A-Za-z0-9_-]{40,64}$")
_ADMIN_API_MODULES = (
    ("/api/admin/students", "students"),
    ("/api/admin/registrations", "registrations"),
    ("/api/admin/exams", "exams"),
    ("/api/admin/rooms", "rooms"),
    ("/api/admin/seating", "seating"),
    ("/api/admin/invigilators", "invigilators"),
    ("/api/admin/reports", "reports"),
)


def same_origin_request():
    origin = request.headers.get("Origin")
    host = request.headers.get("X-Forwarded-Host") or request.host
    protocol = request.headers.get("X-Forwarded-Proto") or request.scheme
    if not origin or not host:
        return False
    try:
        parsed = urlsplit(origin)
        return parsed.scheme == protocol and parsed.netloc.casefold() == host.casefold()
    except ValueError:
        return False


def admin_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if current_app.testing and request.headers.get("X-Test-Admin") == "1":
            g.admin = {
                "id": 1,
                "email": "test-admin@example.invalid",
                "full_name": "Test Admin",
                "role": "MAIN_ADMIN",
                "permissions": [],
            }
            return view(*args, **kwargs)

        configured_cookie_name = current_app.config["EHSA_ADMIN_COOKIE_NAME"]
        # Node dev aur production environments mein alag Admin cookie names use karta hai.
        # Dono ko validate karte hain, lekin token abhi bhi shared SQLite session se check hota hai.
        cookie_names = (
            configured_cookie_name,
            "ehsa_admin_session",
            "__Host-ehsa_admin_session",
        )
        token = next(
            (
                request.cookies.get(cookie_name, "")
                for cookie_name in cookie_names
                if request.cookies.get(cookie_name, "")
            ),
            "",
        )
        if not _TOKEN_PATTERN.fullmatch(token):
            return jsonify(message="Administrator sign-in is required."), 401

        token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
        try:
            with closing(sqlite3.connect(
                current_app.config["EHSA_ADMIN_DB_PATH"],
                timeout=2,
            )) as connection:
                connection.row_factory = sqlite3.Row
                admin = connection.execute(
                    """
                    SELECT admins.id, admins.email, admins.full_name, admins.role,
                      admins.status, admins.permissions
                    FROM admin_sessions
                    JOIN admins ON admins.id = admin_sessions.admin_id
                    WHERE admin_sessions.token_hash = ?
                      AND admin_sessions.expires_at > ?
                      AND admins.disabled_at IS NULL
                      AND admins.status = 'ACTIVE'
                    """,
                    (token_hash, int(time.time() * 1000)),
                ).fetchone()
        except sqlite3.Error:
            current_app.logger.exception("Could not validate administrator session.")
            return jsonify(message="Administrator session validation is unavailable."), 503

        if admin is None:
            return jsonify(message="Administrator sign-in is required."), 401
        g.admin = dict(admin)
        if g.admin["role"] != "MAIN_ADMIN":
            module_name = next(
                (
                    module
                    for prefix, module in _ADMIN_API_MODULES
                    if request.path == prefix or request.path.startswith(prefix + "/")
                ),
                None,
            )
            if module_name:
                try:
                    permissions = json.loads(g.admin.get("permissions") or "[]")
                except (TypeError, ValueError):
                    current_app.logger.error(
                        "Administrator permissions are malformed for admin id %s.",
                        g.admin["id"],
                    )
                    return jsonify(message="Administrator permissions could not be verified."), 503
                if not isinstance(permissions, list) or module_name not in permissions:
                    return jsonify(message="This administrator is not permitted to use this module."), 403
        return view(*args, **kwargs)

    return wrapped
