"use client"

import React from 'react'
import { Button, Space, Tag, Tooltip, Typography } from 'antd'
import { MessageOutlined, ReloadOutlined } from '@ant-design/icons'
import { isWhatsAppRetryEligible, type WhatsAppDeliveryLog } from '@/utils/whatsappDelivery'

const { Text } = Typography

export default function WhatsAppDeliveryStatus({ log, onRetry }: { log?: WhatsAppDeliveryLog | null; onRetry?: (id: string) => void }): React.ReactElement {
  if (!log) return <Text type="secondary"><MessageOutlined /> Not sent</Text>
  const color = log.status === 'failed' ? 'red' : log.status === 'delivered' || log.status === 'read' ? 'green' : 'blue'
  return <Space size={4}>
    <Tag color={color}>{log.status ?? 'unknown'}</Tag>
    {log.failureReason ? <Tooltip title={log.failureReason}><Text type="danger">Failed</Text></Tooltip> : null}
    {isWhatsAppRetryEligible(log) && onRetry ? <Button size="small" type="link" icon={<ReloadOutlined />} onClick={() => onRetry(log.id)}>Retry</Button> : null}
  </Space>
}
