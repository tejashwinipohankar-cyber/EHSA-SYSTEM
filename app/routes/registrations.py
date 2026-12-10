import hmac
import ipaddress
import json
import re
import threading
import time
import uuid
from datetime import date, datetime, timezone
from pathlib import Path

from flask import Blueprint, current_app, g, jsonify, request, send_file
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename

from backend.app.extensions import db
from backend.app.models import (
    Branch,
    RegistrationAuditLog,
    RegistrationDocument,
    SmsNotification,
    Student,
    User,
)
from backend.app.services.sms import send_approval_notification
from backend.app.utils.auth import admin_required, same_origin_request


registrations = Blueprint("registrations", __name__)
_ROLL_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$")
_STUDENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$")
_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_ACADEMIC_YEAR_PATTERN = re.compile(r"^(\d{4})-(\d{2})$")
_GENDERS = {"FEMALE", "MALE", "OTHER", "PREFER_NOT_TO_SAY"}
_REGISTRATION_STATUSES = {
    "PENDING",
    "APPROVED",
    "REJECTED",
    "CORRECTION_REQUIRED",
}
_MAX_FILE_BYTES = 5 * 1024 * 1024
_MAX_DOCUMENTS = 5
_ALLOWED_DOCUMENT_MIMES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "application/pdf": ".pdf",
}


def _request_limited(key, maximum=5, window_seconds=3600):
    store = current_app.extensions.setdefault(
        "ehsa_registration_rate_limit",
        {"lock": threading.Lock(), "records": {}},
    )
    now = time.time()
    with store["lock"]:
        expired = [
            item_key
            for item_key, item in store["records"].items()
            if item["expires_at"] <= now
        ]
        for item_key in expired:
            del store["records"][item_key]
        item = store["records"].get(key)
        if item and item["count"] >= maximum:
            return True
        if item is None:
            item = {"count": 0, "expires_at": now + window_seconds}
            store["records"][key] = item
        item["count"] += 1
        return False


def _request_key():
    remote = request.remote_addr or "unknown"
    if remote in {"127.0.0.1", "::1", "::ffff:127.0.0.1"}:
        forwarded = request.headers.get("X-Forwarded-For", "").split(",", 1)[0].strip()
        try:
            return str(ipaddress.ip_address(forwarded))
        except ValueError:
            pass
    return remote


def _same_origin_write():
    if not same_origin_request():
        return jsonify(message="Request origin was not accepted."), 403
    return None


def _payload_from_request():
    if request.mimetype == "multipart/form-data":
        raw_payload = request.form.get("registration")
        if not raw_payload:
            raise ValueError("Registration details are required.")
        try:
            payload = json.loads(raw_payload)
        except json.JSONDecodeError:
            raise ValueError("Registration details are not valid JSON.")
    else:
        payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        raise ValueError("Send a valid registration form.")
    return payload


def _text(payload, field, label, maximum, required=True):
    value = payload.get(field)
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise ValueError("{} is required.".format(label))
    value = value.strip()
    if required and not value:
        raise ValueError("{} is required.".format(label))
    if len(value) > maximum or any(ord(char) < 32 and char not in "\t" for char in value):
        raise ValueError("{} is too long or contains invalid characters.".format(label))
    return value


