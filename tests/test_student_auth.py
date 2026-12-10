import tempfile
import unittest
from pathlib import Path

from werkzeug.security import generate_password_hash

from backend.app import create_app
from backend.app.extensions import db
from backend.student_database import connect_database, initialize_database


class StudentAuthenticationTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory(prefix="ehsa-student-auth-")
        self.database_path = Path(self.temporary_directory.name) / "student-auth.sqlite"
        self.app = create_app(
            {
                "TESTING": True,
                "EHSA_DB_PATH": str(self.database_path),
                "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            }
        )
        self.context = self.app.app_context()
        self.context.push()
        db.create_all()
        self.client = self.app.test_client()
        self.origin_headers = {
            "Origin": "http://localhost:3000",
            "X-Forwarded-Host": "localhost:3000",
            "X-Forwarded-Proto": "http",
        }
        connection = connect_database(self.database_path)
        connection.execute(
            """
            INSERT INTO students (
                student_id, roll_number, password_hash, full_name, branch, semester,
                academic_year, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "STU-TEST-1",
                "EHSA/2026/001",
                generate_password_hash("test-student-password-123", method="scrypt"),
                "Test Student",
                "Computer Science",
                "6",
                "2026-27",
                "Active",
                "2026-01-01T00:00:00+00:00",
            ),
        )
        connection.commit()
        connection.close()

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.context.pop()
        self.temporary_directory.cleanup()

    def test_login_creates_private_session_and_profile_is_session_scoped(self):
        login = self.client.post(
            "/api/student/auth/login",
            json={
                "rollNumber": "EHSA/2026/001",
                "password": "test-student-password-123",
                "rememberMe": False,
            },
            headers=self.origin_headers,
        )
        self.assertEqual(login.status_code, 200)
        self.assertIn("HttpOnly", login.headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", login.headers["Set-Cookie"])

        profile = self.client.get("/api/student/me?studentId=ANOTHER-STUDENT")
        self.assertEqual(profile.status_code, 200)
        self.assertEqual(profile.json["studentId"], "STU-TEST-1")
        self.assertEqual(profile.json["rollNumber"], "EHSA/2026/001")
        self.assertEqual(profile.json["fullName"], "Test Student")

    def test_unauthenticated_profile_is_rejected(self):
        response = self.client.get("/api/student/me")
        self.assertEqual(response.status_code, 401)

    def test_student_notices_are_authenticated_and_include_only_published_items(self):
        connection = connect_database(self.database_path)
        try:
            connection.executemany(
                """
                INSERT INTO notices (
                    title, body, category, is_published, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        "Exam schedule",
                        "The examination schedule is published.",
                        "EXAM",
                        1,
                        "2026-03-01T10:00:00+00:00",
                        "2026-03-01T10:00:00+00:00",
                    ),
                    (
                        "Draft notice",
                        "This draft must remain private.",
                        "NOTICE",
                        0,
                        "2026-03-02T10:00:00+00:00",
                        "2026-03-02T10:00:00+00:00",
                    ),
                ],
            )
            connection.commit()
        finally:
            connection.close()

        unauthenticated = self.client.get("/api/student/notices")
        self.assertEqual(unauthenticated.status_code, 401)

        login = self.client.post(
            "/api/student/auth/login",
            json={
                "rollNumber": "EHSA/2026/001",
                "password": "test-student-password-123",
            },
            headers=self.origin_headers,
        )
        self.assertEqual(login.status_code, 200)

        response = self.client.get("/api/student/notices")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json["items"]), 1)
        self.assertEqual(response.json["items"][0]["title"], "Exam schedule")
        self.assertEqual(response.headers["Cache-Control"], "private, no-store")

    def test_wrong_password_is_rejected_without_disclosing_account_state(self):
        response = self.client.post(
            "/api/student/auth/login",
            json={"rollNumber": "EHSA/2026/001", "password": "incorrect-password"},
            headers=self.origin_headers,
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json["message"], "The roll number or password was not accepted.")

    def test_cross_origin_login_is_rejected(self):
        response = self.client.post(
            "/api/student/auth/login",
            json={"rollNumber": "EHSA/2026/001", "password": "test-student-password-123"},
            headers={
                "Origin": "https://untrusted.example",
                "X-Forwarded-Host": "localhost:3000",
                "X-Forwarded-Proto": "http",
            },
        )
        self.assertEqual(response.status_code, 403)

    def test_logout_revokes_the_session(self):
        self.client.post(
            "/api/student/auth/login",
            json={"rollNumber": "EHSA/2026/001", "password": "test-student-password-123"},
            headers=self.origin_headers,
        )
        logout = self.client.post("/api/student/auth/logout", headers=self.origin_headers)
        self.assertEqual(logout.status_code, 204)
        profile = self.client.get("/api/student/me")
        self.assertEqual(profile.status_code, 401)

    def test_published_seating_hall_ticket_and_qr_are_student_scoped(self):
        connection = connect_database(self.database_path)
        connection.execute(
            """
            INSERT INTO examinations (
                exam_id, name, subject, subject_code, exam_date, reporting_time,
                start_time, end_time, branch, semester, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "EXAM-2026-01",
                "Semester Examination",
                "Mathematics",
                "MTH101",
                "2026-12-01",
                "09:00",
                "09:30",
                "12:30",
                "Computer Science",
                "6",
                "Scheduled",
                "2026-01-01T00:00:00+00:00",
            ),
        )
        connection.execute(
            """
            INSERT INTO rooms (
                room_id, building, floor, rows, columns, capacity, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            ("HALL-01", "Main Building", "2", 10, 10, 100, "2026-01-01"),
        )
        connection.execute(
            """
            INSERT INTO seating_plans (
                exam_id, version, status, branch_sequence, created_at, published_at
            ) VALUES (?, ?, 'PUBLISHED', 'MIXED', ?, ?)
            """,
            (
                "EXAM-2026-01",
                1,
                "2026-01-01T00:00:00+00:00",
                "2026-01-02T00:00:00+00:00",
            ),
        )
        plan_id = connection.execute(
            "SELECT id FROM seating_plans WHERE exam_id = ?",
            ("EXAM-2026-01",),
        ).fetchone()["id"]
        connection.execute(
            """
            INSERT INTO seating_allocations (
                exam_id, student_id, room_id, plan_id, seat_number, row_number,
                column_number, is_published, ticket_number, qr_token, generated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            """,
            (
                "EXAM-2026-01",
                "STU-TEST-1",
                "HALL-01",
                plan_id,
                "A-01",
                1,
                1,
                "TICKET-TEST-1",
                "QR-SECRET-TEST-1",
                "2026-01-01T00:00:00+00:00",
            ),
        )
        connection.commit()
        connection.close()
        initialize_database(
            self.database_path,
            self.app.config["QR_SECRET_KEY"],
        )

        unauthenticated = self.client.get("/api/student/examinations")
        self.assertEqual(unauthenticated.status_code, 401)

        login = self.client.post(
            "/api/student/auth/login",
            json={
                "rollNumber": "EHSA/2026/001",
                "password": "test-student-password-123",
            },
            headers=self.origin_headers,
        )
        self.assertEqual(login.status_code, 200)

        examinations = self.client.get("/api/student/examinations")
        self.assertEqual(examinations.status_code, 200)
        self.assertEqual(examinations.json[0]["examId"], "EXAM-2026-01")

        seating = self.client.get(
            "/api/student/examinations/EXAM-2026-01/seating"
        )
        self.assertEqual(seating.status_code, 200)
        self.assertEqual(seating.json["seatNumber"], "A-01")

        ticket = self.client.get(
            "/api/student/examinations/EXAM-2026-01/hall-ticket"
        )
        self.assertEqual(ticket.status_code, 200)
        self.assertEqual(ticket.json["verification"]["code"], "TICKET-TEST-1")

        qr_image = self.client.get(
            "/api/student/examinations/EXAM-2026-01/qr.png"
        )
        self.assertEqual(qr_image.status_code, 200)
        self.assertEqual(qr_image.mimetype, "image/png")
        self.assertTrue(qr_image.data.startswith(b"\x89PNG"))
        connection = connect_database(self.database_path)
        stored_qr = connection.execute(
            """
            SELECT qr_token, qr_token_ciphertext, qr_expires_at
            FROM seating_allocations WHERE ticket_number = ?
            """,
            ("TICKET-TEST-1",),
        ).fetchone()
        self.assertEqual(len(stored_qr["qr_token"]), 64)
        self.assertNotEqual(stored_qr["qr_token"], "QR-SECRET-TEST-1")
        self.assertTrue(stored_qr["qr_token_ciphertext"].startswith("v1."))
        self.assertIsNotNone(stored_qr["qr_expires_at"])
        connection.close()

        pdf = self.client.get(
            "/api/student/examinations/EXAM-2026-01/hall-ticket.pdf"
        )
        self.assertEqual(pdf.status_code, 200)
        self.assertEqual(pdf.mimetype, "application/pdf")
        self.assertTrue(pdf.data.startswith(b"%PDF"))


if __name__ == "__main__":
    unittest.main()
