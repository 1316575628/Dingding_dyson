import time
from concurrent.futures import ThreadPoolExecutor, as_completed

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from datetime import datetime, date, timedelta

from database import get_db
from models import Schedule
from routers.config import get_config_value
from engine import should_notify_for_date, query_vika_status

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


class _TTLCache:
    """简单的 TTL 缓存（当前后端单进程使用足够）。"""

    def __init__(self, ttl_seconds: int = 30):
        self.ttl = ttl_seconds
        self._store: dict[tuple, tuple[str, float]] = {}

    def get(self, key: tuple) -> str | None:
        if key not in self._store:
            return None
        value, expire_at = self._store[key]
        if time.time() > expire_at:
            del self._store[key]
            return None
        return value

    def set(self, key: tuple, value: str):
        self._store[key] = (value, time.time() + self.ttl)


_vika_status_cache = _TTLCache(ttl_seconds=30)


def _find_active_schedule(db: Session, now: datetime):
    """查找当前处于打卡窗口的排班，覆盖昨天/今天/明天。"""
    today = now.date()
    for offset in (0, 1, -1):
        check_date = today + timedelta(days=offset)
        row = db.query(Schedule).filter(Schedule.date == check_date).first()
        if not row or not row.shift_template:
            continue
        action = should_notify_for_date(row.shift_template, check_date, now)
        if action:
            return check_date, row.shift_template, action
    return None, None, None


@router.get("")
def dashboard(db: Session = Depends(get_db)):
    now = datetime.now()
    today = now.date()

    active_date, active_shift, action = _find_active_schedule(db, now)
    today_row = db.query(Schedule).filter(Schedule.date == today).first()

    # 如果有跨天窗口（如明天凌晨班次的前夜提醒），优先展示对应班次
    shift = active_shift or (today_row.shift_template if today_row else None)
    shift_date = active_date if active_shift else today

    result = {
        "today": today.isoformat(),
        "now": now.strftime("%Y-%m-%d %H:%M:%S"),
        "shift_date": shift_date.isoformat(),
        "shift": None,
        "window": "休息",
        "clock_in_status": None,
        "clock_out_status": None,
        "skipped": is_skipped_today(db),
    }

    if shift:
        result["shift"] = {
            "id": shift.id,
            "name": shift.name,
            "color": shift.color,
            "start_time": shift.start_time.strftime("%H:%M") if shift.start_time else None,
            "end_time": shift.end_time.strftime("%H:%M") if shift.end_time else None,
            "is_rest": shift.is_rest,
        }

        if shift.is_rest:
            result["window"] = "休息"
        elif active_shift:
            result["window"] = "上班打卡时间" if action == "work" else "下班打卡时间"
        else:
            window = should_notify_for_date(shift, today, now)
            if window == "work":
                result["window"] = "上班打卡时间"
            elif window == "worked":
                result["window"] = "下班打卡时间"
            else:
                result["window"] = "非打卡时间"

    # 查询云端状态（仅在配置完整时），使用 TTL 缓存避免每次打开页面都阻塞请求
    api_key = get_config_value(db, "API_KEY")
    dst_id = get_config_value(db, "DST_ID")
    if api_key and dst_id:
        # 先命中缓存，未命中的行并发查询，避免两次外部请求串行叠加超时
        to_fetch: list[tuple[int, str]] = []
        for row_num, result_key in ((1, "clock_in_status"), (2, "clock_out_status")):
            cached = _vika_status_cache.get((api_key, dst_id, row_num))
            if cached is not None:
                result[result_key] = cached
            else:
                to_fetch.append((row_num, result_key))

        if to_fetch:
            with ThreadPoolExecutor(max_workers=len(to_fetch)) as pool:
                futures = {
                    pool.submit(query_vika_status, api_key, dst_id, row_num): (row_num, result_key)
                    for row_num, result_key in to_fetch
                }
                for fut in as_completed(futures):
                    row_num, result_key = futures[fut]
                    try:
                        status = fut.result()
                        _vika_status_cache.set((api_key, dst_id, row_num), status)
                        result[result_key] = status
                    except Exception as e:
                        result[result_key] = f"查询失败: {e}"

    return result


def is_skipped_today(db: Session) -> bool:
    key = f"skip_{date.today().isoformat()}"
    val = get_config_value(db, key)
    return val == "1"
