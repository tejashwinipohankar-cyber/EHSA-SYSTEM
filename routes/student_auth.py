import base64
import hashlib
import hmac
import io
import re
import sqlite3
from pathlib import Path

import qrcode
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from flask import Blueprint, current_app, g, jsonify, make_response, request, send_file
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from sqlalchemy.exc import SQLAlchemyError
from werkzeug.security import check_password_hash

from backend.controllers.student_auth import (
    _create_registered_session,
    _registered_student_by_roll,
    authenticate_student,
    clear_login_failures,
    current_student,
    issue_student_session,
    login_is_limited,
    prepare_login,
    public_student,
    record_login_failure,
    remove_existing_session,
    same_origin_request,
    student_required,
)
from backend.app.extensions import db
from backend.student_database import get_db

student_auth = Blueprint("student_auth", __name__)
ROLL_NUMBER_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$")
EXAM_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


@student_auth.post("/api/student/auth/login")
def login():
    if not same_origin_request():
        return jsonify(message="Request origin was not accepted."), 403

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(message="Send a valid JSON sign-in request."), 400

    roll_number = payload.get("rollNumber")
    password = payload.get("password")
    if not isinstance(roll_number, str) or not isinstance(password, str):
        return jsonify(message="Enter a roll number and password."), 400

    roll_number = roll_number.strip()
    if (
        not ROLL_NUMBER_PATTERN.fullmatch(roll_number)
        or not password
        or len(password) > 1024
    ):
        return jsonify(message="The roll number or password was not accepted."), 401

    forwarded_for = request.headers.get("X-Forwarded-For", "")
    source_address = forwarded_for.split(",", 1)[0].strip() or request.remote_addr or "unknown"
    attempt_key = source_address + ":" + roll_number.casefold()
    if login_is_limited(current_app, attempt_key):
        return jsonify(message="Too many sign-in attempts. Wait a few minutes and try again."), 429

    prepare_login()
    try:
        registered = _registered_student_by_roll(roll_number)
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.warning(
            "Registration database lookup failed during sign-in; checking legacy accounts.",
            exc_info=True,
        )
        registered = None

    if registered is not None:
        user = registered.user
        password_matches = check_password_hash(
            user.password_hash or current_app.config["DUMMY_STUDENT_PASSWORD_HASH"],
            password,
        )
        if not password_matches or user.role != "STUDENT":
            record_login_failure(current_app, attempt_key)
            return jsonify(message="The roll number or password was not accepted."), 401

        clear_login_failures(current_app, attempt_key)
        status = registered.registration_status
        if status != "APPROVED":
            messages = {
                "PENDING": "Your registration is awaiting administrator approval.",
                "REJECTED": registered.rejection_reason or "Your registration was rejected. Contact your institution.",
                "CORRECTION_REQUIRED": registered.correction_request or "Your registration needs corrections before it can be approved.",
            }
            response = make_response(
                jsonify(
                    message=messages.get(status, "Your registration is not approved."),
                    code="REGISTRATION_STATUS",
                    registrationStatus=status,
                ),
                403,
            )
            response.headers["Cache-Control"] = "no-store"
            return response
        if (
            not user.is_active
            or registered.account_status != "ACTIVE"
        ):
            return jsonify(message="This student account is not active. Contact your institution."), 403

        remove_existing_session(
            get_db(),
            request.cookies.get(current_app.config["STUDENT_COOKIE_NAME"], ""),
        )
        token, lifetime_ms = _create_registered_session(
            registered,
            payload.get("rememberMe") is True,
        )
        return _student_login_response(
            token,
            lifetime_ms,
            payload.get("rememberMe") is True,
        )

    student = authenticate_student(
        get_db(),
        roll_number,
        password,
        current_app.config["DUMMY_STUDENT_PASSWORD_HASH"],
    )
    if student is None:
        record_login_failure(current_app, attempt_key)
        return jsonify(message="The roll number or password was not accepted."), 401

    clear_login_failures(current_app, attempt_key)
    remove_existing_session(
        get_db(),
        request.cookies.get(current_app.config["STUDENT_COOKIE_NAME"], ""),
    )
    remember = payload.get("rememberMe") is True
    token, lifetime_ms = issue_student_session(get_db(), student["student_id"], remember)
    return _student_login_response(token, lifetime_ms, remember)


