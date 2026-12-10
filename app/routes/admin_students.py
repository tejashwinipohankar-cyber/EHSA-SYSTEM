import csv
import hashlib
import io
import json
import re
from datetime import date, datetime
from pathlib import Path

from flask import Blueprint, current_app, g, jsonify, make_response, request, send_file
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from openpyxl import Workbook
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from werkzeug.utils import secure_filename

from backend.app.extensions import db
from backend.app.models import AuditLog, Branch, Student, StudentImportBatch, User
from backend.app.services.student_import import (
    IMPORT_FIELDS,
    map_student_rows,
    read_student_file,
    suggest_mapping,
    validate_mapping,
)
from backend.app.utils.auth import admin_required, same_origin_request


admin_students = Blueprint("admin_students", __name__, url_prefix="/api/admin")
_ROLL_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$")
_STUDENT_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,49}$")
_ACADEMIC_YEAR_PATTERN = re.compile(r"^(\d{4})-(\d{2})$")
_EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_ALLOWED_STATUSES = {"ACTIVE", "INACTIVE"}
_ALLOWED_REGISTRATION_STATUSES = {"PENDING", "APPROVED", "REJECTED", "CORRECTION_REQUIRED"}
_ALLOWED_GENDERS = {"FEMALE", "MALE", "OTHER", "PREFER_NOT_TO_SAY"}
_MAX_IMPORT_BYTES = 5 * 1024 * 1024
_MAX_IMPORT_REQUEST_BYTES = _MAX_IMPORT_BYTES + 64 * 1024
_IMPORT_TOKEN_MAX_AGE = 30 * 60
_FIELD_LIMITS = {
    "student_id": 50,
    "full_name": 150,
    "roll_number": 64,
    "gender": 30,
    "course": 100,
    "branch": 100,
    "academic_year": 9,
    "current_year": 20,
    "division": 10,
    "college_email": 191,
    "contact_number": 30,
    "address": 255,
    "city": 100,
    "state": 100,
    "pin_code": 6,
    "academic_session": 20,
    "college_name": 191,
}
_OPTIONAL_TEXT_FIELDS = {
    "gender",
    "course",
    "current_year",
    "address",
    "city",
    "state",
    "pin_code",
    "academic_session",
}
_REQUIRED_IMPORT_FIELDS = (
    "student_id",
    "roll_number",
    "full_name",
    "branch",
    "academic_year",
    "admission_year",
    "semester",
    "division",
    "date_of_birth",
    "college_email",
    "contact_number",
)


def _clean_text(payload, field, required=True):
    value = payload.get(field)
    if value is None and not required:
        return None
    if not isinstance(value, str):
        raise ValueError("{} must be text.".format(field.replace("_", " ").title()))
    value = value.strip()
    if required and not value:
        raise ValueError("{} is required.".format(field.replace("_", " ").title()))
    if len(value) > _FIELD_LIMITS[field]:
        raise ValueError("{} is too long.".format(field.replace("_", " ").title()))
    return value