def _registration_fields(payload):
    values = {
        "full_name": _text(payload, "fullName", "Full name", 150),
        "student_id": _text(payload, "studentId", "Student ID", 50),
        "roll_number": _text(payload, "rollNumber", "Roll number", 64),
        "course": _text(payload, "course", "Course", 100),
        "academic_year": _text(payload, "academicYear", "Academic year", 9),
        "current_year": _text(payload, "currentYear", "Current year", 20),
        "division": _text(payload, "division", "Division", 10),
        "academic_session": _text(payload, "academicSession", "Academic session", 20),
        "college_email": _text(payload, "email", "Email address", 191).lower(),
        "contact_number": _normalize_indian_mobile(
            _text(payload, "mobileNumber", "Mobile number", 20)
        ),
        "address": _text(payload, "address", "Address", 255),
        "city": _text(payload, "city", "City", 100),
        "state": _text(payload, "state", "State", 100),
        "pin_code": _text(payload, "pinCode", "PIN code", 6),
    }

    if not _STUDENT_ID_PATTERN.fullmatch(values["student_id"]):
        raise ValueError("Student ID contains invalid characters.")
    if not _ROLL_PATTERN.fullmatch(values["roll_number"]):
        raise ValueError("Roll number contains invalid characters.")
    if not _EMAIL_PATTERN.fullmatch(values["college_email"]):
        raise ValueError("Enter a valid email address.")
    if not re.fullmatch(r"\d{6}", values["pin_code"]):
        raise ValueError("PIN code must contain six digits.")
    if not _ACADEMIC_YEAR_PATTERN.fullmatch(values["academic_year"]):
        raise ValueError("Academic year must use the format YYYY-YY.")
    year_match = _ACADEMIC_YEAR_PATTERN.fullmatch(values["academic_year"])
    if int(year_match.group(2)) != (int(year_match.group(1)) + 1) % 100:
        raise ValueError("Academic year must be consecutive, for example 2026-27.")
    if not re.fullmatch(r"[A-Za-z0-9-]+", values["division"]):
        raise ValueError("Division may contain letters, numbers and hyphens.")

    try:
        semester = int(payload.get("semester"))
    except (TypeError, ValueError):
        raise ValueError("Semester must be between 1 and 8.")
    if str(semester) != str(payload.get("semester")).strip() or not 1 <= semester <= 8:
        raise ValueError("Semester must be between 1 and 8.")
    values["semester"] = semester

    dob_value = _text(payload, "dateOfBirth", "Date of birth", 10)
    try:
        dob = date.fromisoformat(dob_value)
    except ValueError:
        raise ValueError("Date of birth must use YYYY-MM-DD.")
    if dob >= date.today():
        raise ValueError("Date of birth must be in the past.")
    values["date_of_birth"] = dob

    gender = _text(payload, "gender", "Gender", 30).upper().replace(" ", "_")
    if gender not in _GENDERS:
        raise ValueError("Select a valid gender option.")
    values["gender"] = gender

    branch_code = _text(payload, "branchCode", "Branch", 20).upper()
    values["branch"] = Branch.query.filter_by(code=branch_code).first()
    if values["branch"] is None:
        raise ValueError("Select a configured branch.")

    terms_accepted = payload.get("termsAccepted")
    if terms_accepted not in (True, "true", "on", 1):
        raise ValueError("Accept the registration terms to continue.")

    password = payload.get("password")
    confirm_password = payload.get("confirmPassword")
    if not isinstance(password, str) or not 8 <= len(password) <= 128:
        raise ValueError("Password must contain 8 to 128 characters.")
    if password != confirm_password:
        raise ValueError("Password and confirmation do not match.")
    values["password"] = password
    return values


def _normalize_indian_mobile(value):
    digits = re.sub(r"[\s().-]", "", value)
    if digits.startswith("+91"):
        digits = digits[3:]
    elif digits.startswith("91") and len(digits) == 12:
        digits = digits[2:]
    if not re.fullmatch(r"[6-9]\d{9}", digits):
        raise ValueError("Enter a valid 10-digit Indian mobile number.")
    return "+91" + digits


def _save_upload(upload, kind, created_files):
    if upload is None or not upload.filename:
        return None
    safe_name = secure_filename(upload.filename)
    if not safe_name or len(safe_name) > 255:
        raise ValueError("Uploaded file name is invalid.")
    extension = Path(safe_name).suffix.lower()
    if not upload.stream.seekable():
        raise ValueError("Uploaded file could not be validated.")
    upload.stream.seek(0, 2)
    size = upload.stream.tell()
    upload.stream.seek(0)
    if size < 1 or size > _MAX_FILE_BYTES:
        raise ValueError("Each uploaded file must be smaller than 5 MB.")
    header = upload.stream.read(8)
    upload.stream.seek(0)
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        mime_type = "image/png"
    elif header.startswith(b"\xff\xd8\xff"):
        mime_type = "image/jpeg"
    elif header.startswith(b"%PDF-"):
        mime_type = "application/pdf"
    else:
        raise ValueError("Only valid JPEG, PNG or PDF files are accepted.")
    if kind == "photo" and mime_type not in {"image/jpeg", "image/png"}:
        raise ValueError("Profile photos must be JPEG or PNG images.")
    if extension not in {".jpg", ".jpeg", ".png", ".pdf"}:
        raise ValueError("Uploaded file type is not accepted.")
    if extension not in {".jpg", ".jpeg"} and extension != _ALLOWED_DOCUMENT_MIMES[mime_type]:
        raise ValueError("File contents do not match the file extension.")
    subdirectory = "student_photos" if kind == "photo" else "registration_documents"
    stored_name = uuid.uuid4().hex + _ALLOWED_DOCUMENT_MIMES[mime_type]
    root = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
    destination = root / subdirectory / stored_name
    destination.parent.mkdir(parents=True, exist_ok=True)
    upload.save(str(destination))
    created_files.append(destination)
    return {
        "path": subdirectory + "/" + stored_name,
        "mime_type": mime_type,
        "size": size,
        "original_name": safe_name,
    }