def _student_login_response(token, lifetime_ms, remember):
    response = make_response(jsonify(ok=True))
    response.set_cookie(
        current_app.config["STUDENT_COOKIE_NAME"],
        token,
        max_age=lifetime_ms // 1000 if remember else None,
        httponly=True,
        secure=current_app.config["STUDENT_COOKIE_SECURE"],
        samesite="Strict",
        path="/",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@student_auth.post("/api/student/auth/logout")
def logout():
    if not same_origin_request():
        return jsonify(message="Request origin was not accepted."), 403
    remove_existing_session(
        get_db(),
        request.cookies.get(current_app.config["STUDENT_COOKIE_NAME"], ""),
    )
    response = make_response("", 204)
    response.delete_cookie(
        current_app.config["STUDENT_COOKIE_NAME"],
        path="/",
        httponly=True,
        secure=current_app.config["STUDENT_COOKIE_SECURE"],
        samesite="Strict",
    )
    response.headers["Cache-Control"] = "no-store"
    return response


@student_auth.get("/api/student/auth/session")
@student_required
def session_status():
    return jsonify(studentId=g.student["student_id"])


@student_auth.get("/api/student/me")
@student_required
def my_profile():
    return jsonify(public_student(g.student))


@student_auth.get("/api/student/photo")
@student_required
def my_photo():
    try:
        path = g.student["profile_photo"] or g.student["photo_path"]
    except (IndexError, KeyError):
        path = None
    if not path:
        return jsonify(message="No profile photo is available."), 404
    upload_root = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
    photo_path = (upload_root / path).resolve()
    try:
        photo_path.relative_to(upload_root)
    except ValueError:
        current_app.logger.error("Stored student photo path escaped the upload directory.")
        return jsonify(message="Profile photo is unavailable."), 404
    if not photo_path.is_file():
        return jsonify(message="Profile photo is unavailable."), 404
    response = send_file(photo_path, conditional=True, max_age=0)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@student_auth.get("/api/student/examinations")
@student_required
def my_examinations():
    try:
        rows = _published_allocations()
    except sqlite3.Error:
        current_app.logger.exception("Could not load published student examinations.")
        return jsonify(message="Examination details are temporarily unavailable."), 503
    return jsonify(
        [
            {
                "examId": row["exam_id"],
                "name": row["exam_name"],
                "subject": row["subject"],
                "subjectCode": row["subject_code"],
                "date": row["exam_date"],
                "reportingTime": row["reporting_time"],
                "startTime": row["start_time"],
                "endTime": row["end_time"],
                "status": row["exam_status"],
            }
            for row in rows
        ]
    )


@student_auth.get("/api/student/notices")
@student_required
def my_notices():
    try:
        rows = get_db().execute(
            """
            SELECT id, title, body, category, created_at
            FROM notices
            WHERE is_published = 1
            ORDER BY created_at DESC, id DESC
            LIMIT 50
            """
        ).fetchall()
    except sqlite3.Error:
        current_app.logger.exception("Could not load published Student Portal notices.")
        return jsonify(message="Published notices are temporarily unavailable."), 503
    response = jsonify(
        {
            "items": [
                {
                    "id": row["id"],
                    "title": row["title"],
                    "body": row["body"],
                    "category": row["category"],
                    "createdAt": row["created_at"],
                }
                for row in rows
            ]
        }
    )
    response.headers["Cache-Control"] = "private, no-store"
    return response


def _student_identity_value(key, fallback=None):
    try:
        value = g.student[key]
    except (IndexError, KeyError):
        value = fallback
    return value


def _published_allocations(exam_id=None):
    student_id = str(_student_identity_value("student_id", "") or "")
    roll_number = str(_student_identity_value("roll_number", "") or "")
    connection = get_db()
    query = """
        SELECT e.exam_id, e.name AS exam_name, e.subject, e.subject_code,
          e.exam_date, e.reporting_time, e.start_time, e.end_time,
          e.status AS exam_status, r.room_id, r.building, r.floor,
          a.seat_number, a.ticket_number, a.qr_token, a.qr_token_ciphertext,
          a.generated_at
        FROM seating_allocations AS a
        JOIN seating_plans AS p
          ON p.id = a.plan_id AND p.status = 'PUBLISHED'
        JOIN examinations AS e ON e.exam_id = a.exam_id
        JOIN rooms AS r ON r.room_id = a.room_id
        WHERE a.is_published = 1
          AND a.student_id IN (?, ?)
    """
    parameters = [student_id, roll_number]
    if exam_id is not None:
        query += " AND e.exam_id = ?"
        parameters.append(exam_id)
    query += " ORDER BY e.exam_date, e.start_time, e.exam_id"
    return connection.execute(query, parameters).fetchall()


def _ticket_payload(row):
    profile_photo = (
        _student_identity_value("profile_photo")
        or _student_identity_value("photo_path")
    )
    if isinstance(profile_photo, str) and profile_photo.startswith("/"):
        photo_url = profile_photo
    elif isinstance(profile_photo, str) and profile_photo.startswith("student_photos/"):
        photo_url = "/api/student/photo"
    else:
        photo_url = None
    return {
        "generated": True,
        "collegeName": _student_identity_value("college_name"),
        "academicYear": _student_identity_value("academic_year"),
        "student": {
            "studentId": _student_identity_value("student_id"),
            "rollNumber": _student_identity_value("roll_number"),
            "fullName": _student_identity_value("full_name"),
            "branch": _student_identity_value("branch"),
            "semester": _student_identity_value("semester"),
            "academicYear": _student_identity_value("academic_year"),
            "photoUrl": photo_url,
        },
        "exam": {
            "examId": row["exam_id"],
            "name": row["exam_name"],
            "subject": row["subject"],
            "subjectCode": row["subject_code"],
            "date": row["exam_date"],
            "reportingTime": row["reporting_time"],
            "startTime": row["start_time"],
            "endTime": row["end_time"],
        },
        "seating": {
            "published": True,
            "roomNumber": row["room_id"],
            "building": row["building"],
            "floor": row["floor"],
            "seatNumber": row["seat_number"],
            "reportingTime": row["reporting_time"],
        },
        "verification": {
            "code": row["ticket_number"],
            "qrCodeUrl": "/api/student/examinations/{}/qr.png".format(row["exam_id"]),
        },
        "generatedAt": row["generated_at"],
        "instructions": [
            "Arrive before the reporting time printed on this hall ticket.",
            "Bring your college identity card and this hall ticket.",
            "Follow all instructions issued by the examination office.",
        ],
    }


def _decrypted_qr_token(row):
    encrypted_value = row["qr_token_ciphertext"]
    secret = current_app.config.get("QR_SECRET_KEY")
    if not encrypted_value or not isinstance(secret, str) or not secret:
        raise ValueError("The ticket QR token is unavailable.")
    parts = encrypted_value.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        raise ValueError("The ticket QR token format is invalid.")

    def decode(value):
        return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))

    nonce, tag, ciphertext = [decode(value) for value in parts[1:]]
    key = hashlib.sha256(secret.encode("utf-8")).digest()
    token = AESGCM(key).decrypt(nonce, ciphertext + tag, None).decode("utf-8")
    stored_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    if not hmac.compare_digest(stored_hash, str(row["qr_token"])):
        raise ValueError("The ticket QR token hash did not match.")
    return token


