"use client"

import { Typography } from 'antd'

export default function LoginPage() {
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f3f6f7' }}>
      <div style={{ textAlign: 'center' }}>
        <Typography.Title level={2}>Login</Typography.Title>
        <Typography.Text type="secondary">Authentication will be implemented in a future phase</Typography.Text>
      </div>
    </div>
  )
}
