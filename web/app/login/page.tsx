"use client"

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, Form, Input, Button, Typography, Alert, Space } from 'antd'
import { LockOutlined, MailOutlined } from '@ant-design/icons'
import { useAuth } from '@/contexts/AuthContext'
import { apiClient, isCloudMode } from '@/services/apiClient'

const { Title, Text } = Typography

const emailRule = {
  validator: (_: unknown, value: unknown) => {
    const email = String(value ?? '').trim()
    if (!email) return Promise.resolve()
    // Accept the documented local development domain (for example,
    // admin@barkat.local) as well as ordinary email addresses.
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      ? Promise.resolve()
      : Promise.reject(new Error('Enter a valid email'))
  },
}

export default function LoginPage() {
  const { login } = useAuth()
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<'login' | 'forgot'>('login')
  const [forgotLoading, setForgotLoading] = useState(false)
  const [forgotResult, setForgotResult] = useState<{ type: 'success' | 'error'; message: string; token?: string } | null>(null)

  const cloudMode = isCloudMode()

  const handleSubmit = async (values: { email: string; password: string }) => {
    setError(null)
    setLoading(true)
    try {
      await login(values.email.trim(), values.password)
      router.replace('/')
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Login failed'
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  const handleForgotPassword = async (values: { email: string }) => {
    setForgotLoading(true)
    setForgotResult(null)
    try {
      const res = await apiClient.post<{ token?: string; message?: string }>('/api/auth/forgot-password', { email: values.email.trim() })
      const data = res as { token?: string; message?: string }
      if (data.token) {
        setForgotResult({ type: 'success', message: `Reset token (copy this): ${data.token}`, token: data.token })
      } else {
        setForgotResult({ type: 'success', message: data.message || 'If the email exists, a reset link has been sent.' })
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to send reset request'
      setForgotResult({ type: 'error', message: msg })
    } finally {
      setForgotLoading(false)
    }
  }

  if (!cloudMode) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
        <Card style={{ width: 420, borderRadius: 20 }}>
          <Space orientation="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
            <Alert
              type="error"
              title="Cloud mode not configured"
              description="Set NEXT_PUBLIC_API_URL in your environment or configure barkat_api_url in localStorage to enable cloud login. The browser application requires a configured API endpoint."
              showIcon
              style={{ textAlign: 'left' }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              This is the browser/web build. For local offline use, run the Electron desktop application.
            </Text>
          </Space>
        </Card>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
      <Card style={{ width: 420, borderRadius: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
          <Text type="secondary">Society & Property Management</Text>
        </div>

        {error && (
          <Alert type="error" title={error} showIcon closable onClose={() => setError(null)} style={{ marginBottom: 16 }} />
        )}

        {view === 'login' ? (
          <Form
            name="login"
            onFinish={handleSubmit}
            layout="vertical"
            requiredMark={false}
            autoComplete="off"
          >
            <Form.Item
              name="email"
              rules={[
                { required: true, message: 'Email is required' },
                emailRule,
              ]}
            >
              <Input prefix={<MailOutlined />} placeholder="Email address" size="large" autoFocus />
            </Form.Item>

            <Form.Item
              name="password"
              rules={[{ required: true, message: 'Password is required' }]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="Password" size="large" />
            </Form.Item>

            <Form.Item style={{ marginBottom: 8 }}>
              <Button type="primary" htmlType="submit" loading={loading} block size="large" style={{ background: '#2D7A5E', borderColor: '#2D7A5E', borderRadius: 12, height: 44 }}>
                Sign In
              </Button>
            </Form.Item>

            <div style={{ textAlign: 'center' }}>
              <Button type="link" size="small" onClick={() => { setView('forgot'); setForgotResult(null); setError(null) }} style={{ fontSize: 13 }}>
                Forgot password?
              </Button>
            </div>
          </Form>
        ) : (
          <>
            {forgotResult && (
              <Alert
                type={forgotResult.type}
                title={forgotResult.message}
                showIcon
                closable
                onClose={() => setForgotResult(null)}
                style={{ marginBottom: 16 }}
                description={forgotResult.token ? (
                  <Button size="small" type="link" onClick={() => { navigator.clipboard.writeText(forgotResult.token!); }}>
                    Copy token
                  </Button>
                ) : undefined}
              />
            )}
            <Form name="forgot" onFinish={handleForgotPassword} layout="vertical" requiredMark={false}>
              <Form.Item
                name="email"
                rules={[
                  { required: true, message: 'Email is required' },
                  emailRule,
                ]}
              >
                <Input prefix={<MailOutlined />} placeholder="Enter your email address" size="large" autoFocus />
              </Form.Item>
              <Form.Item style={{ marginBottom: 8 }}>
                <Button type="primary" htmlType="submit" loading={forgotLoading} block size="large" style={{ background: '#2D7A5E', borderColor: '#2D7A5E', borderRadius: 12, height: 44 }}>
                  Send Reset Link
                </Button>
              </Form.Item>
            </Form>
            <div style={{ textAlign: 'center' }}>
              <Button type="link" size="small" onClick={() => { setView('login'); setForgotResult(null) }} style={{ fontSize: 13 }}>
                Back to Sign In
              </Button>
            </div>
            {forgotResult?.token && (
              <div style={{ textAlign: 'center', marginTop: 8 }}>
                <Button size="small" type="link" onClick={() => router.push(`/reset-password?token=${forgotResult.token}`)} style={{ fontSize: 13 }}>
                  Reset password now
                </Button>
              </div>
            )}
          </>
        )}

        {view === 'login' && process.env.NODE_ENV === 'development' && (
          <div style={{ textAlign: 'center', marginTop: 16 }}>
            <Text type="secondary" style={{ fontSize: 12 }}>Dev: admin@barkat.local / Admin@123</Text>
          </div>
        )}
      </Card>
    </div>
  )
}