def _student_payload(payload, existing=None):
    if not isinstance(payload, dict):
        raise ValueError("Send a JSON object with student details.")
    alias_map = {
        "studentId": "student_id",
        "rollNumber": "roll_number",
        "fullName": "full_name",
        "branchCode": "branch_code",
        "admissionYear": "admission_year",
        "academicYear": "academic_year",
        "currentYear": "current_year",
        "dateOfBirth": "date_of_birth",
        "collegeEmail": "college_email",
        "contactNumber": "contact_number",
        "pinCode": "pin_code",
        "academicSession": "academic_session",
        "collegeName": "college_name",
        "accountStatus": "account_status",
        "profilePhoto": "profile_photo",
    }
    normalized = dict(payload)
    for camel_key, snake_key in alias_map.items():
        if camel_key in payload and snake_key not in normalized:
            normalized[snake_key] = payload[camel_key]
    payload = normalized
    data = {}
    for field in _FIELD_LIMITS:
        if field == "branch":
            continue
        required = field not in _OPTIONAL_TEXT_FIELDS
        if field in payload or existing is None:
            data[field] = _clean_text(payload, field, required=required)
        else:
            data[field] = getattr(existing, field)

    roll_number = data["roll_number"]
    if not _ROLL_PATTERN.fullmatch(roll_number):
        raise ValueError("Roll number contains invalid characters.")
    if not _STUDENT_ID_PATTERN.fullmatch(data["student_id"]):
        raise ValueError("Student ID contains invalid characters.")
    data["college_email"] = data["college_email"].casefold()
    if not _EMAIL_PATTERN.fullmatch(data["college_email"]):
        raise ValueError("Enter a valid college email address.")
    if not _ACADEMIC_YEAR_PATTERN.fullmatch(data["academic_year"]):
        raise ValueError("Academic year must use the format YYYY-YY.")
    year_match = _ACADEMIC_YEAR_PATTERN.fullmatch(data["academic_year"])
    if int(year_match.group(2)) != (int(year_match.group(1)) + 1) % 100:
        raise ValueError("Academic year must be consecutive, for example 2026-27.")
    if data["gender"]:
        data["gender"] = data["gender"].upper().replace(" ", "_")
        data["gender"] = {"M": "MALE", "F": "FEMALE"}.get(
            data["gender"],
            data["gender"],
        )
        if data["gender"] not in _ALLOWED_GENDERS:
            raise ValueError("Gender must be Female, Male, Other, or Prefer not to say.")
    else:
        data["gender"] = None
    data["course"] = data["course"] or "Bachelor of Engineering"
    if data["pin_code"] and not re.fullmatch(r"\d{6}", data["pin_code"]):
        raise ValueError("PIN code must contain six digits.")
    if not re.fullmatch(r"[+0-9().\-\s]+", data["contact_number"]):
        raise ValueError("Contact number contains invalid characters.")
    digit_count = len(re.sub(r"\D", "", data["contact_number"]))
    if not 8 <= digit_count <= 15:
        raise ValueError("Contact number must contain 8 to 15 digits.")
    if not re.fullmatch(r"[A-Za-z0-9-]+", data["division"]):
        raise ValueError("Division may contain letters, numbers and hyphens.")

    for field, minimum, maximum in (
        ("admission_year", 2000, 2100),
        ("semester", 1, 8),
    ):
        value = payload.get(field, getattr(existing, field, None))
        try:
            number = int(value)
        except (TypeError, ValueError):
            raise ValueError("{} must be a number.".format(field.replace("_", " ").title()))
        if str(number) != str(value).strip() and not isinstance(value, int):
            raise ValueError("{} must be a whole number.".format(field.replace("_", " ").title()))
        if number < minimum or number > maximum:
            raise ValueError("{} is outside the allowed range.".format(field.replace("_", " ").title()))
        data[field] = number

    dob_value = payload.get("date_of_birth", getattr(existing, "date_of_birth", None))
    if isinstance(dob_value, date):
        data["date_of_birth"] = dob_value
    elif isinstance(dob_value, str):
        parsed_date = None
        for date_format in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
            try:
                parsed_date = datetime.strptime(dob_value.strip(), date_format).date()
                break
            except ValueError:
                continue
        if parsed_date is None:
            raise ValueError("Date of birth must use YYYY-MM-DD or DD/MM/YYYY.")
        data["date_of_birth"] = parsed_date
    else:
        raise ValueError("Date of birth is required.")
    if data["date_of_birth"] >= date.today():
        raise ValueError("Date of birth must be in the past.")

    status = payload.get(
        "account_status",
        getattr(existing, "account_status", "ACTIVE"),
    )
    if not isinstance(status, str) or status.upper() not in _ALLOWED_STATUSES:
        raise ValueError("Account status must be ACTIVE or INACTIVE.")
    data["account_status"] = status.upper()

    branch_value = payload.get("branch_code", payload.get("branch"))
    if branch_value is None and existing is not None:
        data["branch"] = existing.branch
    elif isinstance(branch_value, str):
        branch_value = branch_value.strip()
        branch = Branch.query.filter(
            or_(
                Branch.code == branch_value.upper(),
                db.func.lower(Branch.name) == branch_value.casefold(),
            )
        ).first()
        if branch is None:
            raise ValueError("Select a valid branch from the configured branch list.")
        data["branch"] = branch
    else:
        raise ValueError("Branch is required.")

    data["profile_photo"] = payload.get(
        "profile_photo",
        existing.profile_photo if existing else "/assets/images/demo-student-avatar.svg",
    )
    if (
        not isinstance(data["profile_photo"], str)
        or len(data["profile_photo"]) > 255
        or not data["profile_photo"].startswith(
            ("/assets/images/", "/uploads/student_photos/")
        )
    ):
        raise ValueError("Profile photo path is invalid.")
    return data


def _serialize_student(student):
    return {
        "id": student.id,
        "studentId": student.student_id,
        "fullName": student.full_name,
        "rollNumber": student.roll_number,
        "gender": student.gender,
        "course": student.course,
        "branch": student.branch.name,
        "branchCode": student.branch.code,
        "admissionYear": student.admission_year,
        "academicYear": student.academic_year,
        "currentYear": student.current_year,
        "semester": student.semester,
        "division": student.division,
        "dateOfBirth": student.date_of_birth.isoformat(),
        "collegeEmail": student.college_email,
        "contactNumber": student.contact_number,
        "address": student.address,
        "city": student.city,
        "state": student.state,
        "pinCode": student.pin_code,
        "academicSession": student.academic_session,
        "collegeName": student.college_name,
        "profilePhoto": student.profile_photo,
        "accountStatus": student.account_status,
        "registrationStatus": student.registration_status,
        "isActivated": bool(student.user and student.user.password_hash and student.user.is_active),
    }


