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
  List,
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
import { readExcelWorkbook } from '@/utils/excelReader'
import { showCompletionWithNextStep } from '@/utils/workflowGuidance'
import MaintenanceRateModal from '@/components/MaintenanceRateModal'
import ActionMenuButton from '@/components/shared/ActionMenuButton'
import FilterPanel, {
  createSearchFilter,
  createSelectFilter
} from '@/components/shared/FilterPanel'
import { parseStandardWorkbook, StandardWorkbookParseResult } from '@/utils/standardWorkbook'
import { getCurrentFinancialYear, getUpcomingFinancialYear } from '@/utils/financialYear'
import { useWorkingFinancialYear } from '@/contexts/WorkingFinancialYearContext'

// ---------------------------------------------------------------------------
// Types (mirrors @preload/types for the web app)
// ---------------------------------------------------------------------------

export interface Project {
  id?: number
  project_code?: string
  name: string
  address?: string
  city?: string
  state?: string
  pincode?: string
  status?: string
  letterhead_path?: string
  account_name?: string
  bank_name?: string
  account_no?: string
  ifsc_code?: string
  branch?: string
  branch_address?: string
  qr_code_path?: string
  template_type?: string
  import_profile_key?: string
  payment_modes?: string
  contact_email?: string
  contact_phone?: string
  unit_count?: number
  created_at?: string
}

export interface ProjectChargesConfig {
  project_id: number
  id?: number
  na_tax_rate_per_sqft: number
  solar_contribution: number
  cable_charges: number
  penalty_percentage: number
  penalty_label: 'Penalty' | 'Late Payment Charges'
  early_payment_discount_percentage: number
  created_at?: string
  updated_at?: string
}

export interface ProjectSectorPaymentConfig {
  id?: number
  project_id: number
  sector_code: string
  account_name?: string
  bank_name?: string
  account_no?: string
  ifsc_code?: string
  branch?: string
  qr_code_path?: string
  letterhead_path?: string
  created_at?: string
  updated_at?: string
}

export interface ProjectSetupSummary {
  project_id: number
  project_name: string
  template_type?: string
  import_profile_key?: string
  unit_count: number
  sector_codes: string[]
  configured_sector_codes: string[]
  sectors_missing_core_payment_config: string[]
  sectors_without_qr_coverage: string[]
  unit_types: string[]
  rate_years: string[]
  has_default_payment_details: boolean
  has_default_qr: boolean
  has_rate_for_financial_year: boolean
  missing_rate_unit_types: string[]
  blockers: string[]
  warnings: string[]
  ready_for_letters: boolean
}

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

const normalizeAssetImageExtension = (selectedPath: string): string => {
  const rawExtension = selectedPath.split('.').pop()?.trim().toLowerCase() || 'png'
  if (rawExtension === 'jpeg') return 'jpg'
  return ['png', 'jpg'].includes(rawExtension) ? rawExtension : 'png'
}