def _store_uploads():
    created_files = []
    try:
        photo = _save_upload(request.files.get("photo"), "photo", created_files)
        documents = request.files.getlist("documents")
        document_types = request.form.getlist("documentTypes")
        if len(documents) > _MAX_DOCUMENTS:
            raise ValueError("Upload no more than five supporting documents.")
        stored_documents = []
        for index, uploaded in enumerate(documents):
            stored = _save_upload(uploaded, "document", created_files)
            if stored is None:
                continue
            document_type = (
                document_types[index].strip().upper()
                if index < len(document_types)
                else "SUPPORTING"
            )
            if not re.fullmatch(r"[A-Z0-9_-]{1,50}", document_type):
                raise ValueError("Document type contains invalid characters.")
            stored["document_type"] = document_type
            stored_documents.append(stored)
        return photo, stored_documents, created_files
    except ValueError:
        _remove_files(created_files)
        raise


def _remove_files(paths):
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            current_app.logger.exception("Could not remove an uncommitted registration upload.")


def _save_documents(student, documents):
    for document in documents:
        db.session.add(
            RegistrationDocument(
                student_id=student.id,
                document_type=document["document_type"],
                original_filename=document["original_name"],
                storage_path=document["path"],
                mime_type=document["mime_type"],
                file_size=document["size"],
            )
        )


def _audit(student, action, actor_email=None, from_status=None, to_status=None, notes=None, details=None):
    db.session.add(
        RegistrationAuditLog(
            student_id=student.id if student else None,
            actor_user_id=None,
            action=action,
            from_status=from_status,
            to_status=to_status,
            notes=notes,
            ip_address=request.remote_addr,
            details=dict(details or {}, actorEmail=actor_email) if actor_email else details,
        )
    )


def _sms_summary(student_id):
    item = (
        SmsNotification.query.filter_by(
            student_id=student_id,
            notification_type="REGISTRATION_APPROVED",
        )
        .first()
    )
    if item is None:
        return None
    return {
        "status": item.status.title(),
        "messageId": item.provider_message_id,
        "attempts": item.attempt_count,
        "error": item.last_error,
        "retryable": bool(item.retryable),
    }


def _serialize_registration(student, detail=False):
    documents = RegistrationDocument.query.filter_by(student_id=student.id).order_by(
        RegistrationDocument.created_at.desc()
    ).all()
    data = {
        "id": student.id,
        "studentId": student.student_id,
        "rollNumber": student.roll_number,
        "fullName": student.full_name,
        "branch": student.branch.name,
        "branchCode": student.branch.code,
        "course": student.course,
        "academicYear": student.academic_year,
        "currentYear": student.current_year,
        "semester": student.semester,
        "division": student.division,
        "status": student.registration_status,
        "submittedAt": student.created_at.isoformat() if student.created_at else None,
        "documents": [
            {
                "id": document.id,
                "type": document.document_type,
                "fileName": document.original_filename,
                "mimeType": document.mime_type,
                "size": document.file_size,
                "status": document.verification_status,
                "note": document.verification_note,
                "downloadUrl": "/api/admin/registrations/{}/documents/{}".format(
                    student.id, document.id
                ),
            }
            for document in documents
        ],
        "sms": _sms_summary(student.id),
    }
    if detail:
        data.update(
            {
                "gender": student.gender,
                "dateOfBirth": student.date_of_birth.isoformat(),
                "email": student.college_email,
                "mobileNumber": student.contact_number,
                "address": student.address,
                "city": student.city,
                "state": student.state,
                "pinCode": student.pin_code,
                "academicSession": student.academic_session,
                "rejectionReason": student.rejection_reason,
                "correctionRequest": student.correction_request,
                "profilePhotoUrl": "/api/admin/registrations/{}/photo".format(
                    student.id
                ),
            }
        )
    return data


def _client_safe_file_path(relative_path):
    root = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
    path = (root / relative_path).resolve()
    try:
        path.relative_to(root)
    except ValueError:
        return None
    return path if path.is_file() else None


