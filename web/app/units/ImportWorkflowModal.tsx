"use client"

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Modal,
  Select,
  Space,
  Steps,
  Table,
  Tag,
  Typography,
  Upload
} from 'antd'
import {
  CheckCircleOutlined,
  InboxOutlined,
  UploadOutlined
} from '@ant-design/icons'
import type { UploadFile } from 'antd'
import { apiBridge } from '@/services/apiBridge'
import { appMessage as message } from '@/utils/appMessage'
import { Project } from '@/types'
import {
  ImportCommitResult,
  ImportMode,
  ImportPreview,
  canCommitImport,
  describeCommitResult,
  describeImportError,
  fileExtension,
  summarizePreview,
  validateImportFile
} from './importWorkflow'

const { Text, Title } = Typography
const { Option } = Select

interface ImportWorkflowModalProps {
  open: boolean
  mode: ImportMode
  projects: Project[]
  defaultProjectId?: number | null
  onClose: () => void
  onImported: () => void
}

const ACCEPT = '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv'
const ALLOWED_EXTENSIONS = ['.xlsx', '.xls', '.csv']

/**
 * Browser import wizard for the existing CHG3-009 endpoints.
 * Mirrors the user-facing stages of the desktop ImportWizard
 * (Upload → Validate/Preview → Import) without any desktop-only mechanics.
 */
