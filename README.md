# EHSA backend services

EHSA keeps the existing Node.js administrator web server and Flask student API.
The Flask SQLAlchemy layer owns student registrations, document review,
registration decisions, audit records, student sessions, and SMS notification
state. The Node service owns administrator authentication and proxies browser
requests to Flask on the same origin.

For installation and MySQL/MSG91 configuration, see
[`docs/setup-guide.md`](../docs/setup-guide.md).

## Local development

Install Python dependencies from the project root and initialize the local
registration database:

```powershell
python -m pip install -r backend\requirements.txt
$env:EHSA_SQLITE_PATH = "$PWD\backend\data\ehsa-domain.sqlite"
python scripts\setup_registration_db.py
Remove-Item Env:\EHSA_SQLITE_PATH
```

Run the services in separate PowerShell terminals:

```powershell
npm.cmd run student-api
```

```powershell
npm.cmd start
```

Browse to `http://localhost:3000/`; do not open authenticated Admin pages from
Live Server or `file://`. Admin pages opened through Live Server are redirected
to the Node server so the server-side page and API checks remain in force.

The first Main Admin is initialized once using `npm.cmd run admin:create`.
Public Admin signup creates a PENDING Co-Admin request; a Main Admin must
approve it and select module permissions before it can sign in. Signup requires
the staff ID, designation, official email, mobile number, and password; it
inherits the institution name from the configured Main Admin and rejects
duplicate Staff IDs and email addresses. The
`npm.cmd run admin:add` command also creates a pending Co-Admin request; it
prompts for the same staff details and does not grant immediate access.
Legacy administrator accounts are preserved
by the SQLite schema upgrade: the oldest existing account becomes Main Admin,
and other legacy accounts retain their existing module access. Before changing
an older Admin schema, the Node service creates
`backend\data\ehsa.sqlite.pre-admin-roles.bak` using SQLite's online backup
operation. Keep this sensitive backup protected; it contains the prior Admin
database contents.

Administrator credentials, status, roles, permissions, and sessions are stored
in the existing SQLite database (`backend\data\ehsa.sqlite` by default). This
is the current Admin authentication source of truth; the Flask/SQLAlchemy
student-registration database is separate and defaults to
`backend\data\ehsa-domain.sqlite`. Setting `DATABASE_URL` changes the Flask
registration database only; it does not migrate Node Admin accounts to MySQL.

Set `DATABASE_URL` in the root `.env` to use MySQL for Flask registration and
student data. The MySQL setup requires applying `database\schema.sql`, then
migrations `0001`, `0002`, and `0003` before using student imports. The Flask
service reads `.env`; do not place database or provider secrets in frontend
files.

Student bulk imports use the same Flask SQLAlchemy student database as online
registrations. Local SQLite setup creates the import-history table with the
normal registration database setup. Imported records are marked PENDING with
inactive, password-less login accounts; importing does not approve registrations
or activate Student Portal access.

## Registration security and behavior

- Public registration validates input, rejects duplicate student ID, roll
  number, and email, and stores a Werkzeug scrypt password hash.
- Uploaded photos/documents are limited by count, size, extension, and file
  signature; they are stored under randomized names and are not served from the
  public static directory.
- Student registration status requires the matching roll number and password.
  Login also checks approval, active account status, and student role.
- Admin review endpoints require the existing administrator session and
  same-origin write requests. Main Admin / Co-Admin roles are checked in both
  the Node gateway and Flask session guard; Co-Admin API/page access is limited
  to explicitly approved modules. Signup, review decisions, and SMS status
  changes are audited.
- Approval is committed before SMS dispatch. A unique student/type constraint
  prevents duplicate approval-notification rows. Provider acceptance is
  `Sent`; only a provider receipt can set `Delivered`.
- SMS uses the MSG91 Flow API. Institutional credentials and a DLT-approved
  template are required. Provider callback compatibility is not assumed; see
  setup instructions for the callback contract and verification requirement.

The Admin overview reads student and registration counts from the configured
Flask database, and examination, room, and seat counts from the Node SQLite
database. Missing Flask connectivity is shown as unavailable, not as zero.

Student Portal examination listings, published seating, hall tickets, PDFs,
and QR images read published allocations from the Node SQLite seating-plan
database. Seat generation obtains eligible student records from Flask; records
must be active and approved before they are eligible. The student master
records, registrations, counts, and import history remain in the Flask
SQLAlchemy database.

## Tests

```powershell
npm.cmd test
python -m unittest discover -s backend\tests -v
```

Python registration tests use isolated SQLite databases and mocked provider
responses. They do not verify live MySQL migrations, MSG91 transmission, DLT
approval, or an external provider delivery callback.
