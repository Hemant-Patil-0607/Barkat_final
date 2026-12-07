"use client"

import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense } from 'react'
import { apiBridge } from '@/services/apiBridge'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  Table,
  Button,
  Space,
  Modal,
  Collapse,
  Form,
  Select,
  DatePicker,
  Typography,
  Tag,
  Input,
  Card,
  Divider,
  InputNumber,
  Alert,
  Progress,
  Spin,
  Row,
  Col
} from 'antd'
import {
  getPreviousFinancialYear,
  getUpcomingFinancialYear,
  isValidFinancialYear
} from '@/utils/financialYear'
import {
  FilePdfOutlined,
  WalletOutlined,
  PlusOutlined,
  FolderOpenOutlined,
  DownloadOutlined,
  DeleteOutlined,
  EditOutlined,
  InfoCircleOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  SearchOutlined
  ,MessageOutlined
} from '@ant-design/icons'
import dayjs, { Dayjs } from 'dayjs'

import {
  MaintenanceLetter,
  LetterRecalculationContext,
  LetterCalculation,
  Project,
  LetterAddOn,
  Unit,
  Payment,
  ProjectSetupSummary,
  MaintenanceRate,
  WorkerTaskResult,
  WorkerProgressEvent
} from '@/types'
import { showCompletionWithNextStep } from '@/utils/workflowGuidance'
import { UNIT_TYPE_FILTER_OPTIONS } from '@/constants/unitTypes'
import FilterPanel, {
  createSearchFilter,
  createSelectFilter
} from '@/components/shared/FilterPanel'
import { useWorkingFinancialYear } from '@/contexts/WorkingFinancialYearContext'
import { useWorkingProject } from '@/contexts/WorkingProjectContext'
import { useAuth } from '@/contexts/AuthContext'
import ActionMenuButton from '@/components/shared/ActionMenuButton'
import { appMessage as message } from '@/utils/appMessage'
import { appNotification as notification } from '@/utils/appNotification'
import WhatsAppDeliveryStatus from '@/components/WhatsAppDeliveryStatus'
import type { WhatsAppDeliveryLog } from '@/utils/whatsappDelivery'

const { Title, Text } = Typography
const { Option } = Select

interface PdfProgress {
  current: number
  total: number
  currentLetter?: { id: number; unit_number: string; owner_name: string }
  completed: Array<{
    id: number
    path: string
    success: boolean
    unit_number: string
    owner_name: string
  }>
}

interface BatchLetterConfigSnapshot {
  project_id: number
  financial_year: string
  letter_date: Dayjs
  due_date: Dayjs
  add_ons?: Array<{
    id?: number
    addon_name: string
    addon_amount: number
    remarks?: string
  }>
}

type LetterheadSource = 'sector' | 'project'
type BillingModalMode = 'create' | 'edit' | 'nextFy'

