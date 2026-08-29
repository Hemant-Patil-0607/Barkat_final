"use client"

import { Typography } from 'antd'

export default function ReportsPage() {
  return (
    <div className="page-screen">
      <div className="page-hero">
        <Typography.Title level={2} style={{ margin: 0 }}>Reports</Typography.Title>
        <Typography.Text type="secondary">View financial reports and statements</Typography.Text>
      </div>
    </div>
  )
}
