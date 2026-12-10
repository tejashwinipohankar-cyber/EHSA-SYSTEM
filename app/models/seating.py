from sqlalchemy import String
from sqlalchemy.orm import relationship

from backend.app.extensions import db
from backend.app.models.branch import ID_TYPE


class Hall(db.Model):
    __tablename__ = "halls"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    name = db.Column(String(80), nullable=False, unique=True)
    building = db.Column(String(100), nullable=False)
    floor = db.Column(String(50), nullable=False)
    entrance_direction = db.Column(String(20), nullable=False, default="NORTH")
    is_accessible = db.Column(db.Boolean, nullable=False, default=False)
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    rows = relationship("HallRow", back_populates="hall", cascade="all, delete-orphan", order_by="HallRow.row_number")


class HallRow(db.Model):
    __tablename__ = "hall_rows"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    hall_id = db.Column(
        ID_TYPE,
        db.ForeignKey("halls.id", ondelete="CASCADE"),
        nullable=False,
    )
    row_number = db.Column(db.SmallInteger, nullable=False)
    bench_count = db.Column(db.SmallInteger, nullable=False)

    hall = relationship("Hall", back_populates="rows")
    benches = relationship("Bench", back_populates="row", cascade="all, delete-orphan", order_by="Bench.bench_number")

    __table_args__ = (
        db.UniqueConstraint("hall_id", "row_number", name="uq_hall_row"),
        db.CheckConstraint("row_number > 0", name="ck_row_positive"),
        db.CheckConstraint("bench_count > 0", name="ck_row_bench_count"),
    )


class Bench(db.Model):
    __tablename__ = "benches"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    row_id = db.Column(
        ID_TYPE,
        db.ForeignKey("hall_rows.id", ondelete="CASCADE"),
        nullable=False,
    )
    bench_number = db.Column(db.SmallInteger, nullable=False)
    physical_code = db.Column(String(40), nullable=False, unique=True)
    is_active = db.Column(db.Boolean, nullable=False, default=True)

    row = relationship("HallRow", back_populates="benches")
    seats = relationship("PhysicalSeat", back_populates="bench", cascade="all, delete-orphan")

    __table_args__ = (
        db.UniqueConstraint("row_id", "bench_number", name="uq_row_bench"),
        db.CheckConstraint("bench_number > 0", name="ck_bench_positive"),
    )


class PhysicalSeat(db.Model):
    __tablename__ = "physical_seats"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    bench_id = db.Column(
        ID_TYPE,
        db.ForeignKey("benches.id", ondelete="CASCADE"),
        nullable=False,
    )
    position = db.Column(
        db.Enum("LEFT", "RIGHT", "SINGLE", name="seat_position"),
        nullable=False,
    )
    seat_code = db.Column(String(50), nullable=False, unique=True)
    is_active = db.Column(db.Boolean, nullable=False, default=True)

    bench = relationship("Bench", back_populates="seats")

    __table_args__ = (
        db.UniqueConstraint("bench_id", "position", name="uq_bench_position"),
    )


class BranchPairing(db.Model):
    __tablename__ = "branch_pairings"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    branch_a_id = db.Column(
        ID_TYPE,
        db.ForeignKey("branches.id", ondelete="CASCADE"),
        nullable=False,
    )
    branch_b_id = db.Column(
        ID_TYPE,
        db.ForeignKey("branches.id", ondelete="CASCADE"),
        nullable=False,
    )
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    display_order = db.Column(db.SmallInteger, nullable=False, default=1)

    branch_a = relationship("Branch", foreign_keys=[branch_a_id])
    branch_b = relationship("Branch", foreign_keys=[branch_b_id])

    __table_args__ = (
        db.UniqueConstraint("branch_a_id", "branch_b_id", name="uq_pairing_order"),
        db.CheckConstraint("branch_a_id <> branch_b_id", name="ck_pairing_distinct"),
    )


class SeatingPlan(db.Model):
    __tablename__ = "seating_plans"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    examination_id = db.Column(
        ID_TYPE,
        db.ForeignKey("examinations.id", ondelete="RESTRICT"),
        nullable=False,
    )
    version = db.Column(db.Integer, nullable=False)
    status = db.Column(
        db.Enum("DRAFT", "PUBLISHED", "SUPERSEDED", name="seating_plan_status"),
        nullable=False,
        default="DRAFT",
    )
    branch_sequence = db.Column(
        db.Enum("SEQUENTIAL", "MIXED", name="branch_sequence_policy"),
        nullable=False,
        default="MIXED",
    )
    leftover_bench_policy = db.Column(
        db.Enum("EMPTY", "CONTINUE", name="leftover_bench_policy"),
        nullable=False,
        default="EMPTY",
    )
    pairing_mode = db.Column(
        db.Enum("ADMIN_CONTROLLED", name="pairing_mode"),
        nullable=False,
        default="ADMIN_CONTROLLED",
    )
    created_by = db.Column(ID_TYPE, nullable=True)
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )
    published_at = db.Column(db.DateTime, nullable=True)

    examination = relationship("Examination", back_populates="plans")
    allocations = relationship("SeatingAllocation", back_populates="plan", cascade="all, delete-orphan")

    __table_args__ = (
        db.UniqueConstraint("examination_id", "version", name="uq_exam_plan_version"),
        db.CheckConstraint("version > 0", name="ck_plan_version"),
    )


class SeatingAllocation(db.Model):
    __tablename__ = "seating_allocations"

    id = db.Column(ID_TYPE, primary_key=True, autoincrement=True)
    plan_id = db.Column(
        ID_TYPE,
        db.ForeignKey("seating_plans.id", ondelete="CASCADE"),
        nullable=False,
    )
    student_id = db.Column(
        ID_TYPE,
        db.ForeignKey("students.id", ondelete="RESTRICT"),
        nullable=False,
    )
    physical_seat_id = db.Column(
        ID_TYPE,
        db.ForeignKey("physical_seats.id", ondelete="RESTRICT"),
        nullable=False,
    )
    created_at = db.Column(
        db.DateTime,
        nullable=False,
        server_default=db.func.current_timestamp(),
    )

    plan = relationship("SeatingPlan", back_populates="allocations")
    student = relationship("Student")
    physical_seat = relationship("PhysicalSeat")

    __table_args__ = (
        db.UniqueConstraint("plan_id", "student_id", name="uq_plan_student"),
        db.UniqueConstraint("plan_id", "physical_seat_id", name="uq_plan_seat"),
        db.Index("idx_seating_student", "student_id"),
    )
