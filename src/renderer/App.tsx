import React, { Suspense, lazy, useEffect } from 'react'
import { HashRouter as Router, Routes, Route } from 'react-router-dom'
import Layout from './components/Layout'
import { App as AntdApp, ConfigProvider, Spin } from 'antd'
import ErrorBoundary from './components/ErrorBoundary'
import { WorkingFinancialYearProvider } from './context/WorkingFinancialYearContext'
import { WorkingProjectProvider } from './context/WorkingProjectContext'
import { FinancialYearProvider } from './context/FinancialYearContext'
import { AuthProvider } from './context/AuthContext'
import { ModalManagerProvider } from './context/ModalManagerContext'
import ProtectedRoute from './components/ProtectedRoute'
import { bindMessageApi } from './utils/appMessage'
import { bindNotificationApi } from './utils/appNotification'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Projects = lazy(() => import('./pages/Projects'))
const Units = lazy(() => import('./pages/Units'))
const Billing = lazy(() => import('./pages/Billing'))
const Payments = lazy(() => import('./pages/Payments'))
const Reports = lazy(() => import('./pages/Reports'))
const Settings = lazy(() => import('./pages/Settings'))
const Login = lazy(() => import('./pages/Login'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))

const MESSAGE_CONFIG = {
  top: 88,
  duration: 3,
  maxCount: 3,
  pauseOnHover: true
} as const

const NOTIFICATION_CONFIG = {
  top: 88,
  placement: 'topRight' as const,
  duration: 6,
  maxCount: 3,
  showProgress: true,
  pauseOnHover: true
} as const

const AntdAppBridge: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { message, notification } = AntdApp.useApp()

  useEffect(() => {
    bindMessageApi(message)
    bindNotificationApi(notification)
  }, [message, notification])

  return <>{children}</>
}

const App: React.FC = () => {
  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#2D7A5E',
          borderRadius: 16,
          fontSize: 14,
          controlHeight: 40,
          paddingContentHorizontal: 16,
          colorBgLayout: '#f3f6f7',
          colorBgContainer: 'rgba(255,255,255,0.88)'
        },
        components: {
          Table: {
            headerBg: '#fafafa',
            headerBorderRadius: 12,
            cellPaddingBlock: 12
          },
          Button: {
            controlHeight: 40,
            borderRadius: 12
          },
          Input: {
            controlHeight: 40
          },
          Select: {
            controlHeight: 40
          },
          Card: {
            borderRadiusLG: 20
          }
        }
      }}
    >
      <AntdApp message={MESSAGE_CONFIG} notification={NOTIFICATION_CONFIG}>
        <AntdAppBridge>
          <AuthProvider>
            <WorkingFinancialYearProvider>
              <WorkingProjectProvider>
                <FinancialYearProvider>
                  <ModalManagerProvider>
                    <Router>
                    <ErrorBoundary>
                      <Suspense
                        fallback={
                          <div
                            style={{
                              minHeight: '55vh',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                          >
                            <Spin size="large" />
                          </div>
                        }
                      >
                        <Routes>
                          <Route path="/login" element={<Login />} />
                          <Route path="/reset-password" element={<ResetPassword />} />
                          <Route
                            path="/*"
                            element={
                              <ProtectedRoute>
                                <Layout>
                                  <Routes>
                                    <Route path="/" element={<ProtectedRoute permission="dashboard:read"><Dashboard /></ProtectedRoute>} />
                                    <Route path="/projects" element={<ProtectedRoute permission="projects:read"><Projects /></ProtectedRoute>} />
                                    <Route path="/units" element={<ProtectedRoute permission="units:read"><Units /></ProtectedRoute>} />
                                    <Route path="/billing" element={<ProtectedRoute permission="letters:read"><Billing /></ProtectedRoute>} />
                                    <Route path="/payments" element={<ProtectedRoute permission="payments:read"><Payments /></ProtectedRoute>} />
                                    <Route path="/reports" element={<ProtectedRoute permission="reports:read"><Reports /></ProtectedRoute>} />
                                    <Route path="/settings" element={<ProtectedRoute permission="settings:read"><Settings /></ProtectedRoute>} />
                                  </Routes>
                                </Layout>
                              </ProtectedRoute>
                            }
                          />
                        </Routes>
                      </Suspense>
                    </ErrorBoundary>
                    </Router>
                  </ModalManagerProvider>
                </FinancialYearProvider>
              </WorkingProjectProvider>
            </WorkingFinancialYearProvider>
          </AuthProvider>
        </AntdAppBridge>
      </AntdApp>
    </ConfigProvider>
  )
}

export default App
