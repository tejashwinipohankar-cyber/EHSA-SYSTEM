import unittest
from datetime import date
from pathlib import Path
import tempfile

from backend.app import create_app
from backend.app.extensions import db
from backend.app.models import AuditLog, Branch, Student, StudentImportBatch
from scripts.seed_entc_sample_students import (
    apply_entc_sample_students,
    build_entc_sample_students,
)


class EntcSampleSeedTests(unittest.TestCase):
    def test_builds_thirty_complete_fictional_entc_students(self):
        samples = build_entc_sample_students()

        self.assertEqual(len(samples), 30)
        self.assertEqual(len({sample["student_id"] for sample in samples}), 30)
        self.assertEqual(len({sample["roll_number"] for sample in samples}), 30)
        self.assertEqual(len({sample["college_email"] for sample in samples}), 30)
        for sample in samples:
            self.assertTrue(sample["full_name"])
            self.assertTrue(sample["roll_number"].startswith("24ENTC"))
            self.assertEqual(sample["branch"], "ENTC")
            self.assertEqual(sample["semester"], "5")
            self.assertIn(sample["division"], {"A", "B"})
            self.assertLess(date.fromisoformat(sample["date_of_birth"]), date.today())
            self.assertTrue(sample["college_email"].endswith(".example"))

    def test_apply_adds_inactive_pending_students_and_is_idempotent(self):
        with tempfile.TemporaryDirectory(prefix="ehsa-entc-samples-") as directory:
            sqlite_path = Path(directory) / "samples.sqlite"
            app = create_app(
                {
                    "TESTING": True,
                    "EHSA_DB_PATH": str(sqlite_path),
                    "EHSA_ADMIN_DB_PATH": str(sqlite_path),
                    "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
                }
            )
            try:
                with app.app_context():
                    db.create_all()
                    db.session.add(
                        Branch(
                            code="ENTC",
                            name="Electronics and Telecommunication Engineering",
                        )
                    )
                    db.session.commit()

                samples = build_entc_sample_students()
                self.assertEqual(apply_entc_sample_students(samples, app=app), 30)
                self.assertEqual(apply_entc_sample_students(samples, app=app), 0)

                with app.app_context():
                    students = Student.query.join(Branch).all()
                    self.assertEqual(len(students), 30)
                    self.assertTrue(all(student.branch.code == "ENTC" for student in students))
                    self.assertTrue(all(student.account_status == "INACTIVE" for student in students))
                    self.assertTrue(all(student.registration_status == "PENDING" for student in students))
                    self.assertTrue(all(student.user.password_hash is None for student in students))
                    self.assertEqual(StudentImportBatch.query.count(), 1)
                    self.assertEqual(AuditLog.query.count(), 30)
            finally:
                with app.app_context():
                    db.session.remove()
                    db.drop_all()


if __name__ == "__main__":
    unittest.main()
