import base64
import io
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

from backend.app import create_app
from backend.app.extensions import db
from backend.app.models import Branch, RegistrationDocument, SmsNotification, Student, User
from werkzeug.security import generate_password_hash


class StudentRegistrationTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory(
            prefix="ehsa-registration-"
        )
        root = Path(self.temporary_directory.name)
        self.legacy_database = root / "legacy.sqlite"
        self.app = create_app(
            {
                "TESTING": True,
                "EHSA_DB_PATH": str(self.legacy_database),
                "EHSA_ADMIN_DB_PATH": str(self.legacy_database),
                "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
                "UPLOAD_FOLDER": str(root / "uploads"),
                "MSG91_AUTH_KEY": "test-auth-key",
                "MSG91_TEMPLATE_ID": "test-dlt-template",
                "SMS_WEBHOOK_SECRET": "test-webhook-secret",
            }
        )
        self.context = self.app.app_context()
        self.context.push()
        db.create_all()
        db.session.add(
            Branch(code="CSE", name="Computer Science and Engineering")
        )
        db.session.commit()
        self.cse_branch = Branch.query.filter_by(code="CSE").one()
        self.client = self.app.test_client()
        self.origin_headers = {
            "Origin": "http://localhost:3000",
            "X-Forwarded-Host": "localhost:3000",
            "X-Forwarded-Proto": "http",
        }
        self.admin_headers = {
            **self.origin_headers,
            "X-Test-Admin": "1",
        }

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.context.pop()
        self.temporary_directory.cleanup()

    def registration_payload(self, **overrides):
        payload = {
            "fullName": "Fictional Student",
            "dateOfBirth": "2005-04-12",
            "gender": "PREFER_NOT_TO_SAY",
            "studentId": "GWCET-2026-CSE-991",
            "rollNumber": "26CSE991",
            "course": "Bachelor of Engineering",
            "branchCode": "CSE",
            "academicYear": "2026-27",
            "currentYear": "Second Year",
            "semester": "3",
            "division": "A",
            "academicSession": "2026-27",
            "mobileNumber": "+91 98765 43210",
            "email": "fictional.student@example.invalid",
            "address": "1 Demo Road",
            "city": "Nagpur",
            "state": "Maharashtra",
            "pinCode": "440001",
            "password": "a-very-long-demo-password",
            "confirmPassword": "a-very-long-demo-password",
            "termsAccepted": True,
        }
        payload.update(overrides)
        return payload

    def register(self, payload=None, headers=None):
        return self.client.post(
            "/api/student/registration",
            json=payload or self.registration_payload(),
            headers=headers or self.origin_headers,
        )

    def approve(self, student_id):
        return self.client.post(
            "/api/admin/registrations/{}/decision".format(student_id),
            json={"action": "APPROVE", "reason": ""},
            headers=self.admin_headers,
        )

    def login(self, roll_number="26CSE991", password="a-very-long-demo-password"):
        return self.client.post(
            "/api/student/auth/login",
            json={"rollNumber": roll_number, "password": password},
            headers=self.origin_headers,
        )

    def create_lookup_student(
        self,
        roll_number,
        student_id,
        full_name,
        email,
        profile_photo="/assets/images/demo-student-avatar.svg",
    ):
        return Student(
            user=User(
                username=roll_number,
                email=email,
                password_hash=generate_password_hash(
                    "a-very-long-demo-password",
                    method="scrypt",
                ),
                role="STUDENT",
                is_active=True,
            ),
            student_id=student_id,
            roll_number=roll_number,
            full_name=full_name,
            gender="OTHER",
            course="Bachelor of Engineering",
            branch=self.cse_branch,
            admission_year=2026,
            academic_year="2026-27",
            current_year="Third Year",
            semester=5,
            division="A",
            date_of_birth=date(2005, 4, 12),
            college_email=email,
            contact_number="+919876543210",
            address="1 Demo Road",
            city="Nagpur",
            state="Maharashtra",
            pin_code="440001",
            academic_session="2026-27",
            college_name="Demo College",
            profile_photo=profile_photo,
            account_status="ACTIVE",
            registration_status="APPROVED",
        )

    def test_registration_review_filters_student_rows_by_branch(self):
        db.session.add(
            Branch(code="ENTC", name="Electronics and Telecommunication Engineering")
        )
        db.session.commit()
        self.assertEqual(self.register().status_code, 201)
        entc = self.register(
            self.registration_payload(
                fullName="ENTC Demo Student",
                studentId="GWCET-2026-ENTC-991",
                rollNumber="26ENTC991",
                branchCode="ENTC",
                email="entc.student@example.invalid",
            )
        )
        self.assertEqual(entc.status_code, 201, entc.get_data(as_text=True))

        filtered = self.client.get(
            "/api/admin/registrations?branch=ENTC&status=PENDING",
            headers=self.admin_headers,
        )
        self.assertEqual(filtered.status_code, 200, filtered.get_data(as_text=True))
        self.assertEqual(filtered.json["total"], 1)
        self.assertEqual(
            filtered.json["items"][0]["branch"],
            "Electronics and Telecommunication Engineering",
        )
        self.assertEqual(filtered.json["items"][0]["rollNumber"], "26ENTC991")

        invalid = self.client.get(
            "/api/admin/registrations?branch=UNKNOWN",
            headers=self.admin_headers,
        )
        self.assertEqual(invalid.status_code, 400)

    def test_registration_hashes_password_and_prevents_duplicates(self):
        response = self.register()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json["registrationStatus"], "PENDING")
        self.assertNotIn("password", response.json)

        student = Student.query.filter_by(roll_number="26CSE991").one()
        self.assertEqual(student.registration_status, "PENDING")
        self.assertTrue(student.user.password_hash.startswith("scrypt:"))
        self.assertNotEqual(student.user.password_hash, "a-very-long-demo-password")
        duplicate = self.register(
            self.registration_payload(studentId="GWCET-2026-CSE-992")
        )
        self.assertEqual(duplicate.status_code, 409)

    def test_seat_lookup_verifies_roll_and_dob_without_returning_dob(self):
        student = self.create_lookup_student(
            "26CSE991",
            "GWCET-2026-CSE-991",
            "Lookup Test Student",
            "lookup.student@example.invalid",
        )
        another_student = self.create_lookup_student(
            "26CSE992",
            "GWCET-2026-CSE-992",
            "Another Lookup Student",
            "another.lookup.student@example.invalid",
        )
        db.session.add_all([student, another_student])
        db.session.commit()

        unauthenticated = self.client.post(
            "/internal/seat-lookup/identity",
            json={"rollNumber": "26CSE991", "dateOfBirth": "2005-04-12"},
            headers=self.origin_headers,
        )
        self.assertEqual(unauthenticated.status_code, 401)

        login = self.login("26CSE991")
        self.assertEqual(login.status_code, 200, login.get_data(as_text=True))
        cross_origin = self.client.post(
            "/internal/seat-lookup/identity",
            json={"rollNumber": "26CSE991", "dateOfBirth": "2005-04-12"},
            headers={
                **self.origin_headers,
                "Origin": "https://untrusted.example",
            },
        )
        self.assertEqual(cross_origin.status_code, 403)
        valid = self.client.post(
            "/internal/seat-lookup/identity",
            json={"rollNumber": "26CSE991", "dateOfBirth": "2005-04-12"},
            headers=self.origin_headers,
        )
        self.assertEqual(valid.status_code, 200)
        self.assertEqual(valid.headers["Cache-Control"], "private, no-store")
        self.assertEqual(valid.json["student"], {
            "studentId": "GWCET-2026-CSE-991",
            "rollNumber": "26CSE991",
            "fullName": "Lookup Test Student",
            "collegeName": "Demo College",
            "department": "Computer Science and Engineering",
            "branchCode": "CSE",
            "academicYear": "2026-27",
            "semester": 5,
            "division": "A",
        })
        self.assertNotIn("dateOfBirth", valid.json)
        self.assertNotIn("collegeEmail", valid.json)

        for details in (
            {"rollNumber": "26CSE991", "dateOfBirth": "2005-04-13"},
            {"rollNumber": "26CSE992", "dateOfBirth": "2005-04-12"},
        ):
            rejected = self.client.post(
                "/internal/seat-lookup/identity",
                json=details,
                headers=self.origin_headers,
            )
            self.assertEqual(rejected.status_code, 404)
            self.assertEqual(
                rejected.json["message"],
                "Roll number or date of birth was not accepted.",
            )

        student.registration_status = "PENDING"
        db.session.commit()
        pending = self.client.post(
            "/internal/seat-lookup/identity",
            json={"rollNumber": "26CSE991", "dateOfBirth": "2005-04-12"},
            headers=self.origin_headers,
        )
        self.assertEqual(pending.status_code, 401)

    def test_seat_lookup_includes_only_a_safe_uploaded_profile_photo(self):
        student = self.create_lookup_student(
            "26CSE992",
            "GWCET-2026-CSE-992",
            "Photo Lookup Student",
            "photo.student@example.invalid",
            "student_photos/photo.png",
        )
        db.session.add(student)
        db.session.commit()
        photo_path = Path(self.app.config["UPLOAD_FOLDER"]) / "student_photos" / "photo.png"
        photo_path.parent.mkdir(parents=True, exist_ok=True)
        photo_bytes = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"
        )
        photo_path.write_bytes(photo_bytes)

        unauthenticated = self.client.post(
            "/internal/seat-lookup/identity",
            json={"rollNumber": "26CSE992", "dateOfBirth": "2005-04-12"},
            headers=self.origin_headers,
        )
        self.assertEqual(unauthenticated.status_code, 401)
        self.assertEqual(self.login("26CSE992").status_code, 200)
        valid = self.client.post(
            "/internal/seat-lookup/identity",
            json={"rollNumber": "26CSE992", "dateOfBirth": "2005-04-12"},
            headers=self.origin_headers,
        )

        self.assertEqual(valid.status_code, 200)
        self.assertEqual(
            valid.json["student"]["photoDataUrl"],
            "data:image/png;base64,{}".format(base64.b64encode(photo_bytes).decode("ascii")),
        )

    def test_imported_student_can_set_up_login_only_for_document_review(self):
        student = Student(
            user=User(
                username="26CSE992",
                email="imported.student@example.invalid",
                password_hash=None,
                role="STUDENT",
                is_active=False,
            ),
            student_id="GWCET-2026-CSE-992",
            roll_number="26CSE992",
            full_name="Imported Student",
            gender="OTHER",
            course="Bachelor of Engineering",
            branch=Branch.query.filter_by(code="CSE").one(),
            admission_year=2026,
            academic_year="2026-27",
            current_year="First Year",
            semester=1,
            division="A",
            date_of_birth=date(2008, 4, 12),
            college_email="imported.student@example.invalid",
            contact_number="+919876543210",
            address="1 Demo Road",
            city="Nagpur",
            state="Maharashtra",
            pin_code="440001",
            academic_session="2026-27",
            college_name="Demo College",
            profile_photo="/assets/images/demo-student-avatar.svg",
            account_status="INACTIVE",
            registration_status="PENDING",
        )
        db.session.add(student)
        db.session.commit()
        payload = self.registration_payload(
            studentId="GWCET-2026-CSE-992",
            rollNumber="26CSE992",
            email="imported.student@example.invalid",
            fullName="Imported Student",
        )
        no_document = self.client.post(
            "/api/student/registration",
            data={"registration": json.dumps(payload)},
            headers=self.origin_headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(no_document.status_code, 400)
        self.assertIsNone(student.user.password_hash)

        setup = self.client.post(
            "/api/student/registration",
            data={
                "registration": json.dumps(payload),
                "documents": (io.BytesIO(b"%PDF-1.4\nverified document"), "proof.pdf"),
            },
            headers=self.origin_headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(setup.status_code, 201, setup.get_data(as_text=True))
        self.assertTrue(student.user.password_hash.startswith("scrypt:"))
        self.assertFalse(student.user.is_active)
        self.assertEqual(student.account_status, "INACTIVE")
        self.assertEqual(student.registration_status, "PENDING")
        self.assertEqual(RegistrationDocument.query.filter_by(student_id=student.id).count(), 1)

        approval = self.approve(student.id)
        self.assertEqual(approval.status_code, 409)
        self.assertEqual(student.registration_status, "PENDING")

    def test_imported_student_account_setup_preserves_uploaded_photo(self):
        user = User(
            username="26CSE995",
            email="imported.photo@example.invalid",
            password_hash=None,
            role="STUDENT",
            is_active=False,
        )
        student = Student(
            user=user,
            student_id="GWCET-2026-CSE-995",
            roll_number="26CSE995",
            full_name="Imported Photo Student",
            gender="OTHER",
            course="Bachelor of Engineering",
            branch=Branch.query.filter_by(code="CSE").one(),
            admission_year=2026,
            academic_year="2026-27",
            current_year="First Year",
            semester=1,
            division="A",
            date_of_birth=date(2008, 4, 12),
            college_email="imported.photo@example.invalid",
            contact_number="+919876543215",
            address="1 Demo Road",
            city="Nagpur",
            state="Maharashtra",
            pin_code="440001",
            academic_session="2026-27",
            college_name="Demo College",
            profile_photo="/assets/images/demo-student-avatar.svg",
            account_status="INACTIVE",
            registration_status="PENDING",
        )
        db.session.add(student)
        db.session.commit()
        payload = self.registration_payload(
            studentId="GWCET-2026-CSE-995",
            rollNumber="26CSE995",
            email="imported.photo@example.invalid",
            fullName="Imported Photo Student",
        )
        setup = self.client.post(
            "/api/student/registration",
            data={
                "registration": json.dumps(payload),
                "photo": (io.BytesIO(b"\x89PNG\r\n\x1a\nfake-png-body"), "avatar.png"),
                "documents": (io.BytesIO(b"%PDF-1.4\nverified document"), "proof.pdf"),
            },
            headers=self.origin_headers,
            content_type="multipart/form-data",
        )
        self.assertEqual(setup.status_code, 201, setup.get_data(as_text=True))
        db.session.refresh(student)
        self.assertTrue(student.profile_photo.startswith("student_photos/"))

    def test_registration_rejects_short_passwords_and_accepts_minimum_length(self):
        short_password = self.register(
            self.registration_payload(
                rollNumber="26CSE992",
                studentId="GWCET-2026-CSE-992",
                password="x",
                confirmPassword="x",
            )
        )
        self.assertEqual(short_password.status_code, 400)
        self.assertIn("8 to 128", short_password.json["message"])

        seven_character_password = "x" * 7
        too_short = self.register(
            self.registration_payload(
                rollNumber="26CSE993",
                studentId="GWCET-2026-CSE-995",
                email="short.password@example.invalid",
                password=seven_character_password,
                confirmPassword=seven_character_password,
            )
        )
        self.assertEqual(too_short.status_code, 400)

        minimum_password = "x" * 8
        minimum_length = self.register(
            self.registration_payload(
                rollNumber="26CSE994",
                studentId="GWCET-2026-CSE-994",
                email="minimum.password@example.invalid",
                password=minimum_password,
                confirmPassword=minimum_password,
            )
        )
        self.assertEqual(minimum_length.status_code, 201, minimum_length.get_data(as_text=True))

        empty_password = self.register(
            self.registration_payload(
                rollNumber="26CSE995",
                studentId="GWCET-2026-CSE-995",
                email="empty.password@example.invalid",
                password="",
                confirmPassword="",
            )
        )
        self.assertEqual(empty_password.status_code, 400)
        self.assertIn("8 to 128", empty_password.json["message"])

        oversized_password = "x" * 129
        oversized = self.register(
            self.registration_payload(
                rollNumber="26CSE996",
                studentId="GWCET-2026-CSE-996",
                email="oversized.password@example.invalid",
                password=oversized_password,
                confirmPassword=oversized_password,
            )
        )
        self.assertEqual(oversized.status_code, 400)

    def test_server_validation_and_cross_origin_protection(self):
        bad_pin = self.register(self.registration_payload(pinCode="123"))
        self.assertEqual(bad_pin.status_code, 400)
        self.assertIn("PIN code", bad_pin.json["message"])

        bad_origin = self.register(
            self.registration_payload(rollNumber="26CSE992"),
            {
                **self.origin_headers,
                "Origin": "https://untrusted.example",
            },
        )
        self.assertEqual(bad_origin.status_code, 403)

    def test_pending_login_is_blocked_then_approved_login_is_session_scoped(self):
        self.assertEqual(self.register().status_code, 201)
        blocked = self.login()
        self.assertEqual(blocked.status_code, 403)
        self.assertEqual(blocked.json["registrationStatus"], "PENDING")
        self.assertEqual(self.client.get("/api/student/me").status_code, 401)

        calls = []

        def accepted_by_provider(notification):
            calls.append(notification.student_id)
            return {
                "status": "SENT",
                "message_id": "msg-accepted-1",
                "error": None,
                "retryable": False,
            }

        self.app.extensions["ehsa_sms_sender"] = accepted_by_provider
        student = Student.query.filter_by(roll_number="26CSE991").one()
        approved = self.approve(student.id)
        self.assertEqual(approved.status_code, 200)
        self.assertEqual(approved.json["status"], "APPROVED")
        self.assertEqual(approved.json["sms"]["status"], "Sent")
        self.assertEqual(calls, [student.id])

        login = self.login()
        self.assertEqual(login.status_code, 200)
        profile = self.client.get("/api/student/me")
        self.assertEqual(profile.status_code, 200)
        self.assertEqual(profile.json["rollNumber"], "26CSE991")
        self.assertEqual(profile.json["registrationStatus"], "APPROVED")
        self.assertNotIn("dateOfBirth", profile.json)
        self.assertNotIn("passwordHash", profile.json)

        second_approval = self.approve(student.id)
        self.assertEqual(second_approval.status_code, 409)
        self.assertEqual(calls, [student.id])

    def test_correction_status_can_be_resubmitted_and_rejection_blocks_login(self):
        self.assertEqual(self.register().status_code, 201)
        student = Student.query.filter_by(roll_number="26CSE991").one()
        correction = self.client.post(
            "/api/admin/registrations/{}/decision".format(student.id),
            json={"action": "REQUEST_CORRECTIONS", "reason": "Update your contact address."},
            headers=self.admin_headers,
        )
        self.assertEqual(correction.status_code, 200)
        self.assertEqual(correction.json["status"], "CORRECTION_REQUIRED")

        status = self.client.post(
            "/api/student/registration/status",
            json={"rollNumber": "26CSE991", "password": "a-very-long-demo-password"},
            headers=self.origin_headers,
        )
        self.assertEqual(status.status_code, 200)
        self.assertEqual(status.json["registrationStatus"], "CORRECTION_REQUIRED")
        self.assertEqual(status.json["message"], "Update your contact address.")

        resubmitted = self.client.post(
            "/api/student/registration/resubmit",
            json={
                "rollNumber": "26CSE991",
                "password": "a-very-long-demo-password",
                "address": "2 Corrected Demo Road",
                "city": "Nagpur",
                "state": "Maharashtra",
                "pinCode": "440002",
                "email": "fictional.student@example.invalid",
                "mobileNumber": "9876543210",
                "fullName": "Fictional Student",
                "dateOfBirth": "2005-04-12",
                "gender": "PREFER_NOT_TO_SAY",
            },
            headers=self.origin_headers,
        )
        self.assertEqual(resubmitted.status_code, 200)
        self.assertEqual(resubmitted.json["registrationStatus"], "PENDING")
        self.assertEqual(student.address, "2 Corrected Demo Road")
        self.assertEqual(self.login().status_code, 403)

        rejected = self.client.post(
            "/api/admin/registrations/{}/decision".format(student.id),
            json={"action": "REJECT", "reason": "Enrollment details could not be verified."},
            headers=self.admin_headers,
        )
        self.assertEqual(rejected.status_code, 200)
        blocked = self.login()
        self.assertEqual(blocked.status_code, 403)
        self.assertIn("Enrollment details", blocked.json["message"])
        self.assertEqual(self.client.get("/api/student/me").status_code, 401)

    def test_sms_delivery_is_only_reported_after_provider_receipt(self):
        self.assertEqual(self.register().status_code, 201)
        student = Student.query.filter_by(roll_number="26CSE991").one()
        self.app.extensions["ehsa_sms_sender"] = lambda _notification: {
            "status": "SENT",
            "message_id": "msg-receipt-1",
            "error": None,
            "retryable": False,
        }
        approved = self.approve(student.id)
        self.assertEqual(approved.json["sms"]["status"], "Sent")

        no_secret = self.client.post(
            "/api/webhooks/msg91/delivery",
            json={"request_id": "msg-receipt-1", "status": "DELIVRD"},
        )
        self.assertEqual(no_secret.status_code, 401)
        delivered = self.client.post(
            "/api/webhooks/msg91/delivery",
            json={"request_id": "msg-receipt-1", "status": "DELIVRD"},
            headers={"Authorization": "Bearer test-webhook-secret"},
        )
        self.assertEqual(delivered.status_code, 200)
        self.assertEqual(delivered.json["status"], "Delivered")

        late_failure = self.client.post(
            "/api/webhooks/msg91/delivery",
            json={"request_id": "msg-receipt-1", "status": "UNDELIV"},
            headers={"Authorization": "Bearer test-webhook-secret"},
        )
        self.assertEqual(late_failure.json["status"], "Delivered")

    def test_retry_is_explicit_and_duplicate_approval_does_not_send_twice(self):
        self.assertEqual(self.register().status_code, 201)
        student = Student.query.filter_by(roll_number="26CSE991").one()
        attempts = []

        def provider(_notification):
            attempts.append(1)
            if len(attempts) == 1:
                return {
                    "status": "FAILED",
                    "message_id": None,
                    "error": "Provider rejected request.",
                    "retryable": True,
                }
            return {
                "status": "SENT",
                "message_id": "msg-retry-1",
                "error": None,
                "retryable": False,
            }

        self.app.extensions["ehsa_sms_sender"] = provider
        first = self.approve(student.id)
        self.assertEqual(first.json["sms"]["status"], "Failed")
        self.assertEqual(len(attempts), 1)

        retry = self.client.post(
            "/api/admin/registrations/{}/sms/retry".format(student.id),
            json={},
            headers=self.admin_headers,
        )
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(retry.json["status"], "Sent")
        self.assertEqual(len(attempts), 2)
        self.assertEqual(self.approve(student.id).status_code, 409)
        self.assertEqual(len(attempts), 2)

    def test_uploaded_documents_are_private_and_admin_reviewable(self):
        payload = self.registration_payload()
        response = self.client.post(
            "/api/student/registration",
            data={
                "registration": __import__("json").dumps(payload),
                "documents": (io.BytesIO(b"%PDF-1.4\nEHSA demo document"), "proof.pdf"),
                "documentTypes": "IDENTITY",
            },
            content_type="multipart/form-data",
            headers=self.origin_headers,
        )
        self.assertEqual(response.status_code, 201)
        student = Student.query.filter_by(roll_number="26CSE991").one()
        document = RegistrationDocument.query.filter_by(student_id=student.id).one()
        anonymous = self.client.get("/api/admin/registrations/{}/documents/{}".format(student.id, document.id))
        self.assertEqual(anonymous.status_code, 401)

        download = self.client.get(
            "/api/admin/registrations/{}/documents/{}".format(student.id, document.id),
            headers=self.admin_headers,
        )
        self.assertEqual(download.status_code, 200)
        self.assertIn("attachment", download.headers["Content-Disposition"])
        download.close()

        approval_blocked = self.approve(student.id)
        self.assertEqual(approval_blocked.status_code, 409)

        rejected = self.client.patch(
            "/api/admin/registrations/{}/documents/{}".format(student.id, document.id),
            json={"status": "VERIFIED", "note": ""},
            headers=self.admin_headers,
        )
        self.assertEqual(rejected.status_code, 200)
        self.assertEqual(rejected.json["status"], "VERIFIED")
        self.app.extensions["ehsa_sms_sender"] = lambda _notification: {
            "status": "SENT",
            "message_id": "doc-review-sms",
            "error": None,
            "retryable": False,
        }
        self.assertEqual(self.approve(student.id).status_code, 200)

    def test_msg91_flow_request_stores_accepted_provider_id(self):
        self.assertEqual(self.register().status_code, 201)
        student = Student.query.filter_by(roll_number="26CSE991").one()
        response_payload = b'{"type":"success","request_id":"msg91-flow-123"}'

        class FakeResponse(io.BytesIO):
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                self.close()

        with patch(
            "backend.app.services.sms.urlopen",
            return_value=FakeResponse(response_payload),
        ) as send:
            approved = self.approve(student.id)
        self.assertEqual(approved.json["sms"]["status"], "Sent")
        self.assertEqual(approved.json["sms"]["messageId"], "msg91-flow-123")
        self.assertEqual(send.call_args.kwargs["timeout"], 12)
        notification = SmsNotification.query.filter_by(student_id=student.id).one()
        self.assertEqual(notification.provider_message_id, "msg91-flow-123")


if __name__ == "__main__":
    unittest.main()
