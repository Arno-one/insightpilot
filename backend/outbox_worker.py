"""独立事件投递进程，支持不依赖 Redis 的本机演示。"""
import argparse
import logging
import time

from app.shared.outbox import dispatch

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--local", action="store_true", help="直接执行，不发送到 RQ")
    args = parser.parse_args()
    while True:
        try:
            dispatch(local=args.local)
        except Exception:
            logging.exception("投递暂不可用，稍后继续")
        time.sleep(3)
