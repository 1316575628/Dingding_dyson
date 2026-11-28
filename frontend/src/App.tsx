import { lazy } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import Layout from './components/Layout'

// 路由级懒加载：首屏只加载当前页面，配合 vite manualChunks 拆分 vendor
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Shifts = lazy(() => import('./pages/Shifts'))
const Schedule = lazy(() => import('./pages/Schedule'))
const Logs = lazy(() => import('./pages/Logs'))
const Settings = lazy(() => import('./pages/Settings'))

function App() {
  return (
    <>
      {/* 动态氛围光层：为玻璃面板提供缓慢流动的色彩，纯装饰 */}
      <div className="ambient-bg" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="shifts" element={<Shifts />} />
          <Route path="schedule" element={<Schedule />} />
          <Route path="logs" element={<Logs />} />
          <Route path="settings" element={<Settings />} />
        </Route>
      </Routes>
    </>
  )
}

export default App
