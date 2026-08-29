"use client"

import { Typography } from 'antd'

export default function SettingsPage() {
  return (
    <div className="page-screen">
      <div className="page-hero">
        <Typography.Title level={2} style={{ margin: 0 }}>Settings</Typography.Title>
        <Typography.Text type="secondary">Configure your workspace</Typography.Text>
      </div>
    </div>
  )
}
