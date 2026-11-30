"""Omada controller integration

Revision ID: 0008
Revises: 0007
"""
import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("locations", sa.Column("omada_site_id", sa.String(length=64), nullable=True))
    op.add_column("locations", sa.Column("omada_web_url", sa.String(length=200), nullable=True))
    op.add_column("locations", sa.Column("firewall_web_url", sa.String(length=200), nullable=True))
    op.create_table(
        "omada_blocks",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("location_id", sa.Integer(), nullable=False),
        sa.Column("mac", sa.String(length=32), nullable=False),
        sa.Column("label", sa.String(length=160), nullable=True),
        sa.Column("reason", sa.String(length=255), nullable=True),
        sa.Column("blocked_by", sa.String(length=64), nullable=True),
        sa.Column("blocked_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["location_id"], ["locations.id"]),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_omada_blocks_location_id"), "omada_blocks", ["location_id"], unique=False)
    op.create_index("ix_omada_blocks_loc_mac", "omada_blocks", ["location_id", "mac"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_omada_blocks_loc_mac", table_name="omada_blocks")
    op.drop_index(op.f("ix_omada_blocks_location_id"), table_name="omada_blocks")
    op.drop_table("omada_blocks")
    op.drop_column("locations", "firewall_web_url")
    op.drop_column("locations", "omada_web_url")
    op.drop_column("locations", "omada_site_id")
