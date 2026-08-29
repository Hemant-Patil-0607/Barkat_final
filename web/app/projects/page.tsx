"use client"

import { Typography } from 'antd'

export default function ProjectsPage() {
  return (
    <div className="page-screen">
      <div className="page-hero">
        <Typography.Title level={2} style={{ margin: 0 }}>Projects</Typography.Title>
        <Typography.Text type="secondary">Manage your housing society projects</Typography.Text>
      </div>
    </div>
  )
}