def _audit(action, student, details=None):
    db.session.add(
        AuditLog(
            user_id=None,
            action=action,
            entity_type="student",
            entity_id=str(student.id),
            ip_address=request.remote_addr,
            details=details or {},
        )
    )


def _same_origin_write():
    if not same_origin_request():
        return jsonify(message="Request origin was not accepted."), 403
    return None


@admin_students.get("/branches")
@admin_required
def list_branches():
    branches = Branch.query.order_by(Branch.name).all()
    return jsonify(
        [
            {
                "code": branch.code,
                "name": branch.name,
                "groupType": branch.group_type,
            }
            for branch in branches
        ]
    )


@admin_students.get("/students/branch-stats")
@admin_required
def student_branch_stats():
    result = []
    for branch in Branch.query.order_by(Branch.code).all():
        result.append(
            {
                "code": branch.code,
                "name": branch.name,
                "count": Student.query.filter_by(branch_id=branch.id).count(),
            }
        )
    return jsonify(result)


@admin_students.get("/students/stats")
@admin_required
def student_stats():
    total = Student.query.count()
    active = Student.query.filter_by(account_status="ACTIVE").count()
    branches = [
        {
            "code": branch.code,
            "name": branch.name,
            "count": Student.query.filter_by(branch_id=branch.id).count(),
        }
        for branch in Branch.query.order_by(Branch.code).all()
    ]
    return jsonify(
        {
            "total": total,
            "active": active,
            "branchCount": len(branches),
            "branches": branches,
        }
    )


def _spreadsheet_safe_cell(value):
    if not isinstance(value, str):
        return value
    formula_prefix = value.lstrip(" \t\r\n\v\f").startswith(("=", "+", "-", "@"))
    control_prefix = value.startswith(("\t", "\r", "\n"))
    return "'" + value if formula_prefix or control_prefix else value


@admin_students.get("/students")
@admin_required
def list_students():
    query = Student.query.join(Branch)
    search = request.args.get("search", "").strip()
    branch = request.args.get("branch", "").strip()
    division = request.args.get("division", "").strip()
    status = request.args.get("status", "").strip().upper()
    registration_status = request.args.get("registration_status", "").strip().upper()
    academic_year = request.args.get("academic_year", "").strip()
    semester = request.args.get("semester", "").strip()
    sort = request.args.get("sort", "roll_number")
    direction = request.args.get("direction", "asc")
    if search:
        term = "%{}%".format(search.replace("%", r"\%").replace("_", r"\_"))
        query = query.filter(
            or_(
                Student.full_name.ilike(term, escape="\\"),
                Student.roll_number.ilike(term, escape="\\"),
                Student.student_id.ilike(term, escape="\\"),
            )
        )
    if branch:
        query = query.filter(Branch.code == branch.upper())
    if division:
        query = query.filter(Student.division == division.upper())
    if academic_year:
        query = query.filter(Student.academic_year == academic_year)
    if status:
        if status not in _ALLOWED_STATUSES:
            return jsonify(message="Account status filter is invalid."), 400
        query = query.filter(Student.account_status == status)
    if registration_status:
        if registration_status not in _ALLOWED_REGISTRATION_STATUSES:
            return jsonify(message="Registration status filter is invalid."), 400
        query = query.filter(Student.registration_status == registration_status)
    if semester:
        if not semester.isdigit() or not 1 <= int(semester) <= 8:
            return jsonify(message="Semester filter must be between 1 and 8."), 400
        query = query.filter(Student.semester == int(semester))

    sort_columns = {
        "name": Student.full_name,
        "roll_number": Student.roll_number,
    }
    if sort not in sort_columns or direction not in {"asc", "desc"}:
        return jsonify(message="Sort settings are invalid."), 400
    order_column = sort_columns[sort]
    query = query.order_by(
        order_column.desc() if direction == "desc" else order_column.asc(),
        Student.id.asc(),
    )

    try:
        page = int(request.args.get("page", "1"))
        per_page = int(request.args.get("per_page", "25"))
    except ValueError:
        return jsonify(message="Pagination values must be whole numbers."), 400
    if page < 1 or per_page < 1 or per_page > 100:
        return jsonify(message="Page must be positive and page size must be 1-100."), 400

    pagination = query.paginate(page=page, per_page=per_page, error_out=False)
    return jsonify(
        {
            "items": [_serialize_student(student) for student in pagination.items],
            "page": pagination.page,
            "perPage": pagination.per_page,
            "total": pagination.total,
            "pages": pagination.pages,
        }
    )


@admin_students.get("/students/<int:student_id>")
@admin_required
def get_student(student_id):
    student = db.session.get(Student, student_id)
    if student is None:
        return jsonify(message="Student record was not found."), 404
    return jsonify(_serialize_student(student))


