"use client"

import React, { useEffect, useState } from 'react'
import { apiBridge } from '@/services/apiBridge'
import { apiClient, isCloudMode } from '@/services/apiClient'
import { useAuth } from '@/contexts/AuthContext'
import { Card, Button, Typography, Space, Divider, Alert, Modal, Tag, Form, Input, Select } from 'antd'
import { DownloadOutlined, UploadOutlined, ToolOutlined, DatabaseOutlined, LockOutlined, CheckCircleOutlined } from '@ant-design/icons'
import { appMessage as message } from '@/utils/appMessage'
import { BackupExportResult, BackupRestoreResult } from '@/types'
import DirectUpiSettings from '@/components/DirectUpiSettings'

const { Title, Paragraph, Text } = Typography

type DatabaseRepairResult = {
  success: boolean
  violations: {
    table: string
    rowid: number
    parent: string
    fkid: number
  }[]
  logs: string[]
}

type BackupConfigState = {
  enabled: boolean
  intervalDays: number
}

type BackupListItem = {
  name: string
  path: string
  timestamp: string
  size: number
  formatVersion?: number
  snapshotMethod?: string
  isVerifiedSnapshot: boolean
}

type AppInfo = {
  version: string
  isPackaged: boolean
  platform: string
}

const Settings: React.FC = () => {
  // PRA-UI (polish audit): Export/Restore require `backup:write`, Check &
  // Repair requires `settings:write` on the backend; other roles must not
  // be presented with buttons that can only ever return 403.
  const { hasPermission } = useAuth()
  const canManageBackups = hasPermission('backup:write')
  const canRepairData = hasPermission('settings:write')
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [repairing, setRepairing] = useState(false)
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(true)
  const [repairResults, setRepairResults] = useState<DatabaseRepairResult | null>(null)
  const [isRepairModalOpen, setIsRepairModalOpen] = useState(false)
  const [backupConfig, setBackupConfig] = useState<BackupConfigState | null>(null)
  const [backups, setBackups] = useState<BackupListItem[]>([])
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [verifyingBackupId, setVerifyingBackupId] = useState<string | null>(null)
  const [verifyResult, setVerifyResult] = useState<{ verified: boolean; id: string } | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [passwordForm] = Form.useForm()
  const [whatsappLogs, setWhatsappLogs] = useState<Array<Record<string, unknown>>>([])
  const [whatsappStatus, setWhatsappStatus] = useState<string | undefined>()
  const [whatsappRecipient, setWhatsappRecipient] = useState('')
  const [retryingWhatsapp, setRetryingWhatsapp] = useState<string | null>(null)
  // antd v6: static Modal functions cannot consume the dynamic theme — hook-based modal matches projects/page.tsx.
  const [modal, modalContextHolder] = Modal.useModal()
  const latestBackup = backups[0]
  const verifiedBackupCount = backups.filter((backup) => backup.isVerifiedSnapshot).length

  const loadDiagnostics = async (): Promise<void> => {
    setDiagnosticsLoading(true)
    try {
      const [config, backupList, info] = await Promise.all([
        apiBridge.backup.getConfig(),
        apiBridge.backup.listBackups() as Promise<BackupListItem[]>,
        apiBridge.system.getAppInfo()
      ])
      setBackupConfig(config)
      setBackups(backupList)
      setAppInfo(info)
    } catch (error) {
      console.error('Failed to load settings diagnostics:', error)
      message.error('Could not load system diagnostics')
    } finally {
      setDiagnosticsLoading(false)
    }
  }

  useEffect(() => {
    void loadDiagnostics()
  }, [])

  const loadWhatsappLogs = async (): Promise<void> => {
    try { setWhatsappLogs(await apiBridge.whatsapp.listLogs({ status: whatsappStatus, recipient: whatsappRecipient })) }
    catch (error) { console.error('Failed to load WhatsApp history:', error); message.error('Could not load WhatsApp history') }
  }

  useEffect(() => { void loadWhatsappLogs() }, [whatsappStatus])

  const retryWhatsapp = async (id: string): Promise<void> => {
    setRetryingWhatsapp(id)
    try { await apiBridge.whatsapp.retry(id); message.success('WhatsApp message retry queued'); await loadWhatsappLogs() }
    catch (error) { message.error(error instanceof Error ? error.message : 'Could not retry WhatsApp message') }
    finally { setRetryingWhatsapp(null) }
  }

  const handleExport = async (): Promise<void> => {
    // CHG3-011: server creates the cloud backup, browser downloads the artifact.
    try {
      setExporting(true)
      message.loading({ content: 'Creating backup...', key: 'backup_export', duration: 0 })
      const result = await apiBridge.backup.exportBackup() as BackupExportResult
      if (!result.success || !result.backupPath) {
        message.error({ content: `Could not export the backup: ${result.error || 'Unknown error'}`, key: 'backup_export' })
        return
      }
      message.success({ content: 'Backup exported', key: 'backup_export' })
      void loadDiagnostics()
    } catch (err: unknown) {
      const error = err as Error
      message.error({ content: 'Could not export the backup: ' + error.message, key: 'backup_export' })
    } finally {
      setExporting(false)
    }
  }

  const handleImport = async (): Promise<void> => {
    // CHG3-011: file picker → server preview → explicit confirm → transactional restore.
    const picked: File | null = await new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.json,.enc,application/json,application/octet-stream'
      input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null)
      input.oncancel = () => resolve(null)
      input.click()
    })
    if (!picked) return
    try {
      setImporting(true)
      message.loading({ content: 'Validating backup...', key: 'backup_import', duration: 0 })
      // D20: the server-side preview contract (CHG3-011) is { valid, counts,
      // warnings, errors } — it has no `success`/`error` fields, so a VALID
      // preview used to be rejected as "Could not import the backup: undefined".
      const preview = await apiBridge.backup.restoreBackup(picked) as BackupRestoreResult & {
        valid?: boolean
        counts?: Record<string, number>
        warnings?: string[]
        errors?: string[]
      }
      const previewOk = preview.success === true || preview.valid === true
      if (!previewOk) {
        const detail =
          [preview.error ?? '', preview.errors ? preview.errors.join('; ') : '']
            .filter((part) => part.length > 0)
            .join('; ') || 'unknown validation error'
        message.error({ content: `Could not import the backup: ${detail}`, key: 'backup_import' })
        return
      }
      const total = Object.values(preview.counts || {}).reduce((s, n) => s + Number(n || 0), 0)
      modal.confirm({
        title: 'Restore this backup?',
        content: `The backup contains ${total} record(s). Restoring replaces the current cloud dataset (a safety backup is taken first). This cannot be undone.${preview.warnings && preview.warnings.length > 0 ? ` Warnings: ${preview.warnings.join('; ')}` : ''}`,
        okText: 'Restore',
        okType: 'danger',
        cancelText: 'Cancel',
        onOk: async () => {
          try {
            message.loading({ content: 'Restoring backup...', key: 'backup_import', duration: 0 })
            const result = await apiBridge.backup.commitRestore(picked) as BackupRestoreResult
            if (result.success) {
              await loadDiagnostics()
              message.success({ content: 'Backup restored. Refreshing...', key: 'backup_import' })
              window.setTimeout(() => {
                window.location.reload()
              }, 400)
            } else {
              message.error({ content: `Could not import the backup: ${result.error}`, key: 'backup_import' })
            }
          } catch (err: unknown) {
            const error = err as Error
            message.error({ content: 'Could not import the backup: ' + error.message, key: 'backup_import' })
          }
        },
      })
    } catch (err: unknown) {
      const error = err as Error
      message.error({ content: 'Could not import the backup: ' + error.message, key: 'backup_import' })
    } finally {
      setImporting(false)
    }
  }

  const handleVerifyBackup = async (backupId: string): Promise<void> => {
    // C-5 / UI-005: reuse the existing CHG3-011 verify endpoint. The backend
    // re-downloads the stored object and compares SHA-256; failures surface
    // as thrown errors (never a fake success).
    setVerifyingBackupId(backupId)
    setVerifyResult(null)
    try {
      message.loading({ content: 'Verifying backup integrity...', key: 'backup_verify', duration: 0 })
      const result = await apiBridge.backup.verifyBackup(backupId)
      setVerifyResult(result)
      if (result.verified) {
        message.success({ content: 'Backup verified: integrity check passed', key: 'backup_verify' })
      } else {
        message.warning({ content: 'Backup verification did not report success', key: 'backup_verify' })
      }
      void loadDiagnostics()
    } catch (err: unknown) {
      const error = err as Error
      message.error({ content: 'Backup verification failed: ' + (error.message || 'Unknown error'), key: 'backup_verify' })
      setVerifyResult(null)
    } finally {
      setVerifyingBackupId(null)
    }
  }

  const handleDatabaseRepair = async (): Promise<void> => {
    // CHG3-011: destructive cleanup runs only after explicit confirmation.
    modal.confirm({
      title: 'Check & repair the database?',
      content: 'The check is read-only. Repair removes orphaned rows that reference deleted records. A safety backup is taken first. Continue?',
      okText: 'Check & Repair',
      okType: 'danger',
      cancelText: 'Cancel',
      onOk: async () => {
        setRepairing(true)
        try {
          const results = await apiBridge.database.repair()
          setRepairResults(results)
          setIsRepairModalOpen(true)
          if (results.success) {
            message.success('Database check complete')
          } else {
            message.error('Could not repair the database')
          }
        } catch (err: unknown) {
          const error = err as Error
          message.error('Could not repair the database: ' + error.message)
        } finally {
          setRepairing(false)
        }
      },
    })
  }

  const handleChangePassword = async (values: { currentPassword: string; newPassword: string; confirmPassword: string }): Promise<void> => {
    if (values.newPassword !== values.confirmPassword) {
      message.error('New passwords do not match')
      return
    }
    if (values.newPassword.length < 8) {
      message.error('New password must be at least 8 characters')
      return
    }
    setChangingPassword(true)
    try {
      await apiClient.auth.changePassword(values.currentPassword, values.newPassword)
      message.success('Password changed successfully')
      passwordForm.resetFields()
    } catch (err: unknown) {
      const error = err as Error
      message.error(error.message || 'Could not change password')
    } finally {
      setChangingPassword(false)
    }
  }

  return (
    <div className="page-screen" style={{ maxWidth: 1100 }}>
      {modalContextHolder}
      <div className="page-hero">
        <div className="responsive-page-header">
          <div>
            <Title level={2} style={{ margin: 0 }}>System Settings</Title>
            <Text type="secondary" className="page-hero-subtitle">
              Manage backups, restore, and database health.
            </Text>
            <Text
              type="secondary"
              className="page-helper-text"
              style={{ display: 'block', marginTop: 8 }}
            >
              Use backup first. Restore or repair only when needed.
            </Text>
          </div>
          <Space className="responsive-action-bar">
            <Tag color="green" icon={<DatabaseOutlined />}>Cloud Database</Tag>
            <Tag color="blue">Web App</Tag>
          </Space>
        </div>
      </div>

      <DirectUpiSettings />

        <div className="page-info-grid">
          {canManageBackups && (
            <Card title="Export Backup" className="page-action-card">
              <Paragraph>
                Export a cloud backup.
              </Paragraph>
              <Text type="secondary" className="page-helper-text">
                Creates a cloud backup of your database tables.
              </Text>
              <Button icon={<DownloadOutlined />} onClick={handleExport} loading={exporting}>
                Export Backup File
              </Button>
            </Card>
          )}

          {canManageBackups && (
            <Card title="Restore Backup" className="page-action-card">
              <Paragraph>
                Restore a previously exported cloud backup.
              </Paragraph>
              <Text type="secondary" className="page-helper-text">
                Restores the database from a backup artifact.
              </Text>
              <Button icon={<UploadOutlined />} onClick={handleImport} loading={importing}>
                Restore from Backup
              </Button>
            </Card>
          )}

          {canRepairData && (
            <Card title="Repair Data" className="page-action-card">
              <Paragraph>
                Check the cloud database for common data issues.
              </Paragraph>
              <Text type="secondary" className="page-helper-text">
                Use this after a failed import, restore, or if data looks wrong.
              </Text>
              <Button icon={<ToolOutlined />} onClick={handleDatabaseRepair} loading={repairing}>
                Check &amp; Repair
              </Button>
            </Card>
          )}

        {isCloudMode() && (
          <Card title="Change Password" className="page-action-card" style={{ gridColumn: '1 / -1' }}>
            <Paragraph>
              Update your account password. You will remain signed in after changing it.
            </Paragraph>
            <Form
              form={passwordForm}
              layout="vertical"
              onFinish={handleChangePassword}
              style={{ maxWidth: 400, marginTop: 16 }}
            >
              <Form.Item
                name="currentPassword"
                label="Current Password"
                rules={[{ required: true, message: 'Please enter your current password' }]}
              >
                <Input.Password prefix={<LockOutlined />} placeholder="Enter current password" />
              </Form.Item>
              <Form.Item
                name="newPassword"
                label="New Password"
                rules={[
                  { required: true, message: 'Please enter a new password' },
                  { min: 8, message: 'Password must be at least 8 characters' },
                ]}
              >
                <Input.Password prefix={<LockOutlined />} placeholder="Enter new password" />
              </Form.Item>
              <Form.Item
                name="confirmPassword"
                label="Confirm New Password"
                dependencies={['newPassword']}
                rules={[
                  { required: true, message: 'Please confirm your new password' },
                  ({ getFieldValue }) => ({
                    validator(_, value) {
                      if (!value || getFieldValue('newPassword') === value) {
                        return Promise.resolve()
                      }
                      return Promise.reject(new Error('Passwords do not match'))
                    },
                  }),
                ]}
              >
                <Input.Password prefix={<LockOutlined />} placeholder="Confirm new password" />
              </Form.Item>
              <Form.Item>
                <Button type="primary" htmlType="submit" loading={changingPassword}>
                  Change Password
                </Button>
              </Form.Item>
            </Form>
          </Card>
        )}
      </div>

      <Card title="System Diagnostics" className="page-toolbar-card settings-diagnostics-card">
        <div className="page-soft-panel">
          <Space orientation="vertical" size="large" style={{ width: '100%' }}>
            <div>
              <div className="page-section-heading">
                <Title level={5}>System Status</Title>
                <Text className="page-section-subtitle">
                  App, environment, and backup status.
                </Text>
              </div>
              <Space orientation="vertical" size="small">
                <Text>Version: {appInfo?.version || 'Loading...'}</Text>
                <Text>Database Type: PostgreSQL (cloud)</Text>
                <Text>
                  Environment:{' '}
                  {appInfo
                    ? appInfo.isPackaged
                      ? `Production Web App (${appInfo.platform})`
                      : `Development Web App (${appInfo.platform})`
                    : 'Loading...'}
                </Text>
                <Text>
                  Auto Backup:{' '}
                  {backupConfig
                    ? backupConfig.enabled
                      ? `Enabled every ${backupConfig.intervalDays} day(s)`
                      : 'Disabled'
                    : 'Loading...'}
                </Text>
                <Text>Available Backups: {diagnosticsLoading ? 'Loading...' : backups.length}</Text>
                <Text>
                  Verified Safe Backups:{' '}
                  {diagnosticsLoading ? 'Loading...' : `${verifiedBackupCount} of ${backups.length}`}
                </Text>
              </Space>
            </div>
            <Alert
              title="Backup Readiness"
              description={
                diagnosticsLoading
                  ? 'Loading backup status...'
                  : latestBackup
                    ? latestBackup.isVerifiedSnapshot
                      ? `Latest backup: ${new Date(latestBackup.timestamp).toLocaleString()}.`
                      : `Latest backup: ${new Date(latestBackup.timestamp).toLocaleString()} (legacy format).`
                    : 'No backups found yet. Export a backup first.'
              }
              type={latestBackup ? (latestBackup.isVerifiedSnapshot ? 'success' : 'warning') : 'warning'}
              showIcon
            />
            {!diagnosticsLoading && backups.length > 0 && (
              <div>
                <div className="page-section-heading">
                  <Title level={5}>Recent Backups</Title>
                  <Text className="page-section-subtitle">
                    The newest three backups.
                  </Text>
                </div>
                {/* QAB-7: antd `List` is deprecated (removed in next major) —
                    plain rows replicate the small-list look (8px rows, split
                    borders) without the warning. */}
                <div style={{ marginTop: 8 }}>
                  {backups.slice(0, 3).map((item, idx, arr) => {
                    const backupId = String((item as unknown as { id?: string | number }).id ?? item.path)
                    const isVerifying = verifyingBackupId === backupId
                    return (
                      <div
                        key={backupId}
                        className="ant-list-item"
                        style={{
                          padding: '8px 0',
                          borderBottom: idx < arr.length - 1 ? '1px solid #f0f0f0' : 'none',
                        }}
                      >
                        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                          <span>{new Date(item.timestamp).toLocaleString()}</span>
                          <Space>
                            <Tag color={item.isVerifiedSnapshot ? 'green' : 'gold'}>
                              {item.isVerifiedSnapshot ? 'Verified Backup' : 'Legacy Backup'}
                            </Tag>
                            <Button
                              size="small"
                              icon={<CheckCircleOutlined />}
                              loading={isVerifying}
                              disabled={verifyingBackupId !== null && verifyingBackupId !== backupId}
                              onClick={() => void handleVerifyBackup(backupId)}
                            >
                              Verify
                            </Button>
                          </Space>
                        </Space>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </Space>
        </div>
      </Card>

      <Card title="WhatsApp Delivery History" className="page-toolbar-card" style={{ marginTop: 16 }}>
        <Space wrap style={{ marginBottom: 16 }}>
          <Select allowClear placeholder="All statuses" style={{ width: 160 }} value={whatsappStatus} onChange={setWhatsappStatus} options={['pending', 'sent', 'delivered', 'read', 'failed'].map((value) => ({ value, label: value }))} />
          <Input placeholder="Recipient phone" value={whatsappRecipient} onChange={(e) => setWhatsappRecipient(e.target.value)} onPressEnter={() => void loadWhatsappLogs()} style={{ width: 220 }} />
          <Button onClick={() => void loadWhatsappLogs()}>Filter</Button>
        </Space>
        {whatsappLogs.length === 0 ? <Text type="secondary">No WhatsApp delivery records found.</Text> : whatsappLogs.map((log) => {
          const id = String(log.id)
          const status = String(log.status ?? 'unknown')
          const retryable = status === 'failed' && Number(log.attemptCount ?? 0) < 3
          return <div key={id} style={{ borderTop: '1px solid #f0f0f0', padding: '10px 0' }}>
            <Space wrap>
              <Tag color={status === 'failed' ? 'red' : status === 'delivered' || status === 'read' ? 'green' : 'blue'}>{status}</Tag>
              <Text>{String(log.messageType ?? 'message')}</Text>
              <Text type="secondary">{String(log.recipientPhone ?? '')}</Text>
              <Text type="secondary">Attempts: {String(log.attemptCount ?? 0)}</Text>
              {log.failureReason ? <Text type="danger">{String(log.failureReason)}</Text> : null}
              {retryable ? <Button size="small" loading={retryingWhatsapp === id} onClick={() => void retryWhatsapp(id)}>Retry</Button> : null}
            </Space>
          </div>
        })}
      </Card>

      <Modal
        title="Database check results"
        open={isRepairModalOpen}
        onCancel={() => setIsRepairModalOpen(false)}
        footer={[
          <Button key="close" type="primary" onClick={() => setIsRepairModalOpen(false)}>
            Close
          </Button>
        ]}
        width={700}
        className="mobile-fullscreen-modal"
      >
        {repairResults && (
          <div style={{ maxHeight: 400, overflow: 'auto' }}>
            <Text type="secondary" className="page-helper-text" style={{ display: 'block', marginBottom: 16 }}>
              Review the summary first. Open the repair log only if you need details.
            </Text>
            <Alert
              title={repairResults.success ? 'Success' : 'Issues Found'}
              type={repairResults.success ? 'success' : 'warning'}
              showIcon
              style={{ marginBottom: 16 }}
            />

            <Title level={5}>Foreign Key Violations</Title>
            {repairResults.violations && repairResults.violations.length > 0 ? (
              <div style={{ border: '1px solid #f0f0f0', borderRadius: 6 }}>
                {repairResults.violations.map((item, idx, arr) => (
                  <div
                    key={`${item.table}-${item.rowid}-${idx}`}
                    style={{
                      padding: '8px 12px',
                      borderBottom: idx < arr.length - 1 ? '1px solid #f0f0f0' : 'none',
                    }}
                  >
                    <Text type="danger">
                      Violation in table <b>{item.table}</b> at row <b>{item.rowid}</b>: Missing
                      parent in table <b>{item.parent}</b>
                    </Text>
                  </div>
                ))}
              </div>
            ) : (
              <Text type="success">No violations found.</Text>
            )}

            <Divider />

            <Title level={5}>Repair Log</Title>
            <pre
              style={{
                background: '#f5f5f5',
                padding: 12,
                borderRadius: 8,
                fontSize: '12px',
                lineHeight: 1.6,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word'
              }}
            >
              {repairResults.logs.join('\n')}
            </pre>
          </div>
        )}
      </Modal>

      <div className="settings-footer-note" style={{ marginTop: 24, textAlign: 'center' }}>
        <Text type="secondary">Designed for property maintenance management.</Text>
      </div>
    </div>
  )
}

export default Settings
