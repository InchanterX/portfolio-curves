from pathlib import Path

from alembic import op

revision = "0008_stress_curves"
down_revision = "0007_collector"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Install the versioned stress methodology and reporting views."""
    op.get_bind().exec_driver_sql(
        Path(__file__).with_suffix(".sql").read_text(encoding="utf-8"),
        execution_options={"no_parameters": True},
    )


def downgrade() -> None:
    """Remove the methodology only if no calculation history exists."""
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM calc.curve_run r JOIN app.methodology_version m
                       ON m.id = r.methodology_id WHERE m.code = 'irrbb_excel_stress') THEN
                RAISE EXCEPTION 'Cannot remove methodology with calculation history';
            END IF;
        END $$;
        DROP VIEW mart.v_irrbb_summary;
        DROP VIEW mart.v_irrbb_curve;
        DROP INDEX calc.uq_collector_curve_run;
        ALTER FUNCTION app.guard_run() SECURITY INVOKER;
        ALTER FUNCTION app.guard_run() RESET search_path;
        ALTER TABLE app.methodology_version DISABLE TRIGGER protect_methodology;
        DELETE FROM app.methodology_version WHERE code = 'irrbb_excel_stress';
        ALTER TABLE app.methodology_version ENABLE TRIGGER protect_methodology;
        ALTER TABLE app.scenario DISABLE TRIGGER protect_scenario;
        DELETE FROM app.scenario WHERE code LIKE 'irrbb_excel_v1_%';
        ALTER TABLE app.scenario ENABLE TRIGGER protect_scenario;
    """)
