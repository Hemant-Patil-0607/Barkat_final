"use client"

import React, { useEffect } from 'react'
import { App as AntdApp, ConfigProvider } from 'antd'
import { AuthProvider } from './AuthContext'
import { WorkingFinancialYearProvider } from './WorkingFinancialYearContext'
import { WorkingProjectProvider } from './WorkingProjectContext'
import { FinancialYearProvider } from './FinancialYearContext'
import { bindMessageApi } from '@/utils/appMessage'
import { bindNotificationApi } from '@/utils/appNotification'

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

const AntdAppBridge: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { message, notification } = AntdApp.useApp()

  useEffect(() => {
    bindMessageApi(message)
    bindNotificationApi(notification)
  }, [message, notification])

  return <>{children}</>
}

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
        <AntdAppBridge>
          <AuthProvider>
            <WorkingFinancialYearProvider>
              <WorkingProjectProvider>
                <FinancialYearProvider>
                  {children}
                </FinancialYearProvider>
              </WorkingProjectProvider>
            </WorkingFinancialYearProvider>
          </AuthProvider>
        </AntdAppBridge>
      </AntdApp>
    </ConfigProvider>
  )
}
