"use client"

import { Typography } from 'antd'

export default function DashboardPage() {
  return (
    <div className="page-screen">
      <div className="page-hero">
        <Typography.Title level={2} style={{ margin: 0 }}>Dashboard</Typography.Title>
        <Typography.Text type="secondary">Welcome to Barkat management dashboard</Typography.Text>
      </div>
    </div>
  )
}
