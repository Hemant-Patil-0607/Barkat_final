import React from 'react'
import { Button, Typography, Space, Descriptions } from 'antd'
import { useNavigate } from 'react-router-dom'
import {
  HomeOutlined,
  UserOutlined,
  FileTextOutlined,
  ArrowRightOutlined,
  PlusOutlined,
  UploadOutlined,
  SettingOutlined
} from '@ant-design/icons'

const { Title, Text, Paragraph } = Typography

export interface EmptyStateAction {
  label: string
  path: string
  icon: React.ReactNode
  description: string
  primary?: boolean
}

export interface EmptyStateConfig {
  icon: React.ReactNode
  title: string
  description: string
  actions: EmptyStateAction[]
  steps?: Array<{ step: number; title: string; description: string }>
  illustration?: React.ReactNode
}

const DEFAULT_ONBOARDING_STEPS = [
  { step: 1, title: 'Create Project', description: 'Add society details, bank info, and QR code' },
  { step: 2, title: 'Import Units', description: 'Upload Excel workbook or add units manually' },
  { step: 3, title: 'Set Rates', description: 'Configure maintenance rate per sqft for the financial year' },
  { step: 4, title: 'Generate Letters', description: 'Create maintenance letters for all units' },
  { step: 5, title: 'Track Payments', description: 'Record payments and generate receipts' }
]

export const EmptyState: React.FC<{
  config: EmptyStateConfig
  className?: string
}> = ({ config, className = '' }) => {
  const navigate = useNavigate()

  const handleActionClick = (path: string) => {
    navigate(path)
  }

  return (
    <div className={`empty-state-container ${className}`} style={{ padding: '48px 24px', textAlign: 'center' }}>
      <div style={{ maxWidth: 520, margin: '0 auto' }}>
        <div className="empty-state-icon" style={{
          width: 96,
          height: 96,
          borderRadius: '50%',
          background: 'linear-gradient(135deg, #e6f7ff 0%, #bae7ff 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 24px',
          fontSize: 36,
          color: '#1890ff'
        }}>
          {config.icon}
        </div>

        <Title level={3} style={{ marginBottom: 8, color: '#1a1a1a' }}>
          {config.title}
        </Title>
        <Paragraph style={{ color: '#8c8c8c', marginBottom: 24, lineHeight: 1.6 }}>
          {config.description}
        </Paragraph>

        {config.steps && config.steps.length > 0 && (
          <div className="empty-state-steps" style={{
            marginBottom: 32,
            padding: '20px 16px',
            background: '#fafafa',
            borderRadius: 8,
            border: '1px solid #f0f0f0',
            textAlign: 'left'
          }}>
            <Title level={5} style={{ marginBottom: 16, color: '#1a1a1a' }}>
              Recommended Setup Flow
            </Title>
            <Descriptions column={1} size="small" layout="vertical" style={{ fontSize: 13 }}>
              {config.steps.map((step) => (
                <Descriptions.Item
                  key={step.step}
                  label={
                    <Space>
                      <span style={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: '#1890ff',
                        color: 'white',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 11,
                        fontWeight: 600,
                        flexShrink: 0
                      }}>
                        {step.step}
                      </span>
                      <span style={{ fontWeight: 500 }}>{step.title}</span>
                    </Space>
                  }
                  style={{ paddingBottom: 12 }}
                >
                  {step.description}
                </Descriptions.Item>
              ))}
            </Descriptions>
          </div>
        )}

        <div className="empty-state-actions" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {config.actions.map((action) => (
            <Button
              key={action.path}
              type={action.primary ? 'primary' : 'default'}
              size="large"
              icon={action.icon}
              onClick={() => handleActionClick(action.path)}
              style={{
                width: '100%',
                justifyContent: 'center',
                textAlign: 'left',
                padding: '14px 20px',
                fontSize: 15,
                borderRadius: 8,
                background: action.primary ? undefined : '#fafafa',
                borderColor: action.primary ? undefined : '#d9d9d9'
              }}
              onMouseEnter={(e) => {
                if (action.primary) {
                  e.currentTarget.style.background = '#40a9ff'
                  e.currentTarget.style.borderColor = '#40a9ff'
                } else {
                  e.currentTarget.style.background = '#f5f5f5'
                  e.currentTarget.style.borderColor = '#bfbfbf'
                }
              }}
              onMouseLeave={(e) => {
                if (action.primary) {
                  e.currentTarget.style.background = ''
                  e.currentTarget.style.borderColor = ''
                } else {
                  e.currentTarget.style.background = '#fafafa'
                  e.currentTarget.style.borderColor = '#d9d9d9'
                }
              }}
            >
              <Space>
                <strong>{action.label}</strong>
                <Text type="secondary" style={{ flex: 1, textAlign: 'right', fontSize: 13 }}>
                  {action.description}
                </Text>
                <ArrowRightOutlined style={{ fontSize: 14 }} />
              </Space>
            </Button>
          ))}
        </div>
      </div>
    </div>
  )
}

export const createOnboardingEmptyState = (): EmptyStateConfig => ({
  icon: <HomeOutlined />,
  title: 'Welcome to Barkat',
  description: 'Set up your first housing society project to start managing maintenance billing, payments, and reports.',
  steps: DEFAULT_ONBOARDING_STEPS,
  actions: [
    {
      label: 'Create Project',
      path: '/projects',
      icon: <PlusOutlined />,
      description: 'Add society details and bank information',
      primary: true
    },
    {
      label: 'Import from Excel',
      path: '/units',
      icon: <UploadOutlined />,
      description: 'Upload standard workbook with units & ledger'
    },
    {
      label: 'View Settings',
      path: '/settings',
      icon: <SettingOutlined />,
      description: 'Configure defaults and preferences'
    }
  ]
})

export const createNoUnitsEmptyState = (): EmptyStateConfig => ({
  icon: <UserOutlined />,
  title: 'No Units Found',
  description: 'Add units to your project to start generating maintenance letters and tracking payments.',
  actions: [
    {
      label: 'Add Unit Manually',
      path: '/units',
      icon: <PlusOutlined />,
      description: 'Enter unit details one by one',
      primary: true
    },
    {
      label: 'Import from Excel',
      path: '/units',
      icon: <UploadOutlined />,
      description: 'Bulk import units from workbook'
    }
  ]
})

export const createNoLettersEmptyState = (): EmptyStateConfig => ({
  icon: <FileTextOutlined />,
  title: 'No Maintenance Letters',
  description: 'Generate maintenance letters for the current financial year to start billing.',
  actions: [
    {
      label: 'Generate Letters',
      path: '/billing',
      icon: <FileTextOutlined />,
      description: 'Create letters for all units',
      primary: true
    }
  ]
})

export default EmptyState