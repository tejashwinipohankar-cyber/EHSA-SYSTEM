# Flask registration migrations

The numbered SQL migration scripts in this directory apply to the Flask
registration database configured by `DATABASE_URL`; they do not migrate the
Node.js Admin/legacy SQLite database.

Apply them in filename order after `database/schema.sql`:

1. `0001_normalize_student_branches.sql`
2. `0002_student_registration_approval_sms.sql`
3. `0003_student_import_batches.sql`

Back up the target database and verify the scripts against a staging database
before applying them to an institutional environment. MySQL migration
execution was not available during the project audit.