@admin_students.post("/students")
@admin_required
def create_student():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    try:
        values = _student_payload(request.get_json(silent=True))
    except ValueError as error:
        return jsonify(message=str(error)), 400

    user = User(
        username=values["roll_number"],
        email=values["college_email"],
        password_hash=None,
        role="STUDENT",
        is_active=values["account_status"] == "ACTIVE",
    )
    student = Student(
        user=user,
        student_id=values["student_id"],
        roll_number=values["roll_number"],
        full_name=values["full_name"],
        gender=values["gender"],
        course=values["course"],
        branch=values["branch"],
        admission_year=values["admission_year"],
        academic_year=values["academic_year"],
        current_year=values["current_year"] or "",
        semester=values["semester"],
        division=values["division"],
        date_of_birth=values["date_of_birth"],
        college_email=values["college_email"],
        contact_number=values["contact_number"],
        address=values["address"] or "",
        city=values["city"] or "",
        state=values["state"] or "",
        pin_code=values["pin_code"] or "",
        academic_session=values["academic_session"] or "",
        college_name=values["college_name"],
        profile_photo=values["profile_photo"],
        account_status=values["account_status"],
    )
    db.session.add(student)
    try:
        db.session.flush()
        _audit("student.created", student, {"rollNumber": student.roll_number})
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return jsonify(message="Student ID, roll number, username or email already exists."), 409
    return jsonify(_serialize_student(student)), 201


@admin_students.put("/students/<int:student_id>")
@admin_required
def update_student(student_id):
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    student = db.session.get(Student, student_id)
    if student is None:
        return jsonify(message="Student record was not found."), 404
    try:
        values = _student_payload(request.get_json(silent=True), existing=student)
    except ValueError as error:
        return jsonify(message=str(error)), 400

    previous_roll = student.roll_number
    for key in (
        "student_id",
        "full_name",
        "roll_number",
        "gender",
        "course",
        "admission_year",
        "academic_year",
        "current_year",
        "semester",
        "division",
        "date_of_birth",
        "college_email",
        "contact_number",
        "address",
        "city",
        "state",
        "pin_code",
        "academic_session",
        "college_name",
        "profile_photo",
        "account_status",
    ):
        setattr(student, key, values[key])
    student.branch = values["branch"]
    student.user.username = student.roll_number
    student.user.email = student.college_email
    student.user.is_active = student.account_status == "ACTIVE"
    try:
        _audit(
            "student.updated",
            student,
            {"previousRollNumber": previous_roll, "rollNumber": student.roll_number},
        )
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return jsonify(message="Student ID, roll number, username or email already exists."), 409
    return jsonify(_serialize_student(student))


@admin_students.patch("/students/<int:student_id>/status")
@admin_required
def set_student_status(student_id):
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    status = payload.get("accountStatus") if isinstance(payload, dict) else None
    if not isinstance(status, str) or status.upper() not in _ALLOWED_STATUSES:
        return jsonify(message="Account status must be ACTIVE or INACTIVE."), 400
    student = db.session.get(Student, student_id)
    if student is None:
        return jsonify(message="Student record was not found."), 404
    student.account_status = status.upper()
    student.user.is_active = status.upper() == "ACTIVE"
    _audit("student.status_changed", student, {"accountStatus": student.account_status})
    db.session.commit()
    return jsonify(_serialize_student(student))


@admin_students.delete("/students/<int:student_id>")
@admin_required
def deactivate_student(student_id):
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    student = db.session.get(Student, student_id)
    if student is None:
        return jsonify(message="Student record was not found."), 404
    student.account_status = "INACTIVE"
    student.user.is_active = False
    _audit("student.deactivated", student, {"rollNumber": student.roll_number})
    db.session.commit()
    return "", 204


_EXPORT_COLUMNS = (
    ("Student ID", lambda student: student.student_id),
    ("Roll Number", lambda student: student.roll_number),
    ("Full Name", lambda student: student.full_name),
    ("Gender", lambda student: student.gender or ""),
    ("Course", lambda student: student.course),
    ("Branch", lambda student: student.branch.code),
    ("Academic Year", lambda student: student.academic_year),
    ("Admission Year", lambda student: student.admission_year),
    ("Current Year", lambda student: student.current_year),
    ("Semester", lambda student: student.semester),
    ("Division", lambda student: student.division),
    ("Date of Birth", lambda student: student.date_of_birth.isoformat()),
    ("College Email", lambda student: student.college_email),
    ("Contact Number", lambda student: student.contact_number),
    ("Address", lambda student: student.address),
    ("City", lambda student: student.city),
    ("State", lambda student: student.state),
    ("PIN Code", lambda student: student.pin_code),
    ("Academic Session", lambda student: student.academic_session),
    ("College Name", lambda student: student.college_name),
    ("Account Status", lambda student: student.account_status),
    ("Registration Status", lambda student: student.registration_status),
)


