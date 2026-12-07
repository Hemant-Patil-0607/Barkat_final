"use client"

/**
 * CHG3-016 - Direct UPI/VPA configuration per society.
 *
 * BARKAT takes money only by manual entry or by direct UPI to the society's own
 * VPA. There is no payment gateway. The QR preview is generated server-side from
 * the saved UPI URI, so what a resident scans is always what is configured here.
 */

import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Card, Form, Input, Select, Space, Switch, Typography } from 'antd'
import { QrcodeOutlined, SaveOutlined } from '@ant-design/icons'
import { apiBridge } from '@/services/apiBridge'
import { useAuth } from '@/contexts/AuthContext'
import { appMessage as message } from '@/utils/appMessage'
import type { Project } from '@/types'

const { Text, Paragraph } = Typography

interface PaymentConfigResponse {
  is_configured: boolean
  upi_uri: string | null
  qr_data_url: string | null
  instructions: string | null
  bank_description: string | null
  config: {
    upiId?: string | null
    payeeName?: string | null
    bankDescription?: string | null
    instructions?: string | null
    isActive?: boolean
  } | null
}

interface UpiFormValues {
  upiId?: string
  payeeName?: string
  bankDescription?: string
  instructions?: string
  isActive: boolean
}

export default function DirectUpiSettings(): React.ReactElement | null {
  const { hasPermission } = useAuth()
  const canWrite = hasPermission('payments:write')
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [config, setConfig] = useState<PaymentConfigResponse | null>(null)
  const [form] = Form.useForm<UpiFormValues>()

  const load = useCallback(async (id: number): Promise<void> => {
    try {
      const res = await apiBridge.paymentConfig.get(id)
      setConfig(res)
      form.setFieldsValue({
        upiId: res.config?.upiId ?? '',
        payeeName: res.config?.payeeName ?? '',
        bankDescription: res.config?.bankDescription ?? '',
        instructions: res.config?.instructions ?? '',
        isActive: Boolean(res.config?.isActive),
      })
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : 'Could not load UPI configuration')
    }
  }, [form])

  useEffect(() => {
    if (!canWrite) return
    void (async () => {
      try {
        const rows = await apiBridge.projects.getAll()
        setProjects(rows)
        setProjectId((current) => current ?? rows[0]?.id ?? null)
      } catch (err: unknown) {
        message.error(err instanceof Error ? err.message : 'Could not load societies')
      } finally {
        setLoading(false)
      }
    })()
  }, [canWrite])

  useEffect(() => {
    if (!projectId) return
    // State is only written after the awaited request resolves, never during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(projectId)
  }, [projectId, load])

  if (!canWrite) return null

  const handleSave = async (values: UpiFormValues): Promise<void> => {
    if (!projectId) return
    setSaving(true)
    try {
      await apiBridge.paymentConfig.update(projectId, {
        upiId: values.upiId?.trim() || null,
        payeeName: values.payeeName?.trim() || null,
        bankDescription: values.bankDescription?.trim() || null,
        instructions: values.instructions?.trim() || null,
        isActive: Boolean(values.isActive),
      })
      message.success('Direct UPI configuration saved')
      await load(projectId)
    } catch (err: unknown) {
      message.error(err instanceof Error ? err.message : 'Could not save UPI configuration')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card
      title={<Space><QrcodeOutlined /><span>Direct UPI Payments</span></Space>}
      className="page-toolbar-card"
      style={{ marginBottom: 16 }}
      loading={loading}
    >
      <Paragraph type="secondary" style={{ marginTop: 0 }}>
        Residents pay the society UPI ID/VPA directly. A UTR submitted by a resident is a
        declaration only: it stays Pending until an accountant verifies it against the bank
        statement, and only then is a receipt issued. No payment gateway is involved.
      </Paragraph>

      <Space wrap style={{ marginBottom: 12 }}>
        <Text type="secondary">Society</Text>
        <Select
          style={{ width: 280 }}
          placeholder="Select society"
          value={projectId ?? undefined}
          onChange={(value: number) => setProjectId(value)}
          options={projects.map((project) => ({ value: project.id, label: project.name }))}
        />
      </Space>

      <Form form={form} layout="vertical" onFinish={(values) => void handleSave(values)} disabled={!projectId}>
        <Form.Item
          name="upiId"
          label="UPI ID / VPA"
          rules={[
            {
              pattern: /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,255}@[a-zA-Z][a-zA-Z0-9._-]{1,63}$/,
              message: 'Enter a valid UPI ID such as society@okhdfcbank',
            },
          ]}
        >
          <Input placeholder="society@okhdfcbank" autoComplete="off" />
        </Form.Item>
        <Form.Item name="payeeName" label="Payee name">
          <Input placeholder="Account holder / society name" autoComplete="off" />
        </Form.Item>
        <Form.Item name="bankDescription" label="Bank account description">
          <Input placeholder="e.g. HDFC Bank, Current A/c 000123456789" autoComplete="off" />
        </Form.Item>
        <Form.Item name="instructions" label="Payment instructions shown to residents">
          <Input.TextArea rows={3} placeholder="e.g. Mention the unit number in the UPI note and submit the UTR after paying." />
        </Form.Item>
        <Form.Item name="isActive" label="Enable direct UPI for this society" valuePropName="checked">
          <Switch />
        </Form.Item>

        <Space wrap align="start" size={24}>
          <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={saving}>
            Save configuration
          </Button>
          {config?.qr_data_url ? (
            <Space direction="vertical" size={4}>
              <img src={config.qr_data_url} alt="Direct UPI QR preview" width={160} height={160} style={{ borderRadius: 12, background: '#fff' }} />
              <Text type="secondary" style={{ fontSize: 12 }}>QR generated from the saved UPI URI</Text>
            </Space>
          ) : (
            <Alert type="info" showIcon title="Save a UPI ID and enable the toggle to generate the QR." />
          )}
        </Space>
      </Form>
    </Card>
  )
}
