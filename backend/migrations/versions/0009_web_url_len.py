"""Allow long Omada / FortiGate web addresses (tplinkcloud links exceed 200 chars).

Revision ID: 0009
Revises: 0008
"""
import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for col in ("omada_web_url", "firewall_web_url"):
        op.alter_column("locations", col, type_=sa.String(length=1000), existing_nullable=True)


def downgrade() -> None:
    for col in ("omada_web_url", "firewall_web_url"):
        op.alter_column("locations", col, type_=sa.String(length=200), existing_nullable=True)
