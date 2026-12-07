"use client"

import React, { useState, useEffect, useMemo, useCallback, Suspense } from 'react'
import { apiBridge } from '@/services/apiBridge'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Table,
  Button,
  Space,
  Modal,
  Form,
  Input,
  Upload,
  Card,
  Select,
  Tag,
  Tooltip,
  Typography,
  Tabs,
  Alert,
  Row,
  Col,
  Dropdown
} from 'antd'
const { Title, Text, Paragraph } = Typography
import { appMessage as message } from '@/utils/appMessage'
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  UploadOutlined,
  BankOutlined,
  FolderOpenOutlined,
  CheckCircleOutlined,
  WarningOutlined,
  ExclamationCircleOutlined,
  ToolOutlined
} from '@ant-design/icons'
import { StandardWorkbookParseResult } from '@/utils/standardWorkbook'
import { showCompletionWithNextStep } from '@/utils/workflowGuidance'
import MaintenanceRateModal from '@/components/MaintenanceRateModal'
import ActionMenuButton from '@/components/shared/ActionMenuButton'
import FilterPanel, {
  createSearchFilter,
  createSelectFilter
} from '@/components/shared/FilterPanel'
import { getCurrentFinancialYear, getUpcomingFinancialYear } from '@/utils/financialYear'
import { useWorkingFinancialYear } from '@/contexts/WorkingFinancialYearContext'
import { useAuth } from '@/contexts/AuthContext'
import { Project, ProjectChargesConfig, ProjectSectorPaymentConfig, ProjectSetupSummary } from '@/types'

// ---------------------------------------------------------------------------
// Types unique to this page
// ---------------------------------------------------------------------------

export interface StandardWorkbookProjectImportResult {
  project_id: number
  project_code: string
  project_name: string
  created: boolean
  imported_units: number
  imported_letters: number
  imported_rates: number
  imported_payments: number
  sector_configs_merged: boolean
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const { Option } = Select

// Intentionally empty by default: the app should not auto-save sector rows
// into the database unless the user explicitly adds them.
const getEmptySectorConfigs = (): Partial<ProjectSectorPaymentConfig>[] => []

// Optional quick-start helper for common sector patterns (A, B, C).
// Users can also add sectors manually when importing project data.
const getABCSectorConfigs = (): Partial<ProjectSectorPaymentConfig>[] => [
  { sector_code: 'A' },
  { sector_code: 'B' },
  { sector_code: 'C' }
]

// Auto-populate sector configs from detected project sectors
const getDetectedSectorConfigs = (
  sectorCodes: string[],
  defaultConfig?: Partial<ProjectSectorPaymentConfig>
): Partial<ProjectSectorPaymentConfig>[] => {
  return sectorCodes.map((sector_code) => ({
    sector_code,
    account_name: defaultConfig?.account_name,
    bank_name: defaultConfig?.bank_name,
    account_no: defaultConfig?.account_no,
    ifsc_code: defaultConfig?.ifsc_code,
    branch: defaultConfig?.branch,
    qr_code_path: defaultConfig?.qr_code_path,
    letterhead_path: defaultConfig?.letterhead_path
  }))
}

const DEFAULT_PROJECT_FORM_VALUES: Partial<Project> = {
  status: 'Active',
  city: '',
  template_type: 'standard',
  payment_modes: 'Cash, Cheque, DD, NEFT, RTGS, UPI',
  import_profile_key: 'standard_normalized'
}

const DEFAULT_PROJECT_CHARGES_CONFIG: ProjectChargesConfig = {
  project_id: 0,
  na_tax_rate_per_sqft: 0,
  solar_contribution: 0,
  cable_charges: 0,
  penalty_percentage: 0,
  penalty_label: 'Penalty',
  early_payment_discount_percentage: 0
}

const getProjectDefaultSectorConfig = (
  project: Partial<Project> | null | undefined
): Partial<ProjectSectorPaymentConfig> => ({
  account_name: String(project?.account_name || '').trim() || undefined,
  bank_name: String(project?.bank_name || '').trim() || undefined,
  account_no: String(project?.account_no || '').trim() || undefined,
  ifsc_code: String(project?.ifsc_code || '').trim().toUpperCase() || undefined,
  branch: String(project?.branch || '').trim() || undefined,
  qr_code_path: String(project?.qr_code_path || '').trim() || undefined,
  letterhead_path: String(project?.letterhead_path || '').trim() || undefined
})

const TEMPLATE_OPTIONS = [
  {
    value: 'standard',
    label: 'Standard Letter',
    description: 'Default platform maintenance letter flow.'
  },
  {
    value: 'sector_legacy',
    label: 'Sector Legacy',
    description: 'For sector-driven legacy projects with bank routing by sector.'
  },
  {
    value: 'reminder_legacy',
    label: 'Reminder Legacy',
    description: 'For reminder-style historical ledgers and follow-up letters.'
  }
]

const IMPORT_PROFILE_OPTIONS = [
  {
    value: 'standard_normalized',
    label: 'Standard Platform Sheet',
    description: 'Use this for new projects. Columns: Unit No, Owner, Type, Area, Status, Contact, Email.'
  },
  {
    value: 'beverly_abc_v1',
    label: 'Beverly A/B/C Legacy',
    description: 'For Beverly-style sheets with sectors (A/B/C) and yearly columns. Has wide layout with FY columns spread across.'
  },
  {
    value: 'banjara_numeric_v1',
    label: 'Banjara Sector Ledger',
    description: 'For ledger-style sheets with numeric sectors (1, 2, 3). Includes GST and penalty columns. Vertical layout.'
  }
]

const TEMPLATE_LABELS = Object.fromEntries(
  TEMPLATE_OPTIONS.map((option) => [option.value, option.label])
)
const IMPORT_PROFILE_LABELS = Object.fromEntries(
  IMPORT_PROFILE_OPTIONS.map((option) => [option.value, option.label])
)

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

function ProjectsPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // PRA-UI (polish audit): the backend rejects every mutating project action
  // without `projects:write`; the UI must not present actions the user cannot
  // execute (viewer roles saw Edit/Delete menus that could only ever 403).
  const { hasPermission } = useAuth()
  const canManageProjects = hasPermission('projects:write')
  const [modal, modalContextHolder] = Modal.useModal()
  const currentFY = getCurrentFinancialYear()
  const upcomingFY = getUpcomingFinancialYear(currentFY)
  const { workingFY, setWorkingFY } = useWorkingFinancialYear()
  const [projects, setProjects] = useState<Project[]>([])
  const [projectSetupSummaries, setProjectSetupSummaries] = useState<
    Record<number, ProjectSetupSummary>
  >({})
  const [loading, setLoading] = useState(false)
  // PRA-W10 (readiness audit): the project modal fires two sequential requests
  // (project save + sector configs); OK must reflect the in-flight state so a
  // double-click cannot double-create the project.
  const [savingProject, setSavingProject] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isRateModalOpen, setIsRateModalOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<Project | null>(null)
  const [pageSize, setPageSize] = useState(10)
  const [selectedProject, setSelectedProject] = useState<Project | null>(null)
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([])

  // Filter states
  const [searchText, setSearchText] = useState('')
  const [statusFilter, setStatusFilter] = useState<string | null>(null)
  const [cityFilter, setCityFilter] = useState<string | null>(null)