const buildVersionedAssetPath = (
  directory: string,
  fileStem: string,
  extension: string
): string => {
  const safeStem =
    fileStem
      .trim()
      .replace(/[^a-z0-9-_]+/gi, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'asset'

  return `${directory}/${safeStem}-${Date.now()}.${extension}`
}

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
  const [modal, modalContextHolder] = Modal.useModal()
  const currentFY = getCurrentFinancialYear()
  const upcomingFY = getUpcomingFinancialYear(currentFY)
  const { workingFY, setWorkingFY } = useWorkingFinancialYear()
  const [projects, setProjects] = useState<Project[]>([])
  const [projectSetupSummaries, setProjectSetupSummaries] = useState<
    Record<number, ProjectSetupSummary>
  >({})
  const [loading, setLoading] = useState(false)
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

  const pickSectorQrFile = async (index: number): Promise<void> => {
    try {
      const selectedPath = await apiBridge.dialog.selectLocalFile({
        title: 'Select Sector QR / Barcode Image',
        filters: [
          {
            name: 'Image Files',
            extensions: ['png', 'jpg', 'jpeg']
          }
        ]
      })

      if (selectedPath) {
        // Copy file to app's user data directory
        const fileName = selectedPath.split(/[\\/]/).pop() || 'file.png'
        const targetDir = 'assets' // Relative to user data directory
        const targetPath = `${targetDir}/${fileName}`
        
        // Use the backend to copy the file to app directory
        const copyResult = await apiBridge.files.copyAssetFile(selectedPath, targetPath)
        
        if (copyResult.success) {
          handleSectorConfigChange(index, 'qr_code_path', targetPath)
          message.success('QR code added')
        } else {
          message.error(`Could not add the QR code: ${copyResult.error}`)
        }
      }
    } catch (error) {
      console.error('Failed to pick sector QR file:', error)
      message.error('Could not open the file picker')
    }
  }

  const pickSectorLetterheadFile = async (index: number): Promise<void> => {
    try {
      const selectedPath = await apiBridge.dialog.selectLocalFile({
        title: 'Select Sector Letterhead Image',
        filters: [
          {
            name: 'Image Files',
            extensions: ['png', 'jpg', 'jpeg']
          }
        ]
      })

      if (selectedPath) {
        const extension = normalizeAssetImageExtension(selectedPath)
        const sectorCode = String(sectorConfigs[index]?.sector_code || index + 1)
          .trim()
          .toUpperCase() || String(index + 1)
        const targetPath = buildVersionedAssetPath(
          'assets/sector-letterheads',
          `project-${editingProject?.id || 'draft'}-sector-${sectorCode}`,
          extension
        )
        const copyResult = await apiBridge.files.copyAssetFile(selectedPath, targetPath)

        if (copyResult.success) {
          const hadPreviousLetterhead = Boolean(
            String(sectorConfigs[index]?.letterhead_path || '').trim()
          )
          handleSectorConfigChange(index, 'letterhead_path', targetPath)
          message.success(
            hadPreviousLetterhead
              ? 'Sector letterhead updated. Save the project to apply it.'
              : 'Sector letterhead added. Save the project to apply it.'
          )
        } else {
          message.error(`Could not add the letterhead: ${copyResult.error}`)
        }
      }
    } catch (error) {
      console.error('Failed to pick sector letterhead file:', error)
      message.error('Could not open the file picker')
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
      const workbook = await readExcelWorkbook(file)
      const parsedWorkbook = parseStandardWorkbook(workbook)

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
        const result = await apiBridge.projects.importStandardWorkbookProject({
          project: projectPreview.project,
          sector_configs: projectPreview.sector_configs,
          rates: projectPreview.rates,
          payments: projectPreview.payments,
          rows: projectPreview.rows
        })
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

    try {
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
        message.info('Backup export canceled')
        return false
      }

      message.loading({ content: 'Exporting backup...', key: backupMessageKey })
      const result = await apiBridge.backup.exportBackup(savePath) as { success: boolean; backupPath?: string; error?: string }
      if (!result.success || !result.backupPath) {
        message.error({
          content: `Could not export the backup: ${result.error || 'Unknown error'}`,
          key: backupMessageKey
        })
        return false
      }

      message.success({ content: 'Backup exported', key: backupMessageKey })
      return true
    } catch (error) {
      message.error({
        content: `Could not export the backup: ${error instanceof Error ? error.message : 'Unknown error'}`,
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
      if (exported) {
        openDeletePrompt({
          ...options,
          backupDone: true
        })
      }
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
          <Button type="primary" icon={<PlusOutlined />} onClick={handleAdd}>
            Add Project
          </Button>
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
            <Button danger icon={<DeleteOutlined />} onClick={handleBulkDelete}>
              Delete Selected ({selectedRowKeys.length})
            </Button>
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
        />
      </div>

      {/* Project Add/Edit Modal */}
      <Modal
        title={editingProject ? 'Edit project' : 'Add project'}
        open={isModalOpen}
        onOk={handleModalOk}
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

            <List
              dataSource={standardWorkbookPreview.projects}
              renderItem={(projectPreview) => {
                const importAction = existingProjectNameSet.has(
                  projectPreview.project.name.trim().toLowerCase()
                )
                  ? 'Update Existing'
                  : 'Create New'

                return (
                  <List.Item>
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
                  </List.Item>
                )
              }}
            />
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
          <List
            dataSource={importResults}
            renderItem={(result, index) => (
              <List.Item>
                <List.Item.Meta
                  title={`${index + 1}. ${result.project_code || 'PRJ'} - ${result.project_name}`}
                  description={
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
                  }
                />
              </List.Item>
            )}
          />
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