def _filtered_student_query():
    query = Student.query.join(Branch)
    branch = request.args.get("branch", "").strip()
    semester = request.args.get("semester", "").strip()
    academic_year = request.args.get("academic_year", "").strip()
    if branch:
        query = query.filter(Branch.code == branch.upper())
    if semester:
        if not semester.isdigit() or not 1 <= int(semester) <= 8:
            raise ValueError("Semester filter must be between 1 and 8.")
        query = query.filter(Student.semester == int(semester))
    if academic_year:
        if not _ACADEMIC_YEAR_PATTERN.fullmatch(academic_year):
            raise ValueError("Academic year filter must use YYYY-YY.")
        query = query.filter(Student.academic_year == academic_year)
    return query


@admin_students.get("/students/export.csv")
@admin_required
def export_students():
    scope = request.args.get("scope", "all")
    try:
        if scope == "selected":
            raw_ids = request.args.get("ids", "")
            parts = raw_ids.split(",") if raw_ids else []
            if not parts or len(parts) > 500 or any(not item.isdigit() for item in parts):
                return jsonify(message="Select between 1 and 500 student records to export."), 400
            query = Student.query.join(Branch).filter(
                Student.id.in_({int(item) for item in parts})
            )
        elif scope == "filtered":
            query = _filtered_student_query()
        elif scope == "all":
            query = Student.query.join(Branch)
        else:
            return jsonify(message="Export scope is invalid."), 400
    except ValueError as error:
        return jsonify(message=str(error)), 400

    students = query.order_by(Student.roll_number).all()
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow([header for header, _ in _EXPORT_COLUMNS])
    for student in students:
        writer.writerow(
            [
                _spreadsheet_safe_cell(value)
                for _, field in _EXPORT_COLUMNS
                for value in [field(student)]
            ]
        )
    response = make_response("\ufeff" + output.getvalue())
    response.headers["Content-Type"] = "text/csv; charset=utf-8"
    response.headers["Content-Disposition"] = 'attachment; filename="ehsa-students.csv"'
    response.headers["Cache-Control"] = "private, no-store"
    return response


@admin_students.get("/students/import-template.xlsx")
@admin_required
def download_import_template():
    labels = [
        "Student ID",
        "Roll Number",
        "Full Name",
        "Gender",
        "Course",
        "Branch",
        "Academic Year",
        "Admission Year",
        "Current Year",
        "Semester",
        "Division",
        "Date of Birth",
        "College Email",
        "Contact Number",
        "Address",
        "City",
        "State",
        "PIN Code",
        "Academic Session",
        "College Name",
    ]
    workbook = Workbook(write_only=True)
    worksheet = workbook.create_sheet("Students")
    worksheet.append(labels)
    output = io.BytesIO()
    workbook.save(output)
    output.seek(0)
    response = send_file(
        output,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        as_attachment=True,
        download_name="ehsa-student-import-template.xlsx",
    )
    response.headers["Cache-Control"] = "private, no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


def _import_serializer():
    return URLSafeTimedSerializer(current_app.secret_key, salt="ehsa-student-import-v1")


def _token_admin():
    return str(g.admin.get("email") or "").casefold()


def _verify_preview_token(token):
    if not isinstance(token, str) or not token:
        raise ValueError("Preview the file again before importing.")
    try:
        claims = _import_serializer().loads(token, max_age=_IMPORT_TOKEN_MAX_AGE)
    except SignatureExpired as error:
        raise ValueError("The preview expired. Preview the file again.") from error
    except BadSignature as error:
        raise ValueError("Import preview could not be verified.") from error
    if not isinstance(claims, dict) or claims.get("admin") != _token_admin():
        raise ValueError("Import preview belongs to a different administrator.")
    if not isinstance(claims.get("rowNumbers"), list):
        raise ValueError("Import preview is invalid.")
    return claims


def _row_numbers(rows, expected):
    if not isinstance(rows, list) or len(rows) != len(expected):
        raise ValueError("Student rows do not match the reviewed preview.")
    actual = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Each student row must be an object.")
        source_row = row.get("sourceRow")
        if isinstance(source_row, bool) or not isinstance(source_row, int):
            raise ValueError("Student source row is invalid.")
        actual.append(source_row)
    if len(set(actual)) != len(actual) or set(actual) != set(expected):
        raise ValueError("Student rows do not match the reviewed preview.")
    return actual


def _existing_student_keys():
    student_rows = Student.query.with_entities(
        Student.student_id,
        Student.roll_number,
        Student.college_email,
    ).all()
    user_rows = User.query.with_entities(User.username, User.email).all()
    return (
        {str(row.student_id).casefold() for row in student_rows},
        {str(row.roll_number).casefold() for row in student_rows}
        | {str(row.username).casefold() for row in user_rows if row.username},
        {str(row.college_email).casefold() for row in student_rows}
        | {str(row.email).casefold() for row in user_rows if row.email},
    )


