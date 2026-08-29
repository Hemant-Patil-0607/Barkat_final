"use client"

import React from 'react'
import { App as AntdApp, ConfigProvider } from 'antd'
import { AuthProvider } from './AuthContext'
import { WorkingFinancialYearProvider } from './WorkingFinancialYearContext'
import { WorkingProjectProvider } from './WorkingProjectContext'

const MESSAGE_CONFIG = {
  top: 88,
  duration: 3,
  maxCount: 3,
  pauseOnHover: true
} as const

const NOTIFICATION_CONFIG = {
  top: 88,
  placement: 'topRight' as const,
  duration: 6,
  maxCount: 3,
  showProgress: true,
  pauseOnHover: true
} as const

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: '#2D7A5E',
          borderRadius: 16,
          fontSize: 14,
          controlHeight: 40,
          paddingContentHorizontal: 16,
          colorBgLayout: '#f3f6f7',
          colorBgContainer: 'rgba(255,255,255,0.88)'
        },
        components: {
          Table: {
            headerBg: '#fafafa',
            headerBorderRadius: 12,
            cellPaddingBlock: 12
          },
          Button: {
            controlHeight: 40,
            borderRadius: 12
          },
          Input: {
            controlHeight: 40
          },
          Select: {
            controlHeight: 40
          },
          Card: {
            borderRadiusLG: 20
          }
        }
      }}
    >
      <AntdApp message={MESSAGE_CONFIG} notification={NOTIFICATION_CONFIG}>
        <AuthProvider>
          <WorkingFinancialYearProvider>
            <WorkingProjectProvider>
              {children}
            </WorkingProjectProvider>
          </WorkingFinancialYearProvider>
        </AuthProvider>
      </AntdApp>
    </ConfigProvider>
  )
}
