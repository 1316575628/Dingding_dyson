from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from database import get_db
from routers.config import get_config_value
from services.push import push_feishu, push_fwalert, log_push

router = APIRouter(prefix="/system", tags=["system"])


@router.post("/check-now")
def check_now():
    """立即执行一次打卡检测。

    与定时任务共用 engine 的执行锁，重叠时本次会被跳过，避免重复推送。
    """
    from engine import run_check

    run_check()
    return {"message": "已执行一次打卡检测，详情见推送日志"}


class PushTestPayload(BaseModel):
    # feishu / fwalert / 留空表示全部
    channel: str | None = None


@router.post("/push-test")
def push_test(payload: PushTestPayload | None = None, db: Session = Depends(get_db)):
    """向已配置的推送渠道发送一条测试消息，用于验证 webhook。"""
    channel = payload.channel if payload else None
    if channel not in (None, "feishu", "fwalert"):
        raise HTTPException(status_code=400, detail="channel 只能为 feishu、fwalert 或留空")

    fs_webhook = get_config_value(db, "fs_webhook")
    fw_webhook = get_config_value(db, "fw_webhook")
    msg = "【测试】钉钉打卡提醒系统推送测试，收到即表示配置正确"

    results: dict[str, dict] = {}

    if channel in (None, "feishu"):
        if not fs_webhook:
            results["feishu"] = {"ok": False, "detail": "未配置 fs_webhook"}
        else:
            ok, err = push_feishu(fs_webhook, msg)
            log_push(
                db, "system", "feishu", "success" if ok else "fail",
                "info" if ok else "error", None if ok else err,
            )
            results["feishu"] = {"ok": ok, "detail": err}

    if channel in (None, "fwalert"):
        if not fw_webhook:
            results["fwalert"] = {"ok": False, "detail": "未配置 fw_webhook"}
        else:
            ok, err = push_fwalert(fw_webhook, msg)
            log_push(
                db, "system", "fwalert", "success" if ok else "fail",
                "info" if ok else "error", None if ok else err,
            )
            results["fwalert"] = {"ok": ok, "detail": err}

    all_ok = bool(results) and all(r["ok"] for r in results.values())
    return {
        "message": "推送测试成功" if all_ok else "部分或全部渠道推送失败",
        "results": results,
    }