def _dispatch_sms(notification_id):
    notification = db.session.get(SmsNotification, notification_id)
    if notification is None:
        return None
    notification.attempt_count += 1
    notification.last_attempt_at = datetime.now(timezone.utc).replace(tzinfo=None)
    notification.status = "PENDING"
    notification.last_error = None
    db.session.commit()

    sender = current_app.extensions.get("ehsa_sms_sender")
    result = sender(notification) if sender else send_approval_notification(notification)

    notification = db.session.get(SmsNotification, notification_id)
    if notification is None:
        return None
    notification.status = result["status"]
    notification.provider_message_id = result.get("message_id")
    notification.last_error = result.get("error")
    notification.retryable = bool(result.get("retryable"))
    _audit(
        notification.student,
        "registration.sms_status_changed",
        actor_email=g.admin.get("email") if g.get("admin") else None,
        details={
            "status": notification.status,
            "providerMessageId": notification.provider_message_id,
            "attempt": notification.attempt_count,
        },
    )
    db.session.commit()
    return notification


def _unclaimed_imported_student(values):
    return (
        Student.query.join(User)
        .filter(
            db.func.lower(Student.student_id) == values["student_id"].casefold(),
            db.func.lower(Student.roll_number) == values["roll_number"].casefold(),
            db.func.lower(Student.college_email) == values["college_email"].casefold(),
            User.role == "STUDENT",
            User.password_hash.is_(None),
            User.is_active.is_(False),
            Student.account_status == "INACTIVE",
            Student.registration_status == "PENDING",
        )
        .with_for_update()
        .first()
    )


@registrations.post("/api/student/registration")
def submit_registration():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    if _request_limited("registration:" + _request_key()):
        return jsonify(message="Too many registration attempts. Try again later."), 429
    try:
        payload = _payload_from_request()
        values = _registration_fields(payload)
        imported_student = _unclaimed_imported_student(values)
        photo, documents, created_files = _store_uploads()
    except ValueError as error:
        return jsonify(message=str(error)), 400

    if imported_student is not None and not documents:
        _remove_files(created_files)
        return jsonify(
            message="Imported student accounts must submit at least one supporting document for administrator verification."
        ), 400

    password_hash = generate_password_hash(values["password"], method="scrypt")
    if imported_student is not None:
        previous_photo = imported_student.profile_photo
        imported_student.user.password_hash = password_hash
        if photo:
            imported_student.profile_photo = photo["path"]
        try:
            db.session.flush()
            _save_documents(imported_student, documents)
            _audit(
                imported_student,
                "registration.imported_account_setup_submitted",
                from_status="PENDING",
                to_status="PENDING",
                details={
                    "rollNumber": imported_student.roll_number,
                    "documentCount": len(documents),
                    "photoUpdated": bool(photo),
                },
            )
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            _remove_files(created_files)
            return jsonify(
                message="This student account has already been set up or reviewed."
            ), 409
        except SQLAlchemyError:
            db.session.rollback()
            _remove_files(created_files)
            current_app.logger.exception("Could not save imported student account setup.")
            return jsonify(message="Account setup could not be saved. Please try again later."), 503
        if photo and isinstance(previous_photo, str) and previous_photo.startswith("student_photos/") and previous_photo != photo["path"]:
            upload_root = Path(current_app.config["UPLOAD_FOLDER"]).resolve()
            _remove_files([(upload_root / previous_photo).resolve()])
        return jsonify(
            {
                "message": "Account setup submitted for administrator verification.",
                "registrationStatus": imported_student.registration_status,
                "studentId": imported_student.student_id,
                "rollNumber": imported_student.roll_number,
            }
        ), 201

    user = User(
        username=values["roll_number"],
        email=values["college_email"],
        password_hash=password_hash,
        role="STUDENT",
        is_active=False,
    )
    student = Student(
        user=user,
        student_id=values["student_id"],
        roll_number=values["roll_number"],
        full_name=values["full_name"],
        gender=values["gender"],
        course=values["course"],
        branch=values["branch"],
        admission_year=int(values["academic_year"][:4]),
        academic_year=values["academic_year"],
        current_year=values["current_year"],
        semester=values["semester"],
        division=values["division"],
        date_of_birth=values["date_of_birth"],
        college_email=values["college_email"],
        contact_number=values["contact_number"],
        address=values["address"],
        city=values["city"],
        state=values["state"],
        pin_code=values["pin_code"],
        academic_session=values["academic_session"],
        college_name=current_app.config["COLLEGE_NAME"],
        profile_photo=photo["path"] if photo else "/assets/images/demo-student-avatar.svg",
        account_status="INACTIVE",
        registration_status="PENDING",
    )
    db.session.add(student)
    try:
        db.session.flush()
        _save_documents(student, documents)
        _audit(
            student,
            "registration.submitted",
            from_status=None,
            to_status="PENDING",
            details={"rollNumber": student.roll_number},
        )
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        _remove_files(created_files)
        return jsonify(
            message="Student ID, roll number, or email is already registered."
        ), 409
    except SQLAlchemyError:
        db.session.rollback()
        _remove_files(created_files)
        current_app.logger.exception("Could not save student registration.")
        return jsonify(message="Registration could not be saved. Please try again later."), 503

    return jsonify(
        {
            "message": "Registration submitted. Sign in later to check its status.",
            "registrationStatus": student.registration_status,
            "studentId": student.student_id,
            "rollNumber": student.roll_number,
        }
    ), 201