  const [standardWorkbookPreview, setStandardWorkbookPreview] =
    useState<StandardWorkbookParseResult | null>(null)
  const [isWorkbookImporting, setIsWorkbookImporting] = useState(false)
  const [importResults, setImportResults] = useState<StandardWorkbookProjectImportResult[]>([])
  const [showImportSummary, setShowImportSummary] = useState(false)
  const [showStandardImportModal, setShowStandardImportModal] = useState(false)
  const [sectorConfigs, setSectorConfigs] = useState<
    Partial<ProjectSectorPaymentConfig>[]
  >(getEmptySectorConfigs())
  const [projectChargesConfig, setProjectChargesConfig] = useState<ProjectChargesConfig>(
    DEFAULT_PROJECT_CHARGES_CONFIG
  )

  const [form] = Form.useForm()

  const fetchProjects = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const [data, summaries] = await Promise.all([
        apiBridge.projects.getAll(),
        apiBridge.projects.getSetupSummaries(workingFY)
      ])
      setProjects(data)
      setProjectSetupSummaries(
        Object.fromEntries(summaries.map((summary) => [summary.project_id, summary]))
      )
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[PROJECTS] Error fetching projects:', error)
      }
      message.error('Could not load projects')
    } finally {
      setLoading(false)
    }
  }, [workingFY])

  useEffect(() => {
    fetchProjects()
  }, [fetchProjects])

  const handleEdit = useCallback(async (record: Project): Promise<void> => {
    setEditingProject(record)

    // Fetch existing sector configs from database
    try {
      const existingSectorConfigs = await apiBridge.projects.getSectorPaymentConfigs(record.id!)
      setSectorConfigs(existingSectorConfigs || [])
    } catch (error) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[EDIT PROJECT] Failed to fetch sector configs:', error)
      }
      // Fallback to empty configs if fetch fails
      setSectorConfigs(getEmptySectorConfigs())
    }

    const formValues = {
      ...DEFAULT_PROJECT_FORM_VALUES,
      ...record,
      status: record.status || 'Active',
      city: record.city || '',
      template_type: record.template_type || 'standard',
      import_profile_key: record.import_profile_key || 'standard_normalized'
    }
    form.setFieldsValue(formValues)
    setIsModalOpen(true)
  }, [form])

  useEffect(() => {
    const targetEditProjectId = searchParams.get('openEditProjectId')
    if (targetEditProjectId) {
      const id = Number(targetEditProjectId)
      const projectToEdit = projects.find((x) => x.id === id)
      if (projectToEdit) {
        handleEdit(projectToEdit)
        router.replace('/projects')
      }
      return
    }

    const targetProjectId = searchParams.get('openRatesProjectId')
    if (!targetProjectId) return

    const id = Number(targetProjectId)
    const p = projects.find((x) => x.id === id)
    if (!p) return

    setSelectedProject(p)
    setIsRateModalOpen(true)
    router.replace('/projects')
  }, [handleEdit, searchParams, projects, router])

  // Get unique cities for filter
  const uniqueCities = useMemo(() => {
    return Array.from(
      new Set(projects.map((p) => p.city).filter((city): city is string => Boolean(city)))
    ).sort()
  }, [projects])

  const workingFYOptions = useMemo(
    () => [
      { value: upcomingFY, label: `FY ${upcomingFY}` },
      { value: currentFY, label: `FY ${currentFY}` }
    ],
    [currentFY, upcomingFY]
  )

  const projectFilterFields = useMemo(
    () => [
      createSearchFilter(
        'searchText',
        'Search',
        'Search project code, name, address, or city...'
      ),
      createSelectFilter(
        'statusFilter',
        'Status',
        [
          { value: 'Active', label: 'Active' },
          { value: 'Inactive', label: 'Inactive' }
        ],
        'Status',
        {
          emptyValue: null
        }
      ),
      createSelectFilter(
        'cityFilter',
        'City',
        uniqueCities.map((city) => ({ value: city, label: city })),
        'City',
        {
          emptyValue: null
        }
      )
    ],
    [uniqueCities]
  )

  const projectFilterValues = useMemo(
    () => ({
      searchText,
      statusFilter,
      cityFilter
    }),
    [cityFilter, searchText, statusFilter]
  )

  const handleProjectFilterChange = useCallback((key: string, value: unknown) => {
    switch (key) {
      case 'searchText':
        setSearchText(typeof value === 'string' ? value : '')
        break
      case 'statusFilter':
        setStatusFilter((value as string | null | undefined) ?? null)
        break
      case 'cityFilter':
        setCityFilter((value as string | null | undefined) ?? null)
        break
      default:
        break
    }
  }, [])

  const existingProjectNameSet = useMemo(() => {
    return new Set(projects.map((project) => project.name.trim().toLowerCase()))
  }, [projects])

  // Check if any filters are active
  const hasActiveFilters = useMemo(() => {
    return Boolean(searchText || statusFilter || cityFilter)
  }, [searchText, statusFilter, cityFilter])

  // Clear all filters
  const clearAllFilters = useCallback(() => {
    setSearchText('')
    setStatusFilter(null)
    setCityFilter(null)
  }, [])

  // Filtered data
    const filteredProjects = useMemo(() => {
      const normalizedSearch = searchText.toLowerCase()
      return projects.filter((p) => {
        const matchesSearch =
          p.name.toLowerCase().includes(normalizedSearch) ||
          (p.project_code || '').toLowerCase().includes(normalizedSearch) ||
          (p.address || '').toLowerCase().includes(normalizedSearch) ||
          (p.city || '').toLowerCase().includes(normalizedSearch)

        const projectStatus = p.status || 'Active'
        const matchesStatus = !statusFilter || projectStatus === statusFilter
        const matchesCity = !cityFilter || p.city === cityFilter

      return matchesSearch && matchesStatus && matchesCity
    })
  }, [projects, searchText, statusFilter, cityFilter])

  // Get selected projects for bulk delete preview
  const selectedProjects = useMemo(() => {
    return projects.filter((p) => selectedRowKeys.includes(p.id!))
  }, [projects, selectedRowKeys])

  const editingProjectSummary = useMemo(() => {
    if (!editingProject?.id) return null
    return projectSetupSummaries[editingProject.id] || null
  }, [editingProject, projectSetupSummaries])

  const handleAdd = (): void => {
    setEditingProject(null)
    form.resetFields()
    form.setFieldsValue(DEFAULT_PROJECT_FORM_VALUES)
    setSectorConfigs(getEmptySectorConfigs())
    setIsModalOpen(true)
  }

  // CHG3-010: cloud upload flow — file picker → private R2 asset → `r2:<id>`
  // reference stored in the sector config (backend resolves it server-side).
  const uploadSectorAssetFile = async (index: number, field: 'qr_code_path' | 'letterhead_path', assetType: string): Promise<void> => {
    try {
      const projectId = editingProject?.id
      if (!projectId) {
        message.error('Save the project first, then upload images')
        return
      }
      const picked: File | null = await new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.png,.jpg,.jpeg,image/png,image/jpeg'
        input.onchange = () => resolve(input.files && input.files[0] ? input.files[0] : null)
        input.oncancel = () => resolve(null)
        input.click()
      })
      if (!picked) return
      message.loading({ content: 'Uploading image...', key: 'asset_upload', duration: 0 })
      const asset = await apiBridge.files.uploadAsset(projectId, assetType, picked)
      handleSectorConfigChange(index, field, `r2:${asset.id}`)
      message.success({ content: field === 'qr_code_path' ? 'QR code added' : 'Letterhead added. Save the project to apply it.', key: 'asset_upload' })
    } catch (error) {
      console.error('Failed to upload sector image:', error)
      message.error({ content: error instanceof Error ? error.message : 'Could not upload the image', key: 'asset_upload' })
    }
  }

  const pickSectorQrFile = async (index: number): Promise<void> => {
    await uploadSectorAssetFile(index, 'qr_code_path', 'qr')
  }

  const pickSectorLetterheadFile = async (index: number): Promise<void> => {
    await uploadSectorAssetFile(index, 'letterhead_path', 'letterhead')
    const hadPreviousLetterhead = Boolean(
      String(sectorConfigs[index]?.letterhead_path || '').trim()
    )
    if (hadPreviousLetterhead) {
      message.success('Sector letterhead updated. Save the project to apply it.')
    }
  }

  const handleSectorConfigChange = (
    index: number,
    key: keyof ProjectSectorPaymentConfig,
    value: string
  ): void => {
    setSectorConfigs((prev) =>
      prev.map((item, itemIndex) => {
        if (itemIndex !== index) return item
        return {
          ...item,
          [key]: key === 'sector_code' ? value.toUpperCase() : value
        }
      })
    )
  }

  const handleAddSectorConfigRow = (): void => {
    setSectorConfigs((prev) => [...prev, { sector_code: '' }])
  }

  const handleRemoveSectorConfigRow = (index: number): void => {
    setSectorConfigs((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
  }

  const handleStandardWorkbookImport = async (file: File): Promise<boolean> => {
    try {
      setImportResults([])
      setShowImportSummary(false)
      message.loading({ content: 'Reading standard workbook...', key: 'excel_read' })
      // CHG3-009: server-side parse + preview (no writes until confirmed)
      const parsedWorkbook = (await apiBridge.projects.previewStandardWorkbook(file)) as unknown as StandardWorkbookParseResult

      if (parsedWorkbook.projects.length === 0) {
        const blockerText =
          parsedWorkbook.workbook_blockers.length > 0
            ? parsedWorkbook.workbook_blockers[0]
            : 'No project data found in the workbook.'
        message.warning({ content: blockerText, key: 'excel_read', duration: 5 })
        return false
      }

      setStandardWorkbookPreview(parsedWorkbook)

      if (parsedWorkbook.workbook_blockers.length > 0) {
        message.error({
          content: `Import blocked: ${parsedWorkbook.workbook_blockers[0]}`,
          key: 'excel_read',
          duration: 5
        })
        return false
      }

      // Instead of showing a modal, proceed directly to execution
      await executeDirectWorkbookImport(parsedWorkbook)
    } catch (error) {
      console.error('Error reading Excel file:', error)
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      message.error({
        content: `Could not read the workbook: ${errorMessage}`,
        key: 'excel_read',
        duration: 5
      })
    }
    return false
  }

  const executeDirectWorkbookImport = async (preview: StandardWorkbookParseResult): Promise<void> => {
    setIsWorkbookImporting(true)
    message.loading({ content: 'Importing workbook data...', key: 'workbook_import_status' })
    
    try {
      const results: StandardWorkbookProjectImportResult[] = []
      for (const projectPreview of preview.projects) {
        const result = (await apiBridge.projects.importStandardWorkbookProject({
          project: projectPreview.project,
          sector_configs: projectPreview.sector_configs,
          rates: projectPreview.rates,
          payments: projectPreview.payments,
          rows: projectPreview.rows
        })) as unknown as StandardWorkbookProjectImportResult
        results.push(result)
      }

      const importedProjects = results.length
      const importedUnits = results.reduce((sum, r) => sum + r.imported_units, 0)
      const importedLetters = results.reduce((sum, r) => sum + r.imported_letters, 0)
      const importedRates = results.reduce((sum, r) => sum + (r.imported_rates || 0), 0)
      const importedPayments = results.reduce((sum, r) => sum + (r.imported_payments || 0), 0)

      // Check for projects missing bank details
      const projectsMissingBankDetails = preview.projects
        .filter((p) => {
          const hasDefaultWorkbookBankDetails =
            !!String(p.project.account_name || '').trim() &&
            !!String(p.project.bank_name || '').trim() &&
            !!String(p.project.account_no || '').trim() &&
            !!String(p.project.ifsc_code || '').trim()

          const hasSectorBankDetails =
            !!p.sector_configs &&
            p.sector_configs.some(
              (sc) => sc.account_name && sc.bank_name && sc.account_no && sc.ifsc_code
            )

          return !hasSectorBankDetails && !hasDefaultWorkbookBankDetails
        })
        .map((p) => p.project.name)

      setImportResults(results)
      setShowImportSummary(true)
      setStandardWorkbookPreview(null)
      setShowStandardImportModal(false)
      
      await fetchProjects()

      const parts = [
        `${importedProjects} project(s)`,
        `${importedUnits} unit(s)`,
        `${importedLetters} maintenance records`,
        importedRates > 0 ? `${importedRates} rate(s)` : null,
        importedPayments > 0 ? `${importedPayments} payment(s)` : null
      ].filter(Boolean).join(', ')

      message.success({
        content: `Imported ${parts}.`,
        key: 'workbook_import_status',
        duration: 4
      })

      // Show warning for projects missing bank details
      if (projectsMissingBankDetails.length > 0) {
        message.warning({
          content: `Bank details are missing for: ${projectsMissingBankDetails.join(', ')}. Update payment details before generating letters.`,
          key: 'bank_details_missing',
          duration: 6
        })
      }
    } catch (error) {
      console.error('Workbook import failed:', error)
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      message.error({
        content: `Could not import the workbook: ${errorMessage}`,
        key: 'workbook_import_status'
      })
    } finally {
      setIsWorkbookImporting(false)
    }
  }

  const executeStandardWorkbookImport = async (): Promise<void> => {
    if (!standardWorkbookPreview) return
    await executeDirectWorkbookImport(standardWorkbookPreview)
  }

  const handleRates = (record: Project): void => {
    setSelectedProject(record)
    setIsRateModalOpen(true)
  }

  const exportFullBackup = async (): Promise<boolean> => {
    const backupMessageKey = 'project-delete-backup'

    // PRA-W2 (readiness audit): the web app has no local save dialog — the
    // equivalent safety step uses the same server-side backup + browser
    // download flow as Settings → Backups (POST /api/backups + artifact
    // download; R2-gated, fails closed).
    message.loading({ content: 'Creating backup...', key: backupMessageKey })
    try {
      const result = await apiBridge.backup.exportBackup() as { success: boolean; backupPath?: string; error?: string }
      if (!result.success || !result.backupPath) {
        message.error({
          content: `Could not create the backup: ${result.error || 'Unknown error'}`,
          key: backupMessageKey
        })
        return false
      }
      message.success({
        content: 'Backup created and downloaded. It is also listed under Settings → Backups.',
        key: backupMessageKey
      })
      return true
    } catch (error) {
      message.error({
        content: `Could not create the backup: ${error instanceof Error ? error.message : 'Unknown error'}`,
        key: backupMessageKey
      })
      return false
    }
  }

  const deleteProject = async (id: number): Promise<void> => {
    try {
      await apiBridge.projects.delete(id)
      message.success('Project deleted')
      void fetchProjects()
    } catch {
      message.error('Could not delete the project')
    }
  }

  const deleteSelectedProjects = async (): Promise<void> => {
    try {
      await apiBridge.projects.bulkDelete(selectedRowKeys as number[])
      message.success(`${selectedRowKeys.length} projects deleted`)
      setSelectedRowKeys([])
      void fetchProjects()
    } catch (error) {
      console.error(error)
      message.error('Could not delete the projects')
    }
  }

  const openDeletePrompt = (options: {
    title: string
    content: React.ReactNode
    backupDone?: boolean
    onDelete: () => Promise<void>
  }): void => {
    let dialogRef: { destroy: () => void } | null = null

    const closeDialog = (): void => {
      dialogRef?.destroy()
    }

    const handleExportBackup = async (): Promise<void> => {
      closeDialog()
      const exported = await exportFullBackup()
      // PRA-W2: reopen the delete prompt even when the backup failed so the
      // dialog can never be lost by pressing Export Backup.
      openDeletePrompt({
        ...options,
        backupDone: exported
      })
    }

    const handleDeleteNow = async (): Promise<void> => {
      closeDialog()
      await options.onDelete()
    }

    dialogRef = modal.confirm({
      className: 'project-delete-confirm-modal',
      title: options.title,
      icon: <ExclamationCircleOutlined />,
      content: options.content,
      closable: true,
      maskClosable: true,
      footer: (
        <div className="project-delete-confirm-footer">
          {!options.backupDone ? (
            <Button key="backup" onClick={() => void handleExportBackup()}>
              Export Backup
            </Button>
          ) : null}
          <Button key="cancel" onClick={closeDialog}>
            Cancel
          </Button>
          <Button key="delete" danger type="primary" onClick={() => void handleDeleteNow()}>
            Delete
          </Button>
        </div>
      )
    })
  }

  const handleDelete = (id: number): void => {
    const project = projects.find((item) => item.id === id)

    openDeletePrompt({
      title: project ? `Delete ${project.name}?` : 'Delete project?',
      content: (
        <div className="project-delete-confirm-content">
          <p>This cannot be undone.</p>
          <p>Export a full backup first if you may need this project data later.</p>
        </div>
      ),
      onDelete: () => deleteProject(id)
    })
  }

  const handleBulkDelete = (): void => {
    openDeletePrompt({
      title: `Delete ${selectedRowKeys.length} projects?`,
      content: (
        <div className="project-delete-confirm-content">
          <p>
            This cannot be undone. Related units, maintenance letters, and payments will also be deleted.
          </p>
          <p>Export a full backup first if you may need this project data later.</p>
          {selectedProjects.length > 0 && (
            <div className="project-delete-confirm-list">
              <Text type="secondary">Projects to delete:</Text>
              <ul>
                {selectedProjects.slice(0, 5).map((p) => (
                  <li key={p.id}>{p.name}</li>
                ))}
                {selectedProjects.length > 5 && <li>...and {selectedProjects.length - 5} more</li>}
              </ul>
            </div>
          )}
        </div>
      ),
      onDelete: deleteSelectedProjects
    })
  }

  const handleModalOk = async (): Promise<void> => {
    setSavingProject(true)
    try {
      const values = await form.validateFields()
      const normalizedValues: Partial<Project> = {
        name: String(values.name || '').trim(),
        address: String(values.address || '').trim(),
        city: String(values.city || '').trim(),
        state: String(values.state || '').trim(),
        pincode: String(values.pincode || '').trim(),
        status: String(values.status || 'Active').trim(),
        letterhead_path: String(values.letterhead_path || '').trim(),
        template_type: String(values.template_type || 'standard').trim(),
        import_profile_key: String(values.import_profile_key || 'standard_normalized').trim()
      }

      const preparedSectorConfigs = sectorConfigs
        .map((config) => ({
          sector_code: String(config.sector_code || '').trim().toUpperCase(),
          account_name: String(config.account_name || '').trim() || undefined,
          bank_name: String(config.bank_name || '').trim() || undefined,
          account_no: String(config.account_no || '').trim() || undefined,
          ifsc_code: String(config.ifsc_code || '').trim().toUpperCase() || undefined,
          branch: String(config.branch || '').trim() || undefined,
          qr_code_path: String(config.qr_code_path || '').trim() || undefined,
          letterhead_path: String(config.letterhead_path || '').trim() || undefined
        }))
        .filter((config) =>
          [
            config.sector_code,
            config.account_name,
            config.account_no,
            config.qr_code_path,
            config.letterhead_path
          ].some(
            (value) => (value || '').length > 0
          )
        )

      const seenSectors = new Set<string>()
      for (const config of preparedSectorConfigs) {
        if (!config.sector_code) {
          message.error('Sector code is required for each sector payment row')
          return
        }
        if (seenSectors.has(config.sector_code)) {
          message.error(`Duplicate sector code: ${config.sector_code}`)
          return
        }
        seenSectors.add(config.sector_code)
      }

      let projectId: number
      if (editingProject?.id) {
        const updated = await apiBridge.projects.update(editingProject.id, normalizedValues)
        if (!updated) {
          throw new Error('Project details could not be saved')
        }
        projectId = editingProject.id
      } else {
        const created = await apiBridge.projects.create(normalizedValues as Project)
        projectId = created.id ?? 0
      }

      const configsSaved = await apiBridge.projects.saveSectorPaymentConfigs(
        projectId,
        preparedSectorConfigs
      )
      if (!configsSaved) {
        throw new Error('Sector payment details could not be saved')
      }

      setIsModalOpen(false)
      if (!editingProject?.id) {
        showCompletionWithNextStep(
          'projects',
          'Project added',
          router,
          `Project "${normalizedValues.name}" is ready`
        )
      } else {
        message.success('Project updated')
      }
      await fetchProjects()
    } catch (error) {
      console.error(error)
      message.error(error instanceof Error ? error.message : 'Could not save the project')
    } finally {
      setSavingProject(false)
    }
  }

  const columns = [
    {
      title: 'Code',
      dataIndex: 'project_code',
      key: 'project_code',
      width: 110,
      align: 'center' as const,
      render: (projectCode: string, record: Project) =>
        projectCode || `PRJ-${String(record.id || '').padStart(3, '0')}`
    },
    {
      title: 'Name',
      dataIndex: 'name',
      key: 'name'
    },
    {
      title: 'City',
      dataIndex: 'city',
      key: 'city',
      width: 140
    },
    {
      title: 'Workflow',
      key: 'workflow',
      width: 220,
      render: (_: unknown, record: Project) => (
        <Space orientation="vertical" size={4}>
          <Tag color="blue">
            {TEMPLATE_LABELS[record.template_type || 'standard'] || 'Standard Letter'}
          </Tag>
          <Tag>
            {IMPORT_PROFILE_LABELS[record.import_profile_key || 'standard_normalized'] ||
              'Standard Platform Sheet'}
          </Tag>
        </Space>
      )
    },
    {
      title: `Setup (FY ${workingFY})`,
      key: 'setup_status',
      width: 320,
      render: (_: unknown, record: Project) => {
        const summary = record.id ? projectSetupSummaries[record.id] : undefined
        if (!summary) {
          return <Text type="secondary">Checking setup...</Text>
        }

        return (
          <Space orientation="vertical" size={4}>
            <Tag color={summary.ready_for_letters ? 'success' : 'error'}>
              {summary.ready_for_letters ? 'Ready' : 'Needs Setup'}
            </Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              Units: {summary.unit_count} | Detected Sectors:{' '}
              {summary.sector_codes.length > 0 ? summary.sector_codes.join(', ') : 'None'}
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: summary.ready_for_letters ? '#389e0d' : '#cf1322'
              }}
            >
              FY {workingFY}:{' '}
              {summary.ready_for_letters ? 'Ready' : summary.blockers[0] || 'Needs setup'}
            </Text>
            {!summary.ready_for_letters && summary.warnings[0] && (
              <Text style={{ fontSize: 12, color: '#d48806' }}>{summary.warnings[0]}</Text>
            )}
          </Space>
        )
      }
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      render: (status: string) => (
        <Tag color={status === 'Active' ? 'success' : 'error'}>{status || 'Inactive'}</Tag>
      )
    },
    {
      title: 'Action',
      key: 'actions',
      align: 'center' as const,
      width: 200,
      render: (_: unknown, record: Project) => (
        <Space className="table-row-actions" size="small">
          <Tooltip title="Manage Rates">
            <Button
              type="primary"
              icon={<ToolOutlined />}
              onClick={() => handleRates(record)}
              size="small"
            >
              Rates
            </Button>
          </Tooltip>
          {canManageProjects && (
            <span>
              <ActionMenuButton
                label="More"
                ariaLabel={`More actions for project ${record.name}`}
                items={[
                  {
                    key: 'edit',
                    icon: <EditOutlined />,
                    label: 'Edit Project',
                    onClick: () => handleEdit(record)
                  },
                  {
                    key: 'delete',
                    icon: <DeleteOutlined />,
                    label: 'Delete Project',
                    danger: true,
                    onClick: () => handleDelete(record.id!)
                  }
                ]}
              />
            </span>
          )}
        </Space>
      )
    }
  ]

  return (
    <div className="page-screen">
      {modalContextHolder}
      <div className="project-page-header">
        <div className="project-page-header-copy">
          <Typography.Title level={2} style={{ margin: 0 }}>
            Projects
          </Typography.Title>
          <Text type="secondary" className="project-page-header-subtitle">
            Manage projects, workbook imports, and year-wise billing setup.
          </Text>
        </div>
        <Space wrap className="responsive-action-bar">
          {canManageProjects && (
            <Upload
              beforeUpload={(file) => {
                handleStandardWorkbookImport(file)
                return false
              }}
              showUploadList={false}
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            >
              <Button icon={<UploadOutlined />}>Import Workbook</Button>
            </Upload>
          )}
          {canManageProjects && (
            <Button type="primary" icon={<PlusOutlined />} onClick={handleAdd}>
              Add Project
            </Button>
          )}
        </Space>
      </div>

      <Card className="project-working-fy-card" style={{ marginBottom: 16 }}>
        <div className="project-working-fy-row">
          <div className="project-working-fy-copy">
            <Text strong>Working Financial Year</Text>
            <Text type="secondary" className="project-working-fy-note">
              Use this year for setup, rates, and billing checks.
            </Text>
          </div>
          <Dropdown
            trigger={['hover', 'click']}
            placement="bottomLeft"
            classNames={{ root: 'app-filter-dropdown-menu' }}
            disabled={loading}
            menu={{
              items: workingFYOptions.map((option) => ({
                key: String(option.value),
                label: option.label,
                onClick: () => setWorkingFY(String(option.value))
              }))
            }}
          >
            <Button className="app-filter-dropdown-button" style={{ minWidth: 220 }} disabled={loading}>
              {loading
                ? 'Loading financial year...'
                : workingFYOptions.find((option) => option.value === workingFY)?.label || workingFY}
            </Button>
          </Dropdown>
        </div>
      </Card>

      {selectedRowKeys.length > 0 && (
        <div className="page-selection-bar">
          <Text className="page-selection-label">
            {selectedRowKeys.length} project{selectedRowKeys.length !== 1 ? 's' : ''} selected
          </Text>
          <Space wrap>
            {canManageProjects && (
              <Button danger icon={<DeleteOutlined />} onClick={handleBulkDelete}>
                Delete Selected ({selectedRowKeys.length})
              </Button>
            )}
          </Space>
        </div>
      )}

      <Card style={{ marginBottom: 0 }} className="page-toolbar-card">
        <FilterPanel
          filters={projectFilterFields}
          values={projectFilterValues}
          onChange={handleProjectFilterChange}
          onClear={clearAllFilters}
          showActiveFilters={hasActiveFilters}
          loading={loading}
          variant="plain"
        />
      </Card>

      {/* Setup Checklist Banner - shown when any project has incomplete setup */}
      {(() => {
        const incompleteProjects = projects.filter((p) => {
          const summary = projectSetupSummaries[p.id!]
          return summary && !summary.ready_for_letters
        })
        if (incompleteProjects.length === 0) return null
        return (
          <Alert
            className="project-setup-alert"
            type="warning"
            showIcon
            icon={<ExclamationCircleOutlined style={{ fontSize: 24 }} />}
            title={
              <span className="project-setup-alert-title">
                {incompleteProjects.length === 1
                  ? `"${incompleteProjects[0].name}" is not ready for ${workingFY} billing`
                  : `${incompleteProjects.length} projects are not ready for ${workingFY} billing`}
              </span>
            }
            description={
              <div className="project-setup-alert-list">
                {incompleteProjects.map((p) => {
                  const summary = projectSetupSummaries[p.id!]
                  if (!summary) return null
                  const needsBank = summary.blockers.some((b) => {
                    const text = b.toLowerCase()
                    return text.includes('bank') || text.includes('sector code') || text.includes('sector grouping')
                  })
                  const needsRate = summary.blockers.some((b) => b.toLowerCase().includes('rate'))
                  const needsUnits = summary.blockers.some((b) => b.toLowerCase().includes('unit'))
                  const blockerText = `FY ${workingFY}: ${summary.blockers.join(' • ')}`
                  return (
                    <div
                      key={p.id}
                      className="project-setup-alert-item"
                    >
                      <span className="project-setup-alert-project">
                        {p.project_code || `PRJ-${p.id}`} - {p.name}
                      </span>
                      <span className="project-setup-alert-blockers">
                        {blockerText}
                      </span>
                      <div className="project-setup-alert-actions">
                        {(needsBank || needsRate) && (
                          <Button
                            size="middle"
                            icon={<BankOutlined />}
                            onClick={() => handleEdit(p)}
                            className="project-setup-alert-button"
                          >
                            {needsBank ? 'Configure Sector Banks' : 'Edit Project'}
                          </Button>
                        )}
                        {needsRate && (
                          <Button
                            size="middle"
                            icon={<ToolOutlined />}
                            onClick={() => handleRates(p)}
                            type="primary"
                            className="project-setup-alert-button"
                          >
                            {'Add Rates'}
                          </Button>
                        )}
                        {needsUnits && (
                          <Button
                            size="middle"
                            onClick={() => router.push('/units')}
                            className="project-setup-alert-button"
                          >
                            Add Units
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            }
          />
        )
      })()}

      <div className="table-scroll-hint">
        <span>Swipe horizontally to see more columns</span>
      </div>

      <div className="table-scroll-wrapper mobile-card-table">
        <Table
          rowSelection={{
            selectedRowKeys,
            onChange: setSelectedRowKeys
          }}
          dataSource={filteredProjects}
          columns={columns}
          rowKey="id"
          loading={loading}
          pagination={{ 
            pageSize: pageSize,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            onShowSizeChange: (_, size) => setPageSize(size)
          }}
          virtual={filteredProjects.length > 100}
          scroll={{ x: 'max-content', y: filteredProjects.length > 100 ? 620 : undefined }}
          locale={{
            emptyText: (
              <div style={{ padding: '28px 0' }}>
                <p style={{ marginBottom: 4 }}>No projects yet</p>
                <Text type="secondary">
                  {canManageProjects
                    ? 'Use "Add Project" above to create the first project, or import a workbook.'
                    : 'Projects appear here once created by a user with edit access.'}
                </Text>
              </div>
            )
          }}
        />
      </div>

      {/* Project Add/Edit Modal */}
      <Modal
        title={editingProject ? 'Edit project' : 'Add project'}
        open={isModalOpen}
        // antd FAQ: pre-render modal children so `form` stays connected
        // from page mount (silences the "useForm not connected" warning).
        forceRender
        onOk={handleModalOk}
        // PRA-W10 (readiness audit): OK shows the in-flight state for the
        // project + sector-config save chain so a double-click cannot
        // double-create the project.
        confirmLoading={savingProject}
        onCancel={() => setIsModalOpen(false)}
        okText="Save"
        cancelText="Cancel"
        width={720}
        style={{ 
          maxWidth: '95vw',
          margin: '0 auto'
        }}
        centered
        className="project-modal-responsive"
        styles={{ body: { padding: '12px 16px', maxHeight: '70vh', overflowY: 'auto' } }}
      >
        <Form 
          form={form} 
          layout="vertical" 
          initialValues={DEFAULT_PROJECT_FORM_VALUES}
          validateTrigger={['onBlur', 'onChange']}
        >
          {editingProjectSummary && (
            <Alert
              type={
                editingProjectSummary.ready_for_letters
                  ? editingProjectSummary.warnings.length > 0
                    ? 'warning'
                    : 'success'
                  : 'error'
              }
              showIcon
              icon={
                editingProjectSummary.ready_for_letters ? (
                  <CheckCircleOutlined />
                ) : (
                  <WarningOutlined />
                )
              }
              title={
                editingProjectSummary.ready_for_letters
                  ? editingProjectSummary.warnings.length > 0
                    ? `Project setup for ${workingFY} is usable but still has warnings.`
                    : `Project setup for ${workingFY} is ready for maintenance letters.`
                  : `Project setup for ${workingFY} is incomplete.`
              }
              description={
                <div>
                  <div style={{ marginBottom: 8 }}>
                    Working FY: {workingFY}
                    {' | '}
                    Detected sectors:{' '}
                    {editingProjectSummary.sector_codes.length > 0
                      ? editingProjectSummary.sector_codes.join(', ')
                      : 'None'}
                    {' | '}Unit types:{' '}
                    {editingProjectSummary.unit_types.length > 0
                      ? editingProjectSummary.unit_types.join(', ')
                      : 'None'}
                  </div>
                  {editingProjectSummary.blockers.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <Text type="danger" strong style={{ display: 'block', marginBottom: 4 }}>
                        Blockers (Must Fix):
                      </Text>
                      <ul style={{ margin: 0, paddingLeft: 20, color: '#cf1322' }}>
                        {editingProjectSummary.blockers.map((blocker) => (
                          <li key={blocker}>{blocker}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {editingProjectSummary.warnings.length > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <Text type="warning" strong style={{ display: 'block', marginBottom: 4 }}>
                        Warnings:
                      </Text>
                      <ul style={{ margin: 0, paddingLeft: 20, color: '#d48806' }}>
                        {editingProjectSummary.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              }
              style={{ marginBottom: 16 }}
            />
          )}
          <Tabs
            defaultActiveKey="basic"
            items={[
              {
                key: 'basic',
                label: 'Basic Information',
                children: (
                  <Row gutter={[16, 8]} style={{ marginTop: 16 }}>
                    <Col span={24}>
                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 8 }}
                        title="Setup order"
                        description={`Save the project, add units, fill bank details, set rates for ${workingFY}, then generate letters.`}
                      />
                    </Col>
                    <Col xs={24} md={12}>
                      <Form.Item label="Project Code">
                        <Input
                          value={editingProject?.project_code || 'Auto-generated on save'}
                          disabled
                        />
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item
                        name="name"
                        label="Project Name"
                        rules={[{ required: true, message: 'Please enter project name' }]}
                      >
                        <Input style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>

                    <Col span={24}>
                      <Form.Item name="address" label="Address">
                        <Input.TextArea rows={2} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item name="city" label="City">
                        <Input style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item name="state" label="State">
                        <Input style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item name="pincode" label="Pincode">
                        <Input style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item name="status" label="Status">
                        <Select placeholder="Select status" style={{ width: '100%' }}>
                          <Option value="Active">Active</Option>
                          <Option value="Inactive">Inactive</Option>
                        </Select>
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item
                        name="template_type"
                        label="Letter Template"
                        extra="Keep Standard Letter unless you need another format."
                      >
                        <Select
                          options={TEMPLATE_OPTIONS.map((option) => ({
                            value: option.value,
                            label: option.label
                          }))}
                          style={{ width: '100%' }}
                        />
                      </Form.Item>
                    </Col>

                    <Col span={24}>
                      <Form.Item
                        name="import_profile_key"
                        label="Excel Import Profile (Optional)"
                        extra="Only for Excel import. Leave this as Standard Platform Sheet for manual setup."
                      >
                        <Select
                          options={IMPORT_PROFILE_OPTIONS.map((option) => ({
                            value: option.value,
                            label:
                              option.value === 'standard_normalized'
                                ? `${option.label} (Recommended)`
                                : option.label
                          }))}
                          style={{ width: '100%' }}
                        />
                      </Form.Item>
                    </Col>
                  </Row>
                )
              },
              {
                key: 'maintenance-rate',
                label: 'Maintenance Rate',
                icon: <ToolOutlined />,
                children: (
                  <div style={{ marginTop: 16 }}>
                    <Title level={5} style={{ marginBottom: 16 }}>
                      Penalty Settings
                    </Title>
                    <Paragraph type="secondary" style={{ marginBottom: 12 }}>
                      Choose the penalty label used in billing for this project.
                    </Paragraph>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 16 }}
                      title="Billing label"
                      description="Choose the name shown for this charge in billing output."
                    />
                    <Form.Item
                      label="Penalty"
                      required
                      style={{ maxWidth: 420, marginBottom: 12 }}
                    >
                      <Select
                        value={projectChargesConfig.penalty_label}
                        onChange={(value: ProjectChargesConfig['penalty_label']) =>
                          setProjectChargesConfig((prev) => ({
                            ...prev,
                            penalty_label: value
                          }))
                        }
                        options={[
                          { value: 'Penalty', label: 'Penalty' },
                          {
                            value: 'Late Payment Charges',
                            label: 'Late Payment Charges'
                          }
                        ]}
                      />
                    </Form.Item>
                    <Text type="secondary">
                      This label is used in billing output for this project.
                    </Text>
                  </div>
                )
              },
              {
                key: 'bank',
                label: 'Bank Details',
                icon: <BankOutlined />,
                children: (
                  <div style={{ marginTop: 16 }}>
                    <div>
                      <Title level={5} style={{ marginBottom: 16 }}>
                        Sector Bank Details & Letterhead
                      </Title>
                      <Paragraph type="secondary" style={{ marginBottom: 12 }}>
                        Add one row per sector for bank details and optional letterhead.
                      </Paragraph>

                      <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 16 }}
                        title="Flow"
                        description="Add units first, then fill sector bank details."
                      />

                      {editingProjectSummary && editingProjectSummary.sector_codes.length > 0 && (
                        <Alert
                          type="info"
                          showIcon
                          title={`Detected sectors: ${editingProjectSummary.sector_codes.join(', ')}`}
                          description={
                            <div>
                              <div>
                                These sectors were found in the units. Create rows below and fill the details.
                              </div>
                              <Button 
                                size="small" 
                                type="link" 
                                onClick={() =>
                                  setSectorConfigs(
                                    getDetectedSectorConfigs(
                                      editingProjectSummary.sector_codes,
                                      getProjectDefaultSectorConfig(editingProject)
                                    )
                                  )
                                }
                                style={{ padding: 0, height: 'auto' }}
                              >
                                Use detected sectors
                              </Button>
                            </div>
                          }
                          style={{ marginBottom: 16 }}
                        />
                      )}

                      {(!editingProjectSummary ||
                        editingProjectSummary.sector_codes.length === 0) && (
                        <Alert
                          type="warning"
                          showIcon
                          style={{ marginBottom: 16 }}
                          title="Manual sector setup"
                          description="Add units with sector codes first, or add the sectors here manually."
                        />
                      )}

                      <Space orientation="vertical" style={{ width: '100%' }} size="middle">
                        {sectorConfigs.map((config, index) => (
                          <Card
                            key={`sector-config-${index}`}
                            className="project-sector-config-card"
                            size="small"
                            title={`Sector ${String(config.sector_code || index + 1)} Payment Config`}
                            extra={
                              <Button
                                size="small"
                                danger
                                onClick={() => handleRemoveSectorConfigRow(index)}
                                disabled={sectorConfigs.length <= 1}
                              >
                                Remove
                              </Button>
                            }
                          >
                            <div className="project-sector-config-grid">
                              <div className="project-sector-config-field project-sector-config-field-compact">
                                <label className="project-sector-config-label">Sector</label>
                                <Input
                                  value={String(config.sector_code || '')}
                                  onChange={(e) =>
                                    handleSectorConfigChange(index, 'sector_code', e.target.value)
                                  }
                                  placeholder="A / B / C"
                                />
                              </div>

                              <div className="project-sector-config-field">
                                <label className="project-sector-config-label">Account Name</label>
                                <Input
                                  value={String(config.account_name || '')}
                                  onChange={(e) =>
                                    handleSectorConfigChange(index, 'account_name', e.target.value)
                                  }
                                  placeholder="Account Name"
                                />
                              </div>

                              <div className="project-sector-config-field">
                                <label className="project-sector-config-label">Bank Name</label>
                                <Input
                                  value={String(config.bank_name || '')}
                                  onChange={(e) =>
                                    handleSectorConfigChange(index, 'bank_name', e.target.value)
                                  }
                                  placeholder="Bank Name"
                                />
                              </div>

                              <div className="project-sector-config-field">
                                <label className="project-sector-config-label">Account Number</label>
                                <Input
                                  value={String(config.account_no || '')}
                                  onChange={(e) =>
                                    handleSectorConfigChange(index, 'account_no', e.target.value)
                                  }
                                  placeholder="Account Number"
                                />
                              </div>

                              <div className="project-sector-config-field">
                                <label className="project-sector-config-label">IFSC Code</label>
                                <Input
                                  value={String(config.ifsc_code || '')}
                                  onChange={(e) =>
                                    handleSectorConfigChange(index, 'ifsc_code', e.target.value.toUpperCase())
                                  }
                                  placeholder="IFSC Code"
                                />
                              </div>

                              <div className="project-sector-config-field">
                                <label className="project-sector-config-label">Branch</label>
                                <Input
                                  value={String(config.branch || '')}
                                  onChange={(e) =>
                                    handleSectorConfigChange(index, 'branch', e.target.value)
                                  }
                                  placeholder="Branch"
                                />
                              </div>

                              <div className="project-sector-config-field project-sector-config-field-wide">
                                <label className="project-sector-config-label">Sector QR Image</label>
                                <div className="project-sector-config-qr-row">
                                  <Input
                                    value={String(config.qr_code_path || '')}
                                    onChange={(e) =>
                                      handleSectorConfigChange(index, 'qr_code_path', e.target.value)
                                    }
                                    placeholder="Sector QR image path (.png/.jpg/.jpeg)"
                                  />
                                  <Button
                                    icon={<FolderOpenOutlined />}
                                    onClick={() => pickSectorQrFile(index)}
                                  >
                                    Browse
                                  </Button>
                                </div>
                              </div>

                              <div className="project-sector-config-field project-sector-config-field-wide">
                                <label className="project-sector-config-label">Sector Letterhead</label>
                                <div className="project-sector-config-qr-row">
                                  <Input
                                    value={String(config.letterhead_path || '')}
                                    onChange={(e) =>
                                      handleSectorConfigChange(index, 'letterhead_path', e.target.value)
                                    }
                                    placeholder="Sector letterhead image path (.png/.jpg/.jpeg)"
                                  />
                                  <Button
                                    icon={<FolderOpenOutlined />}
                                    onClick={() => pickSectorLetterheadFile(index)}
                                  >
                                    Browse
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </Card>
                        ))}
                        <Button
                          type="dashed"
                          onClick={handleAddSectorConfigRow}
                          style={{ width: '100%' }}
                          icon={<PlusOutlined />}
                        >
                          Add Sector Bank Config
                        </Button>
                        <Space>
                          {editingProjectSummary && editingProjectSummary.sector_codes.length > 0 ? (
                            <Button
                              size="small"
                              onClick={() =>
                                setSectorConfigs(
                                  getDetectedSectorConfigs(
                                    editingProjectSummary.sector_codes,
                                    getProjectDefaultSectorConfig(editingProject)
                                  )
                                )
                              }
                            >
                              Use Detected Sectors ({editingProjectSummary.sector_codes.join(', ')})
                            </Button>
                          ) : (
                            <Button size="small" onClick={() => setSectorConfigs(getABCSectorConfigs())}>
                              Start Manual Sectors (A, B, C)
                            </Button>
                          )}
                          <Button size="small" onClick={() => setSectorConfigs(getEmptySectorConfigs())}>
                            Clear All
                          </Button>
                        </Space>
                      </Space>
                    </div>
                  </div>
                )
              }
            ].filter((item) => item.key !== 'maintenance-rate')}
          />
        </Form>
      </Modal>

      {/* Standard Workbook Import Modal */}
      <Modal
        title="Import projects from standard workbook"
        open={showStandardImportModal}
        onOk={executeStandardWorkbookImport}
        onCancel={() => {
          setShowStandardImportModal(false)
          setStandardWorkbookPreview(null)
        }}
        okText="Import Workbook"
        cancelText="Cancel"
        okButtonProps={{
          disabled:
            !standardWorkbookPreview ||
            standardWorkbookPreview.projects.length === 0 ||
            standardWorkbookPreview.workbook_blockers.length > 0
        }}
        confirmLoading={isWorkbookImporting}
        width={860}
        className="mobile-fullscreen-modal"
      >
        {standardWorkbookPreview && (
          <Space orientation="vertical" style={{ width: '100%' }} size="middle">
            <Alert
              type={
                standardWorkbookPreview.workbook_blockers.length > 0
                  ? 'error'
                  : standardWorkbookPreview.workbook_warnings.length > 0
                    ? 'warning'
                    : 'success'
              }
              showIcon
              title={
                standardWorkbookPreview.workbook_blockers.length > 0
                  ? 'Workbook has blockers.'
                  : standardWorkbookPreview.workbook_warnings.length > 0
                    ? 'Workbook is ready with warnings.'
                    : 'Workbook is ready.'
              }
              description={
                <div>
                  <div style={{ marginBottom: 8 }}>
                    Projects: {standardWorkbookPreview.projects.length}
                    {' | '}Workbook warnings: {standardWorkbookPreview.workbook_warnings.length}
                    {' | '}Workbook blockers: {standardWorkbookPreview.workbook_blockers.length}
                  </div>
                  {standardWorkbookPreview.workbook_blockers.slice(0, 6).map((blocker) => (
                    <div key={blocker} style={{ color: '#cf1322' }}>
                      {blocker}
                    </div>
                  ))}
                  {standardWorkbookPreview.workbook_warnings.slice(0, 4).map((warning) => (
                    <div key={warning} style={{ color: '#d48806' }}>
                      {warning}
                    </div>
                  ))}
                </div>
              }
            />

            {/* QAB-7: antd `List` is deprecated — plain rows replicate the
                small-list look (12px rows, split borders) without the warning. */}
            <div>
              {standardWorkbookPreview.projects.map((projectPreview, idx) => {
                const importAction = existingProjectNameSet.has(
                  projectPreview.project.name.trim().toLowerCase()
                )
                  ? 'Update Existing'
                  : 'Create New'

                return (
                  <div
                    key={idx}
                    style={{
                      padding: '12px 0',
                      borderBottom:
                        idx < standardWorkbookPreview.projects.length - 1
                          ? '1px solid #f0f0f0'
                          : 'none',
                    }}
                  >
                    <Card
                      size="small"
                      title={projectPreview.project.name}
                      style={{ width: '100%' }}
                      extra={
                        <Space>
                          <Tag color={importAction === 'Create New' ? 'green' : 'blue'}>
                            {importAction}
                          </Tag>
                          <Tag>
                            {TEMPLATE_LABELS[projectPreview.project.template_type || 'standard'] ||
                              'Standard Letter'}
                          </Tag>
                          <Tag>
                            {IMPORT_PROFILE_LABELS[
                              projectPreview.project.import_profile_key || 'standard_normalized'
                            ] || 'Standard Platform Sheet'}
                          </Tag>
                        </Space>
                      }
                    >
                      <div style={{ display: 'grid', gap: 6 }}>
                        <Text type="secondary">
                          Units: {projectPreview.unit_count} | Ledger rows:{' '}
                          {projectPreview.ledger_row_count} | Letters:{' '}
                          {projectPreview.letter_count}
                          {(projectPreview.rate_count || 0) > 0
                            ? ` | Rates: ${projectPreview.rate_count}`
                            : ''}
                          {(projectPreview.payment_count || 0) > 0
                            ? ` | Payments: ${projectPreview.payment_count}`
                            : ''}
                        </Text>
                        <Text type="secondary">
                          Sectors:{' '}
                          {projectPreview.sector_codes.length > 0
                            ? projectPreview.sector_codes.join(', ')
                            : 'None'}
                          {' | '}Unit types:{' '}
                          {projectPreview.unit_types.length > 0
                            ? projectPreview.unit_types.join(', ')
                            : 'None'}
                        </Text>
                        {projectPreview.blockers.map((blocker) => (
                          <Text key={blocker} type="danger" style={{ fontSize: 12 }}>
                            {blocker}
                          </Text>
                        ))}
                        {projectPreview.warnings.slice(0, 4).map((warning) => (
                          <Text key={warning} style={{ fontSize: 12, color: '#d48806' }}>
                            {warning}
                          </Text>
                        ))}
                      </div>
                    </Card>
                  </div>
                )
              })}
            </div>
          </Space>
        )}
      </Modal>

      {/* Import Summary Modal */}
      <Modal
        title="Import summary"
        open={showImportSummary}
        onCancel={() => setShowImportSummary(false)}
        footer={[
          <Button key="close" onClick={() => setShowImportSummary(false)}>
            Close
          </Button>
        ]}
        width={600}
        className="mobile-fullscreen-modal"
      >
        <div style={{ maxHeight: '400px', overflow: 'auto' }}>
          {/* QAB-7: antd `List` is deprecated — plain rows replicate the
              title/description list without the warning. */}
          {importResults.map((result, index) => (
            <div
              key={index}
              style={{
                padding: '12px 0',
                borderBottom: index < importResults.length - 1 ? '1px solid #f0f0f0' : 'none',
              }}
            >
              <div style={{ fontWeight: 600 }}>
                {`${index + 1}. ${result.project_code || 'PRJ'} - ${result.project_name}`}
              </div>
              <div>
                <div>
                  Action:{' '}
                  {result.created ? 'Created new project' : 'Updated existing project'}
                </div>
                <div>Units imported: {result.imported_units}</div>
                <div>Maintenance records: {result.imported_letters}</div>
                {(result.imported_rates || 0) > 0 && (
                  <div>Rates imported: {result.imported_rates}</div>
                )}
                {(result.imported_payments || 0) > 0 && (
                  <div>Payments imported: {result.imported_payments}</div>
                )}
                <div>
                  Sector payment config:{' '}
                  {result.sector_configs_merged ? 'Merged from workbook' : 'No change'}
                </div>
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {/* Maintenance Rates Modal */}
      {selectedProject && (
        <MaintenanceRateModal
          visible={isRateModalOpen}
          projectId={selectedProject.id!}
          projectName={selectedProject.name}
          workingFinancialYear={workingFY}
          onCancel={() => setIsRateModalOpen(false)}
        />
      )}
    </div>
  )
}

export default function ProjectsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, textAlign: 'center' }}>Loading...</div>}>
      <ProjectsPageContent />
    </Suspense>
  )
}