def _validated_import_values(values):
    if not isinstance(values, dict) or set(values) - set(IMPORT_FIELDS):
        raise ValueError("Student row contains an unsupported field.")
    payload = {field: values.get(field, "") for field in IMPORT_FIELDS}
    payload["branch_code"] = payload.pop("branch")
    payload["date_of_birth"] = payload.pop("date_of_birth")
    payload["admission_year"] = payload.get("admission_year")
    payload["semester"] = payload.get("semester")
    payload["college_name"] = payload.get("college_name") or current_app.config["COLLEGE_NAME"]
    checked = _student_payload(payload)
    normalized = {
        field: values.get(field, "")
        for field in IMPORT_FIELDS
    }
    normalized.update(
        {
            "student_id": checked["student_id"],
            "roll_number": checked["roll_number"],
            "full_name": checked["full_name"],
            "gender": checked["gender"] or "",
            "course": checked["course"],
            "branch": checked["branch"].code,
            "academic_year": checked["academic_year"],
            "admission_year": checked["admission_year"],
            "current_year": checked["current_year"] or "",
            "semester": checked["semester"],
            "division": checked["division"],
            "date_of_birth": checked["date_of_birth"].isoformat(),
            "college_email": checked["college_email"],
            "contact_number": checked["contact_number"],
            "address": checked["address"] or "",
            "city": checked["city"] or "",
            "state": checked["state"] or "",
            "pin_code": checked["pin_code"] or "",
            "academic_session": checked["academic_session"] or "",
            "college_name": checked["college_name"],
        }
    )
    return checked, normalized


def _assess_import_rows(rows, formula_fields_by_row=None):
    existing_student_ids, existing_roll_numbers, existing_emails = _existing_student_keys()
    seen_student_ids = set()
    seen_roll_numbers = set()
    seen_emails = set()
    assessed = []
    for row in rows:
        source_row = row["sourceRow"]
        values = row.get("values")
        errors = []
        if formula_fields_by_row and formula_fields_by_row.get(source_row):
            for field in formula_fields_by_row[source_row]:
                errors.append(
                    "{} contains a spreadsheet formula; replace it with plain text.".format(
                        field.replace("_", " ").title()
                    )
                )
        checked = None
        normalized = values if isinstance(values, dict) else {}
        try:
            checked, normalized = _validated_import_values(values)
        except ValueError as error:
            errors.append(str(error))

        duplicates = []
        if checked is not None and not errors:
            student_key = checked["student_id"].casefold()
            roll_key = checked["roll_number"].casefold()
            email_key = checked["college_email"].casefold()
            if student_key in existing_student_ids or student_key in seen_student_ids:
                duplicates.append("Student ID already exists in the database or file.")
            if roll_key in existing_roll_numbers or roll_key in seen_roll_numbers:
                duplicates.append("Roll number already exists in the database or file.")
            if email_key in existing_emails or email_key in seen_emails:
                duplicates.append("College email already exists in the database or file.")
            seen_student_ids.add(student_key)
            seen_roll_numbers.add(roll_key)
            seen_emails.add(email_key)

        status = "duplicate" if duplicates else "invalid" if errors else "valid"
        assessed.append(
            {
                "sourceRow": source_row,
                "values": normalized,
                "status": status,
                "errors": errors,
                "duplicateReasons": duplicates,
                "formulaFields": (
                    formula_fields_by_row.get(source_row, [])
                    if formula_fields_by_row
                    else []
                ),
                "include": True,
            }
        )
    return assessed


def _preview_response(filename, file_size, token, rows):
    missing_required_fields = sum(
        1
        for row in rows
        for field in _REQUIRED_IMPORT_FIELDS
        if not str((row.get("values") or {}).get(field, "")).strip()
    )
    return {
        "filename": filename,
        "fileSize": file_size,
        "previewToken": token,
        "total": len(rows),
        "valid": sum(row["status"] == "valid" for row in rows),
        "invalid": sum(row["status"] == "invalid" for row in rows),
        "duplicates": sum(row["status"] == "duplicate" for row in rows),
        "missingRequiredFields": missing_required_fields,
        "rows": rows,
    }