@registrations.post("/api/student/registration/status")
def registration_status():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(message="Send your roll number and password."), 400
    roll_number = payload.get("rollNumber")
    password = payload.get("password")
    if not isinstance(roll_number, str) or not isinstance(password, str):
        return jsonify(message="Send your roll number and password."), 400
    roll_number = roll_number.strip()
    key = "status:" + _request_key() + ":" + roll_number.casefold()
    if _request_limited(key, maximum=5, window_seconds=900):
        return jsonify(message="Too many status checks. Try again later."), 429
    try:
        student = Student.query.join(User).filter(
            db.func.lower(Student.roll_number) == roll_number.casefold(),
            User.role == "STUDENT",
        ).first()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Could not look up registration status.")
        return jsonify(message="Registration status is temporarily unavailable."), 503
    encoded_hash = (
        student.user.password_hash
        if student and student.user and student.user.password_hash
        else current_app.config["DUMMY_STUDENT_PASSWORD_HASH"]
    )
    if (
        student is None
        or student.user is None
        or not check_password_hash(encoded_hash, password)
    ):
        return jsonify(message="The roll number or password was not accepted."), 401
    return jsonify(
        {
            "registrationStatus": student.registration_status,
            "message": student.rejection_reason
            if student.registration_status == "REJECTED"
            else student.correction_request
            if student.registration_status == "CORRECTION_REQUIRED"
            else None,
            "student": {
                "fullName": student.full_name,
                "dateOfBirth": student.date_of_birth.isoformat(),
                "gender": student.gender,
                "rollNumber": student.roll_number,
                "email": student.college_email,
                "mobileNumber": student.contact_number,
                "address": student.address,
                "city": student.city,
                "state": student.state,
                "pinCode": student.pin_code,
            }
            if student.registration_status == "CORRECTION_REQUIRED"
            else None,
        }
    )


