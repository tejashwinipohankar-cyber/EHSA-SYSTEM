from sqlalchemy import String
from sqlalchemy.orm import relationship

from backend.app.extensions import db
from backend.app.models.branch import ID_TYPE


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    username = db.Column(String(100), nullable=False, unique=True)
    email = db.Column(String(191), nullable=True, unique=True)
    password_hash = db.Column(String(255), nullable=True)
    role = db.Column(
        db.Enum("ADMIN", "STUDENT", "INVIGILATOR", name="user_role"),
        nullable=False,
    )
    is_active = db.Column(db.Boolean, nullable=False, default=True)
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

    student = relationship("Student", back_populates="user", uselist=False)
    admin_profile = relationship("AdminProfile", back_populates="user", uselist=False)
    invigilator_profile = relationship("Invigilator", back_populates="user", uselist=False)

    def to_dict(self):
        return {
            "id": self.id,
            "username": self.username,
            "email": self.email,
            "role": self.role,
            "is_active": bool(self.is_active),
            "has_password": bool(self.password_hash),
        }


class AdminProfile(db.Model):
    __tablename__ = "admins"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    user_id = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    full_name = db.Column(String(150), nullable=False)
    employee_id = db.Column(String(50), nullable=False, unique=True)
    department = db.Column(String(100), nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    user = relationship("User", back_populates="admin_profile")


class Invigilator(db.Model):
    __tablename__ = "invigilators"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    user_id = db.Column(
        ID_TYPE,
        db.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    full_name = db.Column(String(150), nullable=False)
    employee_id = db.Column(String(50), nullable=False, unique=True)
    department_id = db.Column(
        ID_TYPE,
        db.ForeignKey("departments.id", ondelete="SET NULL"),
        nullable=True,
    )
    contact_number = db.Column(String(30), nullable=True)
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    user = relationship("User", back_populates="invigilator_profile")
    assignments = relationship("ExamAssignment", back_populates="invigilator")
