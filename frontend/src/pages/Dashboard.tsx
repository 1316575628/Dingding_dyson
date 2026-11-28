import { useEffect, useState, useRef } from 'react'
import { Row, Col, Tag, Button, App, Skeleton, Progress, Space, Alert } from 'antd'
import {
  CheckCircleOutlined,
  PauseCircleOutlined,
  FieldTimeOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
  DashboardOutlined,
  CloudOutlined,
  SyncOutlined,
  LoginOutlined,
  LogoutOutlined,
} from '@ant-design/icons'
import dayjs from 'dayjs'
import api from '../api'
import StatusCard from '../components/StatusCard'
import SectionCard from '../components/SectionCard'
import PageHeader from '../components/PageHeader'

interface Shift {
  id: number
  name: string
  color: string
  start_time: string
  end_time: string
  is_rest: boolean
}

interface HealthInfo {
  scheduler: string
  database: string
}

interface DashboardData {
  today: string
  shift: Shift | null
  window: string
  clock_in_status: string | null
  clock_out_status: string | null
  skipped: boolean
}

const CACHE_KEY = 'dingding_dashboard_cache'

function loadCache(): DashboardData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function saveCache(data: DashboardData) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data))
  } catch {
    // ignore
  }
}

type ShiftPhase = 'before' | 'during' | 'after'

/** 计算班次进度与所处阶段，支持跨天夜班 */
function windowProgress(
  shift: Shift | null,
  now: dayjs.Dayjs,
): { percent: number; phase: ShiftPhase } | null {
  if (!shift || !shift.start_time || !shift.end_time || shift.is_rest) return null
  const [sh, sm] = shift.start_time.split(':').map(Number)
  const [eh, em] = shift.end_time.split(':').map(Number)
  const start = now.hour(sh).minute(sm).second(0)
  let end = now.hour(eh).minute(em).second(0)
  if (!end.isAfter(start)) end = end.add(1, 'day') // 跨天或等长班次

  if (now.isBefore(start)) return { percent: 0, phase: 'before' }
  if (!now.isBefore(end)) return { percent: 100, phase: 'after' }

  const total = end.diff(start, 'minute')
  const passed = now.diff(start, 'minute')
  return {
    percent: Math.min(100, Math.max(0, Math.round((passed / Math.max(total, 1)) * 100))),
    phase: 'during',
  }
}

