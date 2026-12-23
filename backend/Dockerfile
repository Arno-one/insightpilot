# 后端、任务进程和迁移共用镜像。
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ .
COPY docs/insightpilot_rag_docs/ /srv/docs/insightpilot_rag_docs/
RUN useradd --create-home pilot && mkdir -p logs && chown pilot logs
USER pilot
CMD ["python","-m","uvicorn","app.main:app","--host","0.0.0.0","--port","8088"]
