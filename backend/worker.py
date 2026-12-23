"""Linux 使用隔离的 RQ Worker，Windows 本地演示使用线程计时器。"""
import os

from rq import SimpleWorker, Worker
from rq.timeouts import TimerDeathPenalty

from app.core.queue import get_default_queue


class LocalWorker(SimpleWorker):
    # Windows 没有 SIGALRM 和 fork，不能使用默认超时实现。
    death_penalty_class = TimerDeathPenalty


if __name__ == "__main__":
    queue = get_default_queue()
    worker = LocalWorker if os.name == "nt" else Worker
    worker([queue], connection=queue.connection).work()
