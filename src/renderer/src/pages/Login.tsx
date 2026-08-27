import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Form, Input, Button, Typography, Alert, Space } from 'antd'
import { LockOutlined, MailOutlined } from '@ant-design/icons'
import { useAuth } from '../context/AuthContext'
import { isCloudMode } from '../services/apiClient'

const { Title, Text } = Typography

const Login: React.FC = () => {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cloudMode = isCloudMode()

  const handleSubmit = async (values: { email: string; password: string }) => {
    setError(null)
    setLoading(true)
    try {
      await login(values.email.trim(), values.password)
      navigate('/', { replace: true })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Login failed'
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  // Offline mode (Electron without API URL) — no login required
  if (!cloudMode) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
        <Card style={{ width: 420, borderRadius: 20 }}>
          <Space direction="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
            <Text type="secondary">Offline Mode — No login required</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>
              Configure <code>barkat_api_url</code> in localStorage or set <code>VITE_API_URL</code> to enable cloud login.
            </Text>
            <Button type="primary" block onClick={() => navigate('/', { replace: true })}>
              Continue to Dashboard
            </Button>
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
          <Alert type="error" message={error} showIcon closable onClose={() => setError(null)} style={{ marginBottom: 16 }} />
        )}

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
              { type: 'email', message: 'Enter a valid email' },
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

          <Form.Item style={{ marginBottom: 0 }}>
            <Button type="primary" htmlType="submit" loading={loading} block size="large" style={{ background: '#2D7A5E', borderColor: '#2D7A5E', borderRadius: 12, height: 44 }}>
              Sign In
            </Button>
          </Form.Item>
        </Form>

        <div style={{ textAlign: 'center', marginTop: 16 }}>
          <Text type="secondary" style={{ fontSize: 12 }}>Default: admin@barkat.local / Admin@123</Text>
        </div>
      </Card>
    </div>
  )
}

export default Login
