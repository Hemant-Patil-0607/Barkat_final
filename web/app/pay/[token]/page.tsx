"use client"

/**
 * CHG3-016 - Public direct-UPI payment page (no auth - the link token is auth).
 *
 * Flow:
 *   1. GET  /api/payment-links/:token  -> link + server-recalculated payable + society UPI
 *   2. Resident copies the UPI ID or scans the QR generated from the live config
 *   3. Resident reports the UTR via POST /api/payment-links/:token/utr
 *   4. Submission ALWAYS lands Pending - a UTR is a declaration, not proof of money
 *   5. An authorised accountant verifies it; only then is a receipt issued
 *
 * The page polls while pending so it flips to "payment complete" after approval.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { Alert, Button, Card, Descriptions, Form, Input, InputNumber, Space, Spin, Tag, Typography } from 'antd'
import { CheckCircleOutlined, ClockCircleOutlined, CopyOutlined, QrcodeOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import { apiClient, isCloudMode } from '@/services/apiClient'

const { Title, Text, Paragraph } = Typography

interface UpiDetails {
  enabled?: boolean
  upi_id?: string
  payee_name?: string
  bank_description?: string | null
  instructions?: string | null
  upi_uri?: string
  qr_data_url?: string
}

interface LinkLetter {
  id?: number
  letter_number?: string
  final_amount?: number
  is_paid?: boolean
  unit?: { unit_number?: string; owner_name?: string }
  project?: { name?: string; address?: string }
}

interface PaymentLinkResponse {
  link: {
    id: string
    token: string
    status: string
    amount?: number
    utr?: string | null
    utr_submitted_at?: string | null
    expires_at?: string | null
  }
  current_payable: number
  letter: LinkLetter | null
  upi?: UpiDetails
}

function formatINR(amount: number | undefined): string {
  if (amount === undefined || amount === null || Number.isNaN(amount)) return '-'
  return '\u20b9' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(amount)
}

export default function PayPage() {
  const params = useParams<{ token: string }>()
  const token = params?.token

  const [loading, setLoading] = useState(true)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [data, setData] = useState<PaymentLinkResponse | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submittedUtr, setSubmittedUtr] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ type: 'info' | 'warning' | 'error' | 'success'; text: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [form] = Form.useForm<{ amount: number; utr: string; payer_name?: string; payer_phone?: string }>()
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async (): Promise<PaymentLinkResponse | null> => {
    if (!token) return null
    try {
      const res = await apiClient.get<PaymentLinkResponse>('/api/payment-links/' + token)
      setData(res)
      setLinkError(null)
      if (res.link?.status === 'pending_verification' && res.link.utr) setSubmittedUtr(res.link.utr)
      return res
    } catch (err: unknown) {
      setLinkError(err instanceof Error ? err.message : 'Payment link unavailable')
      return null
    }
  }, [token])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const res = await load()
      if (cancelled) return
      if (res) {
        form.setFieldsValue({ amount: res.current_payable ?? 0 })
      }
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [load, form])

  const pollUntilResolved = useCallback(function poll(attempt = 0): void {
    if (attempt >= 60 || pollTimer.current) return
    pollTimer.current = setTimeout(() => {
      pollTimer.current = null
      void (async () => {
        const res = await load()
        if (res && res.link.status === 'paid') return
        poll(attempt + 1)
      })()
    }, 10000)
  }, [load])

  useEffect(() => {
    if (data?.link?.status !== 'pending_verification') return
    pollUntilResolved(0)
    return () => { if (pollTimer.current) { clearTimeout(pollTimer.current); pollTimer.current = null } }
  }, [data?.link?.status, pollUntilResolved])

  const copyUpiId = useCallback(async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setNotice({ type: 'warning', text: 'Could not copy automatically - select the UPI ID and copy it manually.' })
    }
  }, [])

  const submitUtr = useCallback(async () => {
    if (!token) return
    try {
      const values = await form.validateFields()
      setSubmitting(true)
      setNotice(null)
      const res = await apiClient.post<{ status: string; utr: string }>('/api/payment-links/' + token + '/utr', {
        utr: values.utr,
        amount: values.amount,
        payerName: values.payer_name,
        payerPhone: values.payer_phone,
      })
      setSubmittedUtr(res.utr)
      setNotice({ type: 'info', text: 'Reference submitted. The society office will verify it against the bank statement and issue your receipt.' })
      await load()
    } catch (err: unknown) {
      if (err && typeof err === 'object' && 'errorFields' in err) return
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Could not submit the payment reference.' })
    } finally {
      setSubmitting(false)
    }
  }, [token, form, load])

  if (!isCloudMode()) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
        <Card style={{ width: 420, borderRadius: 20 }}>
          <Space direction="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
            <Text type="secondary">Maintenance payments are only available on the web app.</Text>
          </Space>
        </Card>
      </div>
    )
  }

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)' }}>
        <Spin size="large" />
      </div>
    )
  }

  if (linkError || !data) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
        <Card style={{ width: 420, borderRadius: 20 }}>
          <Space direction="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <Title level={3} style={{ margin: 0, color: '#2D7A5E' }}>Barkat</Title>
            <Alert type="error" title={linkError ?? 'Payment link unavailable'} showIcon />
            <Text type="secondary">This payment link is invalid, cancelled or expired. Please request a fresh link from the society office.</Text>
          </Space>
        </Card>
      </div>
    )
  }

  const paid = data.link.status === 'paid'
  const pending = data.link.status === 'pending_verification' || Boolean(submittedUtr)
  const upi = data.upi
  const unitNo = data.letter?.unit?.unit_number
  const owner = data.letter?.unit?.owner_name

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)', padding: 24 }}>
      <Card style={{ width: 500, maxWidth: '100%', borderRadius: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <SafetyCertificateOutlined style={{ fontSize: 34, color: '#2D7A5E' }} />
          <Title level={3} style={{ margin: '8px 0 0', color: '#2D7A5E' }}>Barkat Maintenance</Title>
          <Text type="secondary">Pay by direct UPI - no payment gateway involved</Text>
        </div>

        {paid ? (
          <Space direction="vertical" size={16} style={{ width: '100%', textAlign: 'center' }}>
            <CheckCircleOutlined style={{ fontSize: 46, color: '#2D7A5E' }} />
            <Alert
              type="success"
              showIcon={false}
              title="Payment complete - thank you!"
              description="Your payment has been verified by the society office and your receipt is issued. You can close this page."
            />
          </Space>
        ) : (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="Society">{data.letter?.project?.name ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Unit">{unitNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Owner">{owner ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Amount due">
                <Text strong style={{ color: '#2D7A5E' }}>{formatINR(data.current_payable)}</Text>
              </Descriptions.Item>
            </Descriptions>

            {notice && <Alert type={notice.type} title={notice.text} showIcon />}

            {pending ? (
              <Space direction="vertical" size={12} style={{ width: '100%', textAlign: 'center' }}>
                <ClockCircleOutlined style={{ fontSize: 40, color: '#B7791F' }} />
                <Tag color="gold">Awaiting accountant verification</Tag>
                <Text>
                  UPI reference <Text strong>{submittedUtr ?? data.link.utr}</Text> is recorded as pending.
                </Text>
                <Text type="secondary">
                  Your payment is not marked received until the society office matches it with the bank statement.
                  This page updates automatically once it is verified.
                </Text>
                <Button onClick={() => { void (async () => {
                  const res = await load()
                  if (res && res.link.status !== 'paid') setNotice({ type: 'info', text: 'Still pending - please check again shortly.' })
                })() }}>Refresh status</Button>
              </Space>
            ) : upi?.enabled && upi.upi_id ? (
              <Space direction="vertical" size={14} style={{ width: '100%' }}>
                <div style={{ textAlign: 'center' }}>
                  <QrcodeOutlined style={{ fontSize: 20, color: '#2D7A5E' }} />
                  <Text strong style={{ marginLeft: 8 }}>Scan to pay with any UPI app</Text>
                </div>
                {upi.qr_data_url ? (
                  <img
                    src={upi.qr_data_url}
                    alt={'UPI QR for ' + (upi.payee_name ?? 'society')}
                    width={240}
                    height={240}
                    style={{ display: 'block', margin: '0 auto', borderRadius: 12, background: '#fff' }}
                  />
                ) : null}
                <Card size="small">
                  <Space direction="vertical" size={4} style={{ width: '100%' }}>
                    <Text type="secondary">UPI ID / VPA</Text>
                    <Space>
                      <Text strong copyable={{ text: upi.upi_id }} style={{ fontSize: 16 }}>{upi.upi_id}</Text>
                      <Button size="small" icon={<CopyOutlined />} onClick={() => void copyUpiId(upi.upi_id as string)}>
                        {copied ? 'Copied' : 'Copy'}
                      </Button>
                    </Space>
                    <Text type="secondary">Payee: {upi.payee_name}</Text>
                    {upi.bank_description ? <Text type="secondary">{upi.bank_description}</Text> : null}
                    <Text type="secondary">Amount: {formatINR(data.current_payable)}</Text>
                  </Space>
                </Card>
                {upi.instructions ? <Paragraph type="secondary" style={{ margin: 0 }}>{upi.instructions}</Paragraph> : null}
                {upi.upi_uri ? (
                  <Button type="primary" size="large" block href={upi.upi_uri} style={{ background: '#2D7A5E' }}>
                    Open UPI app
                  </Button>
                ) : null}

                <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: 14 }}>
                  <Text strong>Already paid? Report your UTR</Text>
                  <Paragraph type="secondary" style={{ fontSize: 12 }}>
                    Submit the 12-digit UPI transaction reference from your payment app.
                    A submitted reference is only a declaration - the society verifies it against the bank statement.
                  </Paragraph>
                  <Form form={form} layout="vertical" onFinish={() => void submitUtr()}>
                    <Form.Item name="amount" label="Amount paid" rules={[{ required: true, message: 'Enter the amount you paid' }]}>
                      <InputNumber min={1} style={{ width: '100%' }} prefix="\u20b9" />
                    </Form.Item>
                    <Form.Item
                      name="utr"
                      label="UPI transaction reference (UTR)"
                      rules={[
                        { required: true, message: 'Enter the UTR from your UPI app' },
                        { pattern: /^[A-Za-z0-9\s-]{6,30}$/, message: '6-30 letters/numbers' },
                      ]}
                    >
                      <Input placeholder="e.g. 407329185621" autoComplete="off" />
                    </Form.Item>
                    <Form.Item name="payer_name" label="Payer name (optional)">
                      <Input placeholder="Name on the UPI account" autoComplete="name" />
                    </Form.Item>
                    <Form.Item name="payer_phone" label="Payer phone (optional)">
                      <Input placeholder="10-digit mobile" autoComplete="tel" />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" block loading={submitting} style={{ background: '#2D7A5E' }}>
                      Submit payment reference
                    </Button>
                  </Form>
                </div>
              </Space>
            ) : (
              <Alert
                type="warning"
                showIcon
                title="Direct UPI is not enabled for this society"
                description="Please contact the society office for manual payment instructions. No online payment can be taken from this link."
              />
            )}
          </Space>
        )}
      </Card>
    </div>
  )
}