@registrations.post("/api/student/registration/resubmit")
def resubmit_registration():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    if request.mimetype == "multipart/form-data":
        try:
            payload = _payload_from_request()
        except ValueError as error:
            return jsonify(message=str(error)), 400
    if not isinstance(payload, dict):
        return jsonify(message="Send your corrected registration details."), 400
    roll_number = payload.get("rollNumber")
    password = payload.get("password")
    if not isinstance(roll_number, str) or not isinstance(password, str):
        return jsonify(message="Roll number and password are required."), 400
    if _request_limited("resubmit:" + _request_key() + ":" + roll_number.casefold()):
        return jsonify(message="Too many correction submissions. Try again later."), 429

    try:
        student = Student.query.join(User).filter(
            db.func.lower(Student.roll_number) == roll_number.strip().casefold(),
            User.role == "STUDENT",
        ).first()
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Could not look up registration for correction.")
        return jsonify(message="Correction submission is temporarily unavailable."), 503
    if (
        student is None
        or student.user is None
        or not check_password_hash(
            student.user.password_hash or current_app.config["DUMMY_STUDENT_PASSWORD_HASH"],
            password,
        )
    ):
        return jsonify(message="The roll number or password was not accepted."), 401
    if student.registration_status != "CORRECTION_REQUIRED":
        return jsonify(message="This registration is not waiting for corrections."), 409

    editable = {
        "fullName": ("full_name", 150),
        "dateOfBirth": ("date_of_birth", 10),
        "gender": ("gender", 30),
        "email": ("college_email", 191),
        "mobileNumber": ("contact_number", 20),
        "address": ("address", 255),
        "city": ("city", 100),
        "state": ("state", 100),
        "pinCode": ("pin_code", 6),
    }
    try:
        for payload_name, (model_name, maximum) in editable.items():
            if payload_name not in payload:
                continue
            label = payload_name.replace("Of", " of ").replace("Number", " number").title()
            value = _text(payload, payload_name, label, maximum)
            if model_name == "date_of_birth":
                value = date.fromisoformat(value)
                if value >= date.today():
                    raise ValueError("Date of birth must be in the past.")
            elif model_name == "gender":
                value = value.upper().replace(" ", "_")
                if value not in _GENDERS:
                    raise ValueError("Select a valid gender option.")
            elif model_name == "college_email":
                value = value.lower()
                if not _EMAIL_PATTERN.fullmatch(value):
                    raise ValueError("Enter a valid email address.")
                student.user.email = value
            elif model_name == "contact_number":
                value = _normalize_indian_mobile(value)
            elif model_name == "pin_code" and not re.fullmatch(r"\d{6}", value):
                raise ValueError("PIN code must contain six digits.")
            setattr(student, model_name, value)
        photo, documents, created_files = _store_uploads()
        if photo:
            student.profile_photo = photo["path"]
        old_status = student.registration_status
        student.registration_status = "PENDING"
        student.rejection_reason = None
        student.correction_request = None
        student.account_status = "INACTIVE"
        student.user.is_active = False
        db.session.flush()
        _save_documents(student, documents)
        _audit(
            student,
            "registration.resubmitted",
            from_status=old_status,
            to_status="PENDING",
            details={"rollNumber": student.roll_number},
        )
        db.session.commit()
    except ValueError as error:
        db.session.rollback()
        if "created_files" in locals():
            _remove_files(created_files)
        return jsonify(message=str(error)), 400
    except IntegrityError:
        db.session.rollback()
        if "created_files" in locals():
            _remove_files(created_files)
        return jsonify(message="The updated email address is already registered."), 409
    except SQLAlchemyError:
        db.session.rollback()
        if "created_files" in locals():
            _remove_files(created_files)
        current_app.logger.exception("Could not save registration corrections.")
        return jsonify(message="Corrections could not be saved. Please try again later."), 503
    return jsonify(message="Corrections submitted for review.", registrationStatus="PENDING")


@registrations.get("/api/admin/registrations/stats")
@admin_required
def registration_stats():
    counts = {
        status: Student.query.filter_by(registration_status=status).count()
        for status in sorted(_REGISTRATION_STATUSES)
    }
    return jsonify(
        {
            "total": sum(counts.values()),
            "pending": counts["PENDING"],
            "approved": counts["APPROVED"],
            "rejected": counts["REJECTED"],
            "correctionRequired": counts["CORRECTION_REQUIRED"],
        }
    )


@registrations.get("/api/admin/registrations")
@admin_required
def list_registrations():
    query = Student.query.join(Branch)
    status = request.args.get("status", "").strip().upper()
    branch_code = request.args.get("branch", "").strip().upper()
    search = request.args.get("search", "").strip()
    if status:
        if status not in _REGISTRATION_STATUSES:
            return jsonify(message="Registration status filter is invalid."), 400
        query = query.filter(Student.registration_status == status)
    if branch_code:
        branch = Branch.query.filter_by(code=branch_code).first()
        if branch is None:
            return jsonify(message="Student branch filter is invalid."), 400
        query = query.filter(Student.branch_id == branch.id)
    if search:
        term = "%{}%".format(search.replace("%", r"\%").replace("_", r"\_"))
        query = query.filter(
            or_(
                Student.full_name.ilike(term, escape="\\"),
                Student.roll_number.ilike(term, escape="\\"),
                Student.student_id.ilike(term, escape="\\"),
                Student.college_email.ilike(term, escape="\\"),
            )
        )
    try:
        page = int(request.args.get("page", "1"))
        per_page = int(request.args.get("per_page", "20"))
    except ValueError:
        return jsonify(message="Pagination values must be whole numbers."), 400
    if page < 1 or per_page < 1 or per_page > 100:
        return jsonify(message="Page must be positive and page size must be 1-100."), 400
    pagination = query.order_by(Student.created_at.desc(), Student.id.desc()).paginate(
        page=page,
        per_page=per_page,
        error_out=False,
    )
    return jsonify(
        {
            "items": [_serialize_registration(item) for item in pagination.items],
            "page": pagination.page,
            "perPage": pagination.per_page,
            "total": pagination.total,
            "pages": pagination.pages,
        }
    )


