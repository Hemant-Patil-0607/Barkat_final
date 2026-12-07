"use client"

import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { apiBridge } from '@/services/apiBridge'
import {
  Modal,
  Table,
  Button,
  Form,
  Input,
  InputNumber,
  Space,
  Divider,
  Select,
  Popconfirm,
  Tag,
  Card,
  Typography,
  Alert,
  Tooltip
} from 'antd'
import {
  PlusOutlined,
  DeleteOutlined,
  PercentageOutlined,
  EditOutlined
} from '@ant-design/icons'
import { MaintenanceRate, MaintenanceSlab, ProjectChargesConfig } from '@/types'
import FilterPanel, { createSelectFilter } from '@/components/shared/FilterPanel'
import { getCurrentFinancialYear, getUpcomingFinancialYear } from '@/utils/financialYear'
import { appMessage as message } from '@/utils/appMessage'
import { useAuth } from '@/contexts/AuthContext'

interface MaintenanceRateModalProps {
  projectId: number
  projectName: string
  workingFinancialYear?: string
  visible: boolean
  onCancel: () => void
}

const { Option } = Select
const { Text, Title } = Typography

const UNIT_TYPE_OPTIONS = ['All', 'Plot', 'Bungalow', 'Garden'] as const

const DEFAULT_PROJECT_CHARGES_CONFIG: ProjectChargesConfig = {
  project_id: 0,
  na_tax_rate_per_sqft: 0,
  solar_contribution: 0,
  cable_charges: 0,
  penalty_percentage: 0,
  penalty_label: 'Penalty',
  early_payment_discount_percentage: 0
}

interface RateFormValues {
  financial_year: string
  unit_type: string
  rate_per_sqft: number
  gst_percent: number
  penalty_percentage?: number
  billing_frequency: string
  due_date?: string
  discount_percentage?: number
}

interface SlabFormValues {
  due_date: string
  discount_percentage: number
}

interface FinancialYearDateBounds {
  start: string
  end: string
  startLabel: string
  endLabel: string
}

type FormValidationError = {
  errorFields?: unknown[]
}

const getFinancialYearDateBounds = (
  financialYear?: string | null
): FinancialYearDateBounds | null => {
  const [startYearRaw, endYearRaw] = String(financialYear || '').split('-')
  const startYear = Number(startYearRaw)

  if (!startYearRaw || !endYearRaw || Number.isNaN(startYear)) {
    return null
  }

  const endYear =
    endYearRaw.length === 2 ? Number(`${startYearRaw.slice(0, 2)}${endYearRaw}`) : Number(endYearRaw)

  if (Number.isNaN(endYear)) {
    return null
  }

  return {
    start: `${startYear}-04-01`,
    end: `${endYear}-03-31`,
    startLabel: `01 Apr ${startYear}`,
    endLabel: `31 Mar ${endYear}`
  }
}

