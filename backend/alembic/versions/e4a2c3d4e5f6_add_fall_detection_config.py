"""add fall_detection_configs table

Revision ID: e4a2c3d4e5f6
Revises: d3f5a7b9c102
Create Date: 2026-02-25

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'e4a2c3d4e5f6'
down_revision: Union[str, Sequence[str], None] = 'd3f5a7b9c102'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "fall_detection_configs",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "camera_id",
            sa.String(),
            sa.ForeignKey("cameras.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("inactivity_timer_seconds", sa.Integer(), nullable=False, server_default="1"),
    )


def downgrade() -> None:
    op.drop_table("fall_detection_configs")