const BillingPageContent: React.FC = () => {
  const { workingFY } = useWorkingFinancialYear()
  const { workingProjectId } = useWorkingProject()
  // PRA-UI (polish audit): letter mutations need `letters:write` on the
  // backend (deletes need `letters:delete`); read-only roles must not see
  // actions like Generate / Edit / Recalculate / Delete that can only 403.
  const { hasPermission } = useAuth()
  const canWriteLetters = hasPermission('letters:write')
  const canDeleteLetters = hasPermission('letters:delete')
  const lettersApi = apiBridge.letters as {
    getRecalculationContext: (id: number) => Promise<LetterRecalculationContext>
    recalculateFromCurrentRate: (id: number) => Promise<MaintenanceLetter>
  }
  const [letters, setLetters] = useState<MaintenanceLetter[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsAppDeliveryLog[]>([])
  const [payments, setPayments] = useState<Payment[]>([])
  const [loading, setLoading] = useState(false)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [billingModalMode, setBillingModalMode] = useState<BillingModalMode>('create')
  const [selectedStatus, setSelectedStatus] = useState<string | null>(null)

  const defaultFY = workingFY
  const upcomingFY = getUpcomingFinancialYear(defaultFY)
  const [selectedYear, setSelectedYear] = useState<string | null>(defaultFY)

  const [selectedUnitType, setSelectedUnitType] = useState<string | null>('All')

  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([])
  const [searchText, setSearchText] = useState('')
  const [addOnsModalVisible, setAddOnsModalVisible] = useState(false)
  const [currentLetterAddOns, setCurrentLetterAddOns] = useState<LetterAddOn[]>([])
  const [currentLetterCalculation, setCurrentLetterCalculation] = useState<LetterCalculation | null>(null)
  const [addOnsModalLoading, setAddOnsModalLoading] = useState(false)
  const [currentLetter, setCurrentLetter] = useState<MaintenanceLetter | null>(null)
  const [form] = Form.useForm()
  // antd v6: static Modal functions cannot consume the dynamic theme — hook-based modal matches projects/page.tsx.
  const [modal, modalContextHolder] = Modal.useModal()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [passedUnitIds, setPassedUnitIds] = useState<number[]>([])

  const [pageSize, setPageSize] = useState(10)

  const [generatingPdf, setGeneratingPdf] = useState(false)
  const [pdfProgress, setPdfProgress] = useState<PdfProgress | null>(null)
  const [batchPdfTaskId, setBatchPdfTaskId] = useState<string | null>(null)
  const [selectedUnitIds, setSelectedUnitIds] = useState<number[]>([])
  const [batchModalStep, setBatchModalStep] = useState<'config' | 'units'>('config')
  const [projectUnits, setProjectUnits] = useState<Unit[]>([])
  const [unitsLoading, setUnitsLoading] = useState(false)
  const [unitSearchText, setUnitSearchText] = useState('')
  const [unitSelectionStatusFilter, setUnitSelectionStatusFilter] = useState<'all' | 'ready' | 'billed'>('all')
  const [unitSelectionPage, setUnitSelectionPage] = useState(1)
  const [unitSelectionPageSize, setUnitSelectionPageSize] = useState(8)
  const [batchProjectId, setBatchProjectId] = useState<number | null>(null)
  const [batchFinancialYear, setBatchFinancialYear] = useState<string | null>(defaultFY)
  const previousDefaultFYRef = useRef(defaultFY)
  const lastUnitFilterContextRef = useRef<string | null>(null)
  const [batchConfigSnapshot, setBatchConfigSnapshot] = useState<BatchLetterConfigSnapshot | null>(null)
  const [projectSetupSummary, setProjectSetupSummary] = useState<ProjectSetupSummary | null>(null)
  const [setupSummaryLoading, setSetupSummaryLoading] = useState(false)
  const [rateDueDateHint, setRateDueDateHint] = useState<string | null>(null)
  const [lastAutoSyncedDueDate, setLastAutoSyncedDueDate] = useState<string | null>(null)

  const [copyingAddOns, setCopyingAddOns] = useState(false)
  const isCreateFlow = billingModalMode === 'create'
  const isEditFlow = billingModalMode === 'edit'
  const isNextFyFlow = billingModalMode === 'nextFy'
  const receivedPaymentsByLetterId = useMemo(() => {
    const totals = new Map<number, number>()

    payments.forEach((payment) => {
      if (!payment.letter_id || payment.payment_status === 'Pending') {
        return
      }

      const currentTotal = totals.get(payment.letter_id) || 0
      totals.set(payment.letter_id, currentTotal + (payment.payment_amount || 0))
    })

    return totals
  }, [payments])
  const getLetterBalanceDue = useCallback(
    (letter: MaintenanceLetter): number => {
      const receivedAmount = letter.id ? receivedPaymentsByLetterId.get(letter.id) || 0 : 0
      return Math.max(0, (letter.final_amount || 0) - receivedAmount)
    },
    [receivedPaymentsByLetterId]
  )
  const formatRateValue = useCallback((value: number | null | undefined): string => {
    if (value === null || value === undefined || !Number.isFinite(value)) {
      return '-'
    }

    return Number(value).toLocaleString('en-IN', {
      minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
      maximumFractionDigits: 2
    })
  }, [])
  const formatCurrency = useCallback((value: number | null | undefined): string => {
    return `Rs. ${Math.round(Number(value || 0)).toLocaleString('en-IN')}`
  }, [])
  const getProjectDisplayName = useCallback(
    (projectId?: number, fallbackName?: string): string => {
      if (fallbackName) {
        return fallbackName
      }

      const matchedProject = projects.find((project) => project.id === projectId)
      if (!matchedProject) {
        return '-'
      }

      return matchedProject.project_code
        ? `${matchedProject.project_code} - ${matchedProject.name}`
        : matchedProject.name
    },
    [projects]
  )

  const handleCopyFromPreviousYear = async (): Promise<void> => {
    const projectId = form.getFieldValue('project_id')
    const currentFY = form.getFieldValue('financial_year')
    
    if (!projectId || !currentFY) {
      message.warning('Select a project and financial year first')
      return
    }

    const previousYears = uniqueYears
      .filter(year => year < currentFY)
      .sort()
      .reverse()
    
    if (previousYears.length === 0) {
      message.info('No earlier year data is available to copy')
      return
    }

    setCopyingAddOns(true)
    try {
      for (const prevYear of previousYears) {
        const previousYearLetterIds = letters
          .filter((letter) => letter.project_id === projectId && letter.financial_year === prevYear && letter.id)
          .map((letter) => letter.id as number)

        const addOnGroups = await Promise.all(
          previousYearLetterIds.map((letterId) => apiBridge.letters.getAddOns(letterId))
        )
        const prevAddOns = addOnGroups.find((group) => group.length > 0)

        if (!prevAddOns) {
          continue
        }

        form.setFieldsValue({
          add_ons: prevAddOns.map((a: LetterAddOn) => ({
            addon_name: a.addon_name,
            addon_amount: a.addon_amount,
            remarks: a.remarks
          }))
        })
        message.success(`Copied ${prevAddOns.length} add-on(s) from ${prevYear}`)
        return
      }
      
      message.info('No add-ons were found to copy')
    } catch (error) {
      console.error('Failed to copy add-ons from previous year:', error)
      message.error('Could not copy add-ons from the previous year')
    } finally {
      setCopyingAddOns(false)
    }
  }

  const fetchData = async (): Promise<void> => {
    setLoading(true)
    try {
      const [lettersData, projectsData, paymentsData] = await Promise.all([
        apiBridge.letters.getAll(),
        apiBridge.projects.getAll(),
        apiBridge.payments.getAll()
      ])
      setLetters(lettersData)
      setProjects(projectsData)
      setPayments(paymentsData)
      setWhatsappLogs(await apiBridge.whatsapp.listLogs({ projectId: workingProjectId ?? undefined }) as unknown as WhatsAppDeliveryLog[])
      setSelectedRowKeys([])
    } catch {
      message.error('Could not load maintenance letters')
    } finally {
      setLoading(false)
    }
  }

  const retryWhatsAppLetter = async (id: string): Promise<void> => {
    try { await apiBridge.whatsapp.retry(id); message.success('WhatsApp retry queued'); await fetchData() }
    catch (error) { message.error(error instanceof Error ? error.message : 'Could not retry WhatsApp delivery') }
  }

  useEffect(() => {
    fetchData()
    const unitIdParam = searchParams.get('unitId')
    const unitIdsParam = searchParams.get('unitIds')
    if (unitIdParam) {
      const unitId = Number(unitIdParam)
      if (Number.isFinite(unitId) && unitId > 0) {
        setPassedUnitIds([unitId])
        setIsModalOpen(true)
      }
    } else if (unitIdsParam) {
      const unitIds = unitIdsParam.split(',').map(Number).filter(Number.isFinite)
      if (unitIds.length > 0) {
        setPassedUnitIds(unitIds)
        setIsModalOpen(true)
      }
    }
    if (unitIdParam || unitIdsParam) {
      window.history.replaceState({}, document.title)
    }
  }, [searchParams])

  useEffect(() => {
    const previousDefaultFY = previousDefaultFYRef.current

    if (selectedYear === previousDefaultFY || selectedYear === null) {
      setSelectedYear(defaultFY)
    }

    if (batchFinancialYear === previousDefaultFY || batchFinancialYear === null) {
      setBatchFinancialYear(defaultFY)
    }

    previousDefaultFYRef.current = defaultFY
  }, [batchFinancialYear, defaultFY, selectedYear])

  const warnAboutMissingLetterheads = useCallback(
    async (letterIds: number[]): Promise<void> => {
      try {
        const selectedLetters = letterIds
          .map((letterId) => letters.find((letter) => letter.id === letterId))
          .filter((letter): letter is MaintenanceLetter => Boolean(letter))

        const configuredLetterheads = selectedLetters
          .map((letter) => {
            const sectorLetterheadPath = String(letter.sector_letterhead_path || '').trim()
            const projectLetterheadPath = String(letter.letterhead_path || '').trim()
            const effectiveLetterheadPath = sectorLetterheadPath || projectLetterheadPath

            if (!effectiveLetterheadPath) {
              return null
            }

            return {
              assetPath: effectiveLetterheadPath,
              source: (sectorLetterheadPath ? 'sector' : 'project') as LetterheadSource
            }
          })
          .filter(
            (
              item
            ): item is {
              assetPath: string
              source: LetterheadSource
            } => Boolean(item)
          )

        if (configuredLetterheads.length === 0) {
          return
        }

        // Cloud note: letterhead availability is resolved server-side when the
        // PDF is rendered (tryDrawLetterheadImage falls back to the text header).
        // The desktop validateAssetFile check has no cloud equivalent and its
        // stub always reported "invalid", so it is intentionally a no-op here.
      } catch (error) {
        console.warn('Could not validate saved letterhead files before PDF generation:', error)
      }
    },
    [letters]
  )

  useEffect(() => {
    if (!isModalOpen) {
      setProjectUnits([])
      setUnitsLoading(false)
      setUnitSearchText('')
      setUnitSelectionStatusFilter('all')
      setUnitSelectionPage(1)
      setProjectSetupSummary(null)
      setRateDueDateHint(null)
      setLastAutoSyncedDueDate(null)
      setSelectedUnitIds([])
      return
    }
    if (!batchProjectId) {
      setProjectUnits([])
      if (passedUnitIds.length === 0) {
        setSelectedUnitIds([])
      }
      setUnitSelectionPage(1)
      return
    }
    setUnitsLoading(true)
    apiBridge.units
      .getByProject(batchProjectId)
      .then((data) => {
        setProjectUnits(data)

        if (passedUnitIds.length > 0) {
          const validPassedIds = new Set(data.map((unit) => unit.id as number))
          setSelectedUnitIds(passedUnitIds.filter((id) => validPassedIds.has(id)))
        } else {
          setSelectedUnitIds([])
        }
      })
      .catch(() => {
        message.error('Could not load units for this project')
        setProjectUnits([])
      })
      .finally(() => setUnitsLoading(false))
  }, [batchProjectId, isModalOpen, passedUnitIds])

  useEffect(() => {
    setUnitSelectionPage(1)
  }, [unitSearchText, unitSelectionStatusFilter, batchProjectId, batchFinancialYear])

  useEffect(() => {
    if (!isModalOpen) {
      lastUnitFilterContextRef.current = null
      return
    }

    const nextContext =
      batchProjectId && batchFinancialYear ? `${batchProjectId}:${batchFinancialYear}` : null

    if (
      lastUnitFilterContextRef.current &&
      nextContext &&
      lastUnitFilterContextRef.current !== nextContext
    ) {
      setUnitSearchText('')
      setUnitSelectionStatusFilter('all')
      setUnitSelectionPage(1)
    }

    lastUnitFilterContextRef.current = nextContext
  }, [batchFinancialYear, batchProjectId, isModalOpen])

  useEffect(() => {
    if (!isModalOpen || !batchProjectId || !batchFinancialYear) {
      setProjectSetupSummary(null)
      return
    }

    let isCancelled = false
    setSetupSummaryLoading(true)
    apiBridge.projects
      .getSetupSummary(batchProjectId, batchFinancialYear)
      .then((summary) => {
        if (!isCancelled) {
          setProjectSetupSummary(summary as unknown as ProjectSetupSummary)
        }
      })
      .catch((error) => {
        if (!isCancelled) {
          console.error('Failed to load project setup summary:', error)
          setProjectSetupSummary(null)
        }
      })
      .finally(() => {
        if (!isCancelled) {
          setSetupSummaryLoading(false)
        }
      })

    return () => {
      isCancelled = true
    }
  }, [batchFinancialYear, batchProjectId, isModalOpen])

  useEffect(() => {
    if (!isModalOpen || !batchProjectId || !batchFinancialYear || isEditFlow) {
      setRateDueDateHint(null)
      return
    }

    let isCancelled = false

    const syncDueDateFromRate = async (): Promise<void> => {
      try {
        const rates = (await apiBridge.rates.getByProject(batchProjectId)).filter(
          (rate: MaintenanceRate) => rate.financial_year === batchFinancialYear
        )

        if (rates.length === 0) {
          if (!isCancelled) {
            setRateDueDateHint(null)
          }
          return
        }

        const slabGroups = await Promise.all(
          rates
            .filter((rate) => rate.id)
            .map(async (rate) => ({
              slabs: await apiBridge.rates.getSlabs(rate.id as number)
            }))
        )

        const dueDates = Array.from(
          new Set(
            slabGroups
              .flatMap(({ slabs }) => slabs)
              .filter((slab) => slab.is_early_payment && slab.due_date)
              .map((slab) => slab.due_date)
          )
        ).sort()

        if (isCancelled || dueDates.length === 0) {
          if (!isCancelled) {
            setRateDueDateHint(null)
          }
          return
        }

        const selectedDueDate = dueDates[0]
        const existingDueDateValue = form.getFieldValue('due_date') as Dayjs | undefined
        const existingDueDate = existingDueDateValue?.isValid()
          ? existingDueDateValue.format('YYYY-MM-DD')
          : null
        const canAutoApply =
          !existingDueDate || !lastAutoSyncedDueDate || existingDueDate === lastAutoSyncedDueDate

        if (canAutoApply) {
          form.setFieldValue('due_date', dayjs(selectedDueDate))
          setLastAutoSyncedDueDate(selectedDueDate)
        }

        if (dueDates.length === 1) {
          setRateDueDateHint(
            canAutoApply
              ? `Due date taken from the Early Payment slab for FY ${batchFinancialYear}: ${dayjs(selectedDueDate).format('DD MMM YYYY')}`
              : `The Early Payment slab for FY ${batchFinancialYear} suggests ${dayjs(selectedDueDate).format('DD MMM YYYY')}. Your manually chosen due date was kept.`
          )
        } else {
          setRateDueDateHint(
            canAutoApply
              ? `Multiple Early Payment slab due dates exist for FY ${batchFinancialYear}. The earliest configured date (${dayjs(selectedDueDate).format('DD MMM YYYY')}) was applied.`
              : `Multiple Early Payment slab due dates exist for FY ${batchFinancialYear}. The earliest configured date is ${dayjs(selectedDueDate).format('DD MMM YYYY')}, but your manual due date was kept.`
          )
        }
      } catch (error) {
        if (!isCancelled) {
          console.error('Failed to sync due date from maintenance rate:', error)
          setRateDueDateHint(null)
        }
      }
    }

    syncDueDateFromRate()

    return () => {
      isCancelled = true
    }
  }, [batchFinancialYear, batchProjectId, form, isEditFlow, isModalOpen, lastAutoSyncedDueDate])

  const getDisplayStatus = useCallback(
    (letter: MaintenanceLetter): 'Generated' | 'Modified' | 'Paid' | 'Pending' | 'Overdue' => {
      const rawStatus = (letter.status || '').trim().toLowerCase()
      
      if (rawStatus === 'paid' || !!letter.is_paid) return 'Paid'

      if (rawStatus === 'modified') return 'Modified'

      if (letter.generated_date && dayjs(letter.generated_date).isValid()) {
        if (letter.due_date && dayjs(letter.due_date).isBefore(dayjs(), 'day')) {
          return 'Overdue'
        }
        return 'Generated'
      }

      if (letter.due_date && dayjs(letter.due_date).isBefore(dayjs(), 'day')) {
        return 'Overdue'
      }
      
      return 'Pending'
    },
    []
  )

  const filterStats = useMemo(() => {
    const currentlyFilteredLetters = letters.filter((letter) => {
      const normalizedSearch = searchText.toLowerCase()
      const matchProject = !workingProjectId || letter.project_id === workingProjectId
      const matchYear = !selectedYear || letter.financial_year === selectedYear
      const matchSearch =
        !searchText ||
        letter.unit_number?.toLowerCase().includes(normalizedSearch) ||
        letter.owner_name?.toLowerCase().includes(normalizedSearch) ||
        letter.project_name?.toLowerCase().includes(normalizedSearch)
      const matchUnitType =
        !selectedUnitType || selectedUnitType === 'All' || letter.unit_type === selectedUnitType

      return matchProject && matchYear && matchSearch && matchUnitType
    })

    const generated = currentlyFilteredLetters.filter((l) => getDisplayStatus(l) === 'Generated').length
    const modified = currentlyFilteredLetters.filter((l) => getDisplayStatus(l) === 'Modified').length
    const pending = currentlyFilteredLetters.filter((l) => getDisplayStatus(l) === 'Pending').length
    const paid = currentlyFilteredLetters.filter((l) => getDisplayStatus(l) === 'Paid').length
    const overdue = currentlyFilteredLetters.filter((l) => getDisplayStatus(l) === 'Overdue').length

    return { generated, modified, pending, paid, overdue }
  }, [letters, workingProjectId, selectedYear, searchText, selectedUnitType, getDisplayStatus])

  const hasActiveFilters = useMemo(() => {
    return Boolean(
      searchText ||
      workingProjectId !== null ||
      selectedYear !== defaultFY ||
      selectedStatus !== null ||
      (selectedUnitType !== null && selectedUnitType !== 'All')
    )
  }, [
    searchText,
    workingProjectId,
    selectedYear,
    selectedStatus,
    selectedUnitType,
    defaultFY
  ])

  const clearAllFilters = useCallback(() => {
    setSearchText('')
    setSelectedYear(defaultFY)
    setSelectedStatus(null)
    setSelectedUnitType('All')
    setSelectedRowKeys([])
  }, [defaultFY])

  const resetBillingModalState = useCallback((): void => {
    setIsModalOpen(false)
    setBillingModalMode('create')
    setBatchModalStep('config')
    setBatchProjectId(null)
    setBatchFinancialYear(selectedYear || defaultFY)
    setBatchConfigSnapshot(null)
    setProjectSetupSummary(null)
    setRateDueDateHint(null)
    setCurrentLetter(null)
    setPassedUnitIds([])
    form.resetFields()
  }, [defaultFY, form, selectedYear])

  const handleBatchGenerate = (): void => {
    setBillingModalMode('create')
    setPassedUnitIds([])
    setSelectedUnitIds([])
    setBatchModalStep('config')
    setBatchProjectId(null)
    setBatchFinancialYear(selectedYear || defaultFY)
    setBatchConfigSnapshot(null)
    form.resetFields()
    setProjectSetupSummary(null)
    setRateDueDateHint(null)
    setCurrentLetter(null)
    
    form.setFieldsValue({
      add_ons: []
    })
    
    setIsModalOpen(true)
  }

  const getProjectSetupAction = useCallback(
    (
      summary: ProjectSetupSummary,
      projectId: number
    ): {
      label: string
      state: { openEditProjectId: number } | { openRatesProjectId: number }
    } => {
      const hasNonRateBlockers = summary.blockers.some(
        (blocker: string) => !blocker.toLowerCase().includes('rate')
      )

      return hasNonRateBlockers
        ? {
            label: 'Open Project Setup',
            state: { openEditProjectId: projectId }
          }
        : {
            label: 'Open Rates',
            state: { openRatesProjectId: projectId }
          }
    },
    []
  )

  const showProjectSetupBlockingModal = useCallback(
    (summary: ProjectSetupSummary, projectId: number): void => {
      const action = getProjectSetupAction(summary, projectId)

      modal.confirm({
        title: 'Project setup required',
        content: (
          <div>
            <div style={{ marginBottom: 8 }}>
              Complete these items before generating maintenance letters:
            </div>
            <ul style={{ paddingLeft: 20, marginBottom: summary.warnings.length > 0 ? 12 : 0 }}>
              {summary.blockers.map((blocker: string) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
            {summary.warnings.length > 0 && (
              <>
                <div style={{ marginBottom: 8 }}>Also check:</div>
                <ul style={{ paddingLeft: 20 }}>
                  {summary.warnings.map((warning: string) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ),
        okText: action.label,
        cancelText: 'Cancel',
        onOk: () => {
          resetBillingModalState()
          const [stateKey, stateValue] = Object.entries(action.state)[0] as [string, number]
          router.push(`/projects?${stateKey}=${stateValue}`)
        }
      })
    },
    [getProjectSetupAction, router, resetBillingModalState]
  )

  const handleOpenProjectSetupFix = useCallback((): void => {
    if (!projectSetupSummary || !batchProjectId) return
    const action = getProjectSetupAction(projectSetupSummary, batchProjectId)
    resetBillingModalState()
    const [stateKey, stateValue] = Object.entries(action.state)[0] as [string, number]
    router.push(`/projects?${stateKey}=${stateValue}`)
  }, [batchProjectId, getProjectSetupAction, router, projectSetupSummary, resetBillingModalState])

  const ensureProjectReadyForLetters = useCallback(
    async (projectId: number, financialYear: string): Promise<boolean> => {
      const summary = await apiBridge.projects.getSetupSummary(projectId, financialYear) as unknown as ProjectSetupSummary
      setProjectSetupSummary(summary)
      if (!summary.ready_for_letters) {
        showProjectSetupBlockingModal(summary, projectId)
        return false
      }
      return true
    },
    [showProjectSetupBlockingModal]
  )

  const handleShowAddOns = async (record: MaintenanceLetter): Promise<void> => {
    if (!record.id) return
    try {
      setAddOnsModalLoading(true)
      const [data, calculation] = await Promise.all([
        apiBridge.letters.getAddOns(record.id),
        apiBridge.detailedLetters.generateLetter(
          record.project_id,
          record.unit_id,
          record.financial_year
        )
      ])
      setCurrentLetterAddOns(
        data.filter((addOn) => Number(addOn.addon_amount || 0) > 0)
      )
      setCurrentLetterCalculation(calculation as unknown as LetterCalculation)
      setCurrentLetter(record)
      setAddOnsModalVisible(true)
    } catch {
      message.error('Could not load letter breakdown')
    } finally {
      setAddOnsModalLoading(false)
    }
  }

  const handleCloseBreakdownModal = useCallback((): void => {
    setAddOnsModalVisible(false)
    setCurrentLetterAddOns([])
    setCurrentLetterCalculation(null)
    setCurrentLetter(null)
  }, [])

  const handleModalOk = async (): Promise<void> => {
    if (isCreateFlow && batchModalStep === 'config') {
      try {
        const values = await form.validateFields([
          'project_id',
          'financial_year',
          'letter_date',
          'due_date',
          'add_ons'
        ])
        const projectId = values.project_id
        const financialYear = values.financial_year
        if (projectId && financialYear) {
          const isReady = await ensureProjectReadyForLetters(projectId, financialYear)
          if (!isReady) return
          setBatchProjectId(projectId)
          setBatchFinancialYear(financialYear)
          setBatchConfigSnapshot({
            project_id: projectId,
            financial_year: financialYear,
            letter_date: values.letter_date,
            due_date: values.due_date,
            add_ons: values.add_ons || []
          })
          setBatchModalStep('units')
        }
      } catch {
        // Validation will show errors
      }
    } else {
      try {
        setLoading(true)

        if (isEditFlow) {
          if (!currentLetter?.id) {
            throw new Error('No letter selected for editing')
          }

          const values = await form.validateFields(['due_date', 'add_ons'])
          const dueDate = values.due_date.format('YYYY-MM-DD')
          const addOns = values.add_ons || []

          const success = await apiBridge.letters.update(currentLetter.id, {
            due_date: dueDate,
            status: 'Modified'
          })

          if (!success) {
            message.error('Could not update the letter')
            return
          }

          const existingAddons: Array<{ id: number; addon_name: string; addon_amount: number; remarks?: string }> = await apiBridge.letters.getAddOns(currentLetter.id)
          type EditableAddon = {
            id?: number
            addon_name: string
            addon_amount: number
            remarks?: string
          }
          const newAddons = (addOns as EditableAddon[]).map((addon) => ({
            ...addon,
            id: addon.id !== undefined ? Number(addon.id) : undefined
          }))
          const existingById = new Map(existingAddons.map((addon) => [addon.id, addon]))

          for (const existingAddon of existingAddons) {
            const stillExists = newAddons.some((newAddOn) => newAddOn.id === existingAddon.id)
            if (!stillExists) {
              await apiBridge.letters.deleteAddOn(existingAddon.id)
            }
          }

          for (const newAddon of newAddons) {
            const existingAddon = newAddon.id ? existingById.get(newAddon.id) : undefined
            const changed =
              !existingAddon ||
              existingAddon.addon_name !== newAddon.addon_name ||
              existingAddon.addon_amount !== newAddon.addon_amount ||
              (existingAddon.remarks || '') !== (newAddon.remarks || '')

            if (!changed) {
              continue
            }

            if (existingAddon?.id) {
              await apiBridge.letters.deleteAddOn(existingAddon.id)
            }

            await apiBridge.letters.addAddOn({
              unit_id: currentLetter.unit_id,
              financial_year: currentLetter.financial_year,
              addon_name: newAddon.addon_name,
              addon_amount: newAddon.addon_amount,
              remarks: newAddon.remarks
            })
          }

          try {
            await apiBridge.letters.generatePdf(currentLetter.id)
          } catch (pdfError) {
            if (process.env.NODE_ENV === 'development') {
              console.warn('Failed to regenerate PDF:', pdfError)
            }
          }

          message.success('Letter updated')
        } else if (isNextFyFlow) {
          if (!currentLetter?.id || !batchFinancialYear) {
            throw new Error('Next FY configuration is missing')
          }

          const values = await form.validateFields(['letter_date', 'due_date', 'add_ons'])
          const letterDate = values.letter_date.format('YYYY-MM-DD')
          const dueDate = values.due_date.format('YYYY-MM-DD')

          const isReady = await ensureProjectReadyForLetters(currentLetter.project_id, batchFinancialYear)
          if (!isReady) return

          const batchResult = await apiBridge.letters.createBatch({
            projectId: currentLetter.project_id,
            unitIds: [currentLetter.unit_id],
            financialYear: batchFinancialYear,
            letterDate,
            dueDate,
            addOns: ((values.add_ons || []) as Array<{ addon_name: string; addon_amount: number }>).map((ao) => ({
              addon_name: ao.addon_name,
              addon_amount: ao.addon_amount
            }))
          })

          if (batchResult.created === 0 && batchResult.skipped > 0) {
            message.warning(`A maintenance letter already exists for FY ${batchFinancialYear} for this unit`)
          } else {
            message.success(`Next FY letter generated for ${currentLetter.unit_number || 'the selected unit'}`)
          }
        } else {
          const values = batchConfigSnapshot
          if (!values?.letter_date || !values?.due_date) {
            throw new Error('Letter configuration is missing. Please go back to step 1 and recheck the dates.')
          }

          const { project_id, financial_year, letter_date, due_date, add_ons } = values
          const letterDate = letter_date.format('YYYY-MM-DD')
          const dueDate = due_date.format('YYYY-MM-DD')
          const effectiveUnitIds =
            selectedEligibleUnitIds.length > 0 ? selectedEligibleUnitIds : selectableProjectUnitIds

          const isReady = await ensureProjectReadyForLetters(project_id, financial_year)
          if (!isReady) return

          if (!effectiveUnitIds || effectiveUnitIds.length === 0) {
            message.warning('No units match the current filters. Adjust the filters or change the project or year')
            return
          }

          const batchResult = await apiBridge.letters.createBatch({
            projectId: project_id,
            unitIds: effectiveUnitIds,
            financialYear: financial_year,
            letterDate,
            dueDate,
            addOns: (add_ons || []).map((ao: { addon_name: string; addon_amount: number }) => ({
              addon_name: ao.addon_name,
              addon_amount: ao.addon_amount
            }))
          })
          const completionMessage =
            batchResult.skipped > 0
              ? `${batchResult.created} letters generated; ${batchResult.skipped} existing records skipped`
              : `${batchResult.created} maintenance letters generated`
          showCompletionWithNextStep('billing', completionMessage, router.push)
        }

        resetBillingModalState()
        fetchData()
      } catch (error: unknown) {
        console.error(error)
        const messageText = error instanceof Error ? error.message : String(error)
        const errorMessage = messageText.includes('Error:')
          ? messageText.split('Error:')[1].trim()
          : messageText || 'Could not generate maintenance letters'

        if (errorMessage.includes('Project setup incomplete')) {
          const projectId = (form.getFieldValue('project_id') as number | undefined) ?? batchProjectId ?? currentLetter?.project_id
          const financialYear = (form.getFieldValue('financial_year') as string | undefined) ?? batchFinancialYear ?? currentLetter?.financial_year
          if (projectId && financialYear) {
      const summary = await apiBridge.projects.getSetupSummary(projectId, financialYear) as unknown as ProjectSetupSummary
            setProjectSetupSummary(summary)
            showProjectSetupBlockingModal(summary, projectId)
            return
          }
        }

        if (
          errorMessage.includes('No maintenance rate found for this Project and Financial Year')
        ) {
          const projectId = (form.getFieldValue('project_id') as number | undefined) ?? batchProjectId ?? currentLetter?.project_id
          modal.confirm({
            title: 'Maintenance rate required',
            content: 'Add a maintenance rate for this project and financial year before generating letters.',
            okText: 'Open Rates',
            cancelText: 'Cancel',
            onOk: () => {
              resetBillingModalState()
              router.push(`/projects?openRatesProjectId=${projectId}`)
            }
          })
          return
        }

        message.error(errorMessage)
      } finally {
        setLoading(false)
      }
    }
  }

  const handleViewPdf = async (id: number): Promise<void> => {
    try {
      await warnAboutMissingLetterheads([id])
      message.loading({ content: 'Generating letter...', key: 'pdf_gen' })
      // PRA-W3 (readiness audit): the web app downloads the PDF directly; the
      // Electron-era "Show in Folder" affordance was a silent no-op here.
      await apiBridge.letters.generatePdf(id)
      message.success({ content: 'Maintenance letter ready', key: 'pdf_gen' })
      notification.success({
        title: 'Letter ready',
        description: 'The maintenance letter was downloaded by your browser.'
      })
    } catch (error) {
      message.error({
        content: error instanceof Error ? error.message : 'Could not generate the letter',
        key: 'pdf_gen'
      })
    }
  }

  // PRA-W3 (readiness audit): removed handleOpenLettersFolder — opening a
  // local output folder is not a web-app capability and the action was a
  // silent no-op.

  const handleEditLetter = async (record: MaintenanceLetter): Promise<void> => {
    if (!record.id) return
    try {
      message.loading({ content: 'Loading letter...', key: 'letter_edit' })
      
      const addOns = await apiBridge.letters.getAddOns(record.id)
      
      const formValues = {
        project_id: record.project_id,
        financial_year: record.financial_year,
        letter_date: record.generated_date ? dayjs(record.generated_date) : dayjs(),
        due_date: record.due_date ? dayjs(record.due_date) : dayjs().add(15, 'day'),
        add_ons: (addOns || [])
          .filter((a: LetterAddOn) => !/^GST \([^)]+%\)$/i.test(a.addon_name || ''))
          .map((a: LetterAddOn) => ({
            id: a.id,
            addon_name: a.addon_name,
            addon_amount: a.addon_amount,
            remarks: a.remarks
          }))
      }

      setBillingModalMode('edit')
      setPassedUnitIds([])
      setSelectedUnitIds([record.unit_id])
      setBatchModalStep('config')
      setBatchProjectId(record.project_id)
      setBatchFinancialYear(record.financial_year)
      setBatchConfigSnapshot({
        project_id: record.project_id,
        financial_year: record.financial_year,
        letter_date: formValues.letter_date,
        due_date: formValues.due_date,
        add_ons: formValues.add_ons
      })
      setCurrentLetter(record)
      
      form.setFieldsValue(formValues)
      setIsModalOpen(true)

      message.success({ content: 'Letter ready to edit', key: 'letter_edit' })
    } catch {
      message.error({ content: 'Could not load the letter', key: 'letter_edit' })
    }
  }

  const handleGenerateNextFy = async (record: MaintenanceLetter): Promise<void> => {
    if (!record.id) return

    const nextFinancialYear = getUpcomingFinancialYear(record.financial_year || defaultFY)

    try {
      message.loading({ content: 'Preparing next FY letter...', key: 'letter_next_fy' })
      const addOns = await apiBridge.letters.getAddOns(record.id)

      const formValues = {
        letter_date: dayjs(),
        due_date: dayjs().add(15, 'day'),
        add_ons: (addOns || [])
          .filter((a: LetterAddOn) => !/^GST \([^)]+%\)$/i.test(a.addon_name || ''))
          .map((a: LetterAddOn) => ({
            addon_name: a.addon_name,
            addon_amount: a.addon_amount,
            remarks: a.remarks
          }))
      }

      setBillingModalMode('nextFy')
      setPassedUnitIds([])
      setSelectedUnitIds([record.unit_id])
      setBatchModalStep('config')
      setBatchProjectId(record.project_id)
      setBatchFinancialYear(nextFinancialYear)
      setBatchConfigSnapshot({
        project_id: record.project_id,
        financial_year: nextFinancialYear,
        letter_date: formValues.letter_date,
        due_date: formValues.due_date,
        add_ons: formValues.add_ons
      })
      setCurrentLetter(record)

      form.resetFields()
      form.setFieldsValue(formValues)
      setIsModalOpen(true)

      message.success({ content: 'Next FY letter is ready to generate', key: 'letter_next_fy' })
    } catch {
      message.error({ content: 'Could not prepare next FY letter', key: 'letter_next_fy' })
    }
  }

  const handleRecalculateFromCurrentRate = async (record: MaintenanceLetter): Promise<void> => {
    if (!record.id) return

    try {
      const context = await lettersApi.getRecalculationContext(record.id)

      if (!context.canRecalculate) {
        modal.warning({
          title: 'Recalculation blocked',
          content: (
            <div style={{ display: 'grid', gap: 8 }}>
              {context.blockers.map((blocker: string) => (
                <Text key={blocker} type="danger">
                  {blocker}
                </Text>
              ))}
            </div>
          )
        })
        return
      }

      const savedRate = `Rs. ${formatRateValue(context.savedRatePerSqft)}`
      const currentRate =
        context.currentRatePerSqft !== null
          ? `Rs. ${formatRateValue(context.currentRatePerSqft)}`
          : 'Not configured'

      modal.confirm({
        title: 'Recalculate Letter From Current Rate',
        content: (
          <div style={{ display: 'grid', gap: 8 }}>
            <Text>This updates the saved calculation using the latest configured rate and slabs.</Text>
            <Text>Saved rate: {savedRate}</Text>
            <Text>Current rate: {currentRate}</Text>
              {context.warnings.map((warning: string) => (
              <Text key={warning} type="warning">
                {warning}
              </Text>
            ))}
          </div>
        ),
        okText: 'Recalculate',
        onOk: async () => {
          setLoading(true)
          try {
            await lettersApi.recalculateFromCurrentRate(record.id as number)
            try {
              await apiBridge.letters.generatePdf(record.id as number)
            } catch (pdfError) {
              if (process.env.NODE_ENV === 'development') {
                console.warn('Failed to regenerate PDF after recalculation:', pdfError)
              }
            }

            if (currentLetter?.id === record.id) {
              const refreshedLetter = await apiBridge.letters.getById(record.id as number)
              if (refreshedLetter) {
                setCurrentLetter(refreshedLetter)
              }
            }

            await fetchData()
            message.success('Letter recalculated from current rate')
          } catch (error) {
            console.error(error)
            const messageText = error instanceof Error ? error.message : String(error)
            message.error(messageText || 'Could not recalculate the letter')
          } finally {
            setLoading(false)
          }
        }
      })
    } catch (error) {
      console.error(error)
      const messageText = error instanceof Error ? error.message : String(error)
      message.error(messageText || 'Could not inspect recalculation impact')
    }
  }

  const handleBatchPdf = async (
    letterIdsOverride?: number[],
    options?: {
      emptyMessage?: string
      failureMessage?: string
    }
  ): Promise<void> => {
    const letterIds = (letterIdsOverride ?? selectedRowKeys.map((key) => Number(key))).filter((id) =>
      Number.isFinite(id)
    )

    if (letterIds.length === 0) {
      message.warning(options?.emptyMessage || 'Select at least one letter to generate PDFs')
      return
    }

    await warnAboutMissingLetterheads(letterIds)

    setGeneratingPdf(true)
    setPdfProgress({
      current: 0,
      total: letterIds.length,
      completed: []
    })

    const { taskId } = (await apiBridge.worker.enqueueTask('batch-pdf', {
      mode: 'letters',
      letterIds
    })) as WorkerTaskResult
    setBatchPdfTaskId(taskId)

    await new Promise<void>((resolve, reject) => {
      const unsubscribe = apiBridge.worker.onProgress((event) => {
        const progressEvent = event as WorkerProgressEvent & {
          data?: {
            currentItem?: PdfProgress['completed'][number]
            result?: {
              errors: string[]
            }
          }
        }

        if (progressEvent.taskId !== taskId) {
          return
        }

        if (progressEvent.type === 'progress') {
          const completedItem = progressEvent.data?.currentItem

          setPdfProgress((prev) => {
            if (!prev) return prev

            const updatedCompleted = completedItem
              ? [...prev.completed, completedItem]
              : prev.completed

            return {
              ...prev,
              current: progressEvent.current ?? prev.current,
              total: progressEvent.total ?? prev.total,
              currentLetter: completedItem
                ? {
                    id: completedItem.id,
                    unit_number: completedItem.unit_number,
                    owner_name: completedItem.owner_name
                  }
                : prev.currentLetter,
              completed: updatedCompleted
            }
          })
        }

        if (progressEvent.type === 'complete') {
          unsubscribe()
          setGeneratingPdf(false)
          setBatchPdfTaskId(null)

          const result = progressEvent.data?.result
          const successCount = result?.generated ?? 0
          const failCount = result?.failed ?? 0
          const firstError = result?.errors?.[0]

          if (successCount === 0 && failCount > 0) {
            reject(
              new Error(
                firstError ||
                  options?.failureMessage ||
                  'Could not generate the selected letter PDFs'
              )
            )
            return
          }

          notification.success({
            title: 'PDFs ready',
            description: (
              <div>
                <div style={{ fontSize: '16px', fontWeight: 600, marginBottom: 8 }}>
                  {successCount} PDF{successCount !== 1 ? 's' : ''} generated
                  {failCount > 0 ? `, ${failCount} failed` : ''}
                </div>
                <div style={{ color: '#666', fontSize: '13px' }}>
                  Processed: {progressEvent.total || letterIds.length} letters.{' '}
                  {/* PRA-W3 (readiness audit): PDFs ship as one browser-downloaded ZIP. */}
                  The ZIP file was downloaded by your browser.
                </div>
              </div>
            )
          })

          resolve()
        }

        if (progressEvent.type === 'error') {
          unsubscribe()
          setGeneratingPdf(false)
          setBatchPdfTaskId(null)
          setPdfProgress(null)
          reject(new Error(progressEvent.error?.message || 'Batch PDF generation failed'))
        }

        if (progressEvent.type === 'cancel') {
          unsubscribe()
          setGeneratingPdf(false)
          setBatchPdfTaskId(null)
          reject(new Error('Batch PDF generation cancelled'))
        }
      })
    }).catch((error: unknown) => {
      const errorMessage = error instanceof Error ? error.message : 'Batch PDF generation failed'
      if (errorMessage !== 'Batch PDF generation cancelled') {
        message.error(errorMessage)
      }
    })
  }

  const handleGenerateFilteredPdfs = (): void => {
    if (filteredLetterIds.length === 0) {
      message.warning('No maintenance letters match the current filters')
      return
    }

    const runBulkPdf = async (): Promise<void> => {
      await handleBatchPdf(filteredLetterIds, {
        emptyMessage: 'No maintenance letters match the current filters',
        failureMessage: 'Could not generate letter PDFs for the visible list'
      })
    }

    if (filteredLetterIds.length === 1) {
      void runBulkPdf()
      return
    }

    modal.confirm({
      title: `Generate PDFs for ${filteredLetterIds.length} visible letters?`,
      content: 'This uses the current filters. Select rows below if you want a smaller set.',
      okText: `Generate ${filteredLetterIds.length} PDFs`,
      cancelText: 'Cancel',
      onOk: runBulkPdf
    })
  }

  const handleCancelBatchPdfGeneration = (): void => {
    if (batchPdfTaskId && pdfProgress && pdfProgress.current < pdfProgress.total) {
      modal.confirm({
        title: 'Stop PDF generation?',
        content: `${pdfProgress.current} of ${pdfProgress.total} letters are already done. Stop the rest?`,
        okText: 'Stop',
        okType: 'danger',
        cancelText: 'Keep Running',
        onOk: async () => {
          await apiBridge.worker.cancel(batchPdfTaskId)
          setGeneratingPdf(false)
          setBatchPdfTaskId(null)
          message.info(`PDF generation stopped after ${pdfProgress.current} letters`)
        }
      })
      return
    }

    setGeneratingPdf(false)
    setBatchPdfTaskId(null)
  }

  const handleDelete = async (id: number): Promise<void> => {
    modal.confirm({
      title: 'Delete maintenance letter?',
      content: 'This cannot be undone.',
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      onOk: async () => {
        await apiBridge.letters.delete(id)
        message.success('Maintenance letter deleted')
        fetchData()
      }
    })
  }

  const handleBulkDelete = async (): Promise<void> => {
    modal.confirm({
      title: `Delete ${selectedRowKeys.length} maintenance letters?`,
      content: 'This cannot be undone.',
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      onOk: async () => {
        setLoading(true)
        try {
          await apiBridge.letters.bulkDelete(selectedRowKeys as number[])
          message.success(`${selectedRowKeys.length} maintenance letters deleted`)
          fetchData()
          setSelectedRowKeys([])
        } catch {
          message.error('Could not delete the maintenance letters')
        } finally {
          setLoading(false)
        }
      }
    })
  }

  const filteredLetters = letters.filter((letter) => {
    const normalizedSearch = searchText.toLowerCase()
    const matchProject = !workingProjectId || letter.project_id === workingProjectId
    const matchYear = !selectedYear || letter.financial_year === selectedYear
    const matchSearch =
      !searchText ||
      letter.unit_number?.toLowerCase().includes(normalizedSearch) ||
      letter.owner_name?.toLowerCase().includes(normalizedSearch) ||
      letter.project_name?.toLowerCase().includes(normalizedSearch)

    const displayStatus = getDisplayStatus(letter)

    const matchStatus =
      !selectedStatus ||
      (selectedStatus === 'Generated' && displayStatus === 'Generated') ||
      (selectedStatus === 'Modified' && displayStatus === 'Modified') ||
      (selectedStatus === 'Pending' && displayStatus === 'Pending') ||
      (selectedStatus === 'Paid' && displayStatus === 'Paid') ||
      (selectedStatus === 'Overdue' && displayStatus === 'Overdue')

    const matchUnitType =
      !selectedUnitType || selectedUnitType === 'All' || letter.unit_type === selectedUnitType

    return (
      matchProject &&
      matchYear &&
      matchSearch &&
      matchStatus &&
      matchUnitType
    )
  })

  const filteredLetterIds = useMemo(
    () =>
      filteredLetters
        .map((letter) => Number(letter.id))
        .filter((id): id is number => Number.isFinite(id)),
    [filteredLetters]
  )

  const handleDownloadLettersZip = useCallback(async (idsOverride?: number[]): Promise<void> => {
    // C-3 / UI-004 + UI-008: stream the selected/filtered letters as one
    // server-generated ZIP. Electron generated individual PDFs into a folder;
    // the cloud equivalent exports exactly the chosen (project-isolated) set.
    const ids = idsOverride && idsOverride.length > 0 ? idsOverride : filteredLetterIds
    if (ids.length === 0) {
      message.warning('No maintenance letters selected')
      return
    }
    try {
      message.loading({ content: `Preparing ${ids.length} letter PDFs...`, key: 'letters_zip' })
      await apiBridge.letters.exportZip(ids)
      message.success({
        content: `Letters ZIP saved with ${ids.length} PDF${ids.length !== 1 ? 's' : ''}`,
        key: 'letters_zip'
      })
    } catch (error) {
      console.error('Failed to export letters ZIP:', error)
      message.error({
        content: error instanceof Error ? error.message : 'Could not create the letters ZIP',
        key: 'letters_zip'
      })
    }
  }, [filteredLetterIds])

  const uniqueYears = useMemo(() => {
    const yearSet = new Set(letters.map((l) => l.financial_year).filter(Boolean))
    yearSet.add(getPreviousFinancialYear(defaultFY))
    yearSet.add(defaultFY)
    const nextFY = getUpcomingFinancialYear(defaultFY)
    yearSet.add(nextFY)
    return Array.from(yearSet).sort().reverse()
  }, [letters, defaultFY])

  const alreadyBilledUnitIds = useMemo(() => {
    const fy = batchFinancialYear
    const pid = batchProjectId
    if (!fy || !pid) return new Set<number>()
    return new Set(
      letters
        .filter((l) => l.project_id === pid && l.financial_year === fy)
        .map((l) => l.unit_id)
    )
  }, [letters, batchProjectId, batchFinancialYear])

  const filteredProjectUnits = useMemo(() => {
    const q = unitSearchText.trim().toLowerCase()
    return projectUnits.filter((u) => {
      const billed = alreadyBilledUnitIds.has(u.id as number)
      const matchesStatus =
        unitSelectionStatusFilter === 'all' ||
        (unitSelectionStatusFilter === 'ready' && !billed) ||
        (unitSelectionStatusFilter === 'billed' && billed)

      if (!matchesStatus) return false
      if (!q) return true

      return (
        (u.unit_number || '').toLowerCase().includes(q) ||
        (u.owner_name || '').toLowerCase().includes(q)
      )
    })
  }, [alreadyBilledUnitIds, projectUnits, unitSearchText, unitSelectionStatusFilter])

  const selectableProjectUnitIds = useMemo(
    () =>
      filteredProjectUnits
        .filter((unit) => !alreadyBilledUnitIds.has(unit.id as number))
        .map((unit) => unit.id as number),
    [filteredProjectUnits, alreadyBilledUnitIds]
  )

  const selectableProjectUnitIdSet = useMemo(
    () => new Set(selectableProjectUnitIds),
    [selectableProjectUnitIds]
  )

  const selectedEligibleUnitIds = useMemo(
    () => selectedUnitIds.filter((id) => selectableProjectUnitIdSet.has(id)),
    [selectedUnitIds, selectableProjectUnitIdSet]
  )

  const readyToGenerateCount = useMemo(
    () => projectUnits.filter((unit) => !alreadyBilledUnitIds.has(unit.id as number)).length,
    [projectUnits, alreadyBilledUnitIds]
  )

  const selectedEligibleCount = useMemo(
    () => selectedEligibleUnitIds.length,
    [selectedEligibleUnitIds]
  )

  useEffect(() => {
    if (!isModalOpen) {
      return
    }

    setSelectedUnitIds((prev) => prev.filter((id) => selectableProjectUnitIdSet.has(id)))
  }, [isModalOpen, selectableProjectUnitIdSet])

  const billingStatusOptions = useMemo(
    () => [
      { value: 'Generated', label: `Generated (${filterStats.generated})` },
      { value: 'Modified', label: `Modified (${filterStats.modified})` },
      { value: 'Pending', label: `Pending (${filterStats.pending})` },
      { value: 'Paid', label: `Paid (${filterStats.paid})` },
      { value: 'Overdue', label: `Overdue (${filterStats.overdue})` }
    ],
    [filterStats]
  )

  const billingFilterFields = useMemo(
    () => [
      createSearchFilter('searchText', 'Search', 'Search unit, owner, or project...'),
      createSelectFilter(
        'selectedYear',
        'Year',
        uniqueYears.map((year) => ({ value: year, label: year })),
        'Financial Year',
        {
          emptyValue: defaultFY,
          isActive: (value) => value !== null && value !== defaultFY
        }
      ),
      createSelectFilter('selectedStatus', 'Status', billingStatusOptions, 'Status', {
        emptyValue: null,
        formatValue: (value) => String(value ?? '')
      }),
      createSelectFilter(
        'selectedUnitType',
        'Type',
        UNIT_TYPE_FILTER_OPTIONS.map((unitType) => ({ value: unitType, label: unitType })),
        'Unit Type',
        {
          emptyValue: 'All',
          isActive: (value) => value !== null && value !== 'All'
        }
      ),
    ],
    [billingStatusOptions, defaultFY, uniqueYears]
  )

  const billingFilterValues = useMemo(
    () => ({
      searchText,
      selectedYear,
      selectedStatus,
      selectedUnitType
    }),
    [searchText, selectedStatus, selectedUnitType, selectedYear]
  )

  const handleBillingFilterChange = useCallback((key: string, value: unknown) => {
    switch (key) {
      case 'searchText':
        setSearchText(typeof value === 'string' ? value : '')
        break
      case 'selectedYear':
        setSelectedYear((value as string | null | undefined) ?? defaultFY)
        break
      case 'selectedStatus':
        setSelectedStatus((value as string | null | undefined) ?? null)
        break
      case 'selectedUnitType':
        setSelectedUnitType((value as string | null | undefined) ?? 'All')
        break
      default:
        break
    }
  }, [defaultFY])

  const handleWhatsAppLetter = (record: MaintenanceLetter): void => {
    if (!record.id || !record.project_id || !record.unit_id) return
    let recipient = record.contact_number || ''
    modal.confirm({
      title: `Send letter to ${record.unit_number || 'unit'}`,
      content: <Input autoFocus defaultValue={recipient} placeholder="Recipient phone number" onChange={(event) => { recipient = event.target.value }} />,
      okText: 'Send WhatsApp',
      onOk: async () => {
        if (!recipient.trim()) { message.error('Recipient phone number is required'); return Promise.reject(new Error('Recipient phone number is required')) }
        await apiBridge.whatsapp.sendLetter({ projectId: record.project_id, unitId: record.unit_id, letterId: record.id as number, recipientPhone: recipient, pdfUrl: record.pdf_storage_url })
        message.success('WhatsApp delivery queued')
      },
    })
  }

  const columns = [
    {
      title: 'Unit',
      dataIndex: 'unit_number',
      key: 'unit_number',
      width: 220,
      sorter: (a: MaintenanceLetter, b: MaintenanceLetter) =>
        (a.unit_number || '').localeCompare(b.unit_number || ''),
      render: (unitNumber: string, record: MaintenanceLetter) => (
        <div className="billing-letter-unit-cell">
          <div className="billing-letter-unit-value">{unitNumber}</div>
          <div className="billing-letter-unit-owner">
            {record.owner_name || 'No owner assigned'}
          </div>
        </div>
      )
    },
    {
      title: 'Financial Year',
      dataIndex: 'financial_year',
      key: 'financial_year',
      width: 148,
      sorter: (a: MaintenanceLetter, b: MaintenanceLetter) =>
        (a.financial_year || '').localeCompare(b.financial_year || '')
    },
    {
      title: 'Add-ons',
      dataIndex: 'add_ons_total',
      key: 'add_ons_total',
      width: 120,
      align: 'right' as const,
      render: (val: number) => (
        <Button type="link" size="small">
          Rs. {Math.round(val || 0).toLocaleString()}
        </Button>
      ),
      onCell: (record: MaintenanceLetter) => ({
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation()
          handleShowAddOns(record)
        }
      })
    },
    {
      title: 'Final',
      dataIndex: 'final_amount',
      key: 'final_amount',
      width: 132,
      align: 'right' as const,
      render: (val: number) => <strong>Rs. {Math.round(val || 0).toLocaleString()}</strong>,
      sorter: (a: MaintenanceLetter, b: MaintenanceLetter) => a.final_amount - b.final_amount
    },
    {
      title: 'Balance Due',
      key: 'balance_due',
      width: 138,
      align: 'right' as const,
      render: (_: unknown, record: MaintenanceLetter) => {
        const balanceDue = getLetterBalanceDue(record)
        return (
          <Text strong type={balanceDue > 0 ? 'danger' : 'success'}>
            Rs. {Math.round(balanceDue).toLocaleString()}
          </Text>
        )
      },
      sorter: (a: MaintenanceLetter, b: MaintenanceLetter) =>
        getLetterBalanceDue(a) - getLetterBalanceDue(b)
    },
    {
      title: 'Letter Date',
      dataIndex: 'generated_date',
      key: 'generated_date',
      width: 126,
      render: (date: string) => (date ? dayjs(date).format('DD MMM YYYY') : '-'),
      sorter: (a: MaintenanceLetter, b: MaintenanceLetter) =>
        dayjs(a.generated_date || '').valueOf() - dayjs(b.generated_date || '').valueOf()
    },
    {
      title: 'Due Date',
      dataIndex: 'due_date',
      key: 'due_date',
      width: 156,
      render: (date: string, record: MaintenanceLetter) => {
        const isOverdue = getDisplayStatus(record) === 'Overdue'
        return (
          <div>
            {date || '-'}
            {isOverdue && (
              <Tag color="red" style={{ marginLeft: 4 }}>
                Overdue
              </Tag>
            )}
          </div>
        )
      }
    },
    {
      title: 'Status',
      dataIndex: 'status',
      key: 'status',
      width: 118,
      render: (_status: string, record: MaintenanceLetter) => {
        const status = getDisplayStatus(record)
        const tagColor = 
          status === 'Overdue' ? 'red' : 
          status === 'Paid' ? 'green' : 
          status === 'Generated' ? 'blue' : 
          status === 'Modified' ? 'purple' : 
          'orange'
        return <Tag color={tagColor}>{status}</Tag>
      }
    },
    {
      title: 'WhatsApp',
      key: 'whatsapp',
      width: 150,
      render: (_: unknown, record: MaintenanceLetter) => <WhatsAppDeliveryStatus log={whatsappLogs.find((item) => String((item as unknown as { letterId?: number }).letterId) === String(record.id))} onRetry={retryWhatsAppLetter} />
    },
    {
      title: 'Actions',
      key: 'actions',
      align: 'right' as const,
      fixed: 'right' as const,
      width: 288,
      render: (_: unknown, record: MaintenanceLetter) => (
        <Space className="table-row-actions" size="small">
          <Button
            size="small"
            icon={<WalletOutlined />}
            onClick={(e) => {
              e.stopPropagation()
              router.push(`/payments?unitId=${record.unit_id}&letterId=${record.id}&financialYear=${record.financial_year}`)
            }}
          >
            Record Payment
          </Button>
          <Button
            type="primary"
            icon={<FilePdfOutlined />}
            size="small"
            onClick={(e) => {
              e.stopPropagation()
              record.id && handleViewPdf(record.id)
            }}
          >
            PDF
          </Button>
          <Button size="small" icon={<MessageOutlined />} onClick={(e) => { e.stopPropagation(); handleWhatsAppLetter(record) }} disabled={!record.contact_number} title={record.contact_number ? 'Send maintenance letter by WhatsApp' : 'No recipient phone on unit'}>
            WhatsApp
          </Button>
          {(canWriteLetters || canDeleteLetters) && (
            <span onClick={(e) => e.stopPropagation()}>
              <ActionMenuButton
                label="More"
                ariaLabel={`More actions for unit ${record.unit_number}`}
                items={[
                  ...(canWriteLetters
                    ? [
                        {
                          key: 'edit',
                          icon: <EditOutlined />,
                          label: 'Edit Letter',
                          onClick: () => handleEditLetter(record)
                        },
                        {
                          key: 'next-fy',
                          icon: <PlusOutlined />,
                          label: 'Generate Next FY',
                          onClick: () => handleGenerateNextFy(record)
                        },
                        {
                          key: 'recalculate',
                          icon: <InfoCircleOutlined />,
                          label: 'Recalculate From Current Rate',
                          onClick: () => handleRecalculateFromCurrentRate(record)
                        }
                      ]
                    : []),
                  ...(canDeleteLetters
                    ? [
                        {
                          key: 'delete',
                          icon: <DeleteOutlined />,
                          label: 'Delete Letter',
                          danger: true,
                          onClick: () => record.id && handleDelete(record.id)
                        }
                      ]
                    : [])
                ]}
              />
            </span>
          )}
        </Space>
      )
    }
  ]

  const directAddOnsTotal = currentLetterAddOns.reduce(
    (sum, addOn) => sum + Number(addOn.addon_amount || 0),
    0
  )
  const currentMaintenanceAmount = currentLetterCalculation?.current_year_charges.base_amount || 0
  const previousArrearsTotal = currentLetterCalculation?.totals.total_arrears_with_penalty || 0
  const discountAmount = currentLetterCalculation?.totals.early_payment_discount || 0
  const finalPayableAmount = currentLetterCalculation?.totals.amount_payable_before_due || 0
  const afterDueAmount = currentLetterCalculation?.totals.amount_payable_after_due || 0

  const carriedForwardRows =
    currentLetterCalculation?.arrears_breakdown.map((arrears: LetterCalculation['arrears_breakdown'][number], index: number) => ({
      key: `carried-${index}`,
      financialYear: arrears.financial_year,
      outstanding: arrears.amount,
      penalty: arrears.penalty,
      total: arrears.total_with_penalty
    })) || []

  const sourceHistoryRows =
    currentLetterCalculation?.source_arrears_history.map((arrears: LetterCalculation['source_arrears_history'][number], index: number) => ({
      key: `source-${index}`,
      financialYear: arrears.financial_year,
      outstanding: arrears.amount,
      penalty: arrears.penalty,
      total: arrears.total_with_penalty
    })) || []

  const showSourceHistory =
    carriedForwardRows.length > 1 &&
    sourceHistoryRows.length > 0 &&
    (
      sourceHistoryRows.length !== carriedForwardRows.length ||
      sourceHistoryRows.some((row: { financialYear: string; total: number }, index: number) => {
        const carriedRow = carriedForwardRows[index]
        return (
          !carriedRow ||
          carriedRow.financialYear !== row.financialYear ||
          Math.abs(carriedRow.total - row.total) > 0.01
        )
      })
    )
  const currentBillRows = [
    {
      key: 'current-maintenance',
      item: 'Current Maintenance',
      details: `${formatRateValue(currentLetterCalculation?.unit_details.plot_area)} sqft x Rs. ${formatRateValue(currentLetterCalculation?.unit_details.rate_per_sqft)}`,
      amount: currentLetterCalculation?.current_year_charges.base_amount || 0
    },
    ...currentLetterAddOns.map((addOn, index) => ({
      key: `addon-${addOn.id ?? index}`,
      item: addOn.addon_name,
      details: addOn.remarks || 'Direct add-on',
      amount: Number(addOn.addon_amount || 0)
    }))
  ]

  return (
    <div className="page-screen">
      {modalContextHolder}
      {/* antd FAQ: keep the form instance connected before the modal renders
          its conditional <Form> (silences the "useForm not connected" warning) */}
      <Form form={form} component={false} />
      {projects.length === 0 && !loading && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          title="No projects found"
          description={
            <span>
              Create a project and add units first.{' '}
              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => router.push('/projects')}>
                Go to Projects {'->'}
              </Button>
            </span>
          }
        />
      )}
      {projects.length > 0 && !loading && letters.length === 0 && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          title="No maintenance letters yet"
          description={
            <span>
              Generate letters, or check your units and rates.{` `}
              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => router.push('/projects')}>
                Check project setup {'->'}
              </Button>
            </span>
          }
        />
      )}
      <div className="page-hero">
        <div
          className="responsive-page-header"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 16,
            flexWrap: 'wrap',
            gap: 16
          }}
        >
          <div>
            <Title level={2} style={{ margin: 0 }}>
              Maintenance Letters
            </Title>
            <Text type="secondary" className="page-hero-subtitle">
              Generate letters, PDFs, and track billing status.
            </Text>
            <Text
              type="secondary"
              className="page-helper-text"
              style={{ display: 'block', marginTop: 8 }}
            >
              Generate letters here, then review PDFs and payment status. Use filters with Bulk PDF.
            </Text>
          </div>
          <Space className="responsive-action-bar">
            <ActionMenuButton
              label="Letters ZIP"
              icon={<FolderOpenOutlined />}
              ariaLabel="Letters folder actions"
              items={[
                {
                  key: 'download-zip',
                  icon: <DownloadOutlined />,
                  label: 'Download Letters ZIP',
                  onClick: () => void handleDownloadLettersZip()
                }
              ]}
            />
            <Button
              icon={<FilePdfOutlined />}
              onClick={handleGenerateFilteredPdfs}
              disabled={filteredLetterIds.length === 0}
              loading={generatingPdf}
            >
              Bulk PDF ({filteredLetterIds.length})
            </Button>
            {canWriteLetters && (
              <Button type="primary" icon={<PlusOutlined />} onClick={handleBatchGenerate}>
                Generate Maintenance Letters
              </Button>
            )}
          </Space>
        </div>
      </div>

      <div className="page-selection-bar">
        <Text className="page-selection-label">
          {selectedRowKeys.length > 0
            ? `${selectedRowKeys.length} letter${selectedRowKeys.length !== 1 ? 's' : ''} selected`
            : 'Select letters to use bulk actions'}
        </Text>
        <Space wrap>
          <Button
            type="primary"
            icon={<DownloadOutlined />}
            onClick={() => void handleDownloadLettersZip(selectedRowKeys.map(Number).filter(Number.isFinite))}
            disabled={selectedRowKeys.length === 0}
          >
            Download PDFs ({selectedRowKeys.length})
          </Button>
          <Button
            danger
            icon={<DeleteOutlined />}
            onClick={handleBulkDelete}
            disabled={selectedRowKeys.length === 0 || generatingPdf || !canDeleteLetters}
          >
            Delete Selected ({selectedRowKeys.length})
          </Button>
        </Space>
      </div>

      <Card style={{ marginBottom: 0 }} className="page-toolbar-card page-table-card billing-filter-card">

        <Space orientation="vertical" style={{ width: '100%' }} size="middle">
          <FilterPanel
            filters={billingFilterFields}
            values={billingFilterValues}
            onChange={handleBillingFilterChange}
            onClear={clearAllFilters}
            showActiveFilters={hasActiveFilters}
            showClearButton={true}
            loading={loading}
            variant="plain"
          />
        </Space>
      </Card>

      <div className="table-scroll-hint">
        <span>Swipe horizontally to see more columns</span>
      </div>

      <Modal
        title={
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {pdfProgress?.current === pdfProgress?.total ? (
              <CheckCircleOutlined style={{ color: '#52c41a' }} />
            ) : (
              <Spin size="small" />
            )}
            <span>
              {pdfProgress?.current === pdfProgress?.total
                ? 'PDF generation complete'
                : 'Generating PDFs'}
            </span>
            <Tag color={pdfProgress?.current === pdfProgress?.total ? 'success' : 'processing'}>
              {pdfProgress?.current || 0} of {pdfProgress?.total || 0}
            </Tag>
          </div>
        }
        open={generatingPdf}
        onCancel={handleCancelBatchPdfGeneration}
        footer={[
          <Button
            key="close"
            type={pdfProgress?.current === pdfProgress?.total ? 'primary' : 'default'}
            danger={pdfProgress?.current !== pdfProgress?.total}
            onClick={handleCancelBatchPdfGeneration}
          >
            {pdfProgress?.current === pdfProgress?.total ? 'Close' : 'Stop'}
          </Button>
        ]}
        closable={pdfProgress?.current === pdfProgress?.total}
        maskClosable={pdfProgress?.current === pdfProgress?.total}
        width={560}
        className="progress-status-modal mobile-fullscreen-modal"
      >
        {pdfProgress && (
          <div className="progress-status-body progress-status-body-wide">
            <Progress
              percent={Math.round((pdfProgress.current / pdfProgress.total) * 100)}
              status={pdfProgress.current === pdfProgress.total ? 'success' : 'active'}
              size={8}
              className="progress-status-bar"
              format={(percent) => <span style={{ fontWeight: 600 }}>{percent}%</span>}
            />

            <div className="progress-status-summary">
              <span>
                <strong>Progress:</strong> {pdfProgress?.current || 0} / {pdfProgress?.total || 0}
              </span>
              <span style={{ color: '#52c41a' }}>
                <CheckCircleOutlined /> Success: {pdfProgress?.completed.filter((c) => c.success).length || 0}
              </span>
              <span style={{ color: '#ff4d4f' }}>
                <CloseCircleOutlined /> Failed: {pdfProgress?.completed.filter((c) => !c.success).length || 0}
              </span>
            </div>

            {pdfProgress.current < pdfProgress.total && pdfProgress.currentLetter && (
              <div className="progress-status-current">
                <div className="progress-status-caption">
                  Currently processing...
                </div>
                <div className="progress-status-current-item">
                  Unit {pdfProgress.currentLetter.unit_number} - {pdfProgress.currentLetter.owner_name}
                </div>
              </div>
            )}

            {pdfProgress.completed.length > 0 && (
              <div className="progress-status-list">
              {/* QAB-7: antd `List` is deprecated — plain rows replicate the
                  status list (avatar + title/description) without the warning. */}
              {pdfProgress.completed.map((item, idx) => (
                <div
                  key={`${item.unit_number}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 12,
                    padding: '12px 8px',
                    background: item.success ? '#f6ffed' : '#fff2f0',
                    borderBottom: '1px solid #f0f0f0',
                  }}
                >
                  {item.success ? (
                    <CheckCircleOutlined style={{ color: '#52c41a', fontSize: 16, marginTop: 3 }} />
                  ) : (
                    <CloseCircleOutlined style={{ color: '#ff4d4f', fontSize: 16, marginTop: 3 }} />
                  )}
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      Unit {item.unit_number} - {item.owner_name}
                    </div>
                    <div style={{ fontSize: '12px', color: item.success ? '#389e0d' : '#cf1322' }}>
                      {item.success ? 'Generated successfully' : 'Failed to generate'}
                    </div>
                  </div>
                </div>
              ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <div className="table-scroll-wrapper mobile-card-table">
        <Table
          className="billing-letters-table"
          rowSelection={{
            columnWidth: 46,
            selectedRowKeys,
            onChange: setSelectedRowKeys
          }}
          columns={columns}
          dataSource={filteredLetters}
          rowKey="id"
          loading={loading}
          pagination={{ 
            pageSize: pageSize,
            size: 'small',
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            onShowSizeChange: (_, size) => setPageSize(size)
          }}
          virtual={filteredLetters.length > 100}
          scroll={{ x: 1290, y: filteredLetters.length > 100 ? 620 : undefined }}
          size="small"
          locale={{
            emptyText: (
              <div style={{ padding: '28px 0' }}>
                <p style={{ marginBottom: 4 }}>No maintenance letters for this year yet</p>
                <Text type="secondary">
                  {canWriteLetters
                    ? 'Use "Generate Maintenance Letters" above to create them for the working project.'
                    : 'Letters appear here once generated for the working project.'}
                </Text>
              </div>
            )
          }}
          rowClassName={(record) => {
            const status = getDisplayStatus(record)
            return status === 'Overdue' ? 'overdue-row' : 
                   status === 'Pending' ? 'pending-row' : 
                   status === 'Modified' ? 'modified-row' : 
                   status === 'Generated' ? 'generated-row' : 
                   ''
          }}
          onRow={(record) => ({
            onClick: () => handleShowAddOns(record),
            style: { cursor: 'pointer' }
          })}
        />
      </div>

      <Modal
        title={
          isEditFlow
            ? 'Edit maintenance letter'
            : isNextFyFlow
              ? 'Generate next FY letter'
              : 'Generate maintenance letters'
        }
        open={isModalOpen}
        onOk={handleModalOk}
        onCancel={resetBillingModalState}
        width={720}
        confirmLoading={loading}
        okText={
          isCreateFlow
            ? batchModalStep === 'config'
              ? 'Next: Select Units'
              : 'Generate Maintenance Letters'
            : isEditFlow
              ? 'Save Changes'
              : 'Generate Next FY Letter'
        }
        cancelText="Cancel"
        className="billing-generate-modal mobile-fullscreen-modal mobile-single-column"
      >
        <div className="billing-generate-modal-scroll">
          {isCreateFlow && passedUnitIds.length > 0 && (
            <Alert
              title={`Generating letters for ${passedUnitIds.length} selected unit(s)`}
              type="info"
              showIcon
              icon={<InfoCircleOutlined />}
              style={{ marginBottom: 16 }}
              closable
              onClose={() => setPassedUnitIds([])}
            />
          )}

          {isCreateFlow && (
          <div style={{ marginBottom: 12, padding: '10px 12px', background: '#fafafa', borderRadius: 10 }}>
            <Space size="small" align="center">
              <Button
                type={batchModalStep === 'config' ? 'primary' : 'text'}
                size="small"
                onClick={() => setBatchModalStep('config')}
                style={{ fontWeight: batchModalStep === 'config' ? 600 : 'normal' }}
              >
                1. Configure Letter
              </Button>
              <span style={{ color: '#999' }}>{'->'}</span>
              <Button
                type={batchModalStep === 'units' ? 'primary' : 'text'}
                size="small"
                disabled={!batchProjectId}
                onClick={() => batchProjectId && setBatchModalStep('units')}
                style={{ fontWeight: batchModalStep === 'units' ? 600 : 'normal' }}
              >
                2. Select Units
              </Button>
            </Space>
            <div style={{ marginTop: 6, fontSize: '11.5px', color: '#666' }}>
              {batchModalStep === 'config' 
                ? 'Step 1 of 2: Set letter details (project, FY, dates, add-ons)' 
                : 'Step 2 of 2: Choose which units to generate letters for'}
            </div>
          </div>
          )}

          {!isCreateFlow && (
            <Form
              key={`${billingModalMode}-${currentLetter?.id ?? 'none'}`}
              form={form}
              layout="vertical"
              initialValues={{
                letter_date: isNextFyFlow ? dayjs() : currentLetter?.generated_date ? dayjs(currentLetter.generated_date) : dayjs(),
                due_date: currentLetter?.due_date ? dayjs(currentLetter.due_date) : dayjs().add(15, 'day')
              }}
            >
              <Alert
                type={isEditFlow ? 'info' : 'success'}
                showIcon
                style={{ marginBottom: 16 }}
                title={isEditFlow ? 'Editing the current letter' : `Creating a new letter for FY ${batchFinancialYear}`}
                description={
                  isEditFlow
                    ? 'This updates only the selected letter. Project, unit, and financial year stay locked to protect billing history.'
                    : 'This creates a new maintenance letter for the next financial year. The current letter stays unchanged.'
                }
              />

              <Row gutter={[16, 8]}>
                <Col xs={24} md={12}>
                  <Form.Item label="Project">
                    <Input value={getProjectDisplayName(currentLetter?.project_id, currentLetter?.project_name)} readOnly />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item label="Unit">
                    <Input value={currentLetter ? `${currentLetter.unit_number || '-'} - ${currentLetter.owner_name || 'No owner assigned'}` : '-'} readOnly />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item label={isEditFlow ? 'Financial Year' : 'Source Financial Year'}>
                    <Input value={currentLetter?.financial_year || '-'} readOnly />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item label={isEditFlow ? 'Current Balance Due' : 'Target Financial Year'}>
                    <Input
                      value={
                        isEditFlow
                          ? `Rs. ${currentLetter ? Math.round(getLetterBalanceDue(currentLetter)).toLocaleString() : '0'}`
                          : batchFinancialYear || '-'
                      }
                      readOnly
                    />
                  </Form.Item>
                </Col>

                {isNextFyFlow && batchProjectId && batchFinancialYear && (
                  <Col span={24}>
                    <Alert
                      type={projectSetupSummary?.ready_for_letters ? 'success' : projectSetupSummary?.blockers?.length ? 'error' : 'info'}
                      showIcon
                      title={
                        setupSummaryLoading ? 'Checking project setup...' :
                        !projectSetupSummary ? 'Validating project setup for the target year.' :
                        projectSetupSummary.ready_for_letters ? 'Project setup is ready for the target FY' :
                        'Project setup incomplete for the target FY'
                      }
                      description={
                        projectSetupSummary && !projectSetupSummary.ready_for_letters ? (
                          <div style={{ fontSize: 12, marginTop: 4 }}>
                            <div style={{ color: '#cf1322' }}>
                              Missing: {projectSetupSummary.blockers.slice(0, 2).join(', ')}
                              {projectSetupSummary.blockers.length > 2 ? ` +${projectSetupSummary.blockers.length - 2} more` : ''}
                            </div>
                          </div>
                        ) : null
                      }
                      action={
                        projectSetupSummary && !projectSetupSummary.ready_for_letters && batchProjectId ? (
                          <Button size="small" type="primary" onClick={handleOpenProjectSetupFix}>
                            {getProjectSetupAction(projectSetupSummary, batchProjectId).label}
                          </Button>
                        ) : undefined
                      }
                    />
                    {rateDueDateHint && (
                      <Alert
                        type="info"
                        showIcon
                        title={rateDueDateHint}
                        style={{ marginTop: 8 }}
                      />
                    )}
                  </Col>
                )}

                {isNextFyFlow && (
                  <Col xs={24} md={12}>
                    <Form.Item
                      name="letter_date"
                      label="Letter Date"
                      rules={[{ required: true, message: 'Please select letter date' }]}
                    >
                      <DatePicker style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                )}

                <Col xs={24} md={12}>
                  <Form.Item
                    name="due_date"
                    label="Due Date"
                    rules={[{ required: true, message: 'Please select due date' }]}
                  >
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                </Col>

                <Col span={24}>
                  <Divider style={{ margin: '8px 0' }}>
                    <span>Add-ons</span>
                  </Divider>
                </Col>

                <Col span={24}>
                  <Form.List name="add_ons">
                    {(fields, { add, remove }) => (
                      <>
                        {fields.map(({ key, name, ...restField }) => (
                          <Row key={key} gutter={[8, 8]} align="middle" style={{ marginBottom: 8 }}>
                            <Form.Item {...restField} name={[name, 'id']} hidden>
                              <Input />
                            </Form.Item>
                            <Col xs={24} sm={8}>
                              <Form.Item
                                {...restField}
                                name={[name, 'addon_name']}
                                rules={[{ required: true, message: 'Name required' }]}
                                style={{ marginBottom: 0 }}
                              >
                                <Input placeholder="Addon Name (e.g. Penalty)" style={{ width: '100%' }} />
                              </Form.Item>
                            </Col>
                            <Col xs={24} sm={6}>
                              <Form.Item
                                {...restField}
                                name={[name, 'addon_amount']}
                                rules={[{ required: true, message: 'Amount required' }]}
                                style={{ marginBottom: 0 }}
                              >
                                <InputNumber placeholder="Amount" style={{ width: '100%' }} prefix="Rs. " />
                              </Form.Item>
                            </Col>
                            <Col xs={24} sm={8}>
                              <Form.Item
                                {...restField}
                                name={[name, 'remarks']}
                                style={{ marginBottom: 0 }}
                              >
                                <Input placeholder="Remarks" style={{ width: '100%' }} />
                              </Form.Item>
                            </Col>
                            <Col xs={24} sm={2} style={{ textAlign: 'center' }}>
                              <Button
                                type="text"
                                danger
                                onClick={() => remove(name)}
                                icon={<DeleteOutlined />}
                              />
                            </Col>
                          </Row>
                        ))}
                        <Form.Item style={{ marginBottom: 0 }}>
                          <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>
                            Add Item
                          </Button>
                        </Form.Item>
                      </>
                    )}
                  </Form.List>
                </Col>
              </Row>
            </Form>
          )}

          {isCreateFlow && (batchModalStep === 'config' ? (
            <Form
            key={currentLetter ? `edit-${currentLetter.id}` : 'create'}
            form={form}
            layout="vertical"
            onValuesChange={(changedValues, allValues) => {
              if (Object.prototype.hasOwnProperty.call(changedValues, 'project_id')) {
                setBatchProjectId((allValues.project_id as number | undefined) ?? null)
              }
              if (Object.prototype.hasOwnProperty.call(changedValues, 'financial_year')) {
                setBatchFinancialYear((allValues.financial_year as string | undefined) ?? null)
              }
            }}
            initialValues={
              currentLetter 
                ? {
                    project_id: currentLetter.project_id,
                    financial_year: currentLetter.financial_year,
                    letter_date: currentLetter.generated_date ? dayjs(currentLetter.generated_date) : dayjs(),
                    due_date: currentLetter.due_date ? dayjs(currentLetter.due_date) : dayjs().add(15, 'day')
                  }
                : {
                    letter_date: dayjs(),
                    due_date: dayjs().add(15, 'day'),
                    financial_year: selectedYear || defaultFY
                  }
            }
          >
            <Row gutter={[16, 8]}>
              <Col xs={24} md={12}>
                <Form.Item
                  name="project_id"
                  label="Select Project"
                  rules={[{ required: true, message: 'Please select project' }]}
                >
                  <Select className="app-combobox" placeholder="Select a project">
                    {projects.map((p) => (
                      <Option key={p.id} value={p.id}>
                        {p.project_code ? `${p.project_code} - ${p.name}` : p.name}
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
              </Col>

              <Col xs={24} md={12}>
                <Form.Item
                  name="financial_year"
                  label="Financial Year"
                  extra={`Working FY: ${defaultFY}. Default selection uses this year.`}
                  rules={[
                    { required: true, message: 'Please select financial year' },
                    {
                      validator: (_, value) => {
                        if (!value || isValidFinancialYear(value)) {
                          return Promise.resolve()
                        }
                        return Promise.reject(new Error('Format must be YYYY-YY (e.g., 2024-25)'))
                      }
                    }
                  ]}
                >
                  <Select
                    className="app-combobox"
                    placeholder="Select Financial Year"
                    showSearch
                    optionFilterProp="children"
                  >
                    {uniqueYears.map((year) => (
                      <Option key={year} value={year}>
                        {year === defaultFY
                            ? `${year} (Working)`
                          : year === upcomingFY
                            ? `${year} (Upcoming)`
                            : year}
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
              </Col>

              {batchProjectId && batchFinancialYear && (
                <Col span={24}>
                  <Alert
                    type={projectSetupSummary?.ready_for_letters ? 'success' : projectSetupSummary?.blockers?.length ? 'error' : 'info'}
                    showIcon
                    title={
                      setupSummaryLoading ? 'Checking project setup...' :
                      !projectSetupSummary ? 'Select project and financial year to validate setup.' :
                      projectSetupSummary.ready_for_letters ? '✓ Project setup is ready' :
                      '✗ Project setup incomplete'
                    }
                    description={
                      projectSetupSummary && !projectSetupSummary.ready_for_letters ? (
                        <div style={{ fontSize: 12, marginTop: 4 }}>
                          <div style={{ color: '#cf1322' }}>
                            Missing: {projectSetupSummary.blockers.slice(0, 2).join(', ')}
                            {projectSetupSummary.blockers.length > 2 ? ` +${projectSetupSummary.blockers.length - 2} more` : ''}
                          </div>
                        </div>
                      ) : null
                    }
                    action={
                      projectSetupSummary && !projectSetupSummary.ready_for_letters ? (
                        <Button size="small" type="primary" onClick={handleOpenProjectSetupFix}>
                          {getProjectSetupAction(projectSetupSummary, batchProjectId).label}
                        </Button>
                      ) : undefined
                    }
                  />
                  {rateDueDateHint && (
                    <Alert
                      type="info"
                      showIcon
                      title={rateDueDateHint}
                      style={{ marginTop: 8 }}
                    />
                  )}
                </Col>
              )}

              <Col xs={24} md={12}>
                <Form.Item
                  name="letter_date"
                  label="Letter Date"
                  rules={[{ required: true, message: 'Please select letter date' }]}
                >
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              </Col>

              <Col xs={24} md={12}>
                <Form.Item
                  name="due_date"
                  label="Due Date"
                  rules={[{ required: true, message: 'Please select due date' }]}
                >
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              </Col>

              <Col span={24}>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 8 }}
                  title="Manual flow"
                  description="Pick a project and year, confirm the dates, add charges if needed, then choose units."
                />
              </Col>

              <Col span={24}>
                <Divider style={{ margin: '8px 0' }}>
                  <Space>
                    <span>Add-ons (Optional)</span>
                    <Button
                      size="small"
                      icon={<CopyOutlined />}
                      loading={copyingAddOns}
                      onClick={handleCopyFromPreviousYear}
                      disabled={!batchProjectId || !batchFinancialYear}
                    >
                      Copy from Previous Year
                    </Button>
                  </Space>
                </Divider>
              </Col>

              <Col span={24}>
                <Form.List name="add_ons">
                  {(fields, { add, remove }) => (
                    <>
                      {fields.map(({ key, name, ...restField }) => (
                        <Row key={key} gutter={[8, 8]} align="middle" style={{ marginBottom: 8 }}>
                          <Form.Item {...restField} name={[name, 'id']} hidden>
                            <Input />
                          </Form.Item>
                          <Col xs={24} sm={8}>
                            <Form.Item
                              {...restField}
                              name={[name, 'addon_name']}
                              rules={[{ required: true, message: 'Name required' }]}
                              style={{ marginBottom: 0 }}
                            >
                              <Input
                                placeholder="Addon Name (e.g. Penalty)"
                                style={{ width: '100%' }}
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} sm={6}>
                            <Form.Item
                              {...restField}
                              name={[name, 'addon_amount']}
                              rules={[{ required: true, message: 'Amount required' }]}
                              style={{ marginBottom: 0 }}
                            >
                              <InputNumber
                                placeholder="Amount"
                                style={{ width: '100%' }}
                                prefix="Rs. "
                              />
                            </Form.Item>
                          </Col>
                          <Col xs={24} sm={8}>
                            <Form.Item
                              {...restField}
                              name={[name, 'remarks']}
                              style={{ marginBottom: 0 }}
                            >
                              <Input placeholder="Remarks" style={{ width: '100%' }} />
                            </Form.Item>
                          </Col>
                          <Col xs={24} sm={2} style={{ textAlign: 'center' }}>
                            <Button
                              type="text"
                              danger
                              onClick={() => remove(name)}
                              icon={<DeleteOutlined />}
                            />
                          </Col>
                        </Row>
                      ))}
                      <Form.Item style={{ marginBottom: 0 }}>
                        <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>
                          Add Item
                        </Button>
                      </Form.Item>
                    </>
                  )}
                </Form.List>
              </Col>
            </Row>
            </Form>
          ) : (
            <>
            <Alert
              title="Choose units, or leave blank to use all eligible units in the filtered list."
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
            />
            {!unitsLoading && projectUnits.length === 0 && (
              <Alert
                title="No units available for this project"
                description="Add units before generating letters."
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
              />
            )}
            {alreadyBilledUnitIds.size > 0 && (
              <Alert
                title={`${alreadyBilledUnitIds.size} unit${alreadyBilledUnitIds.size !== 1 ? 's' : ''} already have letters for FY ${batchFinancialYear}. They are marked "Already billed" below.`}
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
              />
            )}
            <Space
              wrap
              style={{ width: '100%', marginBottom: 12, justifyContent: 'space-between' }}
              size="middle"
              align="center"
            >
              <Space wrap size="middle">
                <Input
                  className="app-search-field"
                  placeholder="Search unit / owner..."
                  prefix={<SearchOutlined />}
                  style={{ width: 260 }}
                  value={unitSearchText}
                  onChange={(e) => setUnitSearchText(e.target.value)}
                  allowClear
                />
                <Select
                  value={unitSelectionStatusFilter}
                  onChange={(value) => setUnitSelectionStatusFilter(value)}
                  className="app-combobox"
                  style={{ minWidth: 170 }}
                  options={[
                    { value: 'all', label: `All Units (${projectUnits.length})` },
                    { value: 'ready', label: `Ready to Generate (${readyToGenerateCount})` },
                    { value: 'billed', label: `Already Billed (${alreadyBilledUnitIds.size})` }
                  ]}
                />
                <Button
                  onClick={() => setSelectedUnitIds(selectableProjectUnitIds)}
                  disabled={selectableProjectUnitIds.length === 0}
                >
                  Select Eligible
                </Button>
                <Button
                  onClick={() => setSelectedUnitIds([])}
                  disabled={selectedUnitIds.length === 0}
                >
                  Clear
                </Button>
              </Space>
              <div className="billing-unit-selection-summary">
                <Text type="secondary">
                  Selected: {selectedEligibleCount} / {readyToGenerateCount} eligible
                </Text>
                <Text type="secondary">
                  Showing: {filteredProjectUnits.length} of {projectUnits.length} units
                </Text>
              </div>
            </Space>
            <div className="billing-unit-selection-table">
              <Table
                size="small"
                loading={unitsLoading}
                dataSource={filteredProjectUnits}
                rowKey="id"
                pagination={{
                  current: unitSelectionPage,
                  pageSize: unitSelectionPageSize,
                  total: filteredProjectUnits.length,
                  showSizeChanger: true,
                  showQuickJumper: filteredProjectUnits.length > unitSelectionPageSize * 4,
                  pageSizeOptions: [8, 12, 20, 50, 100],
                  onChange: (page, size) => {
                    setUnitSelectionPage(page)
                    if (size !== unitSelectionPageSize) {
                      setUnitSelectionPageSize(size)
                    }
                  },
                  showTotal: (total, range) => `${range[0]}-${range[1]} of ${total} units`,
                  size: 'small'
                }}
                scroll={{ y: 240 }}
                rowSelection={{
                  selectedRowKeys: selectedUnitIds,
                  onChange: (keys) => setSelectedUnitIds(keys as number[]),
                  getCheckboxProps: (record) => ({
                    disabled: alreadyBilledUnitIds.has(record.id as number)
                  })
                }}
                columns={[
                  { title: 'Unit', dataIndex: 'unit_number', key: 'unit_number', width: 90 },
                  { title: 'Owner', dataIndex: 'owner_name', key: 'owner_name', ellipsis: true },
                  {
                    title: 'Status',
                    key: 'billed_status',
                    width: 176,
                    className: 'billing-unit-status-column',
                    render: (_: unknown, record: Unit) =>
                      alreadyBilledUnitIds.has(record.id as number) ? (
                        <Tag className="billing-unit-status-tag billing-unit-status-tag-billed" icon={<CheckCircleOutlined />}>
                          Already billed
                        </Tag>
                      ) : (
                        <Tag className="billing-unit-status-tag billing-unit-status-tag-ready" icon={<ClockCircleOutlined />}>
                          Ready to generate
                        </Tag>
                      )
                  }
                ]}
                rowClassName={(record) =>
                  alreadyBilledUnitIds.has(record.id as number)
                    ? 'billing-unit-row billing-unit-row-billed'
                    : 'billing-unit-row billing-unit-row-ready'
                }
              />
            </div>
            </>
          ))}
        </div>
      </Modal>

      <Modal
        title={`Letter Breakdown for ${currentLetter?.unit_number} (${currentLetter?.financial_year})`}
        open={addOnsModalVisible}
        onCancel={handleCloseBreakdownModal}
        destroyOnHidden
        width={900}
        footer={null}
        className="mobile-fullscreen-modal letter-breakdown-modal"
      >
        {addOnsModalLoading ? (
          <div className="letter-breakdown-loading">
            <Spin />
          </div>
        ) : (
          <div className="letter-breakdown-shell">
            {currentLetterCalculation && currentLetter && (
              <>
                <Row gutter={[12, 12]} className="letter-breakdown-kpis">
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small" className="letter-breakdown-card">
                      <div className="letter-breakdown-label">Current Maintenance</div>
                      <div className="letter-breakdown-value">
                        {formatCurrency(currentMaintenanceAmount)}
                      </div>
                    </Card>
                  </Col>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small" className="letter-breakdown-card">
                      <div className="letter-breakdown-label">Previous Arrears</div>
                      <div className="letter-breakdown-value">
                        {formatCurrency(previousArrearsTotal)}
                      </div>
                    </Card>
                  </Col>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small" className="letter-breakdown-card">
                      <div className="letter-breakdown-label">Add-ons</div>
                      <div className="letter-breakdown-value">
                        {formatCurrency(directAddOnsTotal)}
                      </div>
                    </Card>
                  </Col>
                  <Col xs={24} sm={12} md={6}>
                    <Card size="small" className="letter-breakdown-card">
                      <div className="letter-breakdown-label">Payable Before Due Date</div>
                      <div className="letter-breakdown-value">
                        {formatCurrency(finalPayableAmount)}
                      </div>
                      {afterDueAmount > finalPayableAmount && (
                        <div className="letter-breakdown-note">
                          <span>After Due: {formatCurrency(afterDueAmount)}</span>
                        </div>
                      )}
                    </Card>
                  </Col>
                </Row>

                <div className="letter-breakdown-section">
                  <div className="letter-breakdown-section-heading">
                    <div className="letter-breakdown-section-title">Current Bill</div>
                    <div className="letter-breakdown-section-subtitle">
                      This year&apos;s maintenance items for the selected letter.
                    </div>
                  </div>
                  <Table
                    className="letter-breakdown-table"
                    size="small"
                    pagination={false}
                    rowKey="key"
                    dataSource={currentBillRows}
                    columns={[
                      { title: 'Item', dataIndex: 'item', key: 'item', width: 220 },
                      { title: 'Details', dataIndex: 'details', key: 'details' },
                      {
                        title: 'Amount',
                        dataIndex: 'amount',
                        key: 'amount',
                        align: 'right',
                        width: 150,
                        render: (value: number) => formatCurrency(value)
                      }
                    ]}
                  />
                  <div className="letter-breakdown-summary">
                    <div className="letter-breakdown-summary-row">
                      <span>Current Maintenance</span>
                      <strong>{formatCurrency(currentMaintenanceAmount)}</strong>
                    </div>
                    <div className="letter-breakdown-summary-row">
                      <span>Add-ons</span>
                      <strong>{formatCurrency(directAddOnsTotal)}</strong>
                    </div>
                    <div className="letter-breakdown-summary-row">
                      <span>Previous Arrears</span>
                      <strong>{formatCurrency(previousArrearsTotal)}</strong>
                    </div>
                    {discountAmount > 0 && (
                      <div className="letter-breakdown-summary-row">
                        <span>Discount</span>
                        <strong>- {formatCurrency(discountAmount)}</strong>
                      </div>
                    )}
                    <div className="letter-breakdown-summary-row is-final">
                      <span>Payable Before Due Date</span>
                      <strong>{formatCurrency(finalPayableAmount)}</strong>
                    </div>
                    {afterDueAmount > finalPayableAmount && (
                      <div className="letter-breakdown-summary-note">
                        <span>Payable After Due Date</span>
                        <strong>{formatCurrency(afterDueAmount)}</strong>
                      </div>
                    )}
                  </div>
                </div>

                {carriedForwardRows.length > 0 && (
                  <div className="letter-breakdown-section">
                    <Collapse
                      defaultActiveKey={previousArrearsTotal > 0 ? ['previous-arrears'] : []}
                      ghost
                      className="letter-breakdown-collapse"
                      items={[
                        {
                          key: 'previous-arrears',
                          label: (
                            <div className="letter-breakdown-collapse-label">
                              <div>
                                <div className="letter-breakdown-section-title">Previous Arrears</div>
                                <div className="letter-breakdown-section-subtitle">
                                  Year-wise arrears details.
                                </div>
                              </div>
                              <strong className="letter-breakdown-collapse-value">
                                {formatCurrency(previousArrearsTotal)}
                              </strong>
                            </div>
                          ),
                          children: (
                            <div className="letter-breakdown-collapse-content">
                              {carriedForwardRows.length === 1 ? (
                                <div className="letter-breakdown-arrears-strip">
                                  <div className="letter-breakdown-arrears-cell">
                                    <span className="letter-breakdown-arrears-label">Year</span>
                                    <strong>{carriedForwardRows[0].financialYear}</strong>
                                  </div>
                                  <div className="letter-breakdown-arrears-cell">
                                    <span className="letter-breakdown-arrears-label">Outstanding</span>
                                    <strong>{formatCurrency(carriedForwardRows[0].outstanding)}</strong>
                                  </div>
                                  <div className="letter-breakdown-arrears-cell">
                                    <span className="letter-breakdown-arrears-label">
                                      {currentLetterCalculation.penalty_label || 'Penalty'}
                                    </span>
                                    <strong>{formatCurrency(carriedForwardRows[0].penalty)}</strong>
                                  </div>
                                  <div className="letter-breakdown-arrears-cell">
                                    <span className="letter-breakdown-arrears-label">Total</span>
                                    <strong>{formatCurrency(carriedForwardRows[0].total)}</strong>
                                  </div>
                                </div>
                              ) : (
                                <Table
                                  className="letter-breakdown-table"
                                  size="small"
                                  pagination={false}
                                  rowKey="key"
                                  dataSource={carriedForwardRows}
                                  columns={[
                                    {
                                      title: 'Year',
                                      dataIndex: 'financialYear',
                                      key: 'financialYear',
                                      width: 140
                                    },
                                    {
                                      title: 'Outstanding',
                                      dataIndex: 'outstanding',
                                      key: 'outstanding',
                                      align: 'right',
                                      width: 140,
                                      render: (value: number) => formatCurrency(value)
                                    },
                                    {
                                      title: currentLetterCalculation.penalty_label || 'Penalty',
                                      dataIndex: 'penalty',
                                      key: 'penalty',
                                      align: 'right',
                                      width: 140,
                                      render: (value: number) => formatCurrency(value)
                                    },
                                    {
                                      title: 'Total',
                                      dataIndex: 'total',
                                      key: 'total',
                                      align: 'right',
                                      width: 150,
                                      render: (value: number) => <strong>{formatCurrency(value)}</strong>
                                    }
                                  ]}
                                />
                              )}

                              {showSourceHistory && sourceHistoryRows.length > 0 && (
                                <>
                                  <div className="letter-breakdown-subsection">
                                    <div className="letter-breakdown-subsection-title">
                                      Source Years Merged Into Previous Year
                                    </div>
                                    <div className="letter-breakdown-subsection-note">
                                      Older arrears up to 2025-26 were already consolidated into the previous year, so upcoming years carry that previous year forward as one balance.
                                    </div>
                                  </div>
                                  <Table
                                    className="letter-breakdown-table"
                                    size="small"
                                    pagination={false}
                                    rowKey="key"
                                    dataSource={sourceHistoryRows}
                                    columns={[
                                      {
                                        title: 'Original Year',
                                        dataIndex: 'financialYear',
                                        key: 'financialYear',
                                        width: 140
                                      },
                                      {
                                        title: 'Outstanding',
                                        dataIndex: 'outstanding',
                                        key: 'outstanding',
                                        align: 'right',
                                        width: 140,
                                        render: (value: number) => formatCurrency(value)
                                      },
                                      {
                                        title: currentLetterCalculation.penalty_label || 'Penalty',
                                        dataIndex: 'penalty',
                                        key: 'penalty',
                                        align: 'right',
                                        width: 140,
                                        render: (value: number) => formatCurrency(value)
                                      },
                                      {
                                        title: 'Total',
                                        dataIndex: 'total',
                                        key: 'total',
                                        align: 'right',
                                        width: 150,
                                        render: (value: number) => <strong>{formatCurrency(value)}</strong>
                                      }
                                    ]}
                                  />
                                </>
                              )}
                            </div>
                          )
                        }
                      ]}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

const BillingPage: React.FC = () => (
  <Suspense fallback={<div style={{ padding: 40, textAlign: 'center' }}>Loading...</div>}>
    <BillingPageContent />
  </Suspense>
)

export default BillingPage