const MaintenanceRateModal: React.FC<MaintenanceRateModalProps> = ({
  projectId,
  projectName,
  workingFinancialYear,
  visible,
  onCancel
}) => {
  // PRA-UI (polish audit): all rate/slab writes need `billing:write` on the
  // backend; a read-only role must not see Add/Edit/Delete controls at all.
  const { hasPermission } = useAuth()
  const canWriteRates = hasPermission('billing:write')
  const [rates, setRates] = useState<MaintenanceRate[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingSlabs, setLoadingSlabs] = useState(false)
  const [isAddingRate, setIsAddingRate] = useState(false)
  const [editingRateId, setEditingRateId] = useState<number | null>(null)
  const [selectedRate, setSelectedRate] = useState<MaintenanceRate | null>(null)
  const [slabs, setSlabs] = useState<MaintenanceSlab[]>([])
  const [isAddingSlab, setIsAddingSlab] = useState(false)
  const [editingSlabId, setEditingSlabId] = useState<number | null>(null)
  const [filterFY, setFilterFY] = useState<string | null>(workingFinancialYear ?? null)
  const [filterUnitType, setFilterUnitType] = useState<string>('All')
  const [projectChargesConfig, setProjectChargesConfig] = useState<ProjectChargesConfig>({
    ...DEFAULT_PROJECT_CHARGES_CONFIG,
    project_id: projectId
  })

  const [rateForm] = Form.useForm<RateFormValues>()
  const [slabForm] = Form.useForm<SlabFormValues>()
  const watchedPenaltyPercentage = Form.useWatch('penalty_percentage', rateForm)

  const isFormValidationError = (error: unknown): error is FormValidationError => {
    return !!error && typeof error === 'object' && 'errorFields' in error
  }

  const getErrorMessage = useCallback((error: unknown, fallback: string): string => {
    if (error instanceof Error && error.message.trim()) {
      return error.message
    }
    return fallback
  }, [])

  const fetchRates = useCallback(async (): Promise<void> => {
    if (!projectId) return

    setLoading(true)
    try {
      const data = await apiBridge.rates.getByProject(projectId)
      setRates(data || [])
    } catch (error) {
      console.error('Failed to fetch rates:', error)
      message.error('Could not load rates')
    } finally {
      setLoading(false)
    }
  }, [projectId])

  const fetchProjectChargesConfig = useCallback(async (): Promise<void> => {
    if (!projectId) return

    try {
      const config = await apiBridge.projects.getChargesConfig(projectId)
      setProjectChargesConfig(
        config
          ? {
              ...DEFAULT_PROJECT_CHARGES_CONFIG,
              ...config,
              project_id: projectId,
              penalty_label:
                config.penalty_label === 'Late Payment Charges'
                  ? 'Late Payment Charges'
                  : 'Penalty'
            }
          : {
              ...DEFAULT_PROJECT_CHARGES_CONFIG,
              project_id: projectId
            }
      )
    } catch (error) {
      console.error('Failed to fetch project charges config:', error)
      setProjectChargesConfig({
        ...DEFAULT_PROJECT_CHARGES_CONFIG,
        project_id: projectId
      })
    }
  }, [projectId])

  const resetBillingDates = useCallback((): void => {
    rateForm.setFieldsValue({
      due_date: undefined,
      discount_percentage: undefined
    })
  }, [rateForm])

  useEffect(() => {
    if (visible && projectId) {
      fetchRates()
      fetchProjectChargesConfig()
      setSelectedRate(null)
      setSlabs([])
      setIsAddingRate(false)
      setEditingRateId(null)
      setIsAddingSlab(false)
      setEditingSlabId(null)
      setFilterFY(workingFinancialYear ?? null)
      resetBillingDates()
      rateForm.resetFields()
      slabForm.resetFields()
    }
  }, [
    visible,
    projectId,
    fetchProjectChargesConfig,
    fetchRates,
    rateForm,
    resetBillingDates,
    slabForm,
    workingFinancialYear
  ])

  const fyOptions = useMemo(() => {
    const years = Array.from(
      new Set(rates.map((r) => r.financial_year).filter(Boolean))
    ) as string[]
    const currentFY = getCurrentFinancialYear()
    const upcomingFY = getUpcomingFinancialYear(currentFY)
    return Array.from(
      new Set(
        [workingFinancialYear, ...years, currentFY, upcomingFY].filter(
          (fy): fy is string => Boolean(fy)
        )
      )
    ).sort().reverse()
  }, [rates, workingFinancialYear])

  const formFinancialYearOptions = useMemo(() => {
    const today = new Date()
    const currentFyStartYear = today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1
    const rollingYears = Array.from({ length: 10 }, (_, idx) => {
      const startYear = currentFyStartYear - 2 + idx
      const endYear = String(startYear + 1).slice(-2)
      return `${startYear}-${endYear}`
    })
    const existingYears = rates.map((r) => r.financial_year).filter(Boolean) as string[]
    return Array.from(
      new Set(
        [workingFinancialYear, ...rollingYears, ...existingYears].filter(
          (fy): fy is string => Boolean(fy)
        )
      )
    )
      .sort()
      .reverse()
  }, [rates, workingFinancialYear])

  const filteredRates = useMemo(() => {
    return rates.filter((r) => {
      const fyOk = !filterFY || r.financial_year === filterFY
      const typeOk = filterUnitType === 'All' || (r.unit_type || 'Bungalow') === filterUnitType
      return fyOk && typeOk
    })
  }, [rates, filterFY, filterUnitType])

  const selectedRateDateBounds = useMemo(
    () => getFinancialYearDateBounds(selectedRate?.financial_year),
    [selectedRate?.financial_year]
  )

  useEffect(() => {
    if (!selectedRate) return

    const visibleSelectedRate = filteredRates.find((rate) => rate.id === selectedRate.id)
    if (!visibleSelectedRate) {
      setSelectedRate(null)
      setSlabs([])
      setIsAddingSlab(false)
      setEditingSlabId(null)
      slabForm.resetFields()
      return
    }

    if (visibleSelectedRate !== selectedRate) {
      setSelectedRate(visibleSelectedRate)
    }
  }, [filteredRates, selectedRate, slabForm])

  const rateFilterFields = useMemo(
    () => [
      createSelectFilter(
        'filterFY',
        'Financial Year',
        fyOptions.map((fy) => ({
          value: fy,
          label: fy === workingFinancialYear ? `${fy} (Working)` : fy
        })),
        'Financial Year',
        {
          emptyValue: workingFinancialYear ?? null
        }
      ),
      createSelectFilter(
        'filterUnitType',
        'Unit Type',
        UNIT_TYPE_OPTIONS.map((unitType) => ({ value: unitType, label: unitType })),
        'Unit Type',
        {
          emptyValue: 'All',
          isActive: (value) => value !== null && value !== 'All'
        }
      )
    ],
    [fyOptions, workingFinancialYear]
  )

  const rateFilterValues = useMemo(
    () => ({
      filterFY,
      filterUnitType
    }),
    [filterFY, filterUnitType]
  )

  const handleRateFilterChange = useCallback((key: string, value: unknown) => {
    switch (key) {
      case 'filterFY':
        setFilterFY((value as string | null | undefined) ?? null)
        break
      case 'filterUnitType':
        setFilterUnitType((value as string | null | undefined) ?? 'All')
        break
      default:
        break
    }
  }, [])

  const checkDuplicateRate = useCallback(
    (financial_year: string, unit_type: string, excludeId?: number): boolean => {
      return rates.some(
        (rate) =>
          rate.financial_year === financial_year &&
          (rate.unit_type || 'Bungalow') === (unit_type || 'Bungalow') &&
          rate.id !== excludeId
      )
    },
    [rates]
  )

  const handleSaveRate = async (): Promise<void> => {
    try {
      const values = await rateForm.validateFields()

      const isDuplicate = checkDuplicateRate(
        values.financial_year,
        values.unit_type || 'Bungalow',
        editingRateId || undefined
      )

      if (isDuplicate) {
        message.error('A rate already exists for this financial year and unit type')
        return
      }

      setLoading(true)
      const normalizedPenaltyLabel: ProjectChargesConfig['penalty_label'] =
        projectChargesConfig.penalty_label === 'Late Payment Charges'
          ? 'Late Payment Charges'
          : 'Penalty'
      if (editingRateId) {
        await apiBridge.rates.update(editingRateId, {
          ...values,
          unit_type: values.unit_type || 'Bungalow',
          gst_percent: values.gst_percent ?? 0,
          penalty_percentage: values.penalty_percentage ?? null,
          billing_frequency: values.billing_frequency
        })
        await apiBridge.projects.saveChargesConfig({
          ...projectChargesConfig,
          project_id: projectId,
          penalty_label: normalizedPenaltyLabel
        })
        message.success('Rate updated')
      } else {
        await apiBridge.rates.create({
          ...values,
          unit_type: values.unit_type || 'Bungalow',
          gst_percent: values.gst_percent ?? 0,
          penalty_percentage: values.penalty_percentage ?? null,
          billing_frequency: values.billing_frequency || 'YEARLY',
          project_id: projectId
        } as MaintenanceRate)
        await apiBridge.projects.saveChargesConfig({
          ...projectChargesConfig,
          project_id: projectId,
          penalty_label: normalizedPenaltyLabel
        })

        message.success('Rate added')
      }

      setIsAddingRate(false)
      setEditingRateId(null)
      resetBillingDates()
      rateForm.resetFields()
      fetchRates()
    } catch (error) {
      if (!isFormValidationError(error)) {
        message.error(getErrorMessage(error, 'Could not save the rate'))
      }
    } finally {
      setLoading(false)
    }
  }

  const handleEditRate = async (rate: MaintenanceRate): Promise<void> => {
    setEditingRateId(rate.id ?? null)
    setIsAddingRate(true)

    rateForm.setFieldsValue({
      financial_year: rate.financial_year,
      unit_type: rate.unit_type || 'Bungalow',
      rate_per_sqft: rate.rate_per_sqft,
      gst_percent: rate.gst_percent ?? undefined,
      penalty_percentage: rate.penalty_percentage ?? undefined,
      billing_frequency: rate.billing_frequency ?? undefined
    })
  }

  const handleDeleteRate = async (id: number): Promise<void> => {
    try {
      await apiBridge.rates.delete(id)
      message.success('Rate deleted')
      fetchRates()
      if (selectedRate?.id === id) {
        setSelectedRate(null)
        setSlabs([])
      }
      if (editingRateId === id) {
        setIsAddingRate(false)
        setEditingRateId(null)
        rateForm.resetFields()
        resetBillingDates()
      }
    } catch (error) {
      console.error('Failed to delete rate:', error)
      message.error('Could not delete the rate')
    }
  }

  const handleViewSlabs = async (rate: MaintenanceRate): Promise<void> => {
    setSelectedRate(rate)
    setIsAddingSlab(false)
    setEditingSlabId(null)
    slabForm.resetFields()
    setLoadingSlabs(true)
    try {
      const data = await apiBridge.rates.getSlabs(rate.id!)
      setSlabs(data || [])
    } catch (error) {
      console.error('Failed to fetch slabs:', error)
      message.error('Could not load slabs')
    } finally {
      setLoadingSlabs(false)
    }
  }

  const getSlabDueDateError = useCallback(
    (dueDate: string): string | null => {
      if (!selectedRateDateBounds || !selectedRate) return null
      if (dueDate < selectedRateDateBounds.start || dueDate > selectedRateDateBounds.end) {
        return `Due date must be within FY ${selectedRate.financial_year} (${selectedRateDateBounds.startLabel} to ${selectedRateDateBounds.endLabel})`
      }
      return null
    },
    [selectedRate, selectedRateDateBounds]
  )

  const handleSaveSlab = async (): Promise<void> => {
    if (!selectedRate) {
      message.warning('Select a rate first')
      return
    }

    try {
      const values = await slabForm.validateFields()

      const dueDateError = getSlabDueDateError(values.due_date)
      if (dueDateError) {
        message.warning(dueDateError)
        return
      }

      setLoadingSlabs(true)
      if (editingSlabId) {
        await apiBridge.rates.updateSlab(editingSlabId, {
          due_date: values.due_date,
          discount_percentage: values.discount_percentage,
          is_early_payment: true
        })
        message.success('Slab updated')
      } else {
        await apiBridge.rates.addSlab({
          ...values,
          rate_id: selectedRate.id!,
          is_early_payment: true
        } as MaintenanceSlab)
        message.success('Slab added')
      }

      setIsAddingSlab(false)
      setEditingSlabId(null)
      slabForm.resetFields()
      await handleViewSlabs(selectedRate)
    } catch (error) {
      if (!isFormValidationError(error)) {
        message.error(
          getErrorMessage(error, editingSlabId ? 'Could not update the slab' : 'Could not add the slab')
        )
      }
    } finally {
      setLoadingSlabs(false)
    }
  }

  const handleEditSlab = (slab: MaintenanceSlab): void => {
    setEditingSlabId(slab.id ?? null)
    setIsAddingSlab(true)
    slabForm.setFieldsValue({
      due_date: slab.due_date,
      discount_percentage: slab.discount_percentage
    })
  }

  const handleDeleteSlab = async (id: number): Promise<void> => {
    try {
      await apiBridge.rates.deleteSlab(id)
      message.success('Slab deleted')
      if (editingSlabId === id) {
        setEditingSlabId(null)
        setIsAddingSlab(false)
        slabForm.resetFields()
      }
      if (selectedRate) handleViewSlabs(selectedRate)
    } catch (error) {
      console.error('Failed to delete slab:', error)
      message.error('Could not delete the slab')
    }
  }

  const hasActiveFilters = useMemo(() => {
    return filterFY !== null || filterUnitType !== 'All'
  }, [filterFY, filterUnitType])

  const clearAllFilters = useCallback(() => {
    setFilterFY(workingFinancialYear ?? null)
    setFilterUnitType('All')
  }, [workingFinancialYear])

  const formatBillingFrequency = useCallback((frequency: string): string => {
    const frequencyMap: Record<string, string> = {
      YEARLY: 'Yearly',
      MONTHLY: 'Monthly',
      QUARTERLY: 'Quarterly',
      HALFYEARLY: 'Half-Yearly'
    }
    return frequencyMap[frequency] || 'Not set'
  }, [])

  const rateColumns = [
    {
      title: 'Financial Year',
      dataIndex: 'financial_year',
      key: 'financial_year'
    },
    {
      title: 'Unit Type',
      dataIndex: 'unit_type',
      key: 'unit_type',
      render: (val: string): React.ReactNode => <Tag>{val || 'Bungalow'}</Tag>
    },
    {
      title: 'Rate/Sqft',
      dataIndex: 'rate_per_sqft',
      key: 'rate_per_sqft',
      render: (val: number): string => `\u20B9${val?.toFixed(2) || '0.00'}`
    },
    {
      title: 'GST %',
      dataIndex: 'gst_percent',
      key: 'gst_percent',
      render: (val: number): React.ReactNode =>
        (val ?? 0) > 0 ? <Tag color="orange">{val}%</Tag> : <Tag>None</Tag>
    },
    {
      title: 'After Due Date',
      dataIndex: 'penalty_percentage',
      key: 'penalty_percentage',
      render: (val: number | null | undefined): React.ReactNode =>
        (
          <div>
            {val !== null && val !== undefined ? (
              <Tag color="red">{val}%</Tag>
            ) : (
              <Tag>Default</Tag>
            )}
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {projectChargesConfig.penalty_label}
              </Text>
            </div>
          </div>
        )
    },
    {
      title: 'Billing Frequency',
      dataIndex: 'billing_frequency',
      key: 'billing_frequency',
      render: (val: string): React.ReactNode => (
        <Tag color="blue">{formatBillingFrequency(val)}</Tag>
      )
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_: unknown, record: MaintenanceRate): React.ReactNode => (
        <Space>
          {canWriteRates && (
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEditRate(record)}
              aria-label={`Edit ${record.financial_year} ${record.unit_type || 'Bungalow'} rate`}
            >
              Edit
            </Button>
          )}
          <Button
            size="small"
            icon={<PercentageOutlined />}
            onClick={() => handleViewSlabs(record)}
            type={selectedRate?.id === record.id ? 'primary' : 'default'}
            loading={selectedRate?.id === record.id && loadingSlabs}
            aria-label={`View slabs for ${record.financial_year} ${record.unit_type || 'Bungalow'}`}
          >
            Slabs
          </Button>
          {canWriteRates && (
            <Popconfirm
              title="Delete rate?"
              description="This cannot be undone."
              onConfirm={() => handleDeleteRate(record.id!)}
              okText="Delete"
              cancelText="Cancel"
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                aria-label={`Delete ${record.financial_year} ${record.unit_type || 'Bungalow'} rate`}
              />
            </Popconfirm>
          )}
        </Space>
      )
    }
  ]

  const slabColumns = [
    {
      title: 'Due Date',
      dataIndex: 'due_date',
      key: 'due_date',
      render: (date: string): string => {
        if (!date) return '-'
        return new Date(date).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        })
      }
    },
    {
      title: 'Discount Percentage',
      dataIndex: 'discount_percentage',
      key: 'discount_percentage',
      render: (val: number): string => `${val}%`
    },
    {
      title: 'Action',
      key: 'action',
      render: (_: unknown, record: MaintenanceSlab): React.ReactNode => (
        <Space>
          {canWriteRates && (
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEditSlab(record)}
              aria-label={`Edit slab with ${record.discount_percentage}% discount due ${record.due_date}`}
            >
              Edit
            </Button>
          )}
          {canWriteRates && (
            <Popconfirm
              title="Delete slab?"
              description="This cannot be undone."
              onConfirm={() => handleDeleteSlab(record.id!)}
              okText="Delete"
              cancelText="Cancel"
            >
              <Button
                size="small"
                danger
                icon={<DeleteOutlined />}
                aria-label={`Delete slab with ${record.discount_percentage}% discount due ${record.due_date}`}
              />
            </Popconfirm>
          )}
        </Space>
      )
    }
  ]

  const handleCancelRateForm = (): void => {
    setIsAddingRate(false)
    setEditingRateId(null)
    resetBillingDates()
    rateForm.resetFields()
  }

  const handleCancelSlabForm = (): void => {
    setIsAddingSlab(false)
    setEditingSlabId(null)
    slabForm.resetFields()
  }

  return (
    <>
      {/* Slab form renders conditionally inside the modal; keep the instance
          connected at component root so slab form APIs are safe before it mounts. */}
      <Form form={slabForm} component={false} />
      <Modal
        title={`Maintenance rates: ${projectName}`}
        open={visible}
        onCancel={onCancel}
        footer={null}
        width={900}
        style={{ maxWidth: '95vw', maxHeight: '90vh', top: 20 }}
        styles={{ body: { maxHeight: 'calc(90vh - 100px)', overflowY: 'auto', padding: '16px 24px' } }}
        className="maintenance-rate-modal"
        destroyOnHidden
      >
      <div style={{ marginBottom: 20 }}>
        <div style={{ marginBottom: 12 }}>
          <Text strong style={{ fontSize: 16, display: 'block', marginBottom: 4 }}>
            {projectName}
          </Text>
          <Text type="secondary">
            {workingFinancialYear
              ? `Working FY: ${workingFinancialYear}. Review rates for this year, then manage slabs below.`
              : 'Add rates for the billing year, then manage slabs below.'}
          </Text>
        </div>
        <Alert
          title="Penalty setting"
          description="Set late-payment penalty here. If blank, the project default is used."
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
        />
        <Card size="small" style={{ marginBottom: 16 }}>
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            <div>
              <Title level={5} style={{ margin: 0 }}>
                Rates
              </Title>
              <Text type="secondary">Filter existing rates or add a new one.</Text>
            </div>
            <FilterPanel
              filters={rateFilterFields}
              values={rateFilterValues}
              onChange={handleRateFilterChange}
              onClear={clearAllFilters}
              showActiveFilters={hasActiveFilters}
              variant="plain"
            >
              <div className="app-filter-field" style={{ width: 'auto', minWidth: 'fit-content' }}>
                <span
                  className="app-filter-field-label"
                  aria-hidden="true"
                  style={{ visibility: 'hidden' }}
                >
                  Action
                </span>
                {canWriteRates ? (
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setEditingRateId(null)
                      rateForm.resetFields()
                      rateForm.setFieldsValue({
                        financial_year: workingFinancialYear,
                        billing_frequency: 'YEARLY'
                      })
                      setIsAddingRate(true)
                    }}
                    disabled={isAddingRate}
                  >
                    {'Add Rate'}
                  </Button>
                ) : (
                  <Text type="secondary">Read-only access</Text>
                )}
              </div>
            </FilterPanel>
          </Space>
        </Card>

        {isAddingRate && (
          <Card
            size="small"
            className="maintenance-rate-editor-card"
            style={{ marginBottom: 16, backgroundColor: '#fafafa' }}
          >
            <Form
              form={rateForm}
              layout="vertical"
              onFinish={handleSaveRate}
              className="maintenance-rate-editor-form"
            >
              <div className="maintenance-rate-editor-grid">
              <Form.Item<RateFormValues>
                name="financial_year"
                label="Financial Year"
                rules={[{ required: true, message: 'Financial Year is required' }]}
              >
                <Select aria-label="Financial year">
                  {formFinancialYearOptions.map((fy) => (
                    <Option key={fy} value={fy}>
                      {fy}
                    </Option>
                  ))}
                </Select>
              </Form.Item>
              <Form.Item<RateFormValues>
                name="unit_type"
                label="Unit Type"
                initialValue="All"
              >
                <Select aria-label="Unit type">
                  {UNIT_TYPE_OPTIONS.map((unitType) => (
                    <Option key={unitType} value={unitType}>
                      {unitType}
                    </Option>
                  ))}
                </Select>
              </Form.Item>
              <Form.Item<RateFormValues>
                name="rate_per_sqft"
                label="Rate per Sqft (\u20B9)"
                rules={[
                  { required: true, message: 'Rate is required' },
                  { type: 'number', min: 0, message: 'Rate must be positive' }
                ]}
              >
                <InputNumber
                  min={0}
                  placeholder="0.00"
                  style={{ width: '100%' }}
                  aria-label="Rate per square foot"
                  precision={2}
                />
              </Form.Item>
                <Form.Item<RateFormValues>
                  name="gst_percent"
                  label="GST %"
                  tooltip="GST added on top of maintenance"
              >
                <InputNumber
                  min={0}
                  max={100}
                    placeholder="0.00"
                    style={{ width: '100%' }}
                    aria-label="GST percentage"
                    precision={2}
                  />
                </Form.Item>
                <Form.Item<RateFormValues>
                  name="billing_frequency"
                  label="Billing Frequency"
                  initialValue="YEARLY"
                  rules={[{ required: true, message: 'Billing frequency is required' }]}
                >
                  <Select aria-label="Billing frequency" placeholder="Select billing frequency">
                    <Option value="YEARLY">Yearly</Option>
                    <Option value="MONTHLY">Monthly</Option>
                    <Option value="QUARTERLY">Quarterly</Option>
                    <Option value="HALFYEARLY">Half-Yearly</Option>
                  </Select>
                </Form.Item>
                <div className="maintenance-rate-afterdue">
                  <div className="maintenance-rate-afterdue-header">
                    <Text strong className="maintenance-rate-afterdue-title">
                      After Due Date
                    </Text>
                    <Text type="secondary" className="maintenance-rate-afterdue-preview">
                      {projectChargesConfig.penalty_label}
                      {typeof watchedPenaltyPercentage === 'number'
                        ? ` at ${watchedPenaltyPercentage}%`
                        : ''}
                    </Text>
                  </div>

                  <div className="maintenance-rate-afterdue-fields">
                    <Form.Item
                      label="Charge Name"
                      tooltip="Label shown in billing output"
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
                          { value: 'Late Payment Charges', label: 'Late Payment Charges' }
                        ]}
                        aria-label="Penalty label"
                      />
                    </Form.Item>

                    <Form.Item<RateFormValues>
                      name="penalty_percentage"
                      label="Rate (%)"
                      tooltip="Rate added after the due date"
                    >
                      <InputNumber
                        min={0}
                        max={100}
                        placeholder="Default"
                        style={{ width: '100%' }}
                        aria-label="Penalty percentage"
                        precision={2}
                      />
                    </Form.Item>
                  </div>
                </div>
              </div>

              <Divider style={{ margin: '18px 0 14px' }} />
              <Alert
                title="Manage early payment discounts in slabs"
                description="Set due dates and early payment discounts below."
                type="info"
                showIcon
                style={{ marginBottom: 16 }}
              />
              <div className="maintenance-rate-editor-actions">
                <Space>
                  <Button type="primary" htmlType="submit" loading={loading}>
                    Save
                  </Button>
                  <Button onClick={handleCancelRateForm}>Cancel</Button>
                </Space>
              </div>
            </Form>
          </Card>
        )}

        <Table
          dataSource={filteredRates}
          columns={rateColumns}
          rowKey="id"
          loading={loading}
          pagination={{ pageSize: 5, showSizeChanger: false }}
          locale={{
            emptyText: canWriteRates
              ? 'No rates found. Click "Add Rate" to create your first rate.'
              : 'No rates configured for this project yet.'
          }}
          scroll={{ x: 'max-content' }}
        />
      </div>

      {selectedRate && (
        <>
          <Divider />
          <div style={{ marginBottom: 16 }}>
            <Title level={4} style={{ marginBottom: 8 }}>
              Early Payment Slabs
            </Title>
            <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
              Discounts for {selectedRate.financial_year} - {selectedRate.unit_type || 'Bungalow'}{' '}
              rate
            </Text>
            {selectedRateDateBounds && (
              <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
                Allowed slab dates: {selectedRateDateBounds.startLabel} to {selectedRateDateBounds.endLabel}
              </Text>
            )}

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 16,
                flexWrap: 'wrap',
                gap: '16px'
              }}
            >
              <Text>
                {slabs.length > 0
                  ? `${slabs.length} slab${slabs.length !== 1 ? 's' : ''} configured`
                  : 'No slabs configured yet'}
              </Text>
              {canWriteRates && (
                <Tooltip title="Add discount slabs for early payments">
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setEditingSlabId(null)
                      slabForm.resetFields()
                      setIsAddingSlab(true)
                    }}
                    disabled={isAddingSlab}
                  >
                    Add Slab
                  </Button>
                </Tooltip>
              )}
            </div>

            {isAddingSlab && (
              <Card size="small" style={{ marginBottom: 16, backgroundColor: '#fafafa' }}>
                <Form form={slabForm} layout="inline" onFinish={handleSaveSlab}>
                  <Form.Item<SlabFormValues>
                    name="due_date"
                    label="Due Date"
                    rules={[{ required: true, message: 'Due date is required' }]}
                    style={{ marginBottom: 8 }}
                  >
                    <Input
                      type="date"
                      aria-label="Slab due date"
                      min={selectedRateDateBounds?.start}
                      max={selectedRateDateBounds?.end}
                    />
                  </Form.Item>
                  <Form.Item<SlabFormValues>
                    name="discount_percentage"
                    label="Discount Percentage"
                    rules={[
                      { required: true, message: 'Discount percentage is required' },
                      {
                        type: 'number',
                        min: 0,
                        max: 100,
                        message: 'Discount must be between 0-100%'
                      }
                    ]}
                    style={{ marginBottom: 8 }}
                  >
                    <InputNumber
                      min={0}
                      max={100}
                      placeholder="%"
                      style={{ width: 100 }}
                      aria-label="Discount percentage"
                    />
                  </Form.Item>
                  <Form.Item style={{ marginBottom: 8 }}>
                    <Space>
                      <Button type="primary" htmlType="submit" loading={loadingSlabs}>
                        {editingSlabId ? 'Update' : 'Save'}
                      </Button>
                      <Button onClick={handleCancelSlabForm}>Cancel</Button>
                    </Space>
                  </Form.Item>
                </Form>
              </Card>
            )}

            {slabs.length > 0 ? (
              <Table
                dataSource={slabs}
                columns={slabColumns}
                rowKey="id"
                size="small"
                pagination={false}
                loading={loadingSlabs}
                locale={{
                  emptyText: canWriteRates
                    ? 'No slabs found. Click "Add Slab" to create your first discount slab.'
                    : 'No discount slabs configured for this rate.'
                }}
              />
            ) : (
              <Alert
                title="No early payment slabs"
                description="Add slabs to offer early payment discounts."
                type="info"
                showIcon
              />
            )}
          </div>
        </>
      )}
    </Modal>
    </>
  )
}

export default MaintenanceRateModal
