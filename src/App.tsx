import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { CashProvider } from './context/CashContext'
import Layout from './components/Layout'
import HashRouteFix from './components/HashRouteFix'
import AppBootScreen from './components/AppBootScreen'
import SiteGateScreen from './components/SiteGateScreen'
import { isSiteGateUnlocked } from './utils/siteGate'

const PurchaseExpense = lazy(() => import('./pages/PurchaseExpense'))
const Loan = lazy(() => import('./pages/Loan'))
const Staff = lazy(() => import('./pages/Staff'))
const Superman = lazy(() => import('./pages/Superman'))
const Reports = lazy(() => import('./pages/Reports'))
const Settings = lazy(() => import('./pages/Settings'))
const Utilities = lazy(() => import('./pages/Utilities'))

function LazyPage({ children }: { children: ReactNode }) {
  return <Suspense fallback={<AppBootScreen />}>{children}</Suspense>
}

function prefetchLazyRoutes() {
  void import('./pages/PurchaseExpense')
  void import('./pages/Loan')
  void import('./pages/Staff')
  void import('./pages/Superman')
  void import('./pages/Reports')
  void import('./pages/Settings')
}

/** Main tabs render in Layout/MainTabs; routes only match the URL. */
function MainTabRoute() {
  return null
}

export default function App() {
  const [gateOpen, setGateOpen] = useState(() => isSiteGateUnlocked())

  const handleUnlocked = useCallback(() => setGateOpen(true), [])
  const handleGateLogout = useCallback(() => setGateOpen(false), [])

  useEffect(() => {
    const syncGate = () => {
      if (!isSiteGateUnlocked()) setGateOpen(false)
    }
    syncGate()
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncGate()
    }
    window.addEventListener('focus', syncGate)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(syncGate, 30_000)
    return () => {
      window.removeEventListener('focus', syncGate)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (!gateOpen) return
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => prefetchLazyRoutes(), { timeout: 4000 })
      return () => window.cancelIdleCallback(id)
    }
    const timer = window.setTimeout(prefetchLazyRoutes, 1500)
    return () => window.clearTimeout(timer)
  }, [gateOpen])

  if (!gateOpen) {
    return <SiteGateScreen onUnlocked={handleUnlocked} />
  }

  return (
    <CashProvider>
      <HashRouter>
        <Routes>
          <Route element={<HashRouteFix />}>
            <Route element={<Layout />}>
              <Route index element={<MainTabRoute />} />
              <Route path="counter" element={<MainTabRoute />} />
              <Route path="expenses" element={<MainTabRoute />} />
              <Route path="history" element={<MainTabRoute />} />
              <Route
                path="purchase"
                element={
                  <LazyPage>
                    <PurchaseExpense />
                  </LazyPage>
                }
              />
              <Route
                path="loan"
                element={
                  <LazyPage>
                    <Loan />
                  </LazyPage>
                }
              />
              <Route
                path="superman"
                element={
                  <LazyPage>
                    <Superman />
                  </LazyPage>
                }
              />
              <Route path="staff/superman" element={<Navigate to="/superman" replace />} />
              <Route
                path="staff"
                element={
                  <LazyPage>
                    <Staff />
                  </LazyPage>
                }
              />
              <Route
                path="reports"
                element={
                  <LazyPage>
                    <Reports />
                  </LazyPage>
                }
              />
              <Route
                path="settings"
                element={
                  <LazyPage>
                    <Settings onSiteGateLogout={handleGateLogout} />
                  </LazyPage>
                }
              />
              <Route
                path="utilities/*"
                element={
                  <LazyPage>
                    <Utilities />
                  </LazyPage>
                }
              />
              <Route
                path="adjustments/*"
                element={
                  <LazyPage>
                    <Utilities />
                  </LazyPage>
                }
              />
            </Route>
          </Route>
        </Routes>
      </HashRouter>
    </CashProvider>
  )
}