def _allocation_or_404(exam_id):
    if not EXAM_ID_PATTERN.fullmatch(exam_id):
        return None, (jsonify(message="Examination ID is invalid."), 400)
    try:
        rows = _published_allocations(exam_id)
    except sqlite3.Error:
        current_app.logger.exception("Could not load published seating allocation.")
        return None, (
            jsonify(message="Seating details are temporarily unavailable."),
            503,
        )
    if not rows:
        return None, (
            jsonify(
                message="Seating has not been published for this examination.",
                code="SEATING_NOT_PUBLISHED",
            ),
            404,
        )
    return rows[0], None


@student_auth.get("/api/student/examinations/<exam_id>/seating")
@student_required
def my_seating(exam_id):
    row, error_response = _allocation_or_404(exam_id)
    if error_response:
        return error_response
    return jsonify(
        {
            "published": True,
            "examName": row["exam_name"],
            "date": row["exam_date"],
            "reportingTime": row["reporting_time"],
            "roomNumber": row["room_id"],
            "building": row["building"],
            "floor": row["floor"],
            "seatNumber": row["seat_number"],
        }
    )


@student_auth.get("/api/student/examinations/<exam_id>/hall-ticket")
@student_required
def my_hall_ticket(exam_id):
    row, error_response = _allocation_or_404(exam_id)
    if error_response:
        return error_response
    response = jsonify(_ticket_payload(row))
    response.headers["Cache-Control"] = "private, no-store"
    return response


