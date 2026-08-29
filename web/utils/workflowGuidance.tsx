"use client"

import { appMessage as message } from '@/utils/appMessage'
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'

export const showCompletionWithNextStep = (
  section: 'projects' | 'units' | 'billing' | 'payments' | 'reports',
  action: string,
  router: AppRouterInstance | ((href: string) => void),
  details?: string
): void => {
  const nextStepConfigs: Record<string, { nextAction: string; description: string; path: string; buttonLabel: string }> = {
    projects: {
      nextAction: 'Add Units',
      description: 'Add units to this project.',
      path: '/units',
      buttonLabel: 'Go to Units'
    },
    units: {
      nextAction: 'Generate Letters',
      description: 'Generate maintenance letters for these units.',
      path: '/billing',
      buttonLabel: 'Go to Maintenance Letters'
    },
    billing: {
      nextAction: 'Record Payments',
      description: 'Record payment to mark it as paid.',
      path: '/payments',
      buttonLabel: 'Go to Payments'
    },
    payments: {
      nextAction: 'View Reports',
      description: 'Review collections in reports.',
      path: '/reports',
      buttonLabel: 'Go to Reports'
    },
    reports: {
      nextAction: 'Export Complete',
      description: 'The report was exported.',
      path: '',
      buttonLabel: ''
    }
  }

  const config = nextStepConfigs[section]

  const content = (
    <div>
      {details && <div style={{ marginBottom: 8 }}>{details}</div>}
      {config.path && (
        <div style={{ marginTop: 12, borderTop: '1px solid #f0f0f0', paddingTop: 12 }}>
          <div style={{ fontSize: '12px', color: 'rgba(0,0,0,0.45)', marginBottom: 8 }}>
            Next step: <strong>{config.nextAction}</strong>
          </div>
          <button
            onClick={() => typeof router === 'function' ? router(config.path) : router.push(config.path)}
            style={{
              background: '#1677ff',
              color: '#fff',
              border: 'none',
              borderRadius: 6,
              padding: '4px 12px',
              cursor: 'pointer',
              fontSize: 12
            }}
          >
            {config.buttonLabel}
          </button>
        </div>
      )}
    </div>
  )

  message.success({
    content: (
      <div>
        <div style={{ fontWeight: 500 }}>{action}</div>
        {content}
      </div>
    ),
    duration: 8
  })
}