function Dashboard() {
  const { message } = App.useApp()
  const [data, setData] = useState<DashboardData | null>(loadCache)
  const [fetching, setFetching] = useState(false)
  const [skipping, setSkipping] = useState(false)
  const [checking, setChecking] = useState(false)
  const [health, setHealth] = useState<HealthInfo | null>(null)
  const [now, setNow] = useState(dayjs())
  const intervalRef = useRef<number | null>(null)
  const hasDataRef = useRef(false)

  const fetchData = async (silent = false) => {
    if (!silent) setFetching(true)
    try {
      const res = await api.get('/dashboard')
      const payload: DashboardData = {
        today: res.data.today,
        shift: res.data.shift,
        window: res.data.window,
        clock_in_status: res.data.clock_in_status,
        clock_out_status: res.data.clock_out_status,
        skipped: res.data.skipped,
      }
      setData(payload)
      saveCache(payload)
      hasDataRef.current = true
    } catch (e) {
      if (!hasDataRef.current) {
        message.error('获取仪表盘数据失败')
      }
    } finally {
      if (!silent) setFetching(false)
    }
  }

  const fetchHealth = async () => {
    try {
      const res = await api.get('/health')
      setHealth({ scheduler: res.data.scheduler, database: res.data.database })
    } catch {
      // 后端不可达时也视为异常，提醒用户
      setHealth({ scheduler: 'unreachable', database: 'error' })
    }
  }

  useEffect(() => {
    fetchData(!!data)
    fetchHealth()

    intervalRef.current = window.setInterval(() => {
      fetchData(true)
      fetchHealth()
    }, 30000)

    return () => {
      if (intervalRef.current) window.clearInterval(intervalRef.current)
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(dayjs()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const toggleSkip = async () => {
    if (skipping) return
    setSkipping(true)
    try {
      await api.post('/skip/today', { skipped: !data?.skipped })
      message.success('操作成功')
      fetchData(true)
    } catch (e) {
      message.error('操作失败')
    } finally {
      setSkipping(false)
    }
  }

  const runCheckNow = async () => {
    if (checking) return
    setChecking(true)
    try {
      await api.post('/system/check-now')
      message.success('已触发一次打卡检测')
      fetchData(true)
    } catch (e) {
      message.error('触发检测失败')
    } finally {
      setChecking(false)
    }
  }

  const inWindow = data?.window === '上班打卡时间' || data?.window === '下班打卡时间'
  const showSkeleton = !data && fetching
  const progressInfo = windowProgress(data?.shift || null, now)
  const progress = progressInfo?.percent ?? null
  const healthDegraded = health !== null && (health.scheduler !== 'running' || health.database !== 'ok')

  // 下次检测倒计时：scheduler 每分钟第 0 秒触发（CronTrigger minute="*"）
  const secondsLeft = 60 - now.second()
  const countdownPercent = Math.round(((60 - secondsLeft) / 60) * 100)

  return (
    <div>
      <PageHeader
        title="仪表盘"
        subtitle="查看今日班次、打卡窗口状态和系统运行情况"
        actions={
          <Space size={12}>
            <Button onClick={runCheckNow} loading={checking} disabled={checking}>
              立即检查
            </Button>
            <Button
              type={data?.skipped ? 'default' : 'primary'}
              danger={!data?.skipped}
              onClick={toggleSkip}
              loading={skipping}
              disabled={skipping}
            >
              {data?.skipped ? '取消跳过今日' : '今日跳过'}
            </Button>
          </Space>
        }
      />

      {healthDegraded && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 24, borderRadius: 12 }}
          message="定时检测未正常运行，可能收不到打卡提醒"
          description={`数据库：${health?.database === 'ok' ? '正常' : '异常'}；调度器：${
            health?.scheduler === 'running' ? '运行中' : '已停止'
          }。请检查后端容器状态，必要时重启服务。`}
        />
      )}

      {/* Hero 状态卡：极淡渐变色块 */}
      <SectionCard style={{ marginBottom: 24 }}>
        {showSkeleton ? (
          <Skeleton active paragraph={{ rows: 2 }} title={{ width: '40%' }} />
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 24,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <div
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 20,
                  background: data?.shift ? `${data.shift.color}18` : 'var(--gm-surface-1)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: data?.shift ? data.shift.color : 'var(--gm-on-surface-variant)',
                  fontSize: 36,
                }}
              >
                <DashboardOutlined />
              </div>
              <div>
                <div style={{ fontSize: 14, color: 'var(--gm-on-surface-variant)', fontWeight: 500, marginBottom: 4 }}>
                  今日状态
                </div>
                <div className="dash-shift-name" style={{ color: 'var(--gm-on-surface)', marginBottom: 8 }}>
                  {data?.shift ? data.shift.name : '休息'}
                </div>
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  {data?.shift && (
                    <Tag color={data.shift.color} style={{ fontSize: 13, borderRadius: 999, marginRight: 0 }}>
                      {data.shift.start_time} - {data.shift.end_time}
                    </Tag>
                  )}
                  <Tag
                    icon={inWindow ? <CheckCircleOutlined /> : <PauseCircleOutlined />}
                    color={inWindow ? 'success' : 'default'}
                    style={{ fontSize: 13, borderRadius: 999, marginRight: 0 }}
                  >
                    {data?.window}
                  </Tag>
                </div>
              </div>
            </div>
            <div style={{ textAlign: 'right', minWidth: 200 }}>
              <div style={{ fontSize: 14, color: 'var(--gm-on-surface-variant)', fontWeight: 500, marginBottom: 4 }}>
                当前时间
              </div>
              <div className="dash-clock" style={{ color: 'var(--gm-on-surface)' }}>
                {now.format('HH:mm:ss')}
              </div>
              <div style={{ fontSize: 14, color: 'var(--gm-on-surface-variant)', fontWeight: 500, marginTop: 4 }}>
                {now.format('YYYY年MM月DD日 dddd')}
              </div>
            </div>
          </div>
        )}
      </SectionCard>

      {/* 状态卡区：今日班次 / 班次进度 / 下次检测 */}
      <Row gutter={[24, 24]} style={{ marginBottom: 24 }}>
        <Col xs={24} md={12}>
          <StatusCard
            label="班次进度"
            value={progress === null ? '—' : `${progress}%`}
            loading={showSkeleton}
            tone={progressInfo?.phase === 'after' ? 'success' : 'primary'}
            icon={<FieldTimeOutlined />}
            description={
              progress === null
                ? '无有效班次'
                : progressInfo?.phase === 'before'
                  ? '班次尚未开始'
                  : progressInfo?.phase === 'after'
                    ? '班次已结束'
                    : '当前班次进行中'
            }
          >
            {progress !== null && (
              <Progress
                percent={progress}
                showInfo={false}
                strokeColor={{ from: '#1a73e8', to: '#34a853' }}
                trailColor="#e8eaed"
                style={{ marginTop: 12, marginBottom: 0 }}
              />
            )}
          </StatusCard>
        </Col>
        <Col xs={24} md={12}>
          <StatusCard
            label="下次检测"
            value={`${secondsLeft} 秒后`}
            tone="primary"
            icon={<SyncOutlined spin={secondsLeft <= 5} />}
            description="系统每分钟整点检测一次打卡状态"
          >
            <Progress
              percent={countdownPercent}
              showInfo={false}
              strokeColor="#1a73e8"
              trailColor="#e8eaed"
              style={{ marginTop: 12, marginBottom: 0 }}
            />
          </StatusCard>
        </Col>
      </Row>

      {/* 云端状态：大模块内上下班两个对等子模块 */}
      <SectionCard
        style={{ marginBottom: 24 }}
        title={
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CloudOutlined style={{ color: 'var(--gm-primary)' }} /> 云端状态
          </span>
        }
      >
        <Skeleton active loading={showSkeleton} paragraph={{ rows: 2 }} title={false}>
          <Row gutter={[24, 24]}>
            <Col xs={24} md={12}>
              <CloudStatusItem
                icon={<LoginOutlined />}
                label="上班打卡"
                status={data?.clock_in_status || '未配置'}
              />
            </Col>
            <Col xs={24} md={12}>
              <CloudStatusItem
                icon={<LogoutOutlined />}
                label="下班打卡"
                status={data?.clock_out_status || '未配置'}
              />
            </Col>
          </Row>
        </Skeleton>
      </SectionCard>

      {/* 详细信息 */}
      <SectionCard
        title={
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CalendarOutlined style={{ color: 'var(--gm-primary)' }} /> 详细信息
          </span>
        }
      >
        <Skeleton active loading={showSkeleton} paragraph={{ rows: 5 }} title={false}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
              gap: '20px 48px',
            }}
          >
            <InfoRow label="日期" value={data?.today} icon={<CalendarOutlined />} />
            <InfoRow
              label="当前时间"
              value={now.format('YYYY-MM-DD HH:mm:ss')}
              icon={<ClockCircleOutlined />}
            />
            <InfoRow
              label="班次"
              value={
                data?.shift ? (
                  <Tag color={data.shift.color} style={{ fontSize: 13, borderRadius: 999 }}>
                    {data.shift.name}
                  </Tag>
                ) : (
                  '休息'
                )
              }
            />
            <InfoRow
              label="打卡窗口"
              value={
                <Tag
                  icon={inWindow ? <CheckCircleOutlined /> : <PauseCircleOutlined />}
                  color={inWindow ? 'success' : 'default'}
                  style={{ fontSize: 13, borderRadius: 999 }}
                >
                  {data?.window}
                </Tag>
              }
            />
            <InfoRow label="上班状态" value={data?.clock_in_status || '未配置'} />
            <InfoRow label="下班状态" value={data?.clock_out_status || '未配置'} />
          </div>
        </Skeleton>
      </SectionCard>
    </div>
  )
}

