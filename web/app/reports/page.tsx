"use client"

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { apiBridge } from '@/services/apiBridge'
import { useRouter } from 'next/navigation'
import {
  Card,
  Row,
  Col,
  Statistic,
  Typography,
  Table,
  Space,
  Button,
  TableProps,
  Tooltip,
  Tag,
  Alert
} from 'antd'
import {
  FileExcelOutlined,
  ExclamationCircleOutlined,
  FilterOutlined,
  BarChartOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import { appMessage as message } from '@/utils/appMessage'

import {
  Project,
  FinancialReportFilters,
  FinancialReportYearlyData as YearlyData,
  FinancialReportYearlyTotal as YearlyTotal,
  FinancialReportRow as PivotData
} from '@/types'
import { showCompletionWithNextStep } from '@/utils/workflowGuidance'
import { useWorkingProject } from '@/contexts/WorkingProjectContext'
import FilterPanel, {
  createRangeFilter,
  createSearchFilter,
  createSelectFilter
} from '@/components/shared/FilterPanel'

const { Title, Text } = Typography

const ReportsPage: React.FC = () => {
  const router = useRouter()
  const { workingProjectId } = useWorkingProject()
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedUnitType, setSelectedUnitType] = useState<string | null>(null)
  const [selectedStatus, setSelectedStatus] = useState<string | null>(null)
  const [outstandingRange, setOutstandingRange] = useState<[number | null, number | null]>([
    null,
    null
  ])

  const [pivotData, setPivotData] = useState<PivotData[]>([])
  const [years, setYears] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [pageSize, setPageSize] = useState(20)
  const [exporting, setExporting] = useState(false)
  const [screenWidth, setScreenWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 1024)
  const [searchText, setSearchText] = useState('')

  const [stats, setStats] = useState({
    totalBilled: 0,
    totalCollected: 0,
    outstanding: 0
  })

  const [yearlyTotals, setYearlyTotals] = useState<YearlyTotal[]>([])
  const hasLoadedReportRef = useRef(false)

  const selectedProjectRecord = useMemo(
    () => projects.find((project) => project.id === workingProjectId) || null,
    [projects, workingProjectId]
  )

  // Handle screen resize for responsive columns
  useEffect(() => {
    const handleResize = (): void => setScreenWidth(window.innerWidth)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    const fetchProjects = async (): Promise<void> => {
      try {
        const allProjects = await apiBridge.projects.getAll()
        setProjects(allProjects)
      } catch (error) {
        console.error('Failed to load projects:', error)
        message.error('Could not load projects')
      }
    }

    void fetchProjects()
  }, [])

  // Get selected project name for display
  const selectedProjectName = useMemo(() => {
    return selectedProjectRecord?.name || ''
  }, [selectedProjectRecord])

  // Get unique unit types for filter
  const unitTypes = useMemo(() => {
    return Array.from(
      new Set(pivotData.map((row) => row.unit_type).filter((type): type is string => Boolean(type)))
    ).sort()
  }, [pivotData])

  const reportFilterFields = useMemo(
    () => [
      createSearchFilter('searchText', 'Search', 'Search unit, owner, or project...'),
      createSelectFilter(
        'selectedStatus',
        'Status',
        [
          { value: 'Sold', label: 'Sold' },
          { value: 'Unsold', label: 'Unsold' }
        ],
        'Status',
        {
          emptyValue: null
        }
      ),
      createSelectFilter(
        'selectedUnitType',
        'Unit Type',
        unitTypes.map((type) => ({ value: type, label: type })),
        'Unit Type',
        {
          emptyValue: null
        }
      ),
      createRangeFilter('outstandingRange', 'Outstanding', {
        emptyValue: [null, null],
        minPlaceholder: 'Min Outstanding',
        maxPlaceholder: 'Max Outstanding',
        isActive: (value) =>
          Array.isArray(value) && (value[0] !== null || value[1] !== null),
        formatValue: (value) => {
          const [min, max] = Array.isArray(value) ? value : [null, null]
          return `${min !== null ? `Rs. ${min}` : 'Any'} - ${max !== null ? `Rs. ${max}` : 'Any'}`
        }
      })
    ],
    [projects, unitTypes]
  )

  const reportFilterValues = useMemo(
    () => ({
      selectedStatus,
      selectedUnitType,
      searchText,
      outstandingRange
    }),
    [
      searchText,
      selectedUnitType,
      selectedStatus,
      outstandingRange
    ]
  )

  const handleReportFilterChange = useCallback((key: string, value: unknown) => {
    switch (key) {
      case 'selectedStatus':
        setSelectedStatus((value as string | null | undefined) ?? null)
        break
      case 'selectedUnitType':
        setSelectedUnitType((value as string | null | undefined) ?? null)
        break
      case 'searchText':
        setSearchText(typeof value === 'string' ? value : '')
        break
      case 'outstandingRange':
        if (Array.isArray(value)) {
          setOutstandingRange([
            typeof value[0] === 'number' ? value[0] : null,
            typeof value[1] === 'number' ? value[1] : null
          ])
        }
        break
      default:
        break
    }
  }, [])

  // Check if any filters are active
  const hasActiveFilters = useMemo(() => {
    return Boolean(
      searchText ||
      workingProjectId !== null ||
      selectedUnitType !== null ||
      selectedStatus !== null ||
      outstandingRange[0] !== null ||
      outstandingRange[1] !== null
    )
  }, [
    searchText,
    workingProjectId,
    selectedUnitType,
    selectedStatus,
    outstandingRange
  ])

  // Clear all filters
  const clearAllFilters = useCallback(() => {
    setSearchText('')
    setSelectedUnitType(null)
    setSelectedStatus(null)
    setOutstandingRange([null, null])
  }, [])

  const fetchData = useCallback(async (): Promise<void> => {
    if (!hasLoadedReportRef.current) {
      setLoading(true)
    }
    try {
      const filters: FinancialReportFilters = {
        searchText,
        selectedUnitType,
        selectedStatus,
        outstandingRange
      }
      const reportSummary = await apiBridge.reports.getFinancialSummary(
        workingProjectId || undefined,
        filters
      )

      setYears(reportSummary.years)
      setPivotData(reportSummary.rows as unknown as PivotData[])
      setStats(reportSummary.stats)
      setYearlyTotals(reportSummary.yearlyTotals as unknown as YearlyTotal[])
    } catch (error) {
      console.error('Failed to fetch report data:', error)
      message.error('Could not load report data')
    } finally {
      setLoading(false)
      hasLoadedReportRef.current = true
    }
  }, [outstandingRange, searchText, workingProjectId, selectedStatus, selectedUnitType])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const exportToExcel = async (): Promise<void> => {
    if (pivotData.length === 0) {
      message.warning('No report data to export')
      return
    }

    const sanitizedProjectName = selectedProjectName
      .split('')
      .filter((char: string) => !/[<>:"/\\|?*]/.test(char) && char.charCodeAt(0) >= 32)
      .join('')
      .trim()
      .replace(/\s+/g, '_')

    let filename = `Financial_Report_${dayjs().format('YYYY-MM-DD')}`
    if (hasActiveFilters) {
      filename = `Filtered_Report_${dayjs().format('YYYY-MM-DD')}`
      if (sanitizedProjectName) {
        filename = `${sanitizedProjectName}_Report_${dayjs().format('YYYY-MM-DD')}`
      }
    }

    const savePath = await apiBridge.dialog.saveFile({
      title: 'Save Financial Report',
      defaultPath: `${filename}.xlsx`,
      filters: [
        {
          name: 'Excel Workbook',
          extensions: ['xlsx']
        }
      ]
    })

    if (!savePath) {
      message.info('Export canceled')
      return
    }

      setExporting(true)
      try {
        message.loading({
          content: 'Preparing report export...',
          key: 'report_export',
          duration: 0
        })

        const exportedPath = await apiBridge.reports.exportFinancialReportExcel({
          savePath,
          rows: pivotData,
          years,
          yearlyTotals,
          stats,
          selectedProjectName: selectedProjectName || undefined,
          hasActiveFilters,
          selectedUnitType,
          selectedStatus,
          searchText: searchText || undefined,
          outstandingRange,
          generatedAt: dayjs().format('DD/MM/YYYY HH:mm')
        }) as { savePath: string }

        message.success({
          content: 'Report exported',
          key: 'report_export'
        })

        await apiBridge.shell.showItemInFolder(exportedPath.savePath)

      // Show completion notification using utility
      showCompletionWithNextStep(
        'reports',
        'Report ready',
        router.push,
        'The Excel report was exported.'
      )
    } catch (error) {
      console.error('Failed to export Excel:', error)
      message.error({
        content: error instanceof Error ? error.message : 'Could not export the report',
        key: 'report_export'
      })
    } finally {
      setExporting(false)
    }
  }

  // Determine if we should collapse years on mobile
  const shouldCollapseYears = screenWidth < 768
  const visibleYears = shouldCollapseYears ? [] : years

  const columns = [
    {
      title: 'Project',
      dataIndex: 'project_name',
      key: 'project_name',
      fixed: 'left' as const,
      width: 150,
      ellipsis: true,
      sorter: (a: PivotData, b: PivotData) =>
        (a.project_name || '').localeCompare(b.project_name || '')
    },
    {
      title: 'Unit',
      dataIndex: 'unit_number',
      key: 'unit_number',
      fixed: 'left' as const,
      width: 100,
      sorter: (a: PivotData, b: PivotData) => a.unit_number.localeCompare(b.unit_number),
      render: (unitNumber: string, record: PivotData) => (
        <div>
          <div style={{ fontWeight: 600 }}>{unitNumber}</div>
          <div style={{ fontSize: '12px', color: '#666' }}>
            {record.owner_name || 'No owner assigned'}
          </div>
        </div>
      )
    },
    {
      title: 'Owner',
      dataIndex: 'owner_name',
      key: 'owner_name',
      fixed: 'left' as const,
      width: 200,
      ellipsis: true,
      sorter: (a: PivotData, b: PivotData) => a.owner_name.localeCompare(b.owner_name),
      render: (ownerName: string) => (
        <div>
          <div style={{ fontWeight: 600 }}>{ownerName || 'No owner assigned'}</div>
          <div style={{ fontSize: '12px', color: '#666' }}>
            {ownerName ? 'Property Owner' : 'Please update owner details'}
          </div>
        </div>
      )
    },
    {
      title: 'Type',
      dataIndex: 'unit_type',
      key: 'unit_type',
      width: 80,
      render: (type: string) => <Tag color="blue">{type}</Tag>
    },
    {
      title: 'Status',
      dataIndex: 'unit_status',
      key: 'unit_status',
      width: 80,
      render: (status: string) => <Tag color={status === 'Sold' ? 'green' : 'red'}>{status}</Tag>
    },
    // Yearly columns - now with all three metrics
    ...visibleYears.map((year) => ({
      title: year,
      children: [
        {
          title: 'Billed',
          key: `${year}_billed`,
          width: 100,
          align: 'right' as const,
          render: (row: PivotData) => {
            const yearData = row[year] as YearlyData
            const billed = yearData?.billed || 0
            return <Text>{billed > 0 ? `Rs. ${billed.toLocaleString()}` : '-'}</Text>
          }
        },
        {
          title: 'Paid',
          key: `${year}_paid`,
          width: 100,
          align: 'right' as const,
          render: (row: PivotData) => {
            const yearData = row[year] as YearlyData
            const paid = yearData?.paid || 0
            return <Text type="success">{paid > 0 ? `Rs. ${paid.toLocaleString()}` : '-'}</Text>
          }
        },
        {
          title: 'Balance',
          key: `${year}_bal`,
          width: 100,
          align: 'right' as const,
          render: (row: PivotData) => {
            const yearData = row[year] as YearlyData
            const balance = yearData?.balance || 0
            return (
              <Tooltip
                title={`Billed: Rs. ${yearData?.billed?.toLocaleString() || '0'} | Paid: Rs. ${yearData?.paid?.toLocaleString() || '0'}`}
              >
                <Text
                  type={balance > 0 ? 'danger' : balance < 0 ? 'warning' : 'success'}
                  style={{ fontSize: '12px' }}
                >
                  {balance !== 0 ? `Rs. ${Math.abs(balance).toLocaleString()}` : '-'}
                  {balance > 0 && <ExclamationCircleOutlined style={{ marginLeft: 4 }} />}
                </Text>
              </Tooltip>
            )
          }
        }
      ]
    })),
    {
      title: 'Total Billed',
      dataIndex: 'total_billed',
      key: 'total_billed',
      width: 120,
      align: 'right' as const,
      render: (val: number) => `Rs. ${val.toLocaleString()}`,
      sorter: (a: PivotData, b: PivotData) => a.total_billed - b.total_billed
    },
    {
      title: 'Total Paid',
      dataIndex: 'total_paid',
      key: 'total_paid',
      width: 120,
      align: 'right' as const,
      render: (val: number) => `Rs. ${val.toLocaleString()}`,
      sorter: (a: PivotData, b: PivotData) => a.total_paid - b.total_paid
    },
    {
      title: 'Total Outstanding',
      dataIndex: 'outstanding',
      key: 'outstanding',
      fixed: 'right' as const,
      width: 120,
      align: 'right' as const,
      render: (val: number) => (
        <Text strong type={val > 0 ? 'danger' : val < 0 ? 'warning' : 'success'}>
          Rs. {val.toLocaleString()}
        </Text>
      ),
      sorter: (a: PivotData, b: PivotData) => a.outstanding - b.outstanding
    }
  ]

  return (
    <div className="page-screen">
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
              Financial Reports
            </Title>
            <Text type="secondary" className="page-hero-subtitle">
              View billed, collected, and outstanding amounts.
            </Text>
            <Text
              type="secondary"
              className="page-helper-text"
              style={{ display: 'block', marginTop: 8 }}
            >
              Start with the summary cards, then open the ledger for details.
            </Text>
          </div>
          <Space className="responsive-action-bar">
            <Button
              icon={<FileExcelOutlined />}
              onClick={exportToExcel}
              disabled={pivotData.length === 0 || exporting}
              loading={exporting}
            >
              {exporting ? 'Exporting...' : 'Export Excel'}
            </Button>
          </Space>
        </div>
      </div>

      <Card style={{ marginBottom: 0 }} className="page-toolbar-card reports-filter-card">
        <FilterPanel
          filters={reportFilterFields}
          values={reportFilterValues}
          onChange={handleReportFilterChange}
          onClear={clearAllFilters}
          showActiveFilters={hasActiveFilters}
          loading={loading}
          variant="plain"
        />
      </Card>

      {/* Yearly Summary Cards */}
      {yearlyTotals.length > 0 && (
        <Card
          title={
            <>
              <BarChartOutlined /> Yearly Summary
            </>
          }
          style={{ marginBottom: 24 }}
          styles={{ body: { padding: '16px 16px 12px' } }}
          className="page-toolbar-card report-summary-card"
        >
          <div className="report-summary-grid">
            {yearlyTotals.map((total) => {
              const collectionRate = total.billed > 0 ? (total.paid / total.billed) * 100 : 0
              return (
                <div key={total.year}>
                  <Card
                    size="small"
                    variant="outlined"
                    className="page-stat-card report-year-card"
                  >
                    <div className="report-year-card-header">
                      <div className="report-year-card-meta">
                        <Text strong className="report-year-card-title">
                          {total.year}
                        </Text>
                        <Text type="secondary" className="report-year-card-subtitle">
                          {total.unitCount} units billed
                        </Text>
                      </div>
                      <Tag
                        className="report-year-card-rate"
                        color={
                          collectionRate >= 90
                            ? 'success'
                            : collectionRate >= 70
                              ? 'warning'
                              : 'error'
                        }
                      >
                        {collectionRate.toFixed(1)}%
                      </Tag>
                    </div>
                    <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                      <div className="report-year-card-row">
                        <Text type="secondary">Billed:</Text>
                        <Text strong className="report-year-card-value">
                          Rs. {total.billed.toLocaleString()}
                        </Text>
                      </div>
                      <div className="report-year-card-row">
                        <Text type="secondary">Collected:</Text>
                        <Text type="success" className="report-year-card-value">
                          Rs. {total.paid.toLocaleString()}
                        </Text>
                      </div>
                      <div className="report-year-card-row">
                        <Text type="secondary">Outstanding:</Text>
                        <Text
                          type={total.balance > 0 ? 'danger' : 'success'}
                          className="report-year-card-value"
                        >
                          Rs. {total.balance.toLocaleString()}
                        </Text>
                      </div>
                    </Space>
                  </Card>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        <Col xs={24} sm={8}>
          <Card variant="borderless" className="report-stat-card billed page-stat-card">
            <Statistic
              title="TOTAL BILLED"
              value={stats.totalBilled}
              precision={0}
              prefix="Rs. "
              styles={{ content: { fontSize: '24px' } }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card variant="borderless" className="report-stat-card collected page-stat-card">
            <Statistic
              title="TOTAL COLLECTED"
              value={stats.totalCollected}
              precision={0}
              prefix="Rs. "
              styles={{ content: { color: '#3f8600', fontSize: '24px' } }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card variant="borderless" className="report-stat-card outstanding page-stat-card">
            <Statistic
              title="TOTAL OUTSTANDING"
              value={stats.outstanding}
              precision={0}
              prefix="Rs. "
              styles={{
                content: {
                  color: stats.outstanding > 0 ? '#cf1322' : '#3f8600',
                  fontSize: '24px'
                }
              }}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title={
          <Space>
            <FilterOutlined />
            <span>Unit-wise Pivot Ledger</span>
            {hasActiveFilters && <Tag color="blue">Filtered</Tag>}
          </Space>
        }
        styles={{ body: { padding: 0 } }}
        className="page-table-card report-ledger-card"
        extra={
          shouldCollapseYears && (
            <Text type="secondary" style={{ fontSize: '12px' }}>
              Showing totals only on smaller screens
            </Text>
          )
        }
      >
        <Text className="page-helper-text" style={{ display: 'block', margin: '16px 16px 0' }}>
          {shouldCollapseYears
            ? 'On smaller screens, the ledger shows one total per unit. Use Export Excel for year-wise details.'
            : 'The table below shows billed, paid, and balance by year.'}
        </Text>
        <Alert
          title={
            shouldCollapseYears
              ? 'Year columns are hidden on smaller screens.'
              : 'This table shows billed, paid, and balance by year.'
          }
          type="info"
          showIcon
          style={{ margin: '16px', marginBottom: 0 }}
        />
        <div className="table-scroll-hint">
          <span>Swipe horizontally to see more columns</span>
        </div>
        <div className="table-scroll-wrapper mobile-card-table">
          <Table
            columns={columns as TableProps<PivotData>['columns']}
            dataSource={pivotData}
            loading={loading}
            rowKey={(record) => `${record.project_id}-${record.unit_id}`}
            pagination={{ 
              pageSize: pageSize,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50, 100],
              onShowSizeChange: (_, size) => setPageSize(size),
              showTotal: (total, range) => `${range[0]}–${range[1]} of ${total} units`
            }}
            locale={{
              emptyText: (
                <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                  <BarChartOutlined style={{ fontSize: 48, color: '#d9d9d9', marginBottom: 16 }} />
                  <div style={{ fontSize: 16, color: '#555', marginBottom: 8 }}>No report data yet</div>
                  <div style={{ fontSize: 13, color: '#999' }}>
                    Generate maintenance letters and record payments to see financial reports here.
                  </div>
                </div>
              )
            }}
            scroll={{ x: 'max-content', y: 'calc(100vh - 600px)' }}
            size="small"
            bordered
            summary={() => (
              <Table.Summary fixed>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5}>
                    <Text strong>
                      {hasActiveFilters ? 'APPLIED TOTAL' : 'GRAND TOTAL'}
                      {hasActiveFilters && ` (${pivotData.length} units)`}
                    </Text>
                  </Table.Summary.Cell>
                  {visibleYears.map((year, index) => {
                    const yearlyTotal = yearlyTotals.find((t) => t.year === year)
                    return (
                      <React.Fragment key={year}>
                        <Table.Summary.Cell index={index * 3 + 5} align="right">
                          <Text>Rs. {yearlyTotal?.billed.toLocaleString() || '0'}</Text>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={index * 3 + 6} align="right">
                          <Text type="success">Rs. {yearlyTotal?.paid.toLocaleString() || '0'}</Text>
                        </Table.Summary.Cell>
                        <Table.Summary.Cell index={index * 3 + 7} align="right">
                          <Text
                            type={
                              yearlyTotal?.balance && yearlyTotal.balance > 0 ? 'danger' : 'success'
                            }
                          >
                            Rs. {yearlyTotal?.balance.toLocaleString() || '0'}
                          </Text>
                        </Table.Summary.Cell>
                      </React.Fragment>
                    )
                  })}
                  <Table.Summary.Cell index={visibleYears.length * 3 + 5} align="right">
                    <Text strong>Rs. {stats.totalBilled.toLocaleString()}</Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={visibleYears.length * 3 + 6} align="right">
                    <Text strong type="success">
                      Rs. {stats.totalCollected.toLocaleString()}
                    </Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={visibleYears.length * 3 + 7} align="right">
                    <Text strong type={stats.outstanding > 0 ? 'danger' : 'success'}>
                      Rs. {stats.outstanding.toLocaleString()}
                    </Text>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </Table.Summary>
            )}
          />
        </div>
      </Card>
    </div>
  )
}

export default ReportsPage