@student_auth.get("/api/student/examinations/<exam_id>/qr.png")
@student_required
def my_hall_ticket_qr(exam_id):
    row, error_response = _allocation_or_404(exam_id)
    if error_response:
        return error_response
    try:
        token = _decrypted_qr_token(row)
    except (InvalidTag, KeyError, TypeError, UnicodeDecodeError, ValueError):
        current_app.logger.exception("Could not decrypt published hall-ticket QR token.")
        return jsonify(message="The hall-ticket QR code is temporarily unavailable."), 503
    image = qrcode.make(token)
    output = io.BytesIO()
    image.save(output, format="PNG")
    response = make_response(output.getvalue())
    response.headers["Content-Type"] = "image/png"
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@student_auth.get("/api/student/examinations/<exam_id>/hall-ticket.pdf")
@student_required
def download_hall_ticket_pdf(exam_id):
    row, error_response = _allocation_or_404(exam_id)
    if error_response:
        return error_response
    ticket = _ticket_payload(row)
    student = ticket["student"]
    exam = ticket["exam"]
    seating = ticket["seating"]
    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=A4)
    width, height = A4

    def draw(label, value, y):
        text = "{}: {}".format(label, value or "—")
        safe_text = text.encode("latin-1", "replace").decode("latin-1")
        pdf.drawString(48, y, safe_text)

    pdf.setTitle("EHSA Hall Ticket")
    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawCentredString(width / 2, height - 55, "EXAMINATION HALL TICKET")
    pdf.setFont("Helvetica", 11)
    pdf.drawCentredString(width / 2, height - 76, str(ticket["collegeName"] or "EHSA"))
    fields = (
        ("Student", student["fullName"]),
        ("Student ID", student["studentId"]),
        ("Roll Number", student["rollNumber"]),
        ("Branch", student["branch"]),
        ("Semester", student["semester"]),
        ("Academic Year", ticket["academicYear"]),
        ("Examination", exam["name"]),
        ("Subject", exam["subject"]),
        ("Date", exam["date"]),
        ("Time", "{} - {}".format(exam["startTime"], exam["endTime"])),
        ("Reporting Time", exam["reportingTime"]),
        ("Hall", seating["roomNumber"]),
        ("Building / Floor", "{} / {}".format(seating["building"], seating["floor"])),
        ("Seat", seating["seatNumber"]),
        ("Ticket Number", row["ticket_number"]),
    )
    pdf.setFont("Helvetica", 10)
    y = height - 115
    for label, value in fields:
        draw(label, value, y)
        y -= 24
    try:
        qr_token = _decrypted_qr_token(row)
    except (InvalidTag, KeyError, TypeError, UnicodeDecodeError, ValueError):
        current_app.logger.exception("Could not decrypt published hall-ticket QR token.")
        return jsonify(message="The hall-ticket QR code is temporarily unavailable."), 503
    qr_image = qrcode.make(qr_token)
    qr_bytes = io.BytesIO()
    qr_image.save(qr_bytes, format="PNG")
    qr_bytes.seek(0)
    pdf.drawImage(ImageReader(qr_bytes), width - 150, 70, width=100, height=100)
    pdf.setFont("Helvetica", 8)
    pdf.drawString(48, 88, "Present this ticket and your college identity card at the examination hall.")
    pdf.save()
    output.seek(0)
    response = send_file(
        output,
        mimetype="application/pdf",
        as_attachment=True,
        download_name="EHSA-hall-ticket-{}.pdf".format(student["rollNumber"] or "student"),
    )
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@student_auth.post("/api/student/auth/forgot-password")
def forgot_password():
    if not same_origin_request():
        return jsonify(message="Request origin was not accepted."), 403
    return jsonify(
        message="Password-reset delivery is not configured. Contact your institution."
    ), 501
