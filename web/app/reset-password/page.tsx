"use client"

import React, { useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Card, Form, Input, Button, Typography, Alert, Space } from 'antd'
import { LockOutlined } from '@ant-design/icons'
import { apiClient, isCloudMode } from '@/services/apiClient'

const { Title, Text } = Typography

function ResetPasswordContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tokenFromUrl = searchParams.get('token') || ''
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  if (!isCloudMode()) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
        <Card style={{ width: 420, borderRadius: 20 }}>
          <Space direction="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
            <Text type="secondary">Password reset is only available in cloud mode.</Text>
            <Button type="primary" block onClick={() => router.replace('/login')}>
              Back to Login
            </Button>
          </Space>
        </Card>
      </div>
    )
  }

  const handleSubmit = async (values: { token: string; newPassword: string; confirmPassword: string }) => {
    if (values.newPassword !== values.confirmPassword) {
      setError('Passwords do not match')
      return
    }
    setError(null)
    setLoading(true)
    try {
      await apiClient.post<{ success: boolean }>('/api/auth/reset-password', {
        token: values.token,
        newPassword: values.newPassword,
      })
      setSuccess(true)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Reset failed'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
      <Card style={{ width: 420, borderRadius: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
          <Text type="secondary">Reset your password</Text>
        </div>

        {error && (
          <Alert type="error" message={error} showIcon closable onClose={() => setError(null)} style={{ marginBottom: 16 }} />
        )}

        {success ? (
          <Space direction="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <Alert type="success" message="Password reset successfully" showIcon />
            <Button type="primary" block onClick={() => router.replace('/login')} style={{ background: '#2D7A5E', borderColor: '#2D7A5E', borderRadius: 12, height: 44 }}>
              Sign In with New Password
            </Button>
          </Space>
        ) : (
          <Form
            name="reset"
            onFinish={handleSubmit}
            layout="vertical"
            requiredMark={false}
            initialValues={{ token: tokenFromUrl }}
          >
            <Form.Item
              name="token"
              rules={[{ required: true, message: 'Reset token is required' }]}
            >
              <Input.TextArea placeholder="Paste your reset token" rows={2} style={{ fontFamily: 'monospace', fontSize: 12 }} />
            </Form.Item>

            <Form.Item
              name="newPassword"
              rules={[
                { required: true, message: 'New password is required' },
                { min: 8, message: 'Password must be at least 8 characters' },
              ]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="New password" size="large" />
            </Form.Item>

            <Form.Item
              name="confirmPassword"
              dependencies={['newPassword']}
              rules={[
                { required: true, message: 'Please confirm your password' },
                ({ getFieldValue }) => ({
                  validator(_, value) {
                    if (!value || getFieldValue('newPassword') === value) return Promise.resolve()
                    return Promise.reject(new Error('Passwords do not match'))
                  },
                }),
              ]}
            >
              <Input.Password prefix={<LockOutlined />} placeholder="Confirm new password" size="large" />
            </Form.Item>

            <Form.Item style={{ marginBottom: 8 }}>
              <Button type="primary" htmlType="submit" loading={loading} block size="large" style={{ background: '#2D7A5E', borderColor: '#2D7A5E', borderRadius: 12, height: 44 }}>
                Reset Password
              </Button>
            </Form.Item>
          </Form>
        )}

        <div style={{ textAlign: 'center', marginTop: 16 }}>
          <Button type="link" size="small" onClick={() => router.replace('/login')} style={{ fontSize: 13 }}>
            Back to Sign In
          </Button>
        </div>
      </Card>
    </div>
  )
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center' }}>Loading...</div>}>
      <ResetPasswordContent />
    </Suspense>
  )
}
