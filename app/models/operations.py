from sqlalchemy import String
from sqlalchemy.orm import relationship

from backend.app.extensions import db
from backend.app.models.branch import ID_TYPE
class Department(db.Model):
    __tablename__ = "departments"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    name = db.Column(String(100), nullable=False)
    code = db.Column(String(20), nullable=False, unique=True)


class ExamAssignment(db.Model):
    __tablename__ = "exam_assignments"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    examination_id = db.Column(
        ID_TYPE,
        db.ForeignKey("examinations.id", ondelete="CASCADE"),
        nullable=False,
    )
    hall_id = db.Column(
        ID_TYPE,
        db.ForeignKey("halls.id", ondelete="RESTRICT"),
        nullable=False,
    )
    invigilator_id = db.Column(
        ID_TYPE,
        db.ForeignKey("invigilators.id", ondelete="CASCADE"),
        nullable=False,
    )

    examination = relationship("Examination")
    hall = relationship("Hall")
    invigilator = relationship("Invigilator", back_populates="assignments")

    __table_args__ = (
        db.UniqueConstraint(
            "examination_id",
            "hall_id",
            "invigilator_id",
            name="uq_exam_hall_invigilator",
        ),
    )


class HallTicket(db.Model):
    __tablename__ = "hall_tickets"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    allocation_id = db.Column(
        ID_TYPE,
        db.ForeignKey("seating_allocations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    ticket_number = db.Column(String(100), nullable=False, unique=True)
    pdf_path = db.Column(String(255), nullable=True)
    generated_at = db.Column(db.DateTime, nullable=True)
    is_revoked = db.Column(db.Boolean, nullable=False, default=False)

    allocation = relationship("SeatingAllocation")
    qr_tokens = relationship("QRToken", back_populates="hall_ticket", cascade="all, delete-orphan")


class QRToken(db.Model):
    __tablename__ = "qr_tokens"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    hall_ticket_id = db.Column(
        ID_TYPE,
        db.ForeignKey("hall_tickets.id", ondelete="CASCADE"),
        nullable=False,
    )
    token_hash = db.Column(String(64), nullable=False, unique=True)
    expires_at = db.Column(db.DateTime, nullable=False, index=True)
    revoked_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    hall_ticket = relationship("HallTicket", back_populates="qr_tokens")


class QRScanLog(db.Model):
    __tablename__ = "qr_scan_logs"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    qr_token_id = db.Column(
        ID_TYPE,
        db.ForeignKey("qr_tokens.id", ondelete="SET NULL"),
        nullable=True,
    )
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="SET NULL"),
        nullable=True,
    )
    examination_id = db.Column(
        ID_TYPE,
        db.ForeignKey("examinations.id", ondelete="SET NULL"),
        nullable=True,
    )
    invigilator_id = db.Column(
        ID_TYPE,
        db.ForeignKey("invigilators.id", ondelete="SET NULL"),
        nullable=True,
    )
    scan_status = db.Column(
        db.Enum(
            "VALID",
            "INVALID",
            "EXPIRED",
            "WRONG_EXAMINATION",
            name="qr_scan_status",
        ),
        nullable=False,
    )
    scanned_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )
    detail = db.Column(String(255), nullable=True)

    __table_args__ = (
        db.Index("idx_scan_student_exam", "student_id", "examination_id"),
    )


class Attendance(db.Model):
    __tablename__ = "attendance"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="RESTRICT"),
        nullable=False,
    )
    examination_id = db.Column(
        ID_TYPE,
        db.ForeignKey("examinations.id", ondelete="RESTRICT"),
        nullable=False,
    )
    hall_id = db.Column(
        ID_TYPE,
        db.ForeignKey("halls.id", ondelete="SET NULL"),
        nullable=True,
    )
    invigilator_id = db.Column(
        ID_TYPE,
        db.ForeignKey("invigilators.id", ondelete="SET NULL"),
        nullable=True,
    )
    status = db.Column(
        db.Enum("PRESENT", "ABSENT", "LATE", "EXCUSED", name="attendance_status"),
        nullable=False,
    )
    scan_timestamp = db.Column(db.DateTime, nullable=True)
    marked_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    __table_args__ = (
        db.UniqueConstraint(
            "student_id",
            "examination_id",
            name="uq_attendance_student_exam",
        ),
    )


class Notification(db.Model):
    __tablename__ = "notifications"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    user_id = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    title = db.Column(String(150), nullable=False)
    message = db.Column(db.Text, nullable=False)
    is_read = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )
