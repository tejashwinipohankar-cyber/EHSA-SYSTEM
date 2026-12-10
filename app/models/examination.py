from sqlalchemy import String
from sqlalchemy.orm import relationship

from backend.app.extensions import db
from backend.app.models.branch import ID_TYPE


class Subject(db.Model):
    __tablename__ = "subjects"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    branch_id = db.Column(
        ID_TYPE,
        db.ForeignKey("branches.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    code = db.Column(String(50), nullable=False, unique=True)
    name = db.Column(String(150), nullable=False)
    semester = db.Column(db.SmallInteger, nullable=False, default=5)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    branch = relationship("Branch", back_populates="subjects")
    schedules = relationship("ExamSchedule", back_populates="subject")

    def to_dict(self):
        return {
            "id": self.id,
            "branch_id": self.branch_id,
            "branch_code": self.branch.code if self.branch else "",
            "branch_name": self.branch.name if self.branch else "",
            "code": self.code,
            "name": self.name,
            "semester": self.semester,
        }


class Examination(db.Model):
    __tablename__ = "examinations"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    name = db.Column(String(150), nullable=False)
    academic_year = db.Column(String(9), nullable=False, default="2026-27")
    semester = db.Column(db.SmallInteger, nullable=False, default=5)
    examination_type = db.Column(
        db.Enum("SESSIONAL", "END_SEMESTER", name="examination_type_enum"),
        nullable=False,
        default="SESSIONAL",
    )
    status = db.Column(
        db.Enum("DRAFT", "PUBLISHED", "COMPLETED", "CANCELLED", name="examination_status_enum"),
        nullable=False,
        default="DRAFT",
    )
    exam_date = db.Column(db.Date, nullable=False)
    start_time = db.Column(db.Time, nullable=False)
    end_time = db.Column(db.Time, nullable=False)
    reporting_time = db.Column(db.Time, nullable=True)
    seating_published = db.Column(db.Boolean, nullable=False, default=False)
    created_by = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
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

    schedules = relationship(
        "ExamSchedule",
        back_populates="examination",
        cascade="all, delete-orphan",
        order_by="ExamSchedule.exam_date, ExamSchedule.start_time",
    )
    plans = relationship(
        "SeatingPlan",
        back_populates="examination",
        cascade="all, delete-orphan",
        order_by="SeatingPlan.version.desc()",
    )

    __table_args__ = (
        db.Index("idx_exam_date_status", "exam_date", "status"),
    )

    def to_dict(self, include_schedules=True):
        data = {
            "id": self.id,
            "name": self.name,
            "academic_year": self.academic_year,
            "semester": self.semester,
            "examination_type": self.examination_type,
            "status": self.status,
            "exam_date": self.exam_date.isoformat() if self.exam_date else None,
            "start_time": self.start_time.strftime("%H:%M") if self.start_time else None,
            "end_time": self.end_time.strftime("%H:%M") if self.end_time else None,
            "reporting_time": self.reporting_time.strftime("%H:%M") if self.reporting_time else None,
            "seating_published": bool(self.seating_published),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_schedules:
            data["schedules"] = [s.to_dict() for s in self.schedules]
            data["branches"] = sorted({s.branch.code for s in self.schedules if s.branch})
        return data


class ExamSchedule(db.Model):
    __tablename__ = "exam_schedules"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    examination_id = db.Column(
        ID_TYPE,
        db.ForeignKey("examinations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    branch_id = db.Column(
        ID_TYPE,
        db.ForeignKey("branches.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    subject_id = db.Column(
        ID_TYPE,
        db.ForeignKey("subjects.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    exam_date = db.Column(db.Date, nullable=False)
    start_time = db.Column(db.Time, nullable=False)
    end_time = db.Column(db.Time, nullable=False)
    reporting_time = db.Column(db.Time, nullable=True)

    examination = relationship("Examination", back_populates="schedules")
    branch = relationship("Branch")
    subject = relationship("Subject", back_populates="schedules")

    __table_args__ = (
        db.UniqueConstraint("examination_id", "branch_id", "subject_id", name="uq_exam_branch_subject"),
        db.Index("idx_schedule_branch_date", "branch_id", "exam_date"),
    )

    def to_dict(self):
        return {
            "id": self.id,
            "examination_id": self.examination_id,
            "branch_id": self.branch_id,
            "branch_code": self.branch.code if self.branch else "",
            "branch_name": self.branch.name if self.branch else "",
            "subject_id": self.subject_id,
            "subject_code": self.subject.code if self.subject else "",
            "subject_name": self.subject.name if self.subject else "",
            "exam_date": self.exam_date.isoformat() if self.exam_date else None,
            "start_time": self.start_time.strftime("%H:%M") if self.start_time else None,
            "end_time": self.end_time.strftime("%H:%M") if self.end_time else None,
            "reporting_time": self.reporting_time.strftime("%H:%M") if self.reporting_time else None,
        }
