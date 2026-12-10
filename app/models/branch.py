from sqlalchemy import BigInteger, Integer, String
from sqlalchemy.orm import relationship

from backend.app.extensions import db


ID_TYPE = BigInteger().with_variant(Integer, "sqlite")


class Branch(db.Model):
    __tablename__ = "branches"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    code = db.Column(String(20), nullable=False, unique=True)
    name = db.Column(String(100), nullable=False, unique=True)
    group_type = db.Column(
        db.Enum("TECH", "CORE", name="branch_group_type"),
        nullable=False,
        default="TECH",
    )
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    students = relationship("Student", back_populates="branch")
    subjects = relationship("Subject", back_populates="branch")
    def to_dict(self):
        return {
            "id": self.id,
            "code": self.code,
            "name": self.name,
            "group_type": self.group_type,
        }