@admin_students.post("/students/import/preview")
@admin_required
def preview_student_import():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    request.max_content_length = _MAX_IMPORT_REQUEST_BYTES
    uploaded = request.files.get("file")
    if uploaded is None or not uploaded.filename:
        return jsonify(message="Choose an Excel, CSV, or PDF file to import."), 400
    filename = secure_filename(uploaded.filename)
    if not filename:
        return jsonify(message="The uploaded filename is invalid."), 400
    if Path(filename).suffix.lower() not in {".csv", ".xlsx", ".xls", ".pdf"}:
        return jsonify(message="Choose an Excel (.xlsx or .xls), CSV, or PDF file."), 415
    file_bytes = uploaded.stream.read(_MAX_IMPORT_BYTES + 1)
    if len(file_bytes) > _MAX_IMPORT_BYTES:
        return jsonify(message="Student import files must be 5 MB or smaller."), 413
    try:
        headers, records = read_student_file(file_bytes, filename)
        if not headers or not any(headers):
            return jsonify(message="The first row must contain column headers."), 400
        if len(headers) > 100:
            return jsonify(message="The file can contain at most 100 columns."), 400
        raw_mapping = request.form.get("mapping")
        if raw_mapping:
            try:
                mapping = validate_mapping(json.loads(raw_mapping), headers)
            except json.JSONDecodeError as error:
                raise ValueError("Column mapping is not valid JSON.") from error
        else:
            mapping = validate_mapping(suggest_mapping(headers), headers)
        mapped_rows = map_student_rows(headers, records, mapping)
        if not mapped_rows:
            return jsonify(message="The file contains no student records."), 400
        row_numbers = [row["sourceRow"] for row in mapped_rows]
        formulas = {
            row["sourceRow"]: row["formulaFields"]
            for row in mapped_rows
            if row["formulaFields"]
        }
        claims = {
            "admin": _token_admin(),
            "filename": filename,
            "digest": hashlib.sha256(file_bytes).hexdigest(),
            "mapping": mapping,
            "rowNumbers": row_numbers,
            "formulaFields": formulas,
        }
        token = _import_serializer().dumps(claims)
        assessed = _assess_import_rows(mapped_rows, formulas)
    except ValueError as error:
        return jsonify(message=str(error)), 400
    return jsonify(
        _preview_response(filename, len(file_bytes), token, assessed)
        | {
            "headers": [
                {"index": index, "label": header or "Column {}".format(index + 1)}
                for index, header in enumerate(headers)
            ],
            "mapping": mapping,
        }
    )


def _rows_from_request(payload, claims):
    rows = payload.get("rows") if isinstance(payload, dict) else None
    expected = claims["rowNumbers"]
    _row_numbers(rows, expected)
    default_formulas = {
        int(row_number): fields
        for row_number, fields in claims.get("formulaFields", {}).items()
    }
    formulas = {}
    normalized_rows = []
    for row in rows:
        include = row.get("include", True)
        if not isinstance(include, bool):
            raise ValueError("Row inclusion choices must be true or false.")
        formula_fields = row.get(
            "formulaFields",
            default_formulas.get(row["sourceRow"], []),
        )
        if (
            not isinstance(formula_fields, list)
            or any(field not in IMPORT_FIELDS for field in formula_fields)
        ):
            raise ValueError("Spreadsheet formula fields are invalid.")
        if formula_fields:
            formulas[row["sourceRow"]] = formula_fields
        normalized_rows.append(
            {
                "sourceRow": row["sourceRow"],
                "values": row.get("values"),
                "formulaFields": formula_fields,
                "include": include,
            }
        )
    return normalized_rows, formulas


@admin_students.post("/students/import/validate")
@admin_required
def validate_student_import():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    try:
        if not isinstance(payload, dict):
            raise ValueError("Send the reviewed student rows.")
        claims = _verify_preview_token(payload.get("previewToken"))
        rows, formulas = _rows_from_request(payload, claims)
        assessed = _assess_import_rows(rows, formulas)
        for row in assessed:
            submitted = next(item for item in rows if item["sourceRow"] == row["sourceRow"])
            row["include"] = submitted["include"]
    except ValueError as error:
        return jsonify(message=str(error)), 400
    return jsonify(_preview_response(claims["filename"], 0, payload["previewToken"], assessed))


def _new_imported_student(values):
    user = User(
        username=values["roll_number"],
        email=values["college_email"],
        password_hash=None,
        role="STUDENT",
        is_active=False,
    )
    return Student(
        user=user,
        student_id=values["student_id"],
        roll_number=values["roll_number"],
        full_name=values["full_name"],
        gender=values["gender"],
        course=values["course"],
        branch=values["branch"],
        admission_year=values["admission_year"],
        academic_year=values["academic_year"],
        current_year=values["current_year"] or "",
        semester=values["semester"],
        division=values["division"],
        date_of_birth=values["date_of_birth"],
        college_email=values["college_email"],
        contact_number=values["contact_number"],
        address=values["address"] or "",
        city=values["city"] or "",
        state=values["state"] or "",
        pin_code=values["pin_code"] or "",
        academic_session=values["academic_session"] or "",
        college_name=values["college_name"],
        profile_photo="/assets/images/demo-student-avatar.svg",
        account_status="INACTIVE",
        registration_status="PENDING",
    )


@admin_students.post("/students/import/commit")
@admin_required
def commit_student_import():
    origin_error = _same_origin_write()
    if origin_error:
        return origin_error
    payload = request.get_json(silent=True)
    try:
        if not isinstance(payload, dict):
            raise ValueError("Send the reviewed student rows.")
        claims = _verify_preview_token(payload.get("previewToken"))
        rows, formulas = _rows_from_request(payload, claims)
        assessed = _assess_import_rows(rows, formulas)
        include_by_row = {row["sourceRow"]: row["include"] for row in rows}

        imported_count = 0
        duplicate_count = 0
        error_report = []
        for row in assessed:
            source_row = row["sourceRow"]
            if not include_by_row[source_row]:
                error_report.append(
                    {
                        "row": source_row,
                        "status": "excluded",
                        "errors": ["Excluded by administrator."],
                    }
                )
                continue
            if row["status"] == "duplicate":
                duplicate_count += 1
                error_report.append(
                    {
                        "row": source_row,
                        "status": "duplicate",
                        "errors": row["duplicateReasons"],
                    }
                )
                continue
            if row["status"] != "valid":
                error_report.append(
                    {
                        "row": source_row,
                        "status": "failed",
                        "errors": row["errors"],
                    }
                )
                continue
            checked, _ = _validated_import_values(row["values"])
            try:
                with db.session.begin_nested():
                    student = _new_imported_student(checked)
                    db.session.add(student)
                    db.session.flush()
                _audit(
                    "student.bulk_imported",
                    student,
                    {"rollNumber": student.roll_number},
                )
                imported_count += 1
            except IntegrityError:
                duplicate_count += 1
                error_report.append(
                    {
                        "row": source_row,
                        "status": "duplicate",
                        "errors": ["A student ID, roll number, or email was added concurrently."],
                    }
                )

        batch = StudentImportBatch(
            filename=claims["filename"],
            imported_by=(
                g.admin.get("full_name")
                or g.admin.get("email")
                or "Administrator"
            ),
            total_records=len(rows),
            imported_count=imported_count,
            duplicate_count=duplicate_count,
            failed_count=len(error_report) - duplicate_count,
            error_report=error_report,
        )
        db.session.add(batch)
        db.session.flush()
        db.session.add(
            AuditLog(
                user_id=None,
                action="students.bulk_import_completed",
                entity_type="student_import_batch",
                entity_id=str(batch.id),
                ip_address=request.remote_addr,
                details={
                    "total": batch.total_records,
                    "imported": batch.imported_count,
                    "duplicates": batch.duplicate_count,
                    "failed": batch.failed_count,
                },
            )
        )
        db.session.commit()
    except ValueError as error:
        db.session.rollback()
        return jsonify(message=str(error)), 400
    except IntegrityError:
        db.session.rollback()
        current_app.logger.exception("Student bulk import transaction failed.")
        return jsonify(message="Student import could not be committed. No records were saved."), 409
    except SQLAlchemyError:
        db.session.rollback()
        current_app.logger.exception("Student import database transaction failed.")
        return jsonify(message="Student import could not be saved. No records were committed."), 503
    return jsonify(
        {
            "batchId": batch.id,
            "filename": batch.filename,
            "total": batch.total_records,
            "imported": batch.imported_count,
            "duplicates": batch.duplicate_count,
            "failed": batch.failed_count,
            "errorReportUrl": (
                "/api/admin/students/import-history/{}/errors.csv".format(batch.id)
                if error_report
                else None
            ),
        }
    ), 201


@admin_students.get("/students/import-history")
@admin_required
def student_import_history():
    try:
        page = int(request.args.get("page", "1"))
        per_page = int(request.args.get("per_page", "20"))
    except ValueError:
        return jsonify(message="Pagination values must be whole numbers."), 400
    if page < 1 or per_page < 1 or per_page > 100:
        return jsonify(message="Page must be positive and page size must be 1-100."), 400
    pagination = StudentImportBatch.query.order_by(
        StudentImportBatch.created_at.desc(),
        StudentImportBatch.id.desc(),
    ).paginate(page=page, per_page=per_page, error_out=False)
    return jsonify(
        {
            "items": [
                {
                    "id": batch.id,
                    "filename": batch.filename,
                    "createdAt": batch.created_at.isoformat() if batch.created_at else None,
                    "adminName": batch.imported_by,
                    "total": batch.total_records,
                    "imported": batch.imported_count,
                    "duplicates": batch.duplicate_count,
                    "failed": batch.failed_count,
                    "errorReportUrl": (
                        "/api/admin/students/import-history/{}/errors.csv".format(batch.id)
                        if batch.error_report
                        else None
                    ),
                }
                for batch in pagination.items
            ],
            "page": pagination.page,
            "pages": pagination.pages,
            "total": pagination.total,
        }
    )


@admin_students.get("/students/import-history/<int:batch_id>/errors.csv")
@admin_required
def download_import_error_report(batch_id):
    batch = db.session.get(StudentImportBatch, batch_id)
    if batch is None:
        return jsonify(message="Import history record was not found."), 404
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Source row", "Result", "Errors"])
    for item in batch.error_report or []:
        writer.writerow(
            [
                item.get("row", ""),
                item.get("status", ""),
                _spreadsheet_safe_cell("; ".join(item.get("errors", []))),
            ]
        )
    response = make_response("\ufeff" + output.getvalue())
    response.headers["Content-Type"] = "text/csv; charset=utf-8"
    response.headers["Content-Disposition"] = (
        'attachment; filename="student-import-{}-errors.csv"'.format(batch.id)
    )
    response.headers["Cache-Control"] = "private, no-store"
    return response
