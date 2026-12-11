"use client"

import React, { useMemo } from 'react'
import { Select } from 'antd'
import { useFinancialYear } from '@/contexts/FinancialYearContext'

const { Option } = Select

interface FinancialYearSelectorProps {
  placeholder?: string
  style?: React.CSSProperties
  size?: 'small' | 'middle' | 'large'
  showCurrentLabel?: boolean
  disabled?: boolean
  onChange?: (fy: string) => void
}

export const FinancialYearSelector: React.FC<FinancialYearSelectorProps> = ({
  placeholder = 'Select Financial Year',
  style = { minWidth: 160 },
  size = 'middle',
  showCurrentLabel = true,
  disabled = false,
  onChange
}) => {
  const { financialYear, setFinancialYear, availableYears, currentFY, upcomingFY } = useFinancialYear()

  const options = useMemo(() => {
    const opts = availableYears.map((fy) => ({
      value: fy,
      label: showCurrentLabel && fy === currentFY ? `${fy} (Current)` : fy
    }))

    // Add upcoming FY if not already in list
    if (!availableYears.includes(upcomingFY)) {
      opts.push({
        value: upcomingFY,
        label: showCurrentLabel ? `${upcomingFY} (Upcoming)` : upcomingFY
      })
    }

    return opts
  }, [availableYears, currentFY, upcomingFY, showCurrentLabel])

  const handleChange = (value: string) => {
    setFinancialYear(value)
    onChange?.(value)
  }

  return (
    <Select
      value={financialYear}
      onChange={handleChange}
      placeholder={placeholder}
      style={style}
      size={size}
      options={options}
      showSearch
      filterOption={(input, option) =>
        (option?.label as string)?.toLowerCase().includes(input.toLowerCase()) ?? false
      }
      disabled={disabled}
      dropdownMatchSelectWidth={false}
    />
  )
}

/**
 * Compact version for header/toolbar usage
 */
export const CompactFinancialYearSelector: React.FC<{
  style?: React.CSSProperties
  onChange?: (fy: string) => void
}> = ({ style, onChange }) => {
  const { financialYear, setFinancialYear, availableYears, currentFY, upcomingFY } = useFinancialYear()

  const options = useMemo(() => {
    const opts = availableYears.map((fy) => ({
      value: fy,
      label: fy === currentFY ? `${fy} ★` : fy
    }))

    if (!availableYears.includes(upcomingFY)) {
      opts.push({ value: upcomingFY, label: `${upcomingFY} →` })
    }

    return opts
  }, [availableYears, currentFY, upcomingFY])

  const handleChange = (value: string) => {
    setFinancialYear(value)
    onChange?.(value)
  }

  return (
    <Select
      value={financialYear}
      onChange={handleChange}
      style={{ minWidth: 140, ...style }}
      size="middle"
      options={options}
      showSearch
      filterOption={(input, option) =>
        (option?.label as string)?.toLowerCase().includes(input.toLowerCase()) ?? false
      }
      dropdownMatchSelectWidth={false}
    />
  )
}

export default FinancialYearSelector