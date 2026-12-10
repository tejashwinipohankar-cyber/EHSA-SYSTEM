# EHSA databases

The application currently has two database paths:

- The existing Node administrator service and legacy student authentication
  use `backend/data/ehsa.sqlite` by default.
- Flask/SQLAlchemy registration, approval, document, audit, SMS, and new
  registered-student session records use the separate
  `backend/data/ehsa-domain.sqlite` by default.

Set `DATABASE_URL` in the root `.env` to use MySQL for the Flask SQLAlchemy
registration service. The MySQL database is named `ehsa_db`.

## Fresh MySQL setup

From the project root in PowerShell, apply the schema and migrations in order.
The `cmd.exe` wrapper is required to use `<` input redirection:

```powershell
& $env:ComSpec /c 'mysql -u root -p < database\schema.sql'
& $env:ComSpec /c 'mysql -u root -p < database\migrations\0001_normalize_student_branches.sql'
& $env:ComSpec /c 'mysql -u root -p < database\migrations\0002_student_registration_approval_sms.sql'
```

Configure the SQLAlchemy URL in `.env`, for example:

```text
DATABASE_URL=mysql+pymysql://ehsa_user:URL_ENCODED_PASSWORD@127.0.0.1:3306/ehsa_db
```

Apply migrations before starting the Flask registration API. Migration `0001`
normalizes existing branch names. Migration `0002` adds registration fields
and registration-specific tables. Back up any existing database before
applying migrations. The SQL files have not been validated against a live
institutional MySQL instance in this development environment.

## Fictional demo students

The optional MySQL seeder generates exactly 240 fictional records: 30 for each
of CSE, AIML, IT, DS, ENTC, EE, ME, and CE. It uses reserved `.example` email
addresses, obviously fictional placeholder phone numbers, synthetic birth
dates, and a neutral avatar. It does not create passwords.

```powershell
python scripts\seed_demo_students.py --dry-run
python scripts\seed_demo_students.py
```

The dry run verifies counts without connecting to MySQL. Do not treat demo
records as real student enrolment. Existing registrations are not replaced by
the seeder.

## Local SQLite registration schema

To initialize only the local Flask registration database and the eight branch
records:

```powershell
$env:EHSA_SQLITE_PATH = "$PWD\backend\data\ehsa-domain.sqlite"
python scripts\setup_registration_db.py
Remove-Item Env:\EHSA_SQLITE_PATH
```

This helper does not seed students or credentials. Student registration and
approval do not depend on the 240 demo students being inserted.

Registration tables are `students`, `users`, `registration_documents`,
`student_sessions`, `sms_notifications`, and `registration_audit_logs`.
Student passwords are stored as scrypt hashes. Approval SMS records keep
provider IDs and state; `Delivered` is only set by an authenticated delivery
receipt. The current examination/seating/hall-ticket/QR dashboard functionality
is not yet database-backed by this registration implementation.
