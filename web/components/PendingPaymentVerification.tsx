"use client"

/**
 * CHG3-016 - Accountant verification queue for manual + direct-UPI payments.
 *
 * A payment is Pending when it was recorded but not yet approved, or when a
 * resident declared a UPI UTR from a payment link. Nothing is treated as
 * received money until it is verified here. Rejection keeps the row (with the
 * reason) for audit - confirmed payments are never silently deleted.
 */

import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, Input, Modal, Space, Table, Tag, Typography } from 'antd'
import { CheckCircleOutlined, CloseCircleOutlined, ReloadOutlined } from '@ant-design/icons'
import { apiBridge } from '@/services/apiBridge'
import { useAuth } from '@/contexts/AuthContext'
import { appMessage as message } from '@/utils/appMessage'
import type { Payment } from '@/types'

const { Text } = Typography

export default function PendingPaymentVerification({ projectId }: { projectId?: number | null }): React.ReactElement | null {
  const { hasPermission } = useAuth()
  const canVerify = hasPermission('payments:write')
  const [rows, setRows] = useState<Payment[]>([])
  const [loading, setLoading] = useState(false)
  const [actingId, setActingId] = useState<number | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const data = await apiBridge.payments.getPending(projectId ?? undefined)
      setRows(data)
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : 'Could not load pending payments')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => {
    if (!canVerify) return
    // State is only written after the awaited request resolves, never during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
  }, [canVerify, load])

  if (!canVerify) return null

  const verify = async (record: Payment): Promise<void> => {
    if (!record.id) return
    setActingId(record.id)
    try {
      await apiBridge.payments.verify(record.id)
      message.success('Payment verified, receipt issued and balance updated')
      await load()
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : 'Could not verify payment')
    } finally {
      setActingId(null)
    }
  }

  const reject = (record: Payment): void => {
    let reason = ''
    Modal.confirm({
      title: 'Reject pending payment?',
      content: (
        <Space direction="vertical" style={{ width: '100%' }}>
          <Text type="secondary">
            Unit {record.unit_number ?? record.unit_id} - Rs. {Number(record.payment_amount).toLocaleString()}
          </Text>
          <Input.TextArea rows={3} placeholder="Reason (kept in the audit log)" onChange={(event) => { reason = event.target.value }} />
        </Space>
      ),
      okText: 'Reject',
      okButtonProps: { danger: true },
      onOk: async () => {
        if (!record.id) return
        if (!reason.trim()) {
          message.error('A rejection reason is required')
          throw new Error('Reason required')
        }
        setActingId(record.id)
        try {
          await apiBridge.payments.reject(record.id, reason.trim())
          message.success('Payment rejected - kept for audit')
          await load()
        } catch (err: unknown) {
          message.error(err instanceof Error ? err.message : 'Could not reject payment')
          throw err
        } finally {
          setActingId(null)
        }
      },
    })
  }

  const columns = [
    {
      title: 'Unit',
      key: 'unit',
      render: (_: unknown, record: Payment) => (
        <Space direction="vertical" size={0}>
          <Text strong>{record.unit_number ?? String(record.unit_id)}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>{record.owner_name ?? 'No owner'}</Text>
        </Space>
      ),
    },
    {
      title: 'Amount',
      dataIndex: 'payment_amount',
      key: 'payment_amount',
      align: 'right' as const,
      render: (value: number) => <Text strong>Rs. {Number(value).toLocaleString()}</Text>,
    },
    { title: 'Mode', dataIndex: 'payment_mode', key: 'payment_mode', render: (value: string) => <Tag color="blue">{value}</Tag> },
    {
      title: 'Reference / UTR',
      dataIndex: 'reference_number',
      key: 'reference_number',
      render: (value: string | null) => value ?? <Text type="secondary">-</Text>,
    },
    {
      title: 'Date',
      dataIndex: 'payment_date',
      key: 'payment_date',
      render: (value: string) => (value ? new Date(value).toLocaleDateString('en-IN') : '-'),
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right' as const,
      render: (_: unknown, record: Payment) => (
        <Space>
          <Button
            type="primary"
            size="small"
            icon={<CheckCircleOutlined />}
            loading={actingId === record.id}
            onClick={() => void verify(record)}
          >
            Verify
          </Button>
          <Button size="small" danger icon={<CloseCircleOutlined />} disabled={actingId === record.id} onClick={() => reject(record)}>
            Reject
          </Button>
        </Space>
      ),
    },
  ]

  return (
    <Card
      title={<Space><Tag color="gold">Pending</Tag><span>Payment Verification Queue</span></Space>}
      className="page-toolbar-card"
      style={{ marginBottom: 16 }}
      extra={<Button size="small" icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>Refresh</Button>}
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        title="Verify only after matching the UTR / cheque with the bank statement or cash book."
        description="Verification issues a receipt and updates the outstanding balance. A resident's UTR submission is a declaration, not proof of payment."
      />
      <Table
        rowKey={(record) => String(record.id)}
        columns={columns}
        dataSource={rows}
        loading={loading}
        pagination={{ pageSize: 5, hideOnSinglePage: true }}
        size="small"
        locale={{ emptyText: 'No payments awaiting verification' }}
      />
    </Card>
  )
}
