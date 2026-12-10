from sqlalchemy import String, Text
from sqlalchemy.orm import relationship

from backend.app.extensions import db
from backend.app.models.branch import ID_TYPE


class Student(db.Model):
    __tablename__ = "students"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    user_id = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    student_id = db.Column(String(50), nullable=False, unique=True)
    roll_number = db.Column(String(50), nullable=False, unique=True)
    full_name = db.Column(String(150), nullable=False, index=True)
    gender = db.Column(
        db.Enum(
            "FEMALE",
            "MALE",
            "OTHER",
            "PREFER_NOT_TO_SAY",
            name="student_gender",
        ),
        nullable=True,
    )
    course = db.Column(String(100), nullable=False, default="Bachelor of Engineering")
    branch_id = db.Column(
        ID_TYPE,
        db.ForeignKey("branches.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    admission_year = db.Column(db.SmallInteger, nullable=False)
    academic_year = db.Column(String(9), nullable=False)
    current_year = db.Column(String(20), nullable=False)
    semester = db.Column(db.SmallInteger, nullable=False)
    division = db.Column(String(10), nullable=False)
    date_of_birth = db.Column(db.Date, nullable=False)
    college_email = db.Column(String(191), nullable=False, unique=True)
    contact_number = db.Column(String(30), nullable=False)
    address = db.Column(String(255), nullable=False, default="")
    city = db.Column(String(100), nullable=False, default="")
    state = db.Column(String(100), nullable=False, default="")
    pin_code = db.Column(String(6), nullable=False, default="")
    academic_session = db.Column(String(20), nullable=False, default="")
    college_name = db.Column(String(191), nullable=False)
    profile_photo = db.Column(String(255), nullable=False)
    account_status = db.Column(
        db.Enum("ACTIVE", "INACTIVE", name="student_account_status"),
        nullable=False,
        default="ACTIVE",
    )
    accessibility_required = db.Column(db.Boolean, nullable=False, default=False)
    accessibility_notes = db.Column(Text, nullable=True)
    registration_status = db.Column(
        db.Enum(
            "PENDING",
            "APPROVED",
            "REJECTED",
            "CORRECTION_REQUIRED",
            name="student_registration_status",
        ),
        nullable=False,
        default="APPROVED",
    )
    rejection_reason = db.Column(Text, nullable=True)
    correction_request = db.Column(Text, nullable=True)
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

    branch = relationship("Branch", back_populates="students")
    user = relationship("User", back_populates="student")
    __table_args__ = (
        db.Index("idx_student_branch_semester", "branch_id", "semester"),
        db.Index("idx_student_status", "account_status"),
    )

    def to_dict(self, include_restricted=False, include_dob=False):
        data = {
            "id": self.id,
            "user_id": self.user_id,
            "student_id": self.student_id,
            "roll_number": self.roll_number,
            "full_name": self.full_name,
            "branch_id": self.branch_id,
            "branch_code": self.branch.code if self.branch else "",
            "branch_name": self.branch.name if self.branch else "",
            "admission_year": self.admission_year,
            "academic_year": self.academic_year,
            "current_year": self.current_year,
            "semester": self.semester,
            "division": self.division,
            "college_email": self.college_email,
            "contact_number": self.contact_number,
            "college_name": self.college_name,
            "profile_photo": self.profile_photo,
            "account_status": self.account_status,
            "registration_status": self.registration_status,
            "is_activated": bool(self.user and self.user.password_hash),
            "accessibility_required": bool(self.accessibility_required),
        }
        if include_dob:
            data["date_of_birth"] = self.date_of_birth.isoformat() if self.date_of_birth else None
        if include_restricted:
            data["accessibility_notes"] = self.accessibility_notes or ""
        return data
