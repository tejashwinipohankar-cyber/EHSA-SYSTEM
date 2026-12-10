import base64
import ipaddress
import re
import threading
import time
from datetime import date
from pathlib import Path

from flask import Blueprint, current_app, g, jsonify, request

from backend.controllers.student_auth import same_origin_request, student_required
from backend.app.extensions import db
from backend.app.models import Student


seat_lookup = Blueprint("seat_lookup", __name__)
_ROLL_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$")
_DEMO_ROLL_PATTERN = re.compile(r"^24([A-Z]+)(\d{3})$")
_RATE_LIMIT_WINDOW_SECONDS = 15 * 60
_RATE_LIMIT_MAX_ATTEMPTS = 20
_MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024


def _verified_profile_photo_data_url(student):
    stored_path = student.profile_photo
    if not isinstance(stored_path, str) or not stored_path.startswith("student_photos/"):
        return None

    upload_root = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
    photo_path = (upload_root / stored_path).resolve()
    try:
        photo_path.relative_to(upload_root)
    except ValueError:
        current_app.logger.error("Student profile photo path was outside the upload directory.")
        return None

    try:
        with photo_path.open("rb") as photo_file:
            photo_bytes = photo_file.read(_MAX_PROFILE_PHOTO_BYTES + 1)
    except FileNotFoundError:
        return None
    except OSError:
        current_app.logger.exception("Could not read the verified student's profile photo.")
        return None

    if not photo_bytes or len(photo_bytes) > _MAX_PROFILE_PHOTO_BYTES:
        current_app.logger.warning("Student profile photo was empty or exceeded the size limit.")
        return None
    if photo_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        mime_type = "image/png"
    elif photo_bytes.startswith(b"\xff\xd8\xff"):
        mime_type = "image/jpeg"
    else:
        current_app.logger.warning("Student profile photo had an unsupported image format.")
        return None
    return "data:{};base64,{}".format(
        mime_type,
        base64.b64encode(photo_bytes).decode("ascii"),
    )


def _is_fictional_demo_student(student):
    match = _DEMO_ROLL_PATTERN.fullmatch(student.roll_number.upper())
    if not match:
        return False
    branch_code, sequence = match.groups()
    expected_student_id = "GWCET-2024-{}-{}".format(branch_code, sequence)
    expected_email = "{}@student.demo.gwcet.example".format(
        student.roll_number.lower()
    )
    return bool(
        student.student_id == expected_student_id
        and student.branch
        and student.branch.code == branch_code
        and student.college_email.casefold() == expected_email
        and student.user
        and student.user.email.casefold() == expected_email
        and student.user.password_hash is None
    )


def _client_address():
    remote_address = request.remote_addr or "unknown"
    try:
        is_trusted_proxy = ipaddress.ip_address(remote_address).is_loopback
    except ValueError:
        is_trusted_proxy = False

    if is_trusted_proxy:
        forwarded_address = request.headers.get("X-Forwarded-For", "").split(",", 1)[0].strip()
        try:
            return str(ipaddress.ip_address(forwarded_address))
        except ValueError:
            pass
    return remote_address


def _lookup_rate_limited():
    store = current_app.extensions.setdefault(
        "ehsa_seat_lookup_rate_limit",
        {"lock": threading.Lock(), "records": {}},
    )
    now = time.time()
    key = _client_address()
    with store["lock"]:
        expired = [
            item_key
            for item_key, item in store["records"].items()
            if item["expires_at"] <= now
        ]
        for item_key in expired:
            del store["records"][item_key]

        item = store["records"].get(key)
        if item and item["count"] >= _RATE_LIMIT_MAX_ATTEMPTS:
            return True
        if item is None:
            item = {"count": 0, "expires_at": now + _RATE_LIMIT_WINDOW_SECONDS}
            store["records"][key] = item
        item["count"] += 1
        return False


def _authenticated_roll_number():
    student = g.student
    try:
        return student["roll_number"]
    except (IndexError, KeyError, TypeError):
        return getattr(student, "roll_number", "")


@seat_lookup.post("/internal/seat-lookup/identity")
@student_required
def verify_seat_lookup_identity():
    if not same_origin_request():
        return jsonify(message="Request origin was not accepted."), 403

    if _lookup_rate_limited():
        response = jsonify(message="Too many lookup attempts. Wait and try again later.")
        response.headers["Retry-After"] = str(_RATE_LIMIT_WINDOW_SECONDS)
        return response, 429

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(message="Send a valid JSON object."), 400

    roll_number = payload.get("rollNumber")
    date_of_birth = payload.get("dateOfBirth")
    if (
        not isinstance(roll_number, str)
        or not _ROLL_PATTERN.fullmatch(roll_number.strip())
        or not isinstance(date_of_birth, str)
        or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_of_birth)
    ):
        return jsonify(message="Enter a valid roll number and date of birth."), 400
    authenticated_roll_number = _authenticated_roll_number()
    if (
        not isinstance(authenticated_roll_number, str)
        or authenticated_roll_number.strip().casefold() != roll_number.strip().casefold()
    ):
        return jsonify(message="Roll number or date of birth was not accepted."), 404

    try:
        birth_date = date.fromisoformat(date_of_birth)
    except ValueError:
        return jsonify(message="Enter a valid roll number and date of birth."), 400
    if birth_date >= date.today():
        return jsonify(message="Enter a valid roll number and date of birth."), 400

    student = Student.query.filter(
        db.func.lower(Student.roll_number) == roll_number.strip().lower(),
        Student.date_of_birth == birth_date,
    ).first()
    if student is None or (
        not _is_fictional_demo_student(student)
        and (
            student.account_status != "ACTIVE"
            or student.registration_status != "APPROVED"
        )
    ):
        return jsonify(message="Roll number or date of birth was not accepted."), 404

    identity = {
        "studentId": student.student_id,
        "rollNumber": student.roll_number,
        "fullName": student.full_name,
        "collegeName": student.college_name,
        "department": student.branch.name if student.branch else "",
        "branchCode": student.branch.code if student.branch else "",
        "academicYear": student.academic_year,
        "semester": student.semester,
        "division": student.division,
    }
    photo_data_url = _verified_profile_photo_data_url(student)
    if photo_data_url:
        identity["photoDataUrl"] = photo_data_url
    response = jsonify(student=identity)
    response.headers["Cache-Control"] = "private, no-store"
    return response
