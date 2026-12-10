import tempfile
import unittest
from datetime import date
from pathlib import Path

from backend.app import create_app
from backend.app.extensions import db
from backend.app.models import Branch, Student, StudentImportBatch, User
from scripts.seed_all_branch_sample_students import (
    apply_branch_sample_students,
    build_branch_sample_students,
)
from scripts.seed_demo_students import BRANCHES


class AllBranchSampleSeedTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory(
            prefix="ehsa-all-branch-seed-"
        )
        sqlite_path = Path(self.temporary_directory.name) / "legacy.sqlite"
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
        db.session.add_all(
            Branch(code=code, name=name) for code, name in BRANCHES
        )
        db.session.commit()

    def tearDown(self):
        db.session.remove()
        db.drop_all()
        self.context.pop()
        self.temporary_directory.cleanup()

    def test_seed_inserts_30_per_branch_and_is_idempotent(self):
        samples = build_branch_sample_students()
        inserted = apply_branch_sample_students(samples, app=self.app)

        self.assertEqual(inserted, {code: 30 for code, _name in BRANCHES})
        self.assertEqual(Student.query.count(), 240)
        self.assertEqual(
            Student.query.with_entities(Student.roll_number).distinct().count(),
            240,
        )
        for code, _name in BRANCHES:
            branch = Branch.query.filter_by(code=code).one()
            self.assertEqual(Student.query.filter_by(branch=branch).count(), 30)

        students = Student.query.all()
        self.assertTrue(
            all(
                student.account_status == "INACTIVE"
                and student.registration_status == "PENDING"
                and student.user.password_hash is None
                and not student.user.is_active
                for student in students
            )
        )
        self.assertEqual(StudentImportBatch.query.count(), 1)

        second_run = apply_branch_sample_students(samples, app=self.app)
        self.assertEqual(second_run, {code: 0 for code, _name in BRANCHES})
        self.assertEqual(Student.query.count(), 240)
        self.assertEqual(StudentImportBatch.query.count(), 1)

    def test_conflicting_roll_number_aborts_without_partial_inserts(self):
        sample = next(
            sample
            for sample in build_branch_sample_students()
            if sample["branch"] == "CSE"
        )
        branch = Branch.query.filter_by(code="CSE").one()
        conflicting = Student(
            user=User(
                username=sample["roll_number"],
                email="unrelated.student@example.invalid",
                password_hash=None,
                role="STUDENT",
                is_active=False,
            ),
            student_id="UNRELATED-STUDENT-001",
            roll_number=sample["roll_number"],
            full_name="Existing Student",
            course="Bachelor of Engineering",
            branch=branch,
            admission_year=2024,
            academic_year="2026-27",
            current_year="Third Year",
            semester=5,
            division="A",
            date_of_birth=date(2004, 1, 1),
            college_email="unrelated.student@example.invalid",
            contact_number="9876543210",
            address="",
            city="",
            state="",
            pin_code="",
            academic_session="",
            college_name="Existing College",
            profile_photo="/assets/images/demo-student-avatar.svg",
            account_status="INACTIVE",
            registration_status="PENDING",
        )
        db.session.add(conflicting)
        db.session.commit()

        with self.assertRaisesRegex(ValueError, "conflicts with an existing record"):
            apply_branch_sample_students(app=self.app)

        self.assertEqual(Student.query.count(), 1)
        self.assertEqual(StudentImportBatch.query.count(), 0)


if __name__ == "__main__":
    unittest.main()
