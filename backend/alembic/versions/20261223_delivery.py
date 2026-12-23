"""任务事件、模型预算和驾驶舱索引。"""
from alembic import op
from sqlalchemy import inspect

revision = "20261223_delivery"
down_revision = "20260708_memory_extract_job"

INDEXES = {
    "sales_task": ("ix_pilot_task", ["tenant_id", "status", "assignee_user_id"]),
    "customer_risk_snapshot": ("ix_pilot_risk", ["tenant_id", "customer_id", "created_at", "id"]),
    "business_report": ("ix_pilot_report", ["tenant_id", "report_date", "created_at"]),
}


def upgrade():
    # MySQL DDL 隐式提交，允许中途中断后继续执行。
    op.execute("""
        CREATE TABLE IF NOT EXISTS task_outbox (
          id BIGINT PRIMARY KEY AUTO_INCREMENT,
          tenant_id VARCHAR(64) NOT NULL, task_id VARCHAR(64) NOT NULL,
          user_id VARCHAR(64) NOT NULL, customer_id VARCHAR(64) NOT NULL,
          kind VARCHAR(16) NOT NULL, state VARCHAR(16) NOT NULL DEFAULT 'pending',
          attempts INT NOT NULL DEFAULT 0, token CHAR(32), last_error VARCHAR(120),
          available_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY uq_task_event (tenant_id,task_id,kind),
          KEY ix_dispatch(state,available_at,id), KEY ix_ops(tenant_id,state,id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """)
    op.execute("""
        CREATE TABLE IF NOT EXISTS llm_daily_budget (
          tenant_id VARCHAR(64) NOT NULL, subject VARCHAR(96) NOT NULL,
          budget_day DATE NOT NULL, used_tokens BIGINT NOT NULL DEFAULT 0,
          PRIMARY KEY (tenant_id, subject, budget_day)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    """)
    inspector = inspect(op.get_bind())
    for table, (name, cols) in INDEXES.items():
        if name not in {idx["name"] for idx in inspector.get_indexes(table)}:
            op.create_index(name, table, cols)


def downgrade():
    for table, (name, _) in INDEXES.items():
        op.drop_index(name, table_name=table)
    op.drop_table("llm_daily_budget")
    op.drop_table("task_outbox")
