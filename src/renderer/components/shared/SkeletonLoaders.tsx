import React from 'react'
import { Skeleton } from 'antd'

export interface SkeletonCardProps {
  active?: boolean
  title?: boolean
  paragraph?: boolean | { rows?: number; width?: string | number }
  avatar?: boolean
  className?: string
  style?: React.CSSProperties
}

export const SkeletonCard: React.FC<SkeletonCardProps> = ({
  active = true,
  title = true,
  paragraph = { rows: 3 },
  avatar = false,
  className = '',
  style
}) => (
  <Skeleton
    active={active}
    title={title}
    paragraph={paragraph}
    avatar={avatar}
    className={className}
    style={style}
  />
)

export interface SkeletonTableProps {
  active?: boolean
  rows?: number
  columns?: number
  showHeader?: boolean
  className?: string
}

export const SkeletonTable: React.FC<SkeletonTableProps> = ({
  active = true,
  rows = 5,
  columns = 6,
  showHeader = true,
  className = ''
}) => (
  <div className={className}>
    {showHeader && (
      <div style={{ display: 'flex', gap: 16, padding: '12px 16px', background: '#fafafa', borderBottom: '1px solid #f0f0f0', fontWeight: 600, fontSize: 13, color: '#8c8c8c' }}>
        {Array.from({ length: columns }).map((_, i) => (
          <Skeleton key={i} active={active} style={{ width: i === 0 ? '200px' : '120px', height: 16, borderRadius: 4 }} />
        ))}
      </div>
    )}
    <div style={{ minHeight: rows * 54 }}>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} style={{ display: 'flex', gap: 16, padding: '12px 16px', borderBottom: '1px solid #f0f0f0', alignItems: 'center' }}>
          {Array.from({ length: columns }).map((_, colIndex) => (
            <Skeleton
              key={colIndex}
              active={active}
              style={{
                width: colIndex === 0 ? '200px' : '120px',
                height: 16,
                borderRadius: 4
              }}
            />
          ))}
        </div>
      ))}
    </div>
  </div>
)

export interface SkeletonStatCardProps {
  active?: boolean
  className?: string
}

export const SkeletonStatCard: React.FC<SkeletonStatCardProps> = ({ active = true, className = '' }) => (
  <Skeleton
    active={active}
    paragraph={{ rows: 2, width: '60%' }}
    className={className}
    style={{ height: 100 }}
  />
)

export interface SkeletonFormProps {
  active?: boolean
  fields?: number
  className?: string
}

export const SkeletonForm: React.FC<SkeletonFormProps> = ({ active = true, fields = 4, className = '' }) => (
  <div className={className}>
    {Array.from({ length: fields }).map((_, i) => (
      <Skeleton key={i} active={active} style={{ width: '100%', marginBottom: 16, height: 40, borderRadius: 4 }} />
    ))}
  </div>
)

export interface SkeletonListProps {
  active?: boolean
  items?: number
  className?: string
}

export const SkeletonList: React.FC<SkeletonListProps> = ({ active = true, items = 5, className = '' }) => (
  <div className={className}>
    {Array.from({ length: items }).map((_, i) => (
      <Skeleton
        key={i}
        active={active}
        style={{ width: '100%', marginBottom: 12, height: 20, borderRadius: 4 }}
      />
    ))}
  </div>
)

export const SkeletonPage: React.FC<{ active?: boolean; className?: string }> = ({ active = true, className = '' }) => (
  <div className={className} style={{ padding: 24 }}>
    <Skeleton active={active} title={{ width: '30%' }} paragraph={{ rows: 2, width: '50%' }} style={{ marginBottom: 32 }} />
    <SkeletonTable active={active} rows={8} columns={6} />
  </div>
)

export default {
  Card: SkeletonCard,
  Table: SkeletonTable,
  StatCard: SkeletonStatCard,
  Form: SkeletonForm,
  List: SkeletonList,
  Page: SkeletonPage
}