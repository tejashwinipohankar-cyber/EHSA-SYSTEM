import csv
import hashlib
import io
import json
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path

from openpyxl import Workbook, load_workbook
from reportlab.lib import colors
from reportlab.lib.pagesizes import A3, landscape
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet

from backend.app import create_app
from backend.app.extensions import db
from backend.app.models import Branch, Student, StudentImportBatch, User


class AdminStudentApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory(
            prefix="ehsa-admin-students-"
        )
        sqlite_path = Path(self.temporary_directory.name) / "legacy-auth.sqlite"
        self.app = create_app(
            {
                "TESTING": True,
                "EHSA_DB_PATH": str(sqlite_path),
                "EHSA_ADMIN_DB_PATH": str(sqlite_path),
                "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            }
        )
        self.context = self.app.app_context()
        self.context.push()
        db.create_all()
        db.session.add(
            Branch(code="CSE", name="Computer Science and Engineering")
        )
        db.session.commit()
        self.client = self.app.test_client()
        self.headers = {
            "X-Test-Admin": "1",
            "Origin": "http://localhost:3000",
            "X-Forwarded-Host": "localhost:3000",
            "X-Forwarded-Proto": "http",
        }

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.context.pop()
        self.temporary_directory.cleanup()

    def sample_student(self, **overrides):
        values = {
            "student_id": "GWCET-2024-CSE-001",
            "full_name": "Aarav Demo",
            "roll_number": "24CSE001",
            "branch_code": "CSE",
            "admission_year": 2024,
            "academic_year": "2026-27",
            "current_year": "Third Year",
            "semester": 5,
            "division": "A",
            "date_of_birth": "2004-03-10",
            "college_email": "24cse001@student.demo.gwcet.example",
            "contact_number": "+91-00000-00001",
            "college_name": "Govindrao Wanjari College of Engineering and Technology, Nagpur",
        }
        values.update(overrides)
        return values

    def make_pdf_table(self, rows):
        output = io.BytesIO()
        document = SimpleDocTemplate(
            output,
            pagesize=landscape(A3),
            leftMargin=24,
            rightMargin=24,
        )
        table = Table(
            rows,
            colWidths=[100, 85, 100, 50, 80, 65, 75, 45, 50, 80, 140, 110, 110],
            repeatRows=1,
        )
        table.setStyle(
            TableStyle(
                [
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.black),
                    ("FONTSIZE", (0, 0), (-1, -1), 7),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ]
            )
        )
        document.build([table])
        return output.getvalue()

    def test_pdf_import_validates_duplicates_and_commits_student_records(self):
        db.session.add(
            Branch(code="ENTC", name="Electronics and Telecommunication Engineering")
        )
        db.session.commit()
        headers = [
            "Student ID", "Roll Number", "Full Name", "Branch", "Academic Year",
            "Admission Year", "Current Year", "Semester", "Division",
            "Date of Birth", "College Email", "Contact Number", "College Name",
        ]
        base = [
            "GWCET-2026-ENTC-901", "26ENTC901", "Aarav Kulkarni", "ENTC",
            "2026-27", "2026", "First Year", "1", "A", "2008-05-14",
            "26entc901@student.demo.gwcet.example", "+91-00000-00901",
            "Demo College",
        ]
        duplicate = list(base)
        duplicate[0] = "GWCET-2026-ENTC-902"
        duplicate[2] = "Diya Sharma"
        duplicate[10] = "26entc902@student.demo.gwcet.example"
        duplicate[11] = "+91-00000-00902"
        invalid = list(base)
        invalid[0] = "GWCET-2026-ENTC-903"
        invalid[1] = "26ENTC903"
        invalid[9] = "not-a-date"
        invalid[10] = "26entc903@student.demo.gwcet.example"
        invalid[11] = "+91-00000-00903"
        pdf_bytes = self.make_pdf_table([headers, base, duplicate, invalid])

        preview = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(pdf_bytes), "entc-students.pdf")},
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(preview.status_code, 200, preview.get_data(as_text=True))
        self.assertEqual(preview.json["valid"], 1)
        self.assertEqual(preview.json["duplicates"], 1)
        self.assertEqual(preview.json["invalid"], 1)
        self.assertEqual(
            preview.json["rows"][0]["values"]["date_of_birth"], "2008-05-14"
        )

        committed = self.client.post(
            "/api/admin/students/import/commit",
            json={
                "previewToken": preview.json["previewToken"],
                "rows": preview.json["rows"],
            },
            headers=self.headers,
        )
        self.assertEqual(committed.status_code, 201, committed.get_data(as_text=True))
        self.assertEqual(committed.json["imported"], 1)
        self.assertEqual(committed.json["duplicates"], 1)
        student = Student.query.filter_by(roll_number="26ENTC901").one()
        self.assertEqual(student.date_of_birth.isoformat(), "2008-05-14")
        self.assertEqual(student.registration_status, "PENDING")
        self.assertEqual(student.account_status, "INACTIVE")
        self.assertEqual(Student.query.count(), 1)

    def test_pdf_import_rejects_headerless_or_scanned_content(self):
        output = io.BytesIO()
        document = Canvas(output)
        document.drawString(40, 700, "A scanned student list")
        document.save()
        response = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(output.getvalue()), "scanned-list.pdf")},
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("selectable text", response.json["message"].lower())

    def test_branch_sample_pdf_preview_shows_roll_numbers_without_importing(self):
        db.session.add_all(
            [
                Branch(code="AIML", name="Artificial Intelligence and Machine Learning"),
                Branch(code="DS", name="Data Science"),
            ]
        )
        db.session.commit()
        headers = [
            "STUDENT", "ROLL NUMBER", "BRANCH", "SEMESTER", "DIVISION",
            "DATE OF BIRTH",
        ]
        pages = landscape(A3)
        output = io.BytesIO()
        document = SimpleDocTemplate(output, pagesize=pages, leftMargin=24, rightMargin=24)
        column_widths = [180, 100, 80, 80, 80, 100]
        style = TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.4, colors.black),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
            ]
        )
        story = [
            Paragraph("AIML BRANCH - 30 STUDENTS", getSampleStyleSheet()["Heading2"]),
            Table(
                [headers, ["Aarav Patil", "AIML001", "AIML", "3", "A", "14-02-2006"]],
                colWidths=column_widths,
                repeatRows=1,
                style=style,
            ),
            PageBreak(),
            Paragraph("CSE-DS BRANCH - 30 STUDENTS", getSampleStyleSheet()["Heading2"]),
            Table(
                [headers, ["Aarav Pawar", "CSEDS001", "CSE-DS", "3", "A", "05-11-2005"]],
                colWidths=column_widths,
                repeatRows=1,
                style=style,
            ),
            Paragraph(
                "Important: fictional demo data for software testing only.",
                getSampleStyleSheet()["Normal"],
            ),
        ]
        document.build(story)

        preview = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(output.getvalue()), "branch-samples.pdf")},
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(preview.status_code, 200, preview.get_data(as_text=True))
        self.assertEqual(preview.json["total"], 2)
        self.assertEqual(preview.json["valid"], 0)
        self.assertEqual(preview.json["invalid"], 2)
        self.assertEqual(preview.json["rows"][0]["values"]["full_name"], "Aarav Patil")
        self.assertEqual(preview.json["rows"][0]["values"]["roll_number"], "AIML001")
        self.assertEqual(preview.json["rows"][1]["values"]["full_name"], "Aarav Pawar")
        self.assertEqual(preview.json["rows"][1]["values"]["roll_number"], "CSEDS001")
        self.assertEqual(preview.json["rows"][1]["values"]["branch"], "DS")
        self.assertEqual(Student.query.count(), 0)

    def test_student_crud_and_filters_use_database_records(self):
        unauthorized = self.client.get("/api/admin/students")
        self.assertEqual(unauthorized.status_code, 401)

        created = self.client.post(
            "/api/admin/students",
            json=self.sample_student(),
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201)
        self.assertNotIn("passwordHash", created.json)
        student_id = created.json["id"]

        listing = self.client.get(
            "/api/admin/students?branch=CSE&semester=5&search=24CSE001",
            headers=self.headers,
        )
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(listing.json["total"], 1)
        self.assertEqual(listing.json["items"][0]["studentId"], "GWCET-2024-CSE-001")

        updated = self.client.patch(
            "/api/admin/students/{}/status".format(student_id),
            json={"accountStatus": "INACTIVE"},
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json["accountStatus"], "INACTIVE")

    def test_duplicate_roll_and_cross_origin_write_are_rejected(self):
        first = self.client.post(
            "/api/admin/students",
            json=self.sample_student(),
            headers=self.headers,
        )
        self.assertEqual(first.status_code, 201)
        duplicate = self.client.post(
            "/api/admin/students",
            json=self.sample_student(
                student_id="GWCET-2024-CSE-002",
                college_email="24cse002@student.demo.gwcet.example",
            ),
            headers=self.headers,
        )
        self.assertEqual(duplicate.status_code, 409)

        bad_origin = self.client.post(
            "/api/admin/students",
            json=self.sample_student(
                roll_number="24CSE002",
                student_id="GWCET-2024-CSE-002",
                college_email="24cse002@student.demo.gwcet.example",
            ),
            headers={
                **self.headers,
                "Origin": "https://untrusted.example",
            },
        )
        self.assertEqual(bad_origin.status_code, 403)

    def test_co_admin_session_is_limited_to_approved_flask_modules(self):
        token = "A" * 43
        token_hash = hashlib.sha256(token.encode("ascii")).hexdigest()
        connection = sqlite3.connect(str(self.app.config["EHSA_ADMIN_DB_PATH"]))
        try:
            connection.executescript(
                """
                CREATE TABLE admins (
                    id INTEGER PRIMARY KEY,
                    email TEXT NOT NULL,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL,
                    status TEXT NOT NULL,
                    permissions TEXT NOT NULL,
                    disabled_at TEXT
                );
                CREATE TABLE admin_sessions (
                    token_hash TEXT PRIMARY KEY,
                    admin_id INTEGER NOT NULL,
                    expires_at INTEGER NOT NULL,
                    created_at TEXT NOT NULL
                );
                """
            )
            connection.execute(
                """
                INSERT INTO admins (id, email, full_name, role, status, permissions, disabled_at)
                VALUES (1, ?, ?, 'CO_ADMIN', 'ACTIVE', ?, NULL)
                """,
                ("co-admin@example.invalid", "Co-Admin", json.dumps(["students"])),
            )
            connection.execute(
                "INSERT INTO admin_sessions VALUES (?, 1, ?, ?)",
                (token_hash, int(time.time() * 1000) + 3600000, "2026-01-01"),
            )
            connection.commit()
        finally:
            connection.close()

        cookie_name = self.app.config["EHSA_ADMIN_COOKIE_NAME"]
        self.client.set_cookie(cookie_name, token)
        allowed = self.client.get("/api/admin/students/stats")
        self.assertEqual(allowed.status_code, 200, allowed.get_data(as_text=True))

        self.client.delete_cookie(cookie_name)
        self.client.set_cookie("__Host-ehsa_admin_session", token)
        secure_cookie_allowed = self.client.get("/api/admin/students/stats")
        self.assertEqual(
            secure_cookie_allowed.status_code,
            200,
            secure_cookie_allowed.get_data(as_text=True),
        )

        denied = self.client.get("/api/admin/registrations/stats")
        self.assertEqual(denied.status_code, 403)

    def test_csv_export_and_bulk_import_workflow(self):
        created = self.client.post(
            "/api/admin/students",
            json=self.sample_student(
                full_name='=HYPERLINK("https://example.invalid","Open")',
                college_name="\t=1+1",
            ),
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201)
        student = Student.query.filter_by(student_id="GWCET-2024-CSE-001").one()
        student.college_name = "\t=1+1"
        db.session.commit()
        exported = self.client.get(
            "/api/admin/students/export.csv?scope=all",
            headers=self.headers,
        )
        self.assertEqual(exported.status_code, 200)
        self.assertIn("24CSE001", exported.get_data(as_text=True))
        exported_rows = list(
            csv.reader(io.StringIO(exported.get_data(as_text=True).lstrip("\ufeff")))
        )
        self.assertEqual(
            exported_rows[1][2],
            '\'=HYPERLINK("https://example.invalid","Open")',
        )
        self.assertEqual(exported_rows[1][19], "'\t=1+1")

        csv_body = (
            "Student ID,Full Name,Roll Number,Branch,Admission Year,Academic Year,"
            "Current Year,Semester,Division,Date of Birth,College Email,"
            "Contact Number,College Name\n"
            "GWCET-2024-CSE-002,Diya Demo,24CSE002,CSE,2024,2026-27,"
            "Third Year,5,B,2004-05-12,"
            "24cse002@student.demo.gwcet.example,+91-00000-00002,"
            "Govindrao Wanjari College of Engineering and Technology, Nagpur\n"
        )
        preview = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(csv_body.encode("utf-8")), "students.csv")},
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(preview.status_code, 200, preview.get_data(as_text=True))
        self.assertEqual(preview.json["valid"], 1)
        imported = self.client.post(
            "/api/admin/students/import/commit",
            json={
                "previewToken": preview.json["previewToken"],
                "rows": preview.json["rows"],
            },
            headers=self.headers,
        )
        self.assertEqual(imported.status_code, 201, imported.get_data(as_text=True))
        self.assertEqual(imported.json["imported"], 1)
        self.assertEqual(imported.json["duplicates"], 0)
        imported_student = Student.query.filter_by(roll_number="24CSE002").one()
        self.assertEqual(imported_student.registration_status, "PENDING")
        self.assertEqual(imported_student.account_status, "INACTIVE")
        self.assertIsNone(imported_student.user.password_hash)
        self.assertFalse(imported_student.user.is_active)
        self.assertEqual(User.query.filter_by(username="24CSE002").count(), 1)
        self.assertEqual(StudentImportBatch.query.count(), 1)

    def test_import_mapping_correction_duplicates_and_history(self):
        created = self.client.post(
            "/api/admin/students",
            json=self.sample_student(),
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201)
        csv_body = (
            "Enrollment Code,Seat No,Name,Department,Academic Year,Admission Year,"
            "Current Year,Semester,Division,DOB,Email,Phone,College\n"
            "GWCET-2024-CSE-001,24CSE001,Changed Name,CSE,2026-27,2024,"
            "Third Year,5,A,2004-03-10,24cse001@student.demo.gwcet.example,"
            "+91-00000-00001,Demo College\n"
            "GWCET-2026-CSE-002,26CSE002,,CSE,2026-27,2026,"
            "First Year,1,A,2008-05-10,26cse002@student.demo.gwcet.example,"
            "+91-00000-00002,Demo College\n"
        )
        mapping = {
            "student_id": 0,
            "roll_number": 1,
            "full_name": 2,
            "branch": 3,
            "academic_year": 4,
            "admission_year": 5,
            "current_year": 6,
            "semester": 7,
            "division": 8,
            "date_of_birth": 9,
            "college_email": 10,
            "contact_number": 11,
            "college_name": 12,
        }
        preview = self.client.post(
            "/api/admin/students/import/preview",
            data={
                "file": (io.BytesIO(csv_body.encode("utf-8")), "college-export.csv"),
                "mapping": json.dumps(mapping),
            },
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(preview.status_code, 200, preview.get_data(as_text=True))
        self.assertEqual(preview.json["total"], 2)
        self.assertEqual(preview.json["duplicates"], 1)
        self.assertEqual(preview.json["invalid"], 1)
        self.assertEqual(preview.json["missingRequiredFields"], 1)

        rows = preview.json["rows"]
        rows[1]["values"]["full_name"] = "Corrected Name"
        validated = self.client.post(
            "/api/admin/students/import/validate",
            json={"previewToken": preview.json["previewToken"], "rows": rows},
            headers=self.headers,
        )
        self.assertEqual(validated.status_code, 200, validated.get_data(as_text=True))
        self.assertEqual(validated.json["valid"], 1)
        self.assertEqual(validated.json["duplicates"], 1)
        imported = self.client.post(
            "/api/admin/students/import/commit",
            json={
                "previewToken": preview.json["previewToken"],
                "rows": validated.json["rows"],
            },
            headers=self.headers,
        )
        self.assertEqual(imported.status_code, 201, imported.get_data(as_text=True))
        self.assertEqual(imported.json["imported"], 1)
        self.assertEqual(imported.json["duplicates"], 1)
        self.assertEqual(imported.json["failed"], 0)
        self.assertEqual(Student.query.count(), 2)
        self.assertEqual(
            Student.query.filter_by(student_id="GWCET-2024-CSE-001").one().full_name,
            "Aarav Demo",
        )
        self.assertEqual(
            Student.query.filter_by(roll_number="26CSE002").one().full_name,
            "Corrected Name",
        )
        stats = self.client.get("/api/admin/students/stats", headers=self.headers)
        self.assertEqual(stats.json["total"], 2)
        history = self.client.get(
            "/api/admin/students/import-history",
            headers=self.headers,
        )
        self.assertEqual(history.status_code, 200)
        self.assertEqual(history.json["items"][0]["duplicates"], 1)
        self.assertEqual(history.json["items"][0]["adminName"], "Test Admin")
        report = self.client.get(imported.json["errorReportUrl"], headers=self.headers)
        self.assertEqual(report.status_code, 200)
        self.assertIn("duplicate", report.get_data(as_text=True).lower())

    def test_xlsx_import_and_spreadsheet_formula_rejection(self):
        workbook = Workbook()
        worksheet = workbook.active
        worksheet.append(
            [
                "Student ID", "Roll Number", "Full Name", "Branch",
                "Academic Year", "Admission Year", "Current Year", "Semester",
                "Division", "Date of Birth", "College Email", "Contact Number",
                "College Name",
            ]
        )
        worksheet.append(
            [
                "GWCET-2026-CSE-003", "26CSE003", "=1+1", "CSE",
                "2026-27", 2026, "First Year", 1, "A", "2008-01-02",
                "26cse003@student.demo.gwcet.example", "+91-00000-00003",
                "Demo College",
            ]
        )
        output = io.BytesIO()
        workbook.save(output)
        preview = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(output.getvalue()), "students.xlsx")},
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(preview.status_code, 200, preview.get_data(as_text=True))
        self.assertEqual(preview.json["invalid"], 1)
        self.assertIn("formula", preview.json["rows"][0]["errors"][0].lower())
        corrected_rows = preview.json["rows"]
        corrected_rows[0]["values"]["full_name"] = "Corrected Formula Value"
        corrected_rows[0]["formulaFields"] = []
        corrected = self.client.post(
            "/api/admin/students/import/validate",
            json={
                "previewToken": preview.json["previewToken"],
                "rows": corrected_rows,
            },
            headers=self.headers,
        )
        self.assertEqual(corrected.status_code, 200, corrected.get_data(as_text=True))
        self.assertEqual(corrected.json["valid"], 1)

        template = self.client.get(
            "/api/admin/students/import-template.xlsx",
            headers=self.headers,
        )
        self.assertEqual(template.status_code, 200)
        template_workbook = load_workbook(io.BytesIO(template.data), read_only=True)
        template_headers = next(
            template_workbook.active.iter_rows(values_only=True)
        )
        self.assertEqual(len(template_headers), 20)
        template_workbook.close()

    def test_import_rejects_bad_file_type_and_untrusted_origin(self):
        bad_type = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(b"not excel"), "students.xlsx")},
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(bad_type.status_code, 400)
        bad_origin = self.client.post(
            "/api/admin/students/import/preview",
            data={"file": (io.BytesIO(b"Student ID\n"), "students.csv")},
            headers={**self.headers, "Origin": "https://untrusted.example"},
            content_type="multipart/form-data",
        )
        self.assertEqual(bad_origin.status_code, 403)

    def test_import_request_limit_allows_files_larger_than_registration_limit(self):
        csv_body = (
            "Student ID,Roll Number,Full Name,Branch,Academic Year,Admission Year,"
            "Current Year,Semester,Division,Date of Birth,College Email,"
            "Contact Number,College Name\n"
            "GWCET-2026-CSE-004,26CSE004,"
            + ("A" * 20000)
            + ",CSE,2026-27,2026,First Year,1,A,2008-01-02,"
            "26cse004@student.demo.gwcet.example,+91-00000-00004,Demo College\n"
        )
        response = self.client.post(
            "/api/admin/students/import/preview",
            data={
                "file": (
                    io.BytesIO(csv_body.encode("utf-8")),
                    "large-student-row.csv",
                )
            },
            headers=self.headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200, response.get_data(as_text=True))
        self.assertEqual(response.json["invalid"], 1)

    def test_camel_case_create_and_update_payloads_match_admin_ui(self):
        db.session.add(
            Branch(code="AIML", name="Artificial Intelligence and Machine Learning")
        )
        db.session.commit()
        ui_payload = {
            "studentId": "GWCET-2026-AIML-010",
            "rollNumber": "26AIML010",
            "fullName": "Priya UI Demo",
            "branchCode": "AIML",
            "admissionYear": 2026,
            "academicYear": "2026-27",
            "currentYear": "First Year",
            "semester": 1,
            "division": "A",
            "dateOfBirth": "2007-05-14",
            "collegeEmail": "26aiml010@student.demo.gwcet.example",
            "contactNumber": "+91-9876543210",
            "collegeName": "Govindrao Wanjari College of Engineering and Technology, Nagpur",
        }
        created = self.client.post(
            "/api/admin/students",
            json=ui_payload,
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201, created.get_data(as_text=True))
        student_pk = created.json["id"]

        ui_payload["fullName"] = "Priya UI Updated"
        ui_payload["semester"] = 2
        updated = self.client.put(
            "/api/admin/students/{}".format(student_pk),
            json=ui_payload,
            headers=self.headers,
        )
        self.assertEqual(updated.status_code, 200, updated.get_data(as_text=True))
        self.assertEqual(updated.json["fullName"], "Priya UI Updated")
        self.assertEqual(updated.json["semester"], 2)


if __name__ == "__main__":
    unittest.main()