@registrations.get("/api/admin/registrations/<int:student_id>")
@admin_required
def get_registration(student_id):
    student = db.session.get(Student, student_id)
    if student is None:
        return jsonify(message="Registration was not found."), 404
    return jsonify(_serialize_registration(student, detail=True))


@registrations.get("/api/admin/registrations/<int:student_id>/documents/<int:document_id>")
@admin_required
def download_registration_document(student_id, document_id):
    document = RegistrationDocument.query.filter_by(
        id=document_id,
        student_id=student_id,
    ).first()
    if document is None:
        return jsonify(message="Registration document was not found."), 404
    path = _client_safe_file_path(document.storage_path)
    if path is None:
        current_app.logger.error("Registration document file is missing or outside its storage root.")
        return jsonify(message="Registration document is unavailable."), 404
    response = send_file(
        path,
        mimetype=document.mime_type,
        as_attachment=True,
        download_name=secure_filename(document.original_filename),
        conditional=True,
        max_age=0,
    )
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@registrations.get("/api/admin/registrations/<int:student_id>/photo")
@admin_required
def registration_photo(student_id):
    student = db.session.get(Student, student_id)
    if student is None:
        return jsonify(message="Registration was not found."), 404
    path = _client_safe_file_path(student.profile_photo)
    if path is None:
        return jsonify(message="No uploaded profile photo is available."), 404
    response = send_file(path, conditional=True, max_age=0)
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@registrations.patch("/api/admin/registrations/<int:student_id>/documents/<int:document_id>")
@admin_required
def verify_registration_document(student_id, document_id):
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    status = payload.get("status") if isinstance(payload, dict) else None
    note = payload.get("note", "") if isinstance(payload, dict) else ""
    if not isinstance(status, str) or status.upper() not in {"VERIFIED", "REJECTED"}:
        return jsonify(message="Document status must be VERIFIED or REJECTED."), 400
    if not isinstance(note, str) or len(note.strip()) > 1000:
        return jsonify(message="Document note is too long."), 400
    status = status.upper()
    if status == "REJECTED" and not note.strip():
        return jsonify(message="Add a reason when rejecting a document."), 400
    document = RegistrationDocument.query.filter_by(
        id=document_id,
        student_id=student_id,
    ).first()
    if document is None:
        return jsonify(message="Registration document was not found."), 404
    document.verification_status = status
    document.verification_note = note.strip() or None
    document.verified_at = datetime.now(timezone.utc).replace(tzinfo=None)
    document.verified_by = None
    _audit(
        db.session.get(Student, student_id),
        "registration.document_reviewed",
        actor_email=g.admin.get("email"),
        details={"documentId": document.id, "status": status},
    )
    db.session.commit()
    return jsonify(
        {
            "id": document.id,
            "status": document.verification_status,
            "note": document.verification_note,
        }
    )


