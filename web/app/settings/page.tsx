"use client"

import React, { useEffect, useState } from 'react'
import { apiBridge } from '@/services/apiBridge'
import { apiClient, isCloudMode } from '@/services/apiClient'
import { Card, Button, Typography, Space, Divider, Alert, Modal, List, Tag, Form, Input } from 'antd'
import { DownloadOutlined, UploadOutlined, ToolOutlined, DatabaseOutlined, LockOutlined } from '@ant-design/icons'
import { appMessage as message } from '@/utils/appMessage'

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
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [repairing, setRepairing] = useState(false)
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(true)
  const [repairResults, setRepairResults] = useState<DatabaseRepairResult | null>(null)
  const [isRepairModalOpen, setIsRepairModalOpen] = useState(false)
  const [backupConfig, setBackupConfig] = useState<BackupConfigState | null>(null)
  const [backups, setBackups] = useState<BackupListItem[]>([])
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const [passwordForm] = Form.useForm()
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

  const handleExport = async (): Promise<void> => {
    try {
      setExporting(true)

      const defaultFileName = await apiBridge.backup.getExportDefaultName()

      const savePath = await apiBridge.dialog.saveFile({
        title: 'Export Barkat Backup',
        defaultPath: defaultFileName,
        filters: [
          { name: 'Barkat Backup Files', extensions: ['barkatbackup'] },
          { name: 'SQLite Database Files', extensions: ['db', 'sqlite', 'backup'] },
          { name: 'All Files', extensions: ['*'] }
        ]
      })

      if (!savePath) {
        message.info('Export canceled')
        return
      }

      const result = await apiBridge.backup.exportBackup(savePath) as { success: boolean; backupPath?: string; error?: string }
      if (!result.success || !result.backupPath) {
        message.error(`Could not export the backup: ${result.error || 'Unknown error'}`)
        return
      }

      message.success('Backup exported')
      void loadDiagnostics()
    } catch (err: unknown) {
      const error = err as Error
      message.error('Could not export the backup: ' + error.message)
    } finally {
      setExporting(false)
    }
  }

  const handleImport = async (): Promise<void> => {
    try {
      setImporting(true)
      const result = await apiBridge.dialog.selectLocalFile({
        title: 'Select Barkat Backup File',
        filters: [
          { name: 'Barkat Backup Files', extensions: ['barkatbackup'] },
          { name: 'SQLite Database Files', extensions: ['db', 'sqlite', 'backup'] },
          { name: 'All Files', extensions: ['*'] }
        ]
      })

      if (result) {
        const importResult = await apiBridge.backup.restoreBackup(result) as { success: boolean; requiresRestart?: boolean; error?: string }

        if (importResult.success) {
          await loadDiagnostics()
          message.success(
            importResult.requiresRestart
              ? 'Backup imported. Restart the app to finish restoring it.'
              : 'Backup imported. Refreshing the workspace...'
          )
          if (!importResult.requiresRestart) {
            window.setTimeout(() => {
              window.location.reload()
            }, 400)
          }
        } else {
          message.error(`Could not import the backup: ${importResult.error}`)
        }
      }
    } catch (err: unknown) {
      const error = err as Error
      message.error('Could not import the backup: ' + error.message)
    } finally {
      setImporting(false)
    }
  }

  const handleDatabaseRepair = async (): Promise<void> => {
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
            <Tag color="green" icon={<DatabaseOutlined />}>Local SQLite</Tag>
            <Tag color="blue">Desktop App</Tag>
          </Space>
        </div>
      </div>

        <div className="page-info-grid">
          <Card title="Export Backup" className="page-action-card">
            <Paragraph>
              Export a full workspace backup.
            </Paragraph>
            <Text type="secondary" className="page-helper-text">
              Creates one <strong>.barkatbackup</strong> file with your database and saved files.
            </Text>
            <Button icon={<DownloadOutlined />} onClick={handleExport} loading={exporting}>
              Export Backup File
            </Button>
          </Card>

          <Card title="Restore Backup" className="page-action-card">
            <Paragraph>
              Restore a previously exported workspace backup.
            </Paragraph>
          <Text type="secondary" className="page-helper-text">
            Restores the database and saved files. Older SQLite-only backups still work.
          </Text>
          <Button icon={<UploadOutlined />} onClick={handleImport} loading={importing}>
            Restore from Backup
          </Button>
        </Card>

        <Card title="Repair Data" className="page-action-card">
          <Paragraph>
            Check the local database for common data issues.
          </Paragraph>
          <Text type="secondary" className="page-helper-text">
            Use this after a failed import, restore, or if data looks wrong.
          </Text>
          <Button icon={<ToolOutlined />} onClick={handleDatabaseRepair} loading={repairing}>
            Check & Repair
          </Button>
        </Card>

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
                <Title level={5}>Workspace Status</Title>
                <Text className="page-section-subtitle">
                  App, environment, and backup status for this workspace.
                </Text>
              </div>
              <Space orientation="vertical" size="small">
                <Text>Version: {appInfo?.version || 'Loading...'}</Text>
                <Text>Database Type: SQLite 3 (better-sqlite3)</Text>
                <Text>
                  Environment:{' '}
                  {appInfo
                    ? appInfo.isPackaged
                      ? `Production Desktop App (${appInfo.platform})`
                      : `Development Desktop App (${appInfo.platform})`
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
                    The newest three backups in this workspace.
                  </Text>
                </div>
                <List
                  size="small"
                  style={{ marginTop: 8 }}
                  dataSource={backups.slice(0, 3)}
                  renderItem={(item) => (
                    <List.Item>
                      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                        <span>{new Date(item.timestamp).toLocaleString()}</span>
                        <Tag color={item.isVerifiedSnapshot ? 'green' : 'gold'}>
                          {item.isVerifiedSnapshot ? 'Verified Backup' : 'Legacy Backup'}
                        </Tag>
                      </Space>
                    </List.Item>
                  )}
                />
              </div>
            )}
          </Space>
        </div>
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
              <List
                size="small"
                bordered
                dataSource={repairResults.violations}
                renderItem={(item) => (
                  <List.Item>
                    <Text type="danger">
                      Violation in table <b>{item.table}</b> at row <b>{item.rowid}</b>: Missing
                      parent in table <b>{item.parent}</b>
                    </Text>
                  </List.Item>
                )}
              />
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
