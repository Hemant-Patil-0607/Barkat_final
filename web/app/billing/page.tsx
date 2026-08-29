"use client"

import { Typography } from 'antd'

export default function BillingPage() {
  return (
    <div className="page-screen">
      <div className="page-hero">
        <Typography.Title level={2} style={{ margin: 0 }}>Maintenance Letters</Typography.Title>
        <Typography.Text type="secondary">Generate and manage maintenance letters</Typography.Text>
      </div>
    </div>
  )
}
