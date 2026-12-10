from sqlalchemy import BigInteger, String, Text
from sqlalchemy.orm import relationship

from backend.app.extensions import db
from backend.app.models.branch import ID_TYPE


class StudentSession(db.Model):
    __tablename__ = "student_sessions"

    token_hash = db.Column(String(64), primary_key=True)
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    expires_at = db.Column(BigInteger, nullable=False, index=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )


class RegistrationDocument(db.Model):
    __tablename__ = "registration_documents"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    document_type = db.Column(String(50), nullable=False, default="SUPPORTING")
    original_filename = db.Column(String(255), nullable=False)
    storage_path = db.Column(String(255), nullable=False, unique=True)
    mime_type = db.Column(String(100), nullable=False)
    file_size = db.Column(db.Integer, nullable=False)
    verification_status = db.Column(
        db.Enum(
            "PENDING",
            "VERIFIED",
            "REJECTED",
            name="registration_document_status",
        ),
        nullable=False,
        default="PENDING",
    )
    verification_note = db.Column(Text, nullable=True)
    verified_by = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    verified_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )


class SmsNotification(db.Model):
    __tablename__ = "sms_notifications"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    notification_type = db.Column(String(50), nullable=False)
    provider = db.Column(String(30), nullable=False, default="MSG91")
    recipient_number = db.Column(String(20), nullable=False)
    provider_message_id = db.Column(String(100), nullable=True, unique=True)
    status = db.Column(
        db.Enum(
            "PENDING",
            "SENT",
            "DELIVERED",
            "FAILED",
            name="sms_notification_status",
        ),
        nullable=False,
        default="PENDING",
    )
    attempt_count = db.Column(db.SmallInteger, nullable=False, default=0)
    retryable = db.Column(db.Boolean, nullable=False, default=False)
    last_error = db.Column(Text, nullable=True)
    last_attempt_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
        onupdate=db.func.current_timestamp(),
    )
    student = relationship("Student")

    __table_args__ = (
        db.UniqueConstraint(
            "student_id",
            "notification_type",
            name="uq_sms_student_notification",
        ),
        db.Index("idx_sms_status_created", "status", "created_at"),
    )


class RegistrationAuditLog(db.Model):
    __tablename__ = "registration_audit_logs"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    actor_user_id = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    action = db.Column(String(60), nullable=False)
    from_status = db.Column(String(30), nullable=True)
    to_status = db.Column(String(30), nullable=True)
    notes = db.Column(Text, nullable=True)
    ip_address = db.Column(String(45), nullable=True)
    details = db.Column(db.JSON, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    __table_args__ = (
        db.Index("idx_registration_audit_created", "created_at"),
    )


class AuditLog(db.Model):
    __tablename__ = "audit_logs"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    user_id = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    action = db.Column(String(100), nullable=False)
    entity_type = db.Column(String(100), nullable=True)
    entity_id = db.Column(String(100), nullable=True)
    ip_address = db.Column(String(45), nullable=True)
    details = db.Column(db.JSON, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    __table_args__ = (
        db.Index("idx_audit_action_created", "action", "created_at"),
    )


class StudentImportBatch(db.Model):
    __tablename__ = "student_import_batches"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    filename = db.Column(String(255), nullable=False)
    imported_by = db.Column(String(254), nullable=False)
    total_records = db.Column(db.Integer, nullable=False)
    imported_count = db.Column(db.Integer, nullable=False)
    duplicate_count = db.Column(db.Integer, nullable=False)
    failed_count = db.Column(db.Integer, nullable=False)
    error_report = db.Column(db.JSON, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    __table_args__ = (
        db.Index("idx_student_import_created", "created_at"),
    )