const ImportWorkflowModal: React.FC<ImportWorkflowModalProps> = ({
  open,
  mode,
  projects,
  defaultProjectId,
  onClose,
  onImported
}) => {
  const [step, setStep] = useState(0)
  const [file, setFile] = useState<File | null>(null)
  const [projectId, setProjectId] = useState<number | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [previewed, setPreviewed] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [result, setResult] = useState<ImportCommitResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const projectOptions = useMemo(
    () => projects.filter((p) => typeof p.id === 'number'),
    [projects]
  )

  useEffect(() => {
    if (!open) return
    setStep(0)
    setFile(null)
    setPreview(null)
    setPreviewed(false)
    setConfirmed(false)
    setResult(null)
    setError(null)
    setProjectId(defaultProjectId ?? projectOptions[0]?.id ?? null)
  }, [open, defaultProjectId, projectOptions])

  const fileError = validateImportFile(file)

  const runPreview = useCallback(async () => {
    const validationError = validateImportFile(file)
    if (validationError) {
      setError(validationError)
      return
    }
    if (!projectId) {
      setError('Select the project this workbook belongs to.')
      return
    }
    setError(null)
    setPreviewing(true)
    try {
      // dry-run: server validates and returns a per-row preview with zero writes
      const data = mode === 'ledger'
        ? await apiBridge.units.importLedger(projectId, file as File, true)
        : await apiBridge.units.importUnits(projectId, file as File, true)
      const parsed = data as ImportPreview
      setPreview(parsed)
      setPreviewed(true)
      setConfirmed(false)
      setStep(1)
    } catch (err) {
      setPreview(null)
      setPreviewed(false)
      setError(describeImportError(err))
    } finally {
      setPreviewing(false)
    }
  }, [file, mode, projectId])

  const runCommit = useCallback(async () => {
    if (!canCommitImport(preview, { previewed, confirmed })) return
    if (!file || !projectId) return
    setError(null)
    setCommitting(true)
    try {
      const data = mode === 'ledger'
        ? await apiBridge.units.importLedger(projectId, file, false)
        : await apiBridge.units.importUnits(projectId, file, false)
      const parsed = data as ImportCommitResult
      setResult(parsed)
      setStep(3)
      message.success(describeCommitResult(parsed))
      onImported()
    } catch (err) {
      setError(describeImportError(err))
    } finally {
      setCommitting(false)
    }
  }, [confirmed, file, mode, onImported, preview, previewed, projectId])

  const summary = useMemo(() => summarizePreview(preview), [preview])
  const selectedProject = projectOptions.find((p) => p.id === projectId)
  const errorRows = preview?.error_rows ?? 0

  return (
    <Modal
      title={mode === 'ledger' ? 'Import Ledger' : 'Import Units'}
      open={open}
      onCancel={onClose}
      width={860}
      style={{ maxWidth: '95vw' }}
      centered
      footer={
        <Space>
          <Button onClick={onClose}>{result ? 'Close' : 'Cancel'}</Button>
          {step === 0 && (
            <Button
              type="primary"
              icon={<UploadOutlined />}
              loading={previewing}
              disabled={!!fileError || !projectId}
              onClick={() => void runPreview()}
            >
              Preview Import
            </Button>
          )}
          {step === 1 && (
            <Button
              type="primary"
              disabled={!previewed || errorRows > 0}
              onClick={() => setStep(2)}
            >
              Continue to Confirmation
            </Button>
          )}
          {step === 2 && (
            <Button
              type="primary"
              loading={committing}
              disabled={!canCommitImport(preview, { previewed, confirmed })}
              onClick={() => void runCommit()}
            >
              Import Now
            </Button>
          )}
        </Space>
      }
    >
      <Steps
        size="small"
        current={step}
        style={{ marginBottom: 20 }}
        items={[
          { title: 'Workbook' },
          { title: 'Preview' },
          { title: 'Confirm' },
          { title: 'Result' }
        ]}
      />

      {error && (
        <Alert
          type="error"
          showIcon
          closable
          onClose={() => setError(null)}
          message={error}
          style={{ marginBottom: 16, whiteSpace: 'pre-line' }}
        />
      )}

      {step === 0 && (
        <Space orientation="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Text strong>Project</Text>
            <Select
              style={{ width: '100%', marginTop: 6 }}
              placeholder="Select the target project"
              value={projectId ?? undefined}
              onChange={(value) => setProjectId(value)}
            >
              {projectOptions.map((p) => (
                <Option key={p.id} value={p.id}>
                  {p.project_code ? `${p.project_code} - ${p.name}` : p.name}
                </Option>
              ))}
            </Select>
          </div>

          <Upload.Dragger
            accept={ACCEPT}
            maxCount={1}
            beforeUpload={(uploadedFile) => {
              if (!ALLOWED_EXTENSIONS.includes(fileExtension(uploadedFile.name))) {
                setError('Unsupported file type. Use one of: .xlsx, .xls, .csv.')
                return Upload.LIST_IGNORE
              }
              setFile(uploadedFile)
              setError(null)
              return false
            }}
            onRemove={() => {
              setFile(null)
              return true
            }}
            fileList={
              file
                ? ([{ uid: '-1', name: file.name, size: file.size }] as UploadFile[])
                : []
            }
            showUploadList={{ showRemoveIcon: true }}
          >
            <p className="ant-upload-drag-icon">
              <InboxOutlined />
            </p>
            <p className="ant-upload-text">Click or drop an Excel workbook here</p>
            <p className="ant-upload-hint">.xlsx, .xls or .csv · up to 10 MB</p>
          </Upload.Dragger>

          {fileError && <Alert type="warning" showIcon title={fileError} />}

          <Alert
            type="info"
            showIcon
            message="Preview is read-only"
            description="The preview validates every row without writing anything. Nothing is imported until you confirm on the next step."
          />
        </Space>
      )}

      {step === 1 && preview && (
        <Space orientation="vertical" size={16} style={{ width: '100%' }}>
          <Space wrap>
            <Tag color="blue">{preview.total_rows} rows read</Tag>
            <Tag color="green">{preview.valid_rows} valid</Tag>
            <Tag color={errorRows > 0 ? 'red' : 'default'}>{errorRows} with errors</Tag>
            <Tag>{summary.createCount} to create</Tag>
            <Tag>{summary.updateCount} to update</Tag>
            <Tag>{selectedProject?.name ?? `Project ${preview.project_id}`}</Tag>
          </Space>

          {errorRows > 0 ? (
            <Alert
              type="error"
              showIcon
              message="Fix these rows in your workbook and preview again"
              description={`${errorRows} of ${preview.total_rows} rows have validation errors. Nothing has been imported.`}
            />
          ) : (
            <Alert
              type="success"
              showIcon
              message="All rows valid"
              description="Review the planned actions below, then continue."
            />
          )}

          <Table
            size="small"
            rowKey="index"
            pagination={{ pageSize: 8, showSizeChanger: false }}
            dataSource={preview.rows}
            columns={[
              { title: 'Row', dataIndex: 'index', key: 'index', width: 70 },
              { title: 'Unit', dataIndex: 'unit_number', key: 'unit_number', width: 160 },
              {
                title: 'Action',
                dataIndex: 'action',
                key: 'action',
                width: 110,
                render: (value: string) => (
                  <Tag color={value === 'create' ? 'green' : value === 'update' ? 'blue' : 'red'}>
                    {value}
                  </Tag>
                )
              },
              {
                title: 'Errors',
                dataIndex: 'errors',
                key: 'errors',
                render: (errors: string[]) =>
                  errors.length > 0 ? (
                    <Text type="danger">{errors.join('; ')}</Text>
                  ) : (
                    <Text type="secondary">—</Text>
                  )
              }
            ]}
          />
        </Space>
      )}

      {step === 2 && preview && (
        <Space orientation="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="Confirm import"
            description={`${preview.valid_rows} valid row(s) will be imported into ${
              selectedProject?.name ?? `project ${preview.project_id}`
            } as a single transaction. Invalid rows are rejected and nothing is partially imported.`}
          />
          <Checkbox
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
            data-testid="import-confirm-checkbox"
          >
            I confirm this workbook is correct and should be imported into the selected project.
          </Checkbox>
          <Text type="secondary">
            {summary.createCount} create · {summary.updateCount} update · {errorRows} rejected
          </Text>
        </Space>
      )}

      {step === 3 && result && (
        <Space orientation="vertical" size={20} style={{ width: '100%', textAlign: 'center', padding: '24px 0' }}>
          <CheckCircleOutlined style={{ fontSize: 48, color: '#52c41a' }} />
          <Title level={4} style={{ margin: 0 }}>
            Import complete
          </Title>
          <Text type="secondary">{describeCommitResult(result)}</Text>
          <Button
            type="primary"
            onClick={() => {
              onImported()
              onClose()
            }}
          >
            Done
          </Button>
        </Space>
      )}
    </Modal>
  )
}

export default ImportWorkflowModal
