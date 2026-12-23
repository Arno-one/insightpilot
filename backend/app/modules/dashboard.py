"""按当前会话权限聚合驾驶舱。缓存只保存短时统计，不缓存会话或授权结果。"""
from threading import Lock
from time import monotonic
import logging

from cachetools import TTLCache
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import settings
from app.core.database import get_db
from app.modules.auth.dependencies import get_current_user, require_permission
from app.modules.task.router import _task_scope_where
from app.shared.response import success

router = APIRouter()
cache = TTLCache(maxsize=1024, ttl=settings.dashboard_cache_seconds, timer=monotonic)
lock = Lock()
logger = logging.getLogger(__name__)

# 每名客户仅统计最新一次快照；时间相同则按主键决定顺序。
RISK = """
    SELECT COUNT(*) AS total, COUNT(IF(risk_level='high',1,NULL)) AS high,
           COUNT(IF(risk_level='medium',1,NULL)) AS medium
    FROM (SELECT risk_level, ROW_NUMBER() OVER (
        PARTITION BY customer_id ORDER BY created_at DESC,id DESC) AS rn
        FROM customer_risk_snapshot WHERE tenant_id=:tenant_id) latest WHERE rn=1
"""
PERMISSIONS = {
    "risks": {"crm:risk:read:team", "crm:risk:read:all"},
    "tasks": {"task:read:self", "task:read:team", "task:read:all"},
    "approvals": {"approval:review:agent_task"},
    "reports": {"report:read:team", "report:read:all"},
}


@router.get("/dashboard/overview")
def overview(section: str | None = None, user=Depends(get_current_user), db=Depends(get_db)):
    if section and section not in PERMISSIONS:
        raise HTTPException(400, "未知模块")
    queries = {
        "risks": RISK,
        "tasks": f"""SELECT COUNT(*) AS active FROM sales_task t WHERE {_task_scope_where(user)}
                     AND t.status IN ('pending','in_progress')""",
        "approvals": """SELECT COUNT(*) AS pending FROM approval_record
                        WHERE tenant_id=:tenant_id AND status='pending'""",
        "reports": """SELECT report_id, summary, suggestions FROM business_report
                      WHERE tenant_id=:tenant_id AND report_type='daily'
                      ORDER BY report_date DESC, created_at DESC, id DESC LIMIT 1""",
    }
    result = {}
    for name, sql in queries.items():
        if section and section != name:
            continue
        if not PERMISSIONS[name].intersection(user["permission_codes"]):
            result[name] = {"status": "无权限"}
            continue
        key = (user["tenant_id"], user["user_id"], tuple(sorted(user["permission_codes"])), name)
        with lock:
            cached = cache.get(key)
        if cached is not None and not section:
            result[name] = cached
            continue
        try:
            row = db.execute(text(sql), user).mappings().first()
            result[name] = dict(row or {})
            with lock:
                cache[key] = result[name]
        except SQLAlchemyError:
            db.rollback()
            logger.exception("驾驶舱模块查询失败 %s", name)
            result[name] = {"status": "加载失败"}
    return success(result)


# 运维接口只允许系统管理员访问，所有查询和重试均绑定租户。
admin = require_permission("system:rbac:manage")


@router.get("/system/delivery")
def delivery(before: int | None = Query(None, gt=0), user=Depends(admin), db=Depends(get_db)):
    params = {"tenant_id": user["tenant_id"], "before": before}
    counts = db.execute(text("""
        SELECT state,COUNT(*) FROM task_outbox WHERE tenant_id=:tenant_id GROUP BY state
    """), params).all()
    dead = db.execute(text("""
        SELECT id,kind,task_id,attempts,last_error,updated_at FROM task_outbox
        WHERE tenant_id=:tenant_id AND state='dead' AND (:before IS NULL OR id<:before)
        ORDER BY id DESC LIMIT 50
    """), params).mappings().all()
    usage = db.execute(text("""
        SELECT model,source,COUNT(*) AS calls,SUM(total_tokens) AS tokens,
        SUM(estimated_cost) AS cost_usd, SUM(status='failed') AS failures
        FROM llm_call_log WHERE tenant_id=:tenant_id AND created_at>=CURDATE()
        GROUP BY model,source ORDER BY tokens DESC
    """), params).mappings().all()
    return success({"counts": dict(counts), "dead": list(dead), "usage": list(usage)})


@router.post("/system/delivery/{event_id}/retry")
def retry(event_id: int, user=Depends(admin), db=Depends(get_db)):
    updated = db.execute(text("""
        UPDATE task_outbox SET state='pending',token=NULL,attempts=0,available_at=NOW()
        WHERE tenant_id=:tenant_id AND id=:id AND state='dead'
    """), dict(id=event_id, tenant_id=user["tenant_id"]))
    if not updated.rowcount:
        raise HTTPException(409, "事件不存在或已经重新投递")
    db.commit()
    logger.info("管理员重新投递 tenant=%s user=%s event=%s", user["tenant_id"], user["user_id"], event_id)
    return success({"id": event_id}, "已登记重试")
