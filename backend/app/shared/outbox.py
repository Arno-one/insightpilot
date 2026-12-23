"""任务完成与事件同事务写入，租约令牌隔离超时重投和迟到的消费者。"""
import logging
from uuid import uuid4

from sqlalchemy import text

from app.core.database import SessionLocal
from app.core.queue import get_default_queue

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 5


def schedule_completion(db, user, task):
    # 只写当前事务，不在提交之前触碰队列。同一销售任务只允许完成一次。
    db.execute(text("""
        INSERT INTO task_outbox(tenant_id,user_id,task_id,customer_id,kind)
        VALUES (:tenant_id,:user_id,:task_id,:customer_id,:kind)
    """), [dict(tenant_id=user["tenant_id"], user_id=user["user_id"],
               task_id=task["task_id"], customer_id=task["customer_id"], kind=kind)
           for kind in ("risk", "report")])
    return {"enqueue_status": "pending", "events": ["risk", "report"]}


def claim():
    """短事务认领；已入队但 Worker 崩溃的任务在租约过期后重新可见。"""
    with SessionLocal.begin() as db:
        row = db.execute(text("""
            SELECT id,attempts FROM task_outbox
            WHERE state IN ('pending','queued','running') AND available_at<=NOW()
            ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)).mappings().first()
        if not row:
            return None
        token = uuid4().hex
        if row["attempts"] >= MAX_ATTEMPTS:
            db.execute(text("""
                UPDATE task_outbox SET state='dead',last_error='LeaseExpired' WHERE id=:id
            """), {"id": row["id"]})
            return None
        db.execute(text("""
            UPDATE task_outbox SET token=:token, attempts=attempts+1, state='queued',
            available_at=DATE_ADD(NOW(), INTERVAL 15 MINUTE) WHERE id=:id
        """), {"id": row["id"], "token": token})
        return row["id"], token


def fail(event_id, token, error, state):
    # 只记录错误类型，避免把供应商响应、用户问题等写入管理页面。
    with SessionLocal.begin() as db:
        db.execute(text("""
            UPDATE task_outbox SET state=IF(attempts>=:limit,'dead','pending'),
            last_error=:error, available_at=TIMESTAMPADD(SECOND, 5*POW(2,attempts-1), NOW())
            WHERE id=:id AND token=:token AND state=:state
        """), dict(id=event_id, token=token, state=state, limit=MAX_ATTEMPTS, error=type(error).__name__))


def dispatch(limit=20, *, local=False):
    """生产使用 RQ。无 Redis 的单机演示可显式选择同步消费。"""
    for _ in range(limit):
        event = claim()
        if not event:
            break
        try:
            if local:
                consume(*event)
            else:
                get_default_queue().enqueue("app.shared.outbox.consume", *event,
                                            job_id=event[1], job_timeout=600)
        except Exception as exc:
            logger.exception("事件投递异常 id=%s", event[0])
            if not local:
                fail(*event, exc, "queued")
                break


def complete(db, event):
    # 与风险快照或报告同事务确认；失去租约时回滚本次业务写入。
    result = db.execute(text("""
        UPDATE task_outbox SET state='done',last_error=NULL
        WHERE id=:id AND token=:token AND state='running'
    """), {"id": event[0], "token": event[1]})
    if result.rowcount != 1:
        raise RuntimeError("事件租约已失效")


def consume(event_id, token):
    with SessionLocal.begin() as db:
        params = dict(id=event_id, token=token)
        if not db.execute(text("""
            UPDATE task_outbox SET state='running', available_at=DATE_ADD(NOW(), INTERVAL 15 MINUTE)
            WHERE id=:id AND token=:token AND state='queued'
        """), params).rowcount:
            return "duplicate"
        row = db.execute(text("SELECT * FROM task_outbox WHERE id=:id"), params).mappings().one()
    try:
        from app.modules.agent.graphs.business_report_graph import run_business_report_workflow
        from app.modules.agent.graphs.risk_analysis_graph import run_risk_analysis_workflow

        args = dict(tenant_id=row["tenant_id"], user_id=row["user_id"], event=(event_id, token))
        if row["kind"] == "risk":
            return run_risk_analysis_workflow(**args, customer_id=row["customer_id"])
        if row["kind"] == "report":
            return run_business_report_workflow(**args, report_date=row["created_at"].date().isoformat())
        raise ValueError("未知任务事件")
    except Exception as exc:
        fail(event_id, token, exc, "running")
        raise
