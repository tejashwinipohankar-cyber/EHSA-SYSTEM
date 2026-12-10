import base64
import hashlib
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


DEVELOPMENT_QR_SECRET = "ehsa-dev-qr-hmac-secret-change-in-production"
from flask import current_app, g


SCHEMA = """
CREATE TABLE IF NOT EXISTS students (
    student_id TEXT PRIMARY KEY,
    roll_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    email TEXT,
    branch TEXT,
    class_year TEXT,
    division TEXT,
    semester TEXT,
    academic_year TEXT,
    college_name TEXT,
    photo_path TEXT,
    status TEXT NOT NULL DEFAULT 'Active',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS student_sessions (
    token_hash TEXT PRIMARY KEY,
    student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS student_sessions_expiry
    ON student_sessions(expires_at);

CREATE TABLE IF NOT EXISTS examinations (
    exam_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    subject TEXT NOT NULL,
    subject_code TEXT,
    exam_date TEXT NOT NULL,
    reporting_time TEXT,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    branch TEXT NOT NULL,
    semester TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Scheduled',
    seating_published INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
    room_id TEXT PRIMARY KEY,
    building TEXT NOT NULL,
    floor TEXT NOT NULL,
    rows INTEGER NOT NULL,
    columns INTEGER NOT NULL,
    capacity INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Available',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seating_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'DRAFT'
        CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUPERSEDED')),
    branch_sequence TEXT NOT NULL DEFAULT 'MIXED',
    created_by INTEGER,
    created_at TEXT NOT NULL,
    published_at TEXT,
    UNIQUE(exam_id, version)
);

CREATE TABLE IF NOT EXISTS invigilators (
    employee_id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    department TEXT NOT NULL,
    contact TEXT NOT NULL,
    exam_id TEXT,
    room_id TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seating_allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
    room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
    plan_id INTEGER REFERENCES seating_plans(id) ON DELETE SET NULL,
    seat_number TEXT NOT NULL,
    row_number INTEGER NOT NULL,
    column_number INTEGER NOT NULL,
    is_published INTEGER NOT NULL DEFAULT 0,
    ticket_number TEXT NOT NULL UNIQUE,
    qr_token TEXT NOT NULL UNIQUE,
    qr_token_ciphertext TEXT,
    qr_expires_at TEXT,
    generated_at TEXT NOT NULL,
    UNIQUE(plan_id, student_id),
    UNIQUE(plan_id, room_id, seat_number)
);

CREATE INDEX IF NOT EXISTS seating_exam_idx
    ON seating_allocations(exam_id, is_published);

CREATE TABLE IF NOT EXISTS qr_scan_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id TEXT,
    student_id TEXT,
    room_id TEXT,
    seat_number TEXT,
    ticket_number TEXT,
    scan_status TEXT NOT NULL,
    detail TEXT,
    scanned_by TEXT,
    scanned_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
    room_id TEXT,
    seat_number TEXT,
    attendance_status TEXT NOT NULL DEFAULT 'PRESENT',
    marked_by TEXT,
    marked_at TEXT NOT NULL,
    UNIQUE(exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'NOTICE',
    is_published INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


def connect_database(database_path):
    resolved_path = Path(database_path).resolve()
    resolved_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(str(resolved_path), timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


def _encode_urlsafe(value):
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def _ticket_expiry(exam_date, end_time):
    try:
        end = datetime.fromisoformat("{}T{}".format(exam_date, end_time))
        if end.tzinfo is None:
            end = end.replace(tzinfo=timezone(timedelta(hours=5, minutes=30)))
        expiry = end + timedelta(days=1)
        return expiry.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace(
            "+00:00",
            "Z",
        )
    except (TypeError, ValueError):
        return None


def _encrypt_qr_token(token, secret):
    key = hashlib.sha256(secret.encode("utf-8")).digest()
    nonce = secrets.token_bytes(12)
    encrypted = AESGCM(key).encrypt(nonce, token.encode("utf-8"), None)
    ciphertext, tag = encrypted[:-16], encrypted[-16:]
    return "v1.{}.{}.{}".format(
        _encode_urlsafe(nonce),
        _encode_urlsafe(tag),
        _encode_urlsafe(ciphertext),
    )


def initialize_database(database_path, qr_secret_key=None):
    secret = qr_secret_key or DEVELOPMENT_QR_SECRET
    connection = connect_database(database_path)
    try:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.executescript(SCHEMA)
        allocation_columns = {
            row["name"]
            for row in connection.execute("PRAGMA table_info(seating_allocations)")
        }
        allocation_migrations = {
            "plan_id": "INTEGER REFERENCES seating_plans(id) ON DELETE SET NULL",
            "qr_token_ciphertext": "TEXT",
            "qr_expires_at": "TEXT",
        }
        for column, definition in allocation_migrations.items():
            if column not in allocation_columns:
                connection.execute(
                    "ALTER TABLE seating_allocations ADD COLUMN {} {}".format(
                        column,
                        definition,
                    )
                )
        table_row = connection.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='seating_allocations'"
        ).fetchone()
        table_sql = table_row["sql"] if table_row else ""
        if "UNIQUE(exam_id, student_id)" in table_sql:
            connection.executescript(
                """
                CREATE TABLE seating_allocations_migrated (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    exam_id TEXT NOT NULL REFERENCES examinations(exam_id) ON DELETE CASCADE,
                    student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
                    room_id TEXT NOT NULL REFERENCES rooms(room_id) ON DELETE CASCADE,
                    plan_id INTEGER REFERENCES seating_plans(id) ON DELETE SET NULL,
                    seat_number TEXT NOT NULL,
                    row_number INTEGER NOT NULL,
                    column_number INTEGER NOT NULL,
                    is_published INTEGER NOT NULL DEFAULT 0,
                    ticket_number TEXT NOT NULL UNIQUE,
                    qr_token TEXT NOT NULL UNIQUE,
                    qr_token_ciphertext TEXT,
                    qr_expires_at TEXT,
                    generated_at TEXT NOT NULL,
                    UNIQUE(plan_id, student_id),
                    UNIQUE(plan_id, room_id, seat_number)
                );
                INSERT INTO seating_allocations_migrated (
                    id, exam_id, student_id, room_id, plan_id, seat_number, row_number,
                    column_number, is_published, ticket_number, qr_token,
                    qr_token_ciphertext, qr_expires_at, generated_at
                )
                SELECT id, exam_id, student_id, room_id, plan_id, seat_number, row_number,
                    column_number, is_published, ticket_number, qr_token,
                    qr_token_ciphertext, qr_expires_at, generated_at
                FROM seating_allocations;
                DROP TABLE seating_allocations;
                ALTER TABLE seating_allocations_migrated RENAME TO seating_allocations;
                CREATE INDEX IF NOT EXISTS seating_exam_idx
                    ON seating_allocations(exam_id, is_published);
                """
            )
        legacy_tokens = connection.execute(
            """
            SELECT a.id, a.qr_token, e.exam_date, e.end_time
            FROM seating_allocations AS a
            JOIN examinations AS e ON e.exam_id = a.exam_id
            WHERE a.qr_token_ciphertext IS NULL OR a.qr_token_ciphertext = ''
            """
        ).fetchall()
        for row in legacy_tokens:
            token = str(row["qr_token"] or "")
            is_hashed_token = len(token) == 64 and all(
                character in "0123456789abcdefABCDEF" for character in token
            )
            if not token or is_hashed_token:
                connection.execute(
                "UPDATE seating_allocations SET is_published = 0 WHERE id = ?",
                (row["id"],),
                )
                continue
            connection.execute(
                """
                UPDATE seating_allocations
                SET qr_token = ?, qr_token_ciphertext = ?, qr_expires_at = ?
                WHERE id = ?
                """,
                (
                hashlib.sha256(token.encode("utf-8")).hexdigest(),
                _encrypt_qr_token(token, secret),
                _ticket_expiry(row["exam_date"], row["end_time"]),
                row["id"],
                ),
            )
        connection.commit()
    finally:
        connection.close()


def get_db():
    if "student_db" not in g:
        g.student_db = connect_database(current_app.config["EHSA_DB_PATH"])
    return g.student_db


def close_db(_error=None):
    connection = g.pop("student_db", None)
    if connection is not None:
        connection.close()
