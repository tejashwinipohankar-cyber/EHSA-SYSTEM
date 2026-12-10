import unittest
from collections import Counter

from scripts.seed_demo_students import BRANCHES, build_demo_students


class DemoStudentSeedTests(unittest.TestCase):
    def test_builds_exactly_240_students_with_30_per_branch(self):
        students = build_demo_students()

        self.assertEqual(len(students), 240)
        self.assertEqual(
            set(Counter(student["branch"] for student in students).values()),
            {30},
        )

    def test_roll_numbers_are_unique_and_match_branch_formats(self):
        students = build_demo_students()
        self.assertEqual(len({student["roll_number"] for student in students}), 240)

        for code, _branch_name in BRANCHES:
            roll_numbers = {
                student["roll_number"]
                for student in students
                if student["roll_number"].startswith("24" + code)
            }
            self.assertEqual(
                roll_numbers,
                {"24{}{:03d}".format(code, number) for number in range(1, 31)},
            )

    def test_demo_records_use_reserved_email_domain_and_placeholder_phones(self):
        students = build_demo_students()

        self.assertTrue(
            all(
                student["college_email"].endswith(".example")
                for student in students
            )
        )
        self.assertTrue(
            all(
                student["contact_number"].startswith("+91-00000-")
                for student in students
            )
        )
        self.assertTrue(all(student["profile_photo"].startswith("/") for student in students))


if __name__ == "__main__":
    unittest.main()