@registrations.post("/api/admin/registrations/<int:student_id>/decision")
@admin_required
def decide_registration(student_id):
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    action = payload.get("action") if isinstance(payload, dict) else None
    note = payload.get("reason", "") if isinstance(payload, dict) else ""
    if action not in {"APPROVE", "REJECT", "REQUEST_CORRECTIONS"}:
        return jsonify(message="Choose an approval, rejection, or correction action."), 400
    if not isinstance(note, str) or len(note.strip()) > 2000:
        return jsonify(message="Review notes must be 2,000 characters or fewer."), 400
    note = note.strip()
    if action in {"REJECT", "REQUEST_CORRECTIONS"} and not note:
        return jsonify(message="A reason is required for this decision."), 400

    student = (
        Student.query.filter_by(id=student_id)
        .with_for_update()
        .first()
    )
    if student is None:
        return jsonify(message="Registration was not found."), 404
    if student.registration_status not in {"PENDING", "CORRECTION_REQUIRED"}:
        return jsonify(message="This registration has already been reviewed."), 409
    if action == "APPROVE" and RegistrationDocument.query.filter(
        RegistrationDocument.student_id == student.id,
        RegistrationDocument.verification_status != "VERIFIED",
    ).count():
        return jsonify(
            message="Review every submitted document before approving this registration."
        ), 409
    if action == "APPROVE" and not student.user.password_hash:
        return jsonify(
            message="The student must complete secure account setup before approval."
        ), 409
    old_status = student.registration_status
    if action == "APPROVE":
        student.registration_status = "APPROVED"
        student.rejection_reason = None
        student.correction_request = None
        student.account_status = "ACTIVE"
        student.user.is_active = True
    elif action == "REJECT":
        student.registration_status = "REJECTED"
        student.rejection_reason = note
        student.correction_request = None
        student.account_status = "INACTIVE"
        student.user.is_active = False
    else:
        student.registration_status = "CORRECTION_REQUIRED"
        student.correction_request = note
        student.rejection_reason = None
        student.account_status = "INACTIVE"
        student.user.is_active = False

    _audit(
        student,
        "registration." + action.lower(),
        actor_email=g.admin.get("email"),
        from_status=old_status,
        to_status=student.registration_status,
        notes=note or None,
        details={"rollNumber": student.roll_number},
    )
    notification_id = None
    if action == "APPROVE":
        notification = SmsNotification(
            student_id=student.id,
            notification_type="REGISTRATION_APPROVED",
            provider="MSG91",
            recipient_number=student.contact_number,
            status="PENDING",
        )
        db.session.add(notification)
        try:
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            current_app.logger.warning(
                "Approval SMS already exists for student record %s.",
                student_id,
            )
            student = db.session.get(Student, student_id)
            return jsonify(_serialize_registration(student, detail=True)), 200
        notification_id = notification.id
    else:
        db.session.commit()

    if notification_id is not None:
        try:
            _dispatch_sms(notification_id)
        except SQLAlchemyError:
            db.session.rollback()
            current_app.logger.exception(
                "Registration approved, but SMS status could not be updated for student %s.",
                student_id,
            )
        student = db.session.get(Student, student_id)
    return jsonify(_serialize_registration(student, detail=True))


@registrations.post("/api/admin/registrations/<int:student_id>/sms/retry")
@admin_required
def retry_approval_sms(student_id):
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    notification = SmsNotification.query.filter_by(
        student_id=student_id,
        notification_type="REGISTRATION_APPROVED",
    ).with_for_update().first()
    if notification is None:
        return jsonify(message="No approval notification exists for this student."), 404
    if notification.status != "FAILED" or not notification.retryable:
        return jsonify(message="This SMS is not eligible for retry; check provider status first."), 409
    if notification.attempt_count >= 5:
        return jsonify(message="SMS retry limit reached. Reconcile with MSG91 before further attempts."), 409
    notification.status = "PENDING"
    notification.last_error = None
    db.session.commit()
    try:
        notification = _dispatch_sms(notification.id)
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Could not update approval SMS retry status.")
        return jsonify(message="SMS retry outcome could not be saved."), 503
    return jsonify(_sms_summary(student_id))


@registrations.post("/api/webhooks/msg91/delivery")
def msg91_delivery_receipt():
    expected_secret = current_app.config["SMS_WEBHOOK_SECRET"]
    auth_header = request.headers.get("Authorization", "")
    supplied_secret = auth_header[7:] if auth_header.startswith("Bearer ") else ""
    if not expected_secret or not hmac.compare_digest(supplied_secret, expected_secret):
        return jsonify(message="Webhook authorization failed."), 401
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify(message="Send a valid delivery receipt."), 400
    message_id = payload.get("request_id") or payload.get("requestId")
    delivery_status = str(payload.get("status", "")).strip().upper()
    if not isinstance(message_id, str) or not message_id or len(message_id) > 100:
        return jsonify(message="Provider message ID is required."), 400
    if delivery_status in {"DELIVERED", "DELIVRD", "DELIVERED_TO_HANDSET"}:
        status = "DELIVERED"
    elif delivery_status in {"FAILED", "UNDELIVERED", "UNDELIV", "REJECTED", "EXPIRED"}:
        status = "FAILED"
    else:
        return jsonify(message="Delivery status is not recognized."), 400
    notification = SmsNotification.query.filter_by(
        provider_message_id=message_id
    ).first()
    if notification is None:
        return jsonify(message="Provider message ID was not found."), 404
    if notification.status != "DELIVERED":
        notification.status = status
        notification.retryable = False
        notification.last_error = (
            "Provider confirmed delivery failure: " + delivery_status
            if status == "FAILED"
            else None
        )
        _audit(
            notification.student,
            "registration.sms_delivery_receipt",
            details={
                "status": notification.status,
                "providerMessageId": notification.provider_message_id,
            },
        )
        db.session.commit()
    return jsonify(status=notification.status.title())