function CloudStatusItem({
  icon,
  label,
  status,
}: {
  icon: React.ReactNode
  label: string
  status: string
}) {
  // 状态语义配色
  const isError = status.includes('未打卡') || status.includes('失败')
  const isSuccess = status.includes('已打卡') || status.includes('已提醒')
  const tone = isError ? 'var(--gm-error)' : isSuccess ? 'var(--gm-success)' : 'var(--gm-on-surface-variant)'

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 20,
        padding: '20px 24px',
        borderRadius: 14,
        background: 'rgba(255, 255, 255, 0.34)',
        border: '1px solid var(--glass-border)',
        boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.6)',
        height: '100%',
      }}
    >
      <div
        style={{
          width: 56,
          height: 56,
          borderRadius: 16,
          background: 'rgba(255, 255, 255, 0.5)',
          border: '1px solid var(--glass-border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: tone,
          fontSize: 26,
          flexShrink: 0,
          boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.7)',
        }}
      >
        {icon}
      </div>
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: 14,
            color: 'var(--gm-on-surface-variant)',
            fontWeight: 500,
            marginBottom: 4,
          }}
        >
          {label}
        </div>
        <div
          style={{
            fontSize: 22,
            fontWeight: 600,
            color: tone,
            lineHeight: 1.25,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={status}
        >
          {status}
        </div>
      </div>
    </div>
  )
}

function InfoRow({ label, value, icon }: { label: string; value: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 28 }}>
      {icon && <span style={{ color: 'var(--gm-on-surface-variant)', fontSize: 16 }}>{icon}</span>}
      <span style={{ color: 'var(--gm-on-surface-variant)', minWidth: 80, fontWeight: 500, fontSize: 14 }}>
        {label}
      </span>
      <span style={{ color: 'var(--gm-on-surface)', fontWeight: 600, fontSize: 14 }}>{value}</span>
    </div>
  )
}

export default Dashboard
