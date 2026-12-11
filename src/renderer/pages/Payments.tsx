import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { apiBridge } from '../services/apiBridge'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Table,
  Button,
  Space,
  Modal,
  Form,
  Select,
  DatePicker,
  Input,
  InputNumber,
  Tag,
  Typography,
  Divider,
  Card,
  DividerProps,
  Progress,
  Alert,
  Row,
  Col,
  Spin
} from 'antd'
import {
  PlusOutlined,
  DeleteOutlined,
  PrinterOutlined,
  EditOutlined,
  FolderOpenOutlined,
  DownloadOutlined,
  TableOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import { Project, Unit, Payment, MaintenanceLetter } from '@preload/types'
import { showCompletionWithNextStep } from '../utils/workflowGuidance'
import {
  formatFinancialYear,
  getUpcomingFinancialYear
} from '../utils/financialYear'
import { appMessage as message } from '../utils/appMessage'
import ActionMenuButton from '../components/shared/ActionMenuButton'
import FilterPanel, {
  createSearchFilter,
  createSelectFilter
} from '../components/shared/FilterPanel'
import { useWorkingFinancialYear } from '../context/WorkingFinancialYearContext'
import { useWorkingProject } from '../context/WorkingProjectContext'
import { useFinancialYear } from '../context/FinancialYearContext'
import { useHybridFilters } from '../hooks/usePersistedFilters'

const { Title, Text } = Typography
const { Option } = Select

interface BulkPaymentEntry {
  unit_id: number
  project_id: number
  unit_number: string
  owner_name: string
  payment_amount: number
  payment_mode: string
  payment_date: dayjs.Dayjs
  has_matching_letter: boolean
  matched_letter_id?: number
  matched_letter_amount?: number
  matched_balance_due?: number
  amount_source: 'empty' | 'letter' | 'manual'
}

interface ReceiptProgress {
  current: number
  total: number
}

interface BulkPaymentSharedValues {
  paymentDate: dayjs.Dayjs
  financialYear: string
  paymentMode: string
  referenceNumber?: string
  remarks?: string
}

const Payments: React.FC = () => {
  const { workingFY } = useWorkingFinancialYear()
  const { workingProjectId } = useWorkingProject()
  const { financialYear: globalFY, availableYears } = useFinancialYear()
  const navigate = useNavigate()
  const location = useLocation()
  const [payments, setPayments] = useState<Payment[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [units, setUnits] = useState<Unit[]>([])
  const [letters, setLetters] = useState<MaintenanceLetter[]>([])
  const [loading, setLoading] = useState(false)
  const [pageSize, setPageSize] = useState(10)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isPreviewOpen, setIsPreviewOpen] = useState(false)
  const [previewData, setPreviewData] = useState<{
    payment: Partial<Payment>
    unit: Unit | null
    project: Project | null
    letter: MaintenanceLetter | null
    receiptNumber: string
  } | null>(null)
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false)
  const [bulkModalStep, setBulkModalStep] = useState<'config' | 'units'>('config')
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null)

  // Persisted filters: selectedFY in URL (shareable), searchText in localStorage
  const [filters, setFilter, clearFilters] = useHybridFilters(
    {
      selectedFY: globalFY,
      searchText: '',
      selectedMode: null
    },
    {
      persistToUrl: ['selectedFY'],
      persistToStorage: ['searchText', 'selectedMode']
    }
  )

  const { selectedFY, searchText, selectedMode } = filters

  const defaultFY = workingFY
  const upcomingFY = getUpcomingFinancialYear(defaultFY)

  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([])
  const [form] = Form.useForm()
  const [bulkForm] = Form.useForm()
  // Watch project_id from payment form to filter unit dropdown
  const formProjectId = Form.useWatch('project_id', form)
  const formUnitId = Form.useWatch('unit_id', form)
  const formLetterId = Form.useWatch('letter_id', form)
  const formFinancialYear = Form.useWatch('financial_year', form)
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
    (letter?: MaintenanceLetter | null): number => {
      if (!letter) {
        return 0
      }

      const receivedAmount = letter.id ? receivedPaymentsByLetterId.get(letter.id) || 0 : 0
      return Math.max(0, (letter.final_amount || 0) - receivedAmount)
    },
    [receivedPaymentsByLetterId]
  )
  const isGeneratedLetter = useCallback(
    (letter: MaintenanceLetter): boolean =>
      Boolean(letter.generated_date && dayjs(letter.generated_date).isValid()),
    []
  )
  const availableLettersForForm = useMemo(
    () =>
      letters.filter((letter) => {
        if (formProjectId && letter.project_id !== formProjectId) {
          return false
        }
        if (formFinancialYear && letter.financial_year !== formFinancialYear) {
          return false
        }
        if (getLetterBalanceDue(letter) <= 0 && letter.id !== formLetterId) {
          return false
        }
        if (!isGeneratedLetter(letter) && letter.id !== formLetterId) {
          return false
        }
        if (letter.status === 'Paid' && letter.unit_id !== formUnitId && letter.id !== formLetterId) {
          return false
        }
        return true
      }),
    [formFinancialYear, formLetterId, formProjectId, formUnitId, getLetterBalanceDue, isGeneratedLetter, letters]
  )
  const availableUnitIdsForForm = useMemo(
    () =>
      new Set(
        availableLettersForForm
          .map((letter) => Number(letter.unit_id))
          .filter((unitId) => Number.isFinite(unitId))
      ),
    [availableLettersForForm]
  )
  const filteredUnitsForForm = useMemo(
    () =>
      units.filter((unit) => {
        if (formProjectId && unit.project_id !== formProjectId) {
          return false
        }

        const unitId = Number(unit.id)
        if (!Number.isFinite(unitId)) {
          return false
        }

        if (unitId === formUnitId) {
          return true
        }

        return availableUnitIdsForForm.has(unitId)
      }),
    [availableUnitIdsForForm, formProjectId, formUnitId, units]
  )
  const [bulkPayments, setBulkPayments] = useState<BulkPaymentEntry[]>([])
  const [bulkProject, setBulkProject] = useState<number | null>(null)
  const [bulkSelectedFinancialYear, setBulkSelectedFinancialYear] = useState(defaultFY)
  const [bulkSharedValues, setBulkSharedValues] = useState<BulkPaymentSharedValues>({
    paymentDate: dayjs(),
    financialYear: defaultFY,
    paymentMode: 'Transfer',
    referenceNumber: undefined,
    remarks: undefined
  })
  const [bulkTablePageSize, setBulkTablePageSize] = useState(15)
  const [generatingReceipts, setGeneratingReceipts] = useState(false)
  const [receiptProgress, setReceiptProgress] = useState<ReceiptProgress | null>(null)
  const [receiptTaskId, setReceiptTaskId] = useState<string | null>(null)
  const [lastAutoFilledAmount, setLastAutoFilledAmount] = useState<number | null>(null)
  const [lastAutoFillKey, setLastAutoFillKey] = useState<string | null>(null)
  const [receiptPreviewVisible, setReceiptPreviewVisible] = useState(false)
  const [receiptPreviewLoading, setReceiptPreviewLoading] = useState(false)
  const [currentReceiptPayment, setCurrentReceiptPayment] = useState<Payment | null>(null)
  const yearMatchedLetters = useMemo(() => {
    if (!formUnitId || !formFinancialYear) {
      return []
    }

    return letters
      .filter(
        (letter) =>
          letter.unit_id === formUnitId &&
          letter.financial_year === formFinancialYear &&
          isGeneratedLetter(letter)
      )
      .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
  }, [formFinancialYear, formUnitId, isGeneratedLetter, letters])

  const autoFillPaymentLetter = useMemo(() => {
    const unpaidLetters = yearMatchedLetters.filter((letter) => getLetterBalanceDue(letter) > 0)
    if (unpaidLetters.length > 0) {
      return unpaidLetters[0]
    }
    if (yearMatchedLetters.length > 0) {
      return yearMatchedLetters[0]
    }
    return null
  }, [getLetterBalanceDue, yearMatchedLetters])

  const suggestedPaymentLetter = useMemo(() => {
    if (formLetterId) {
      return letters.find((letter) => letter.id === formLetterId) || null
    }

    if (autoFillPaymentLetter) {
      return autoFillPaymentLetter
    }

    const unpaidLetter =
      yearMatchedLetters.find((letter) => getLetterBalanceDue(letter) > 0) || yearMatchedLetters[0]

    return unpaidLetter || null
  }, [autoFillPaymentLetter, formLetterId, getLetterBalanceDue, letters, yearMatchedLetters])

  const suggestedPaymentAmount = suggestedPaymentLetter ? getLetterBalanceDue(suggestedPaymentLetter) : null

  const getBulkMatchingLetter = useCallback(
    (unitId: number, financialYear?: string | null) => {
      const normalizedFY = financialYear || undefined
      return letters
        .filter(
          (letter) =>
            letter.unit_id === unitId &&
            isGeneratedLetter(letter) &&
            (!normalizedFY || letter.financial_year === normalizedFY)
        )
        .filter((letter) => getLetterBalanceDue(letter) > 0)
        .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))[0]
    },
    [getLetterBalanceDue, isGeneratedLetter, letters]
  )

  const createBulkPaymentEntry = useCallback(
    (
      unit: Unit,
      options: {
        financialYear?: string | null
        paymentMode: string
        paymentDate: dayjs.Dayjs
      }
    ): BulkPaymentEntry => {
      const matchedLetter = getBulkMatchingLetter(unit.id as number, options.financialYear)
      const matchedAmount = matchedLetter?.final_amount ?? 0
      const matchedBalanceDue = matchedLetter ? getLetterBalanceDue(matchedLetter) : 0
      return {
        unit_id: unit.id as number,
        project_id: unit.project_id,
        unit_number: unit.unit_number,
        owner_name: unit.owner_name,
        payment_amount: matchedBalanceDue,
        payment_mode: options.paymentMode,
        payment_date: options.paymentDate,
        has_matching_letter: Boolean(matchedLetter && matchedBalanceDue > 0),
        matched_letter_id: matchedLetter?.id,
        matched_letter_amount: matchedAmount || undefined,
        matched_balance_due: matchedBalanceDue || undefined,
        amount_source: matchedLetter ? 'letter' : 'empty'
      }
    },
    [getBulkMatchingLetter, getLetterBalanceDue]
  )

  const buildBulkPaymentEntries = useCallback(
    (projectId: number, financialYear?: string | null): BulkPaymentEntry[] => {
      const projectUnits = units.filter((u) => u.project_id === projectId)
      const paymentMode = bulkSharedValues.paymentMode || 'Transfer'
      const paymentDate = bulkSharedValues.paymentDate || dayjs()

      return projectUnits
        .map((unit) =>
          createBulkPaymentEntry(unit, {
            financialYear,
            paymentMode,
            paymentDate
          })
        )
        .filter((entry) => entry.has_matching_letter)
    },
    [bulkSharedValues.paymentDate, bulkSharedValues.paymentMode, createBulkPaymentEntry, units]
  )

  useEffect(() => {
    if (!isModalOpen) {
      setLastAutoFilledAmount(null)
      setLastAutoFillKey(null)
      return
    }
  }, [isModalOpen])

  useEffect(() => {
    if (!isModalOpen || editingPayment) {
      return
    }

    const sourceLetter = formLetterId
      ? letters.find((letter) => letter.id === formLetterId) || null
      : autoFillPaymentLetter

    if (!sourceLetter) {
      return
    }

    const currentAmount = form.getFieldValue('payment_amount')
    const nextAmount = getLetterBalanceDue(sourceLetter)
    const nextKey = formLetterId
      ? `letter:${sourceLetter.id ?? 'none'}`
      : `${formUnitId ?? 'none'}:${formFinancialYear ?? 'none'}:${sourceLetter.id ?? 'none'}`
    const shouldAutofill =
      nextKey !== lastAutoFillKey ||
      currentAmount === undefined ||
      currentAmount === null ||
      currentAmount === '' ||
      currentAmount === 0 ||
      currentAmount === lastAutoFilledAmount

    if (shouldAutofill) {
      form.setFieldsValue({ payment_amount: nextAmount })
      setLastAutoFilledAmount(nextAmount)
      setLastAutoFillKey(nextKey)
    }
  }, [
    autoFillPaymentLetter,
    editingPayment,
    form,
    formFinancialYear,
    formLetterId,
    formUnitId,
    isModalOpen,
    lastAutoFillKey,
    lastAutoFilledAmount,
    getLetterBalanceDue,
    letters
  ])

  const fetchData = async (): Promise<void> => {
    setLoading(true)
    try {
      const [paymentsData, projectsData] = await Promise.all([
        apiBridge.payments.getAll(),
        apiBridge.projects.getAll()
      ])
      setPayments(paymentsData)
      setProjects(projectsData)
      setSelectedRowKeys([])
    } catch (error) {
      console.error('Failed to fetch data:', error)
      message.error('Could not load payments')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchData()
  }, [])

  useEffect(() => {
    const loadReferenceData = async (): Promise<void> => {
      try {
        const [unitsData, lettersData] = await Promise.all([
          apiBridge.units.getAll(),
          apiBridge.letters.getAll()
        ])
        setUnits(unitsData)
        setLetters(lettersData)
      } catch (error) {
        console.error('Failed to fetch payment reference data:', error)
        message.error('Could not load units for this project')
      }
    }

    void loadReferenceData()
  }, [])

  useEffect(() => {
    // Handle navigation shortcuts from Units or Billing page
    const state = location.state as { 
      unitId?: number; 
      letterId?: number; 
      financialYear?: string 
    } | null
    if (!state?.unitId) return
    if (units.length === 0) return

    const foundUnit = units.find((u) => u.id === state.unitId)
    if (foundUnit) {
      form.resetFields()
      form.setFieldsValue({
        unit_id: foundUnit.id,
        project_id: foundUnit.project_id,
        letter_id: state.letterId,
        financial_year: state.financialYear || defaultFY,
        payment_date: dayjs(),
        payment_mode: 'Transfer'
      })
      setIsModalOpen(true)
    }

    // Clear navigation state to prevent re-triggering on refresh
    window.history.replaceState({}, document.title)
  }, [defaultFY, form, location, units])

  // Check if any filters are active
  const hasActiveFilters = useMemo(() => {
    return Boolean(
      searchText || workingProjectId !== null || selectedFY !== defaultFY || selectedMode !== null
    )
  }, [searchText, workingProjectId, selectedFY, selectedMode, defaultFY])

  const paymentFilterFields = useMemo(
    () => [
      createSearchFilter(
        'searchText',
        'Search',
        'Search receipt, unit, owner, or project...'
      ),
      createSelectFilter(
        'selectedFY',
        'FY',
        availableYears.map((fy) => ({ value: fy, label: fy })),
        'Financial Year',
        {
          emptyValue: defaultFY,
          isActive: (value) => value !== null && value !== defaultFY
        }
      ),
      createSelectFilter(
        'selectedMode',
        'Mode',
        [
          { value: 'Transfer', label: 'Bank Transfer / UPI' },
          { value: 'Cheque', label: 'Cheque' },
          { value: 'Cash', label: 'Cash' }
        ],
        'Payment Mode',
        {
          emptyValue: null
        }
      )
    ],
    [defaultFY, availableYears]
  )

  const paymentFilterValues = useMemo(
    () => ({
      searchText,
      selectedFY,
      selectedMode
    }),
    [searchText, selectedFY, selectedMode]
  )

  const handlePaymentFilterChange = useCallback((key: string, value: unknown) => {
    setFilter(key as 'selectedFY' | 'searchText' | 'selectedMode', value)
  }, [setFilter])

  // Clear all filters
  const clearAllFilters = useCallback(() => {
    clearFilters()
    setSelectedRowKeys([])
  }, [clearFilters])

  const selectedProjectName = useMemo(
    () => projects.find((project) => project.id === workingProjectId)?.name,
    [projects, workingProjectId]
  )

    const matchesPaymentFilters = useCallback(
      (payment: Payment): boolean => {
        const normalizedSearch = searchText.toLowerCase()
        const matchSearch =
          !searchText ||
          (payment.unit_number || '').toLowerCase().includes(normalizedSearch) ||
          (payment.owner_name || '').toLowerCase().includes(normalizedSearch) ||
          (payment.receipt_number || '').toLowerCase().includes(normalizedSearch) ||
          (payment.project_name || '').toLowerCase().includes(normalizedSearch)
        const matchProject =
          !workingProjectId ||
          payment.project_id === workingProjectId ||
        selectedProjectName === payment.project_name
      const matchMode = !selectedMode || payment.payment_mode === selectedMode
      const matchFY = !selectedFY || payment.financial_year === selectedFY
      return matchSearch && matchProject && matchMode && matchFY
    },
    [searchText, workingProjectId, selectedProjectName, selectedMode, selectedFY]
  )

  // Calculate filtered payments count
  const filteredPaymentsCount = useMemo(
    () => payments.filter(matchesPaymentFilters).length,
    [payments, matchesPaymentFilters]
  )

  const handleAdd = (): void => {
    setEditingPayment(null)
    form.resetFields()
    form.setFieldsValue({
      payment_date: dayjs(),
      payment_mode: 'Transfer',
      financial_year: defaultFY,
      // Pre-select project if only one project exists
      project_id: projects.length === 1 ? projects[0].id : undefined
    })
    setIsModalOpen(true)
  }

  const handleEditReceipt = (paymentId: number): void => {
    const payment = payments.find(p => p.id === paymentId)
    if (payment) {
      setEditingPayment(payment)
      form.setFieldsValue({
        project_id: payment.project_id,
        unit_id: payment.unit_id,
        letter_id: payment.letter_id,
        payment_amount: payment.payment_amount,
        payment_mode: payment.payment_mode,
        payment_date: dayjs(payment.payment_date),
        cheque_number: payment.cheque_number,
        remarks: payment.remarks,
        financial_year: payment.financial_year || defaultFY // Use current financial year as fallback
      })
      setIsModalOpen(true)
    }
  }

  const handleBulkAdd = (): void => {
    const initialBulkSharedValues: BulkPaymentSharedValues = {
      paymentDate: dayjs(),
      financialYear: defaultFY,
      paymentMode: 'Transfer',
      referenceNumber: undefined,
      remarks: undefined
    }
    bulkForm.resetFields()
    bulkForm.setFieldsValue({ 
      project_id: undefined,
      payment_date: initialBulkSharedValues.paymentDate, 
      payment_mode: initialBulkSharedValues.paymentMode,
      financial_year: initialBulkSharedValues.financialYear,
      reference_number: initialBulkSharedValues.referenceNumber,
      remarks: initialBulkSharedValues.remarks
    })
    setBulkPayments([])
    setBulkProject(null)
    setBulkSelectedFinancialYear(defaultFY)
    setBulkSharedValues(initialBulkSharedValues)
    setBulkModalStep('config')
    setBulkTablePageSize(15)
    setIsBulkModalOpen(true)
  }

  const handleBulkProjectChange = useCallback(
    (projectId: number): void => {
      setBulkProject(projectId)
      setBulkPayments(buildBulkPaymentEntries(projectId, bulkSelectedFinancialYear))
    },
    [buildBulkPaymentEntries, bulkSelectedFinancialYear]
  )

  useEffect(() => {
    if (!bulkProject) {
      return
    }

    setBulkPayments(buildBulkPaymentEntries(bulkProject, bulkSelectedFinancialYear))
  }, [buildBulkPaymentEntries, bulkProject, bulkSelectedFinancialYear])

  const handleBulkModalOk = async (): Promise<void> => {
    try {
      if (bulkModalStep === 'config') {
        const values = await bulkForm.validateFields([
          'project_id',
          'payment_date',
          'financial_year',
          'payment_mode',
          'reference_number',
          'remarks'
        ])

        if (!values.project_id) {
          message.warning('Select a project to continue')
          return
        }

        const nextSharedValues: BulkPaymentSharedValues = {
          paymentDate: dayjs.isDayjs(values.payment_date) ? values.payment_date : dayjs(values.payment_date),
          financialYear: values.financial_year,
          paymentMode: values.payment_mode || 'Transfer',
          referenceNumber: values.reference_number,
          remarks: values.remarks
        }

        setBulkSharedValues(nextSharedValues)
        setBulkSelectedFinancialYear(values.financial_year)
        setBulkModalStep('units')
        return
      }

      const normalizedPaymentDate = dayjs.isDayjs(bulkSharedValues.paymentDate)
        ? bulkSharedValues.paymentDate
        : dayjs(bulkSharedValues.paymentDate)

      if (!normalizedPaymentDate.isValid()) {
        message.warning('Go back to step 1 and select a valid payment date')
        setBulkModalStep('config')
        return
      }

      const validPayments = bulkPayments
        .filter((p) => p.payment_amount > 0)
        .map((p) => ({
          unit_id: p.unit_id,
          project_id: p.project_id,
          payment_amount: p.payment_amount,
          financial_year: bulkSharedValues.financialYear,
          payment_mode: p.payment_mode,
          payment_date: normalizedPaymentDate.format('YYYY-MM-DD'),
          cheque_number: bulkSharedValues.referenceNumber,
          remarks: bulkSharedValues.remarks
        }))

      if (validPayments.length === 0) {
        message.warning('Enter an amount for at least one unit')
        return
      }

      setLoading(true)
      
      // Use batch service for efficient bulk payment creation
      if (process.env.NODE_ENV === 'development') {
        console.log('Starting bulk payment creation', { count: validPayments.length })
      }
      const result = await apiBridge.batch.createPayments(validPayments)

      if (result.successful === 0) {
        const firstError = result.results.find((entry) => entry.error)?.error
        message.error(firstError || 'No payments were recorded')
        return
      }

      if (result.failed > 0) {
        message.warning(
          `${result.successful} payment${result.successful !== 1 ? 's' : ''} recorded; ${result.failed} failed`
        )
      }
      
      // Generate receipts for successful payments only
      const successfulIds = result.results
        .filter(r => r.paymentId)
        .map(r => r.paymentId!)

      if (successfulIds.length > 0) {
        // Show next step guidance using utility
        showCompletionWithNextStep(
          'payments',
          'Payments recorded',
          navigate,
          `${result.successful} payments recorded. Receipt generation started in the background.`
        )

        try {
          if (process.env.NODE_ENV === 'development') {
            console.log('Starting receipt generation', { paymentIds: successfulIds })
          }
          const receiptResult = await runBatchReceiptGeneration(successfulIds)
          setReceiptProgress(null)
          await fetchData()

          if (receiptResult.failed === 0) {
            message.success('Receipts ready')
          } else {
            message.warning(
              `${receiptResult.failed} receipt${receiptResult.failed !== 1 ? 's' : ''} could not be generated`
            )
          }
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : 'Unknown error'
          console.error(
            `[PAYMENTS] Failed to generate receipts for ${successfulIds.length} payments:`,
            errorMessage
          )
          // Don't fail the entire payment process, just warn about receipts
          message.warning(`Payments were recorded, but receipts could not be generated: ${errorMessage}`)
        }
      }

      setIsBulkModalOpen(false)
      setBulkModalStep('config')
      fetchData()
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      console.error(`[PAYMENTS] Failed to record bulk payments:`, errorMessage)
      message.error(`Could not record bulk payments: ${errorMessage}`)
    } finally {
      setLoading(false)
    }
  }

  const handleModalOk = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      const selectedUnit = units.find((u) => u.id === values.unit_id)
      const projectId = values.project_id ?? selectedUnit?.project_id
      const normalizedPaymentDate =
        dayjs.isDayjs(values.payment_date) ? values.payment_date.format('YYYY-MM-DD') : values.payment_date
      const normalizedPaymentData: Payment = {
        project_id: projectId,
        unit_id: values.unit_id,
        letter_id: values.letter_id,
        payment_date: normalizedPaymentDate,
        payment_amount: values.payment_amount,
        payment_mode: values.payment_mode,
        cheque_number: values.cheque_number,
        remarks: values.remarks,
        financial_year: values.financial_year
      }

      if (!projectId) {
        throw new Error('Unable to determine the project for the selected unit')
      }
      
      if (editingPayment) {
        // Update existing payment
        await apiBridge.payments.update(editingPayment.id!, normalizedPaymentData)
        message.success('Payment updated')
        setEditingPayment(null)
        setIsModalOpen(false)
        fetchData()
        return
      }
      
      // Create new payment logic
      const selectedLetter = letters.find((l) => l.id === values.letter_id)
      const selectedLetterBalance = getLetterBalanceDue(selectedLetter)
      if (selectedLetter && values.payment_amount > selectedLetterBalance) {
        Modal.confirm({
          title: 'Payment exceeds balance due',
          content: `This payment (Rs. ${values.payment_amount.toLocaleString()}) is higher than the remaining balance (Rs. ${selectedLetterBalance.toLocaleString()}). Continue anyway?`,
          okText: 'Continue',
          cancelText: 'Edit Amount',
          onOk: async () => {
            await apiBridge.payments.create(normalizedPaymentData)
            setIsModalOpen(false)
            fetchData()

            showCompletionWithNextStep(
              'payments',
              'Payment recorded',
              navigate,
              `Payment of Rs. ${values.payment_amount.toLocaleString()} was added`
            )
          }
        })
        return
      }

      await apiBridge.payments.create(normalizedPaymentData)
      setIsModalOpen(false)
      fetchData()

      showCompletionWithNextStep(
        'payments',
        'Payment recorded',
        navigate,
        `Payment of Rs. ${values.payment_amount.toLocaleString()} was added`
      )
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error'
      message.error(`Could not record the payment: ${errorMessage}`)
    }
  }

  const handlePreview = async (): Promise<void> => {
    try {
      const values = await form.validateFields()
      const selectedUnit = units.find((u) => u.id === values.unit_id)
      const selectedLetter = letters.find((l) => l.id === values.letter_id)
      const projectId = values.project_id ?? selectedUnit?.project_id
      const selectedProject = projects.find((p) => p.id === projectId)

      // Generate a temporary receipt number for preview
      const tempReceiptNumber = `PREVIEW-${Date.now()}`

      setPreviewData({
        payment: {
          payment_date: dayjs.isDayjs(values.payment_date) ? values.payment_date.format('YYYY-MM-DD') : values.payment_date,
          payment_amount: values.payment_amount,
          payment_mode: values.payment_mode,
          cheque_number: values.cheque_number,
          remarks: values.remarks,
          financial_year: values.financial_year,
          receipt_number: tempReceiptNumber
        },
        unit: selectedUnit || null,
        project: selectedProject || null,
        letter: selectedLetter || null,
        receiptNumber: tempReceiptNumber
      })
      setIsPreviewOpen(true)
    } catch (error) {
      message.error('Please fill all required fields before previewing')
    }
  }

  const handleDelete = async (id: number): Promise<void> => {
    Modal.confirm({
      title: 'Delete payment?',
      content: 'This cannot be undone.',
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      onOk: async (): Promise<void> => {
        try {
          await apiBridge.payments.delete(id)
          message.success('Payment deleted')
          fetchData()
        } catch (error) {
          console.error('Failed to delete payment:', error)
          message.error('Could not delete the payment')
        }
      }
    })
  }

  const handleBulkDelete = async (): Promise<void> => {
    Modal.confirm({
      title: `Delete ${selectedRowKeys.length} payments?`,
      content: 'This cannot be undone.',
      okText: 'Delete',
      okType: 'danger',
      cancelText: 'Cancel',
      onOk: async (): Promise<void> => {
        setLoading(true)
        try {
          if (process.env.NODE_ENV === 'development') {
            console.log('Starting bulk deletion', { count: selectedRowKeys.length })
          }
          const result = await apiBridge.batch.deletePayments(selectedRowKeys as number[])
          if (process.env.NODE_ENV === 'development') {
            console.log('Bulk delete result', result)
          }
          
          if (result.failed > 0) {
            message.warning(`${result.successful} payments deleted; ${result.failed} failed`)
          } else {
            message.success(`${result.successful} payments deleted`)
          }
          
          fetchData()
          setSelectedRowKeys([])
        } catch (error) {
          console.error('Failed to delete payments:', error)
          message.error('Could not delete the payments')
        } finally {
          setLoading(false)
        }
      }
    })
  }

  const handlePrintReceipt = async (id: number): Promise<void> => {
    try {
      setLoading(true)
      const pdfPath = await apiBridge.payments.generateReceiptPdf(id)

      await apiBridge.shell.showItemInFolder(pdfPath)
      message.success('Receipt ready')
    } catch (error) {
      console.error('Failed to generate receipt:', error)
      message.error(error instanceof Error ? error.message : 'Could not generate the receipt')
    } finally {
      setLoading(false)
    }
  }

  const handlePreviewReceipt = async (payment: Payment): Promise<void> => {
    if (!payment.id) return
    
    try {
      setReceiptPreviewLoading(true)
      setCurrentReceiptPayment(payment)
      setReceiptPreviewVisible(true)
    } catch (error) {
      console.error('Failed to preview receipt:', error)
      message.error('Could not preview receipt')
    } finally {
      setReceiptPreviewLoading(false)
    }
  }

  const handleCloseReceiptPreview = (): void => {
    setReceiptPreviewVisible(false)
    setCurrentReceiptPayment(null)
  }

  const handleBulkModalCancel = (): void => {
    setIsBulkModalOpen(false)
    setBulkModalStep('config')
  }

  const handleOpenReceiptsFolder = useCallback(async (): Promise<void> => {
    try {
      await apiBridge.shell.openOutputFolder('receipts')
    } catch (error) {
      console.error('Failed to open receipts folder:', error)
      message.error('Could not open the receipts folder')
    }
  }, [])

  const handleDownloadReceiptsZip = useCallback(async (): Promise<void> => {
    try {
      const timestamp = dayjs().format('YYYYMMDD_HHmmss')
      const destinationPath = await apiBridge.dialog.saveFile({
        title: 'Save Receipts ZIP',
        defaultPath: `receipts_${timestamp}.zip`,
        filters: [{ name: 'ZIP Archive', extensions: ['zip'] }]
      })

      if (!destinationPath) return

      message.loading({ content: 'Creating ZIP...', key: 'receipts_zip' })
      const result = await apiBridge.shell.exportOutputZip('receipts', destinationPath)
      message.success({
        content: `Receipts ZIP saved with ${result.fileCount} PDF${result.fileCount !== 1 ? 's' : ''}`,
        key: 'receipts_zip'
      })
    } catch (error) {
      console.error('Failed to export receipts ZIP:', error)
      message.error({ content: 'Could not create the receipts ZIP', key: 'receipts_zip' })
    }
  }, [])

  const runBatchReceiptGeneration = useCallback(
    async (paymentIds: number[]): Promise<{ generated: number; failed: number; files: string[] }> => {
      setGeneratingReceipts(true)
      setReceiptProgress({ current: 0, total: paymentIds.length })

      try {
        const { taskId } = (await apiBridge.worker.enqueueTask('batch-pdf', {
          mode: 'receipts',
          paymentIds
        })) as { taskId: string }
        setReceiptTaskId(taskId)

        return await new Promise<{ generated: number; failed: number; files: string[] }>(
          (resolve, reject) => {
            const unsubscribe = apiBridge.worker.onProgress((event) => {
              const progressEvent = event as {
                taskId?: string
                type?: 'start' | 'progress' | 'complete' | 'error' | 'cancel'
                current?: number
                total?: number
                error?: { message?: string }
                data?: {
                  success?: boolean
                  result?: {
                    generated: number
                    failed: number
                    files: string[]
                  }
                }
              }

              if (progressEvent.taskId !== taskId) {
                return
              }

              if (progressEvent.type === 'progress') {
                setReceiptProgress((prev) =>
                  prev
                    ? {
                        ...prev,
                        current: progressEvent.current ?? prev.current,
                        total: progressEvent.total ?? prev.total
                      }
                    : null
                )
              }

              if (progressEvent.type === 'complete') {
                unsubscribe()
                setReceiptTaskId(null)
                resolve(
                  progressEvent.data?.result || {
                    generated: progressEvent.total || 0,
                    failed: 0,
                    files: []
                  }
                )
              }

              if (progressEvent.type === 'error') {
                unsubscribe()
                setReceiptTaskId(null)
                reject(new Error(progressEvent.error?.message || 'Receipt generation failed'))
              }

              if (progressEvent.type === 'cancel') {
                unsubscribe()
                setReceiptTaskId(null)
                reject(new Error('Receipt generation cancelled'))
              }
            })
          }
        )
      } finally {
        setGeneratingReceipts(false)
      }
    },
    []
  )

  const generateReceiptsForPaymentIds = async (
    paymentIds: number[],
    options?: {
      emptyMessage?: string
      failureMessage?: string
    }
  ): Promise<void> => {
    if (paymentIds.length === 0) {
      message.warning(options?.emptyMessage || 'Select at least one payment to generate receipts')
      return
    }

    try {
      const result = await runBatchReceiptGeneration(paymentIds)
      setReceiptProgress(null)
      await fetchData()

      if (result.failed === 0 && result.files[0]) {
        message.success(
          <span>
            {result.generated} receipt{result.generated !== 1 ? 's' : ''} generated.{' '}
            <a
              onClick={() => apiBridge.shell.showItemInFolder(result.files[0])}
              style={{ color: '#1890ff', cursor: 'pointer' }}
            >
              Open folder
            </a>
          </span>,
          10
        )
      } else if (result.failed === 0) {
        message.success(`${result.generated} receipts generated`)
      } else {
        message.warning(`${result.generated} receipts generated; ${result.failed} failed`)
      }
    } catch (error) {
      console.error('Failed to generate receipts:', error)
      setReceiptProgress(null)
      message.error(
        error instanceof Error
          ? error.message
          : options?.failureMessage || 'Could not generate receipts'
      )
    }
  }

  const handleBatchReceipts = async (): Promise<void> => {
    const paymentIds = selectedRowKeys
      .map((key) => Number(key))
      .filter((id): id is number => Number.isFinite(id))

    await generateReceiptsForPaymentIds(paymentIds, {
      emptyMessage: 'Select at least one payment to generate receipts',
      failureMessage: 'Could not generate receipts'
    })
  }

  const handleCancelBatchGeneration = (): void => {
    if (receiptTaskId && receiptProgress && receiptProgress.current < receiptProgress.total) {
      Modal.confirm({
        title: 'Stop receipt generation?',
        content: `${receiptProgress.current} of ${receiptProgress.total} receipts are already saved. Stop the rest?`,
        okText: 'Stop',
        okType: 'danger',
        cancelText: 'Keep Running',
        onOk: async () => {
          await apiBridge.worker.cancel(receiptTaskId)
          setGeneratingReceipts(false)
          setReceiptProgress(null)
          setReceiptTaskId(null)
          message.info(`Receipt generation stopped after ${receiptProgress.current} receipts`)
        }
      })
    } else {
      setGeneratingReceipts(false)
      setReceiptProgress(null)
      setReceiptTaskId(null)
    }
  }

  const columns = [
    {
      title: 'Unit',
      dataIndex: 'unit_number',
      key: 'unit_number',
      width: 250,
      sorter: (a: Payment, b: Payment) => (a.unit_number || '').localeCompare(b.unit_number || ''),
      render: (unitNumber: string, record: Payment) => (
        <div className="payments-unit-cell">
          <div className="payments-unit-value">{unitNumber}</div>
          <div className="payments-unit-owner">
            {record.owner_name || 'No owner assigned'}
          </div>
        </div>
      )
    },
    {
      title: 'Date',
      dataIndex: 'payment_date',
      key: 'payment_date',
      width: 138,
      render: (date: string) => dayjs(date).format('DD-MM-YYYY'),
      sorter: (a: Payment, b: Payment) =>
        dayjs(a.payment_date).unix() - dayjs(b.payment_date).unix()
    },
    {
      title: 'Receipt #',
      dataIndex: 'receipt_number',
      key: 'receipt_number',
      width: 126,
      render: (receipt: string) => receipt || <Text type="secondary">Not generated</Text>,
      sorter: (a: Payment, b: Payment) =>
        (a.receipt_number || '').localeCompare(b.receipt_number || '', undefined, {
          numeric: true,
          sensitivity: 'base'
        })
    },
    {
      title: 'Amount',
      dataIndex: 'payment_amount',
      key: 'payment_amount',
      width: 132,
      align: 'right' as const,
      render: (val: number) => <strong>Rs. {val.toLocaleString()}</strong>,
      sorter: (a: Payment, b: Payment) => a.payment_amount - b.payment_amount
    },
    {
      title: 'Balance Due',
      key: 'balance_due',
      width: 142,
      align: 'right' as const,
      render: (_: unknown, record: Payment) => {
        const linkedLetter = letters.find((letter) => letter.id === record.letter_id)
        if (!linkedLetter) {
          return <Text type="secondary">-</Text>
        }

        const balanceDue = getLetterBalanceDue(linkedLetter)
        return (
          <Text strong type={balanceDue > 0 ? 'danger' : 'success'}>
            Rs. {balanceDue.toLocaleString('en-IN')}
          </Text>
        )
      },
      sorter: (a: Payment, b: Payment) => {
        const leftLetter = letters.find((letter) => letter.id === a.letter_id)
        const rightLetter = letters.find((letter) => letter.id === b.letter_id)
        return getLetterBalanceDue(leftLetter) - getLetterBalanceDue(rightLetter)
      }
    },
    {
      title: 'Mode',
      dataIndex: 'payment_mode',
      key: 'payment_mode',
      width: 112,
      align: 'center' as const,
      render: (mode: string) => (
        <Tag color="blue" aria-label={`Payment mode: ${mode}`}>
          <span style={{ fontWeight: 500 }}>{mode}</span>
        </Tag>
      )
    },
    {
      title: 'Reference #',
      dataIndex: 'cheque_number',
      key: 'cheque_number',
      width: 132,
      render: (text: string) => text || '-'
    },
    {
      title: 'For FY',
      dataIndex: 'financial_year',
      key: 'financial_year',
      width: 104,
      align: 'center' as const,
      render: (fy: string) => fy || <Text type="secondary">N/A</Text>
    },
    {
      title: 'Actions',
      key: 'actions',
      className: 'payments-actions-column',
      width: 212,
      align: 'right' as const,
      fixed: 'right' as const,
      render: (_: unknown, record: Payment) => (
        <Space className="table-row-actions" size="small">
          <Button
            size="small"
            type="primary"
            icon={<PrinterOutlined />}
            onClick={() => record.id && handlePrintReceipt(record.id)}
            title="Generate Receipt"
            aria-label={`Generate receipt for unit ${record.unit_number}`}
          >
            Receipt
          </Button>
          <span onClick={(e) => e.stopPropagation()}>
            <ActionMenuButton
              label="More"
              ariaLabel={`More actions for payment of unit ${record.unit_number}`}
              items={[
                {
                  key: 'edit',
                  icon: <EditOutlined />,
                  label: 'Edit Payment',
                  onClick: () => record.id && handleEditReceipt(record.id)
                },
                {
                  key: 'delete',
                  icon: <DeleteOutlined />,
                  label: 'Delete Payment',
                  danger: true,
                  onClick: () => record.id && handleDelete(record.id)
                }
              ]}
            />
          </span>
        </Space>
      )
    }
  ]

  const filteredPayments = useMemo(
    () => payments.filter(matchesPaymentFilters),
    [payments, matchesPaymentFilters]
  )

  const filteredPaymentIds = useMemo(
    () =>
      filteredPayments
        .map((payment) => Number(payment.id))
        .filter((id): id is number => Number.isFinite(id)),
    [filteredPayments]
  )

  const handleGenerateFilteredReceipts = (): void => {
    if (filteredPaymentIds.length === 0) {
      message.warning('No payments match the current filters')
      return
    }

    const runBulkReceipts = async (): Promise<void> => {
      await generateReceiptsForPaymentIds(filteredPaymentIds, {
        emptyMessage: 'No payments match the current filters',
        failureMessage: 'Could not generate receipts for the visible list'
      })
    }

    if (filteredPaymentIds.length === 1) {
      void runBulkReceipts()
      return
    }

    Modal.confirm({
      title: `Generate receipts for ${filteredPaymentIds.length} visible payments?`,
      content: 'This uses the current filters. Select rows below if you want a smaller set.',
      okText: `Generate ${filteredPaymentIds.length} Receipts`,
      cancelText: 'Cancel',
      onOk: runBulkReceipts
    })
  }

  // Calculate bulk payment summary
  const bulkPaymentSummary = useMemo(() => {
    const unitsWithAmount = bulkPayments.filter((p) => p.payment_amount > 0).length
    const manualAmountEntries = bulkPayments.filter((p) => p.amount_source === 'manual').length
    const totalAmount = bulkPayments.reduce((sum, p) => sum + p.payment_amount, 0)

    return {
      unitsWithAmount,
      manualAmountEntries,
      totalAmount,
      totalUnits: bulkPayments.length
    }
  }, [bulkPayments])

  return (
    <div className="page-screen">
      {/* Navigation guard: show setup prompt when no projects */}
      {projects.length === 0 && !loading && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          title="No projects found"
          description={
            <span>
              Create a project and generate letters first.{' '}
              <Button type="link" size="small" style={{ padding: 0 }} onClick={() => navigate('/projects')}>
                Go to Projects {'->'}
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
            marginBottom: 24,
            flexWrap: 'wrap',
            gap: '16px'
          }}
        >
          <div>
            <Title level={2} style={{ margin: 0 }}>
              Payments & Receipts
            </Title>
            <Text type="secondary" className="page-hero-subtitle">
              Record payments and issue receipts.
            </Text>
            <Text
              type="secondary"
              className="page-helper-text"
              style={{ display: 'block', marginTop: 8 }}
            >
              Record payments here. Use bulk entry and Bulk Receipts when needed.
            </Text>
            {filteredPaymentsCount > 0 && (
              <Text type="secondary" style={{ fontSize: '14px', display: 'block', marginTop: 6 }}>
                {filteredPaymentsCount} payment{filteredPaymentsCount !== 1 ? 's' : ''}
              </Text>
            )}
          </div>
          <Space className="responsive-action-bar">
            <ActionMenuButton
              label="Receipts Folder"
              icon={<FolderOpenOutlined />}
              ariaLabel="Receipts folder actions"
              items={[
                {
                  key: 'open-folder',
                  icon: <FolderOpenOutlined />,
                  label: 'Open Receipts Folder',
                  onClick: () => void handleOpenReceiptsFolder()
                },
                {
                  key: 'download-zip',
                  icon: <DownloadOutlined />,
                  label: 'Download Receipts ZIP',
                  onClick: () => void handleDownloadReceiptsZip()
                }
              ]}
            />
            <Button
              icon={<PrinterOutlined />}
              onClick={handleGenerateFilteredReceipts}
              disabled={filteredPaymentIds.length === 0}
              loading={generatingReceipts}
            >
              Bulk Receipts ({filteredPaymentIds.length})
            </Button>
            <Button
              icon={<TableOutlined />}
              onClick={handleBulkAdd}
              aria-label="Open bulk payment entry"
            >
              Record Bulk Payments
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={handleAdd}
              style={{ fontWeight: 600 }}
              aria-label="Record new payment"
            >
              Record Payment
            </Button>
          </Space>
        </div>
      </div>

      {selectedRowKeys.length > 0 && (
        <div className="page-selection-bar">
          <Text className="page-selection-label">
            {selectedRowKeys.length} payment{selectedRowKeys.length !== 1 ? 's' : ''} selected
          </Text>
          <Space wrap>
            <Button
              type="primary"
              icon={<PrinterOutlined />}
              onClick={handleBatchReceipts}
              loading={generatingReceipts}
            >
              Batch Receipts ({selectedRowKeys.length})
            </Button>
            <Button
              danger
              icon={<DeleteOutlined />}
              onClick={handleBulkDelete}
              aria-label={`Delete ${selectedRowKeys.length} selected payments`}
            >
              Delete Selected ({selectedRowKeys.length})
            </Button>
          </Space>
        </div>
      )}

      <Card className="page-toolbar-card page-table-card payments-filter-card">
        <FilterPanel
          filters={paymentFilterFields}
          values={paymentFilterValues}
          onChange={handlePaymentFilterChange}
          onClear={clearAllFilters}
          showActiveFilters={hasActiveFilters}
          showClearButton
          loading={loading}
          variant="plain"
        />
      </Card>

      <div className="table-scroll-hint">
        <span>Swipe horizontally to see more columns</span>
      </div>

      <div className="table-scroll-wrapper mobile-card-table">
        <Table
          className="payments-data-table"
          rowSelection={{
            columnWidth: 56,
            selectedRowKeys,
            onChange: (keys) => setSelectedRowKeys(keys),
            getCheckboxProps: (record: Payment) => ({
              title: `Select payment for unit ${record.unit_number}`
            })
          }}
          columns={columns}
          dataSource={filteredPayments}
          rowKey="id"
          loading={loading}
          pagination={{ 
            pageSize: pageSize,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            onShowSizeChange: (_, size) => setPageSize(size)
          }}
          virtual={filteredPayments.length > 100}
          scroll={{ x: 1200, y: filteredPayments.length > 100 ? 620 : undefined }}
          onRow={(record) => ({
            onClick: () => handlePreviewReceipt(record),
            style: { cursor: 'pointer' }
          })}
        />
      </div>

      {/* Batch Receipt Generation Progress Modal */}
      <Modal
        title="Generating receipts"
        open={generatingReceipts}
        onCancel={handleCancelBatchGeneration}
        footer={[
          <Button
            key="cancel"
            onClick={handleCancelBatchGeneration}
            disabled={receiptProgress?.current === receiptProgress?.total}
            aria-label="Stop receipt generation"
          >
            Stop
          </Button>
        ]}
        closable={false}
        width={500}
        className="mobile-fullscreen-modal progress-status-modal"
      >
        {receiptProgress && (
          <div className="progress-status-body">
            <Progress
              percent={Math.round((receiptProgress.current / receiptProgress.total) * 100)}
              status="active"
              className="progress-status-bar"
              aria-label={`Progress: ${receiptProgress.current} of ${receiptProgress.total} receipts generated`}
            />
            <Text className="progress-status-title">
              Generating {receiptProgress.current} of {receiptProgress.total} receipts
            </Text>
            {receiptProgress.current > 0 && (
              <div className="progress-status-note">
                <Text type="secondary">
                  {receiptProgress.current} receipt{receiptProgress.current !== 1 ? 's' : ''} saved
                </Text>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Record Single Payment Modal */}
      <Modal
        title={editingPayment ? 'Edit payment' : 'Record payment'}
        open={isModalOpen}
        onOk={handleModalOk}
        onCancel={() => {
          setIsModalOpen(false)
          setEditingPayment(null)
        }}
        confirmLoading={loading}
        okText="Save"
        cancelText="Cancel"
        width={640}
        style={{ 
          maxWidth: '95vw',
          margin: '0 auto'
        }}
        centered
        className="payment-modal-responsive"
        styles={{ body: { padding: '12px 16px', maxHeight: '70vh', overflowY: 'auto' } }}
        footer={[
          <Button key="preview" onClick={handlePreview} disabled={loading} style={{ marginRight: 8 }}>
            Preview Receipt
          </Button>,
          <Button key="cancel" onClick={() => { setIsModalOpen(false); setEditingPayment(null) }}>
            Cancel
          </Button>,
          <Button key="ok" type="primary" onClick={handleModalOk} loading={loading}>
            Save
          </Button>
        ]}
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ payment_date: dayjs(), payment_mode: 'Transfer' }}
        >
          <Form.Item name="project_id" hidden>
            <Input type="hidden" />
          </Form.Item>

          {/* ── Unit Details ── */}
          <Divider orientation={'left' as DividerProps['orientation']} plain style={{ marginTop: 0 }}>
            Unit Details
          </Divider>
          <Row gutter={[16, 8]}>
            <Col span={24}>
              <Form.Item
                label="Filter by Project"
                style={{ marginBottom: 4 }}
              >
                <Select
                  className="app-combobox"
                  showSearch
                  placeholder="Select project to narrow unit list (optional)"
                  allowClear
                  value={formProjectId || undefined}
                  filterOption={(input, option) =>
                    String(option?.children || '').toLowerCase().includes(input.toLowerCase())
                  }
                  onChange={(pid) => {
                    form.setFieldsValue({ project_id: pid, unit_id: undefined, letter_id: undefined })
                  }}
                  aria-label="Filter units by project"
                  style={{ width: '100%' }}
                >
                  {projects.map((p) => (
                    <Option key={p.id} value={p.id}>
                      {p.project_code ? `${p.project_code} - ${p.name}` : p.name}
                    </Option>
                  ))}
                </Select>
              </Form.Item>
            </Col>

            <Col span={24}>
              <Form.Item
                name="unit_id"
                label="Select Unit"
                rules={[{ required: true, message: 'Please select a unit' }]}
              >
                <Select
                  className="app-combobox"
                  showSearch
                  placeholder={
                    formProjectId
                      ? `Search ${filteredUnitsForForm.length} unit${filteredUnitsForForm.length !== 1 ? 's' : ''} with letters`
                      : 'Select a project to filter units with letters'
                  }
                  filterOption={(input, option) =>
                    String(option?.children || '').toLowerCase().includes(input.toLowerCase())
                  }
                  onChange={(unitId) => {
                    const selectedUnit = units.find((u) => u.id === unitId)
                    if (selectedUnit && !formProjectId) {
                      form.setFieldsValue({
                        project_id: selectedUnit.project_id,
                        letter_id: undefined
                      })
                    } else {
                      form.setFieldsValue({ letter_id: undefined })
                    }
                  }}
                  aria-label="Select unit for payment"
                  notFoundContent={
                    formProjectId
                      ? 'No units with letters found for this project and year'
                      : 'No units with letters found'
                  }
                  style={{ width: '100%' }}
                >
                  {filteredUnitsForForm.map((u) => (
                    <Option key={u.id} value={u.id}>
                      {u.unit_number} - {u.owner_name}
                      {!formProjectId ? ` (${u.project_name})` : ''}
                    </Option>
                  ))}
                </Select>
              </Form.Item>
            </Col>
          </Row>

          {/* ── Letter & Financial Year ── */}
          <Form.Item
            noStyle
            shouldUpdate={(prevValues, currentValues) =>
              prevValues.unit_id !== currentValues.unit_id ||
              prevValues.letter_id !== currentValues.letter_id
            }
          >
            {({ getFieldValue }) => {
              const unitId = getFieldValue('unit_id')
              const letterId = getFieldValue('letter_id')
              const unitLetters = availableLettersForForm
                .filter((l) => l.unit_id === unitId || l.id === letterId)
                .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
              const selectedLetter = unitLetters.find((l) => l.id === letterId)

              return (
                <>
                  <Divider orientation={'left' as DividerProps['orientation']} plain>
                    Maintenance Letter
                  </Divider>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    title="Payment flow"
                    description="Only units with unpaid letter balance are shown. Picking one fills the year and remaining amount."
                  />
                  <Row gutter={[16, 8]}>
                    <Col xs={24} md={12}>
                      <Form.Item
                        name="letter_id"
                        label="Against Maintenance Letter"
                        extra={
                          <div style={{ fontSize: '12px' }}>
                            {unitLetters.length === 0
                              ? 'No letters found for this unit'
                              : 'Picking a letter fills the year and remaining amount.'}
                          </div>
                        }
                      >
                        <Select
                          className="app-combobox"
                          placeholder="Select Maintenance Letter"
                          allowClear
                          disabled={unitLetters.length === 0}
                          onChange={(val) => {
                            if (val) {
                              const letter = unitLetters.find((l) => l.id === val)
                              if (letter) {
                                const formattedYear = formatFinancialYear(letter.financial_year)
                                if (!/^\d{4}-\d{2}$/.test(formattedYear)) {
                                  message.warning('This letter has an invalid financial year. The working year was used instead')
                                  form.setFieldsValue({
                                    financial_year: defaultFY,
                                    payment_amount: getLetterBalanceDue(letter)
                                  })
                                } else {
                                  form.setFieldsValue({
                                    financial_year: formattedYear,
                                    payment_amount: getLetterBalanceDue(letter)
                                  })
                                }
                              }
                            }
                          }}
                          aria-label="Select maintenance letter"
                          style={{ width: '100%' }}
                        >
                          {unitLetters.map((letter) => (
                            <Option key={letter.id} value={letter.id}>
                              FY {letter.financial_year} - Balance Rs. {getLetterBalanceDue(letter).toLocaleString('en-IN')} of Rs. {letter.final_amount.toLocaleString('en-IN')} ({letter.status})
                            </Option>
                          ))}
                        </Select>
                      </Form.Item>
                    </Col>

                    <Col xs={24} md={12}>
                      <Form.Item
                        name="financial_year"
                        label="For Financial Year"
                        rules={[
                          { required: true, message: 'Please select a financial year' },
                          {
                            pattern: /^\d{4}-\d{2}$/,
                            message: 'Format must be YYYY-YY (e.g., 2024-25)'
                          }
                        ]}
                        normalize={(value) => formatFinancialYear(value)}
                        extra={
                          <div style={{ fontSize: '12px' }}>
                            <Text type="secondary">
                              Default FY: {defaultFY}
                            </Text>
                            {selectedLetter && (
                              <>
                                <br />
                                <Text type="warning">
                                  Clear the letter to change the year.
                                </Text>
                              </>
                            )}
                          </div>
                        }
                      >
                        <Select
                          className="app-combobox"
                          placeholder="Select Financial Year"
                          disabled={Boolean(selectedLetter)}
                          showSearch
                          filterOption={(input, option) => {
                            const optionText = option?.children?.toString() || ''
                            const formattedSearch = formatFinancialYear(input)
                            return optionText.includes(formattedSearch) || 
                                   optionText.toLowerCase().includes(input.toLowerCase())
                          }}
                          aria-label="Select financial year for payment"
                          style={{ width: '100%' }}
                        >
                          {Array.from(new Set(letters.map((l) => l.financial_year)))
                            .filter(fy => /^\d{4}-\d{2}$/.test(fy))
                            .sort()
                            .reverse()
                            .map((fy) => (
                              <Option key={fy} value={fy}>
                                {fy === defaultFY
                                  ? `${fy} (Working)`
                                  : fy === upcomingFY
                                    ? `${fy} (Upcoming)`
                                    : fy}
                              </Option>
                            ))}
                        </Select>
                      </Form.Item>
                    </Col>
                  </Row>
                </>
              )
            }}
          </Form.Item>

          {/* ── Payment Details ── */}
          <Divider orientation={'left' as DividerProps['orientation']} plain>
            Payment Details
          </Divider>
          <Row gutter={[16, 8]}>
            <Col xs={24} md={12}>
              <Form.Item
                name="payment_date"
                label="Payment Date"
                rules={[{ required: true, message: 'Please select payment date' }]}
              >
                <DatePicker style={{ width: '100%' }} aria-label="Select payment date" />
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="payment_amount"
                label="Amount (Rs.)"
                rules={[
                  { required: true, message: 'Please enter amount' },
                  { type: 'number', min: 1, message: 'Amount must be greater than 0' }
                ]}
                extra={
                  <div style={{ fontSize: '12px' }}>
                    {suggestedPaymentAmount !== null && (
                      <Text type="secondary">
                        {formLetterId
                          ? `Balance due: Rs. ${suggestedPaymentAmount.toLocaleString('en-IN')}`
                          : `Auto-filled remaining balance for FY ${formFinancialYear}: Rs. ${suggestedPaymentAmount.toLocaleString('en-IN')}`}
                      </Text>
                    )}
                  </div>
                }
              >
                <InputNumber
                  style={{ width: '100%' }}
                  min={1}
                  placeholder="Enter payment amount"
                  aria-label="Enter payment amount"
                />
              </Form.Item>
            </Col>

            <Col xs={24} md={12}>
              <Form.Item
                name="payment_mode"
                label="Payment Mode"
                rules={[{ required: true, message: 'Please select payment mode' }]}
              >
                <Select aria-label="Select payment mode" style={{ width: '100%' }}>
                  <Option value="Transfer">Bank Transfer / UPI</Option>
                  <Option value="Cheque">Cheque</Option>
                  <Option value="Cash">Cash</Option>
                </Select>
              </Form.Item>
            </Col>
            <Col xs={24} md={12}>
              <Form.Item
                name="cheque_number"
                label="Reference # (UTR/Cheque No)"
                aria-label="Enter reference number"
              >
                <Input placeholder="Enter UTR or cheque number" style={{ width: '100%' }} />
              </Form.Item>
            </Col>

            <Col span={24}>
              <Form.Item
                name="remarks"
                label="Remarks"
                aria-label="Enter remarks"
              >
                <Input.TextArea rows={2} placeholder="Enter any additional remarks" style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* Receipt Preview Modal */}
      <Modal
        title="Receipt Preview"
        open={isPreviewOpen}
        onOk={() => setIsPreviewOpen(false)}
        onCancel={() => setIsPreviewOpen(false)}
        width={520}
        footer={[
          <Button key="back" onClick={() => setIsPreviewOpen(false)}>Back to Edit</Button>,
          <Button key="save" type="primary" onClick={handleModalOk}>Save Payment</Button>
        ]}
        centered
        className="receipt-preview-modal"
        styles={{ body: { padding: 24, maxHeight: '80vh', overflowY: 'auto' } }}
      >
        {previewData && (
          <div style={{ fontFamily: 'monospace', fontSize: 13, lineHeight: 1.6 }}>
            <div style={{ textAlign: 'center', marginBottom: 20, paddingBottom: 16, borderBottom: '2px dashed #d9d9d9' }}>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#2D7A5E' }}>BARKAT</div>
              <div style={{ fontSize: 12, color: '#8c8c8c', marginTop: 4 }}>Maintenance Receipt (Preview)</div>
              <div style={{ fontSize: 11, color: '#bfbfbf', marginTop: 2 }}>NOT A VALID RECEIPT - PREVIEW ONLY</div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16, fontSize: 12 }}>
              <div><strong>Receipt No:</strong> {previewData.receiptNumber}</div>
              <div style={{ textAlign: 'right' }}><strong>Date:</strong> {dayjs(previewData.payment.payment_date).format('DD MMM YYYY')}</div>
              <div><strong>Financial Year:</strong> {previewData.payment.financial_year}</div>
              <div style={{ textAlign: 'right' }}><strong>Mode:</strong> {previewData.payment.payment_mode}</div>
              {previewData.payment.cheque_number && (
                <>
                  <div><strong>Ref #:</strong> {previewData.payment.cheque_number}</div>
                  <div style={{ textAlign: 'right' }}><strong>Project:</strong> {previewData.project?.name || 'N/A'}</div>
                </>
              )}
            </div>

            {previewData.unit && (
              <div style={{ marginBottom: 16, padding: 12, background: '#fafafa', borderRadius: 8 }}>
                <div style={{ fontSize: 11, color: '#8c8c8c', marginBottom: 4 }}>UNIT DETAILS</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                  <div><strong>Unit:</strong> {previewData.unit.unit_number}</div>
                  <div style={{ textAlign: 'right' }}><strong>Owner:</strong> {previewData.unit.owner_name}</div>
                  <div><strong>Type:</strong> {previewData.unit.unit_type}</div>
                  <div style={{ textAlign: 'right' }}><strong>Area:</strong> {previewData.unit.area_sqft} sqft</div>
                </div>
              </div>
            )}

            {previewData.letter && (
              <div style={{ marginBottom: 16, padding: 12, background: '#fff7e6', borderRadius: 8, border: '1px solid #ffd591' }}>
                <div style={{ fontSize: 11, color: '#8c8c8c', marginBottom: 4 }}>AGAINST MAINTENANCE LETTER</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12 }}>
                  <div><strong>Letter FY:</strong> {previewData.letter.financial_year}</div>
                  <div style={{ textAlign: 'right' }}><strong>Letter Balance:</strong> Rs. {Math.max(0, (previewData.letter.final_amount || 0) - (previewData.letter.id ? receivedPaymentsByLetterId.get(previewData.letter.id) || 0 : 0)).toLocaleString('en-IN')}</div>
                  <div><strong>Letter Total:</strong> Rs. {previewData.letter.final_amount?.toLocaleString('en-IN')}</div>
                  <div style={{ textAlign: 'right' }}><strong>Status:</strong> {previewData.letter.status}</div>
                </div>
              </div>
            )}

            <div style={{ marginBottom: 16, padding: 16, background: '#f6ffed', borderRadius: 8, border: '1px solid #b7eb8f', textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: '#3f8600', marginBottom: 4, textTransform: 'uppercase' }}>Amount Received</div>
              <div style={{ fontSize: 28, fontWeight: 700, color: '#3f8600' }}>
                Rs. {previewData.payment.payment_amount?.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            {previewData.payment.remarks && (
              <div style={{ marginBottom: 16, padding: 12, background: '#fafafa', borderRadius: 8 }}>
                <div style={{ fontSize: 11, color: '#8c8c8c', marginBottom: 4 }}>REMARKS</div>
                <div style={{ fontSize: 12 }}>{previewData.payment.remarks}</div>
              </div>
            )}

            <div style={{ paddingTop: 16, borderTop: '1px dashed #d9d9d9', textAlign: 'center', color: '#8c8c8c', fontSize: 11 }}>
              <div>This is a preview. The actual receipt will have a valid receipt number</div>
              <div style={{ marginTop: 4 }}>and QR code for verification.</div>
            </div>
          </div>
        )}
      </Modal>

      {/* Bulk Payment Modal */}
      <Modal
        title="Record bulk payments"
        open={isBulkModalOpen}
        onOk={handleBulkModalOk}
        onCancel={handleBulkModalCancel}
        confirmLoading={loading}
        width={820}
        okText={bulkModalStep === 'config' ? 'Next: Review Units' : 'Record Bulk Payments'}
        cancelText="Cancel"
        okButtonProps={{
          disabled:
            bulkModalStep === 'units' &&
            bulkPayments.every((payment) => payment.payment_amount <= 0)
        }}
        className="payments-bulk-modal"
      >
        <div className="payments-bulk-modal-scroll">
        <Form form={bulkForm} layout="vertical" className="bulk-payment-form">
          <div className="bulk-payment-steps">
            <Space size="small" align="center">
              <Button
                type={bulkModalStep === 'config' ? 'primary' : 'text'}
                size="small"
                onClick={() => setBulkModalStep('config')}
                style={{ fontWeight: bulkModalStep === 'config' ? 600 : 'normal' }}
              >
                1. Shared Values
              </Button>
              <span style={{ color: '#999' }}>{'->'}</span>
              <Button
                type={bulkModalStep === 'units' ? 'primary' : 'text'}
                size="small"
                disabled={!bulkProject}
                onClick={() => bulkProject && setBulkModalStep('units')}
                style={{ fontWeight: bulkModalStep === 'units' ? 600 : 'normal' }}
              >
                2. Review Units
              </Button>
            </Space>
            <div className="bulk-payment-steps-caption">
              {bulkModalStep === 'config'
                ? 'Step 1 of 2: Payment setup'
                : 'Step 2 of 2: Review entries'}
            </div>
          </div>

          {bulkModalStep === 'config' ? (
            <>
              <div className="bulk-payment-section">
                <div className="bulk-payment-section-header">
                  <div>
                    <Text strong className="bulk-payment-section-title">
                      Payment Setup
                    </Text>
                  </div>
                </div>
                <div className="bulk-payment-grid">
                  <Form.Item
                    name="project_id"
                    label="Project"
                    rules={[{ required: true, message: 'Please select a project' }]}
                    aria-label="Select project for bulk payments"
                  >
                    <Select placeholder="Select Project" onChange={handleBulkProjectChange}>
                      {projects.map((s) => (
                        <Option key={s.id} value={s.id}>
                          {s.name}
                        </Option>
                      ))}
                    </Select>
                  </Form.Item>
                  <Form.Item
                    name="payment_date"
                    label="Payment Date"
                    initialValue={dayjs()}
                    rules={[{ required: true, message: 'Please select payment date' }]}
                  >
                    <DatePicker
                      style={{ width: '100%' }}
                      aria-label="Select payment date for all bulk payments"
                    />
                  </Form.Item>
                  <Form.Item
                    name="financial_year"
                    label="Financial Year"
                    rules={[
                      { required: true, message: 'Please select financial year' },
                      {
                        pattern: /^\d{4}-\d{2}$/,
                        message: 'Format must be YYYY-YY (e.g., 2024-25)'
                      }
                    ]}
                  >
                    <Select placeholder="Select Year" aria-label="Select financial year for bulk payments">
                      {Array.from(new Set(letters.map((l) => l.financial_year)))
                        .filter((fy) => /^\d{4}-\d{2}$/.test(fy))
                        .sort()
                        .reverse()
                        .map((fy) => (
                          <Option key={fy} value={fy}>
                            {fy === defaultFY
                              ? `${fy} (Working)`
                              : fy === upcomingFY
                                ? `${fy} (Upcoming)`
                                : fy}
                          </Option>
                        ))}
                    </Select>
                  </Form.Item>
                  <Form.Item
                    name="payment_mode"
                    label="Default Mode"
                    initialValue="Transfer"
                  >
                    <Select
                      onChange={(val) =>
                        setBulkPayments((prev) => prev.map((p) => ({ ...p, payment_mode: val })))
                      }
                      aria-label="Select default payment mode for bulk payments"
                    >
                      <Option value="Transfer">Bank Transfer / UPI</Option>
                      <Option value="Cheque">Cheque</Option>
                      <Option value="Cash">Cash</Option>
                    </Select>
                  </Form.Item>
                  <Form.Item
                    name="reference_number"
                    label="Reference #"
                    aria-label="Enter common reference number for all bulk payments"
                  >
                    <Input placeholder="Enter common UTR or cheque number" />
                  </Form.Item>
                  <Form.Item
                    name="remarks"
                    label="Remarks"
                    aria-label="Enter common remarks for all bulk payments"
                  >
                    <Input.TextArea rows={2} placeholder="Enter remarks (optional)" />
                  </Form.Item>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="bulk-payment-section">
                <div className="bulk-payment-section-header">
                  <div>
                    <Text strong className="bulk-payment-section-title">
                      Review Entries
                    </Text>
                    <Text type="secondary" className="page-helper-text">
                      {bulkPayments.length > 0
                        ? `Showing units with unpaid letters for FY ${bulkSelectedFinancialYear || defaultFY}.`
                        : `No unpaid maintenance letters were found for FY ${bulkSelectedFinancialYear || defaultFY}.`}
                    </Text>
                  </div>
                </div>
                {bulkPayments.length > 0 ? (
                  <>
                    <div className="bulk-payment-entry-summary">
                      <Text type="secondary">
                        Generated letters: {bulkPaymentSummary.totalUnits}
                      </Text>
                      <Text type="secondary">
                        Ready: {bulkPaymentSummary.unitsWithAmount}
                      </Text>
                      <Text type="secondary">
                        Overrides: {bulkPaymentSummary.manualAmountEntries}
                      </Text>
                      <Text strong>
                        Total: Rs. {bulkPaymentSummary.totalAmount.toLocaleString()}
                      </Text>
                    </div>
                    <div className="bulk-payment-table-shell">
                      <Table
                        className="bulk-payment-units-table"
                        dataSource={bulkPayments}
                        pagination={{
                          pageSize: bulkTablePageSize,
                          showSizeChanger: true,
                          pageSizeOptions: [10, 15, 25, 50],
                          onShowSizeChange: (_, size) => setBulkTablePageSize(size)
                        }}
                        rowKey="unit_id"
                        columns={[
                          {
                            title: 'Unit',
                            dataIndex: 'unit_number',
                            key: 'unit_number',
                            width: 300,
                            render: (unitNumber: string, record: BulkPaymentEntry) => (
                              <div className="bulk-payment-unit-cell">
                                <div className="bulk-payment-unit-value">{unitNumber}</div>
                                <div className="bulk-payment-unit-owner">
                                  {record.owner_name || 'No owner assigned'}
                                </div>
                              </div>
                            )
                          },
                          {
                            title: 'Letter Total',
                            key: 'letter_total',
                            width: 150,
                            render: (_: unknown, record: BulkPaymentEntry) => (
                              <strong>Rs. {Math.round(record.matched_letter_amount || 0).toLocaleString()}</strong>
                            )
                          },
                          {
                            title: 'Balance Due',
                            key: 'balance_due',
                            width: 150,
                            render: (_: unknown, record: BulkPaymentEntry) => (
                              <Text strong type={(record.matched_balance_due || 0) > 0 ? 'danger' : 'success'}>
                                Rs. {Math.round(record.matched_balance_due || 0).toLocaleString()}
                              </Text>
                            )
                          },
                          {
                            title: 'Amount (Rs.)',
                            key: 'amount',
                            width: 170,
                            render: (_: unknown, record: BulkPaymentEntry) => {
                              const actualIndex = bulkPayments.findIndex(
                                (p) => p.unit_id === record.unit_id
                              )
                              return (
                                <InputNumber
                                  min={0}
                                  style={{ width: '100%' }}
                                  value={record.payment_amount}
                                  onChange={(val) => {
                                    const newPayments = [...bulkPayments]
                                    newPayments[actualIndex].payment_amount = val || 0
                                    newPayments[actualIndex].amount_source =
                                      (val || 0) > 0 ? 'manual' : 'empty'
                                    setBulkPayments(newPayments)
                                  }}
                                  aria-label={`Enter amount for unit ${record.unit_number}`}
                                />
                              )
                            }
                          },
                          {
                            title: 'Mode',
                            key: 'mode',
                            width: 160,
                            render: (_: unknown, record: BulkPaymentEntry) => {
                              const actualIndex = bulkPayments.findIndex(
                                (p) => p.unit_id === record.unit_id
                              )
                              return (
                                <Select
                                  style={{ width: '100%' }}
                                  value={record.payment_mode}
                                  onChange={(val) => {
                                    const newPayments = [...bulkPayments]
                                    newPayments[actualIndex].payment_mode = val
                                    setBulkPayments(newPayments)
                                  }}
                                  aria-label={`Select payment mode for unit ${record.unit_number}`}
                                >
                                  <Option value="Transfer">Transfer</Option>
                                  <Option value="Cheque">Cheque</Option>
                                  <Option value="Cash">Cash</Option>
                                </Select>
                              )
                            }
                          }
                        ]}
                      />
                    </div>
                  </>
                ) : (
                  <Alert
                    type="warning"
                    showIcon
                    title="No generated unpaid letters found for this project and financial year"
                    description="Generate letters first, or choose another financial year."
                    style={{ marginTop: 12 }}
                  />
                )}
              </div>
            </>
          )}
        </Form>
        </div>
      </Modal>

      {/* Receipt Preview Modal */}
      <Modal
        title={`Receipt - ${currentReceiptPayment?.unit_number}`}
        open={receiptPreviewVisible}
        onCancel={handleCloseReceiptPreview}
        destroyOnClose
        width={700}
        footer={null}
        className="mobile-fullscreen-modal"
      >
        {receiptPreviewLoading ? (
          <div style={{ textAlign: 'center', padding: '60px 20px' }}>
            <Spin size="large" />
          </div>
        ) : currentReceiptPayment ? (
          <div style={{ padding: '20px 0' }}>
            {/* Key Info Cards */}
            <Row gutter={[16, 16]} style={{ marginBottom: '32px' }}>
              <Col span={12}>
                <div style={{ 
                  background: '#f8fafc', 
                  padding: '20px', 
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0'
                }}>
                  <div style={{ 
                    color: '#64748b', 
                    fontSize: '13px', 
                    marginBottom: '8px',
                    fontWeight: '500'
                  }}>
                    Receipt Number
                  </div>
                  <div style={{ 
                    fontSize: '20px', 
                    fontWeight: '700',
                    color: '#1e293b'
                  }}>
                    {currentReceiptPayment.receipt_number || 'Not Generated'}
                  </div>
                </div>
              </Col>
              <Col span={12}>
                <div style={{ 
                  background: '#f8fafc', 
                  padding: '20px', 
                  borderRadius: '12px',
                  border: '1px solid #e2e8f0'
                }}>
                  <div style={{ 
                    color: '#64748b', 
                    fontSize: '13px', 
                    marginBottom: '8px',
                    fontWeight: '500'
                  }}>
                    Amount Paid
                  </div>
                  <div style={{ 
                    fontSize: '20px', 
                    fontWeight: '700',
                    color: '#059669'
                  }}>
                    Rs. {currentReceiptPayment.payment_amount.toLocaleString('en-IN')}
                  </div>
                </div>
              </Col>
            </Row>

            {/* Payment Details */}
            <div style={{ marginBottom: '24px' }}>
              <h4 style={{ 
                margin: '0 0 16px 0', 
                fontSize: '16px',
                color: '#1e293b',
                fontWeight: '600'
              }}>
                Payment Details
              </h4>
              <Row gutter={[16, 12]}>
                <Col span={12}>
                  <div>
                    <span style={{ color: '#64748b', fontSize: '13px' }}>Unit</span>
                    <div style={{ fontSize: '15px', fontWeight: '500', marginTop: '4px' }}>
                      {currentReceiptPayment.unit_number}
                    </div>
                  </div>
                </Col>
                <Col span={12}>
                  <div>
                    <span style={{ color: '#64748b', fontSize: '13px' }}>Owner</span>
                    <div style={{ fontSize: '15px', fontWeight: '500', marginTop: '4px' }}>
                      {currentReceiptPayment.owner_name || 'No owner assigned'}
                    </div>
                  </div>
                </Col>
                <Col span={12}>
                  <div>
                    <span style={{ color: '#64748b', fontSize: '13px' }}>Payment Date</span>
                    <div style={{ fontSize: '15px', fontWeight: '500', marginTop: '4px' }}>
                      {dayjs(currentReceiptPayment.payment_date).format('DD MMM YYYY')}
                    </div>
                  </div>
                </Col>
                <Col span={12}>
                  <div>
                    <span style={{ color: '#64748b', fontSize: '13px' }}>Payment Mode</span>
                    <div style={{ fontSize: '15px', fontWeight: '500', marginTop: '4px' }}>
                      {currentReceiptPayment.payment_mode}
                    </div>
                  </div>
                </Col>
                {currentReceiptPayment.cheque_number && (
                  <Col span={12}>
                    <div>
                      <span style={{ color: '#64748b', fontSize: '13px' }}>Reference #</span>
                      <div style={{ fontSize: '15px', fontWeight: '500', marginTop: '4px' }}>
                        {currentReceiptPayment.cheque_number}
                      </div>
                    </div>
                  </Col>
                )}
                {currentReceiptPayment.financial_year && (
                  <Col span={12}>
                    <div>
                      <span style={{ color: '#64748b', fontSize: '13px' }}>Financial Year</span>
                      <div style={{ fontSize: '15px', fontWeight: '500', marginTop: '4px' }}>
                        {currentReceiptPayment.financial_year}
                      </div>
                    </div>
                  </Col>
                )}
              </Row>
            </div>

            {/* Remarks */}
            {currentReceiptPayment.remarks && (
              <div style={{ marginBottom: '32px' }}>
                <h4 style={{ 
                  margin: '0 0 8px 0', 
                  fontSize: '16px',
                  color: '#1e293b',
                  fontWeight: '600'
                }}>
                  Remarks
                </h4>
                <div style={{ 
                  background: '#f8fafc', 
                  padding: '12px 16px', 
                  borderRadius: '8px',
                  fontSize: '14px',
                  color: '#475569'
                }}>
                  {currentReceiptPayment.remarks}
                </div>
              </div>
            )}

            {/* Actions */}
            <div style={{ 
              display: 'flex', 
              justifyContent: 'flex-end',
              gap: '12px',
              paddingTop: '24px',
              borderTop: '1px solid #e2e8f0'
            }}>
              <Button onClick={handleCloseReceiptPreview}>
                Close
              </Button>
              <Button
                type="primary"
                icon={<PrinterOutlined />}
                onClick={() => currentReceiptPayment.id && handlePrintReceipt(currentReceiptPayment.id)}
              >
                Generate Receipt
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}

export default Payments
