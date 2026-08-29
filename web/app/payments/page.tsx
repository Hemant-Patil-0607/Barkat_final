"use client"

import { Typography } from 'antd'

export default function PaymentsPage() {
  return (
    <div className="page-screen">
      <div className="page-hero">
        <Typography.Title level={2} style={{ margin: 0 }}>Payments & Receipts</Typography.Title>
        <Typography.Text type="secondary">Track payments and generate receipts</Typography.Text>
      </div>
    </div>
  )
}
