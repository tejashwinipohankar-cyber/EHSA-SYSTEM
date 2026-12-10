import getpass
import re
import sqlite3
from datetime import datetime, timezone

from werkzeug.security import generate_password_hash

from backend.config import get_database_path
from backend.student_database import connect_database


ROLL_NUMBER_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9/_-]{1,63}$")


def main():
    print("Create a student login account. No default or sample accounts are created.")
    student_id = input("Student ID: ").strip()
    roll_number = input("Roll number: ").strip()
    full_name = input("Student full name: ").strip()
    if not student_id or len(student_id) > 64:
        raise ValueError("Student ID must contain 1 to 64 characters.")
    if not ROLL_NUMBER_PATTERN.fullmatch(roll_number):
        raise ValueError("Enter a valid roll number.")
    if not full_name or len(full_name) > 160:
        raise ValueError("Student name must contain 1 to 160 characters.")

    password = getpass.getpass("Initial password (minimum 12 characters): ")
    confirmation = getpass.getpass("Confirm password: ")
    if len(password) < 12 or len(password) > 1024:
        raise ValueError("Password must contain 12 to 1024 characters.")
    if password != confirmation:
        raise ValueError("The passwords did not match.")

    connection = connect_database(get_database_path())
    try:
        connection.execute(
            """
            INSERT INTO students (
                student_id, roll_number, password_hash, full_name, status, created_at
            )
            VALUES (?, ?, ?, ?, 'Active', ?)
            """,
            (
                student_id,
                roll_number,
                generate_password_hash(password, method="scrypt"),
                full_name,
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        connection.commit()
    except sqlite3.IntegrityError as error:
        raise ValueError("That student ID or roll number already exists.") from error
    finally:
        connection.close()

    print("Student login account created. No password was printed or stored in plaintext.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, EOFError) as error:
        print(str(error))
        raise SystemExit(1) from error
