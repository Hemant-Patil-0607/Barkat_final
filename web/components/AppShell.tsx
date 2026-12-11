"use client"

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { Layout as AntLayout, Menu, theme, Drawer, Button, Tag, Typography, Select } from 'antd'
import {
  DashboardOutlined,
  HomeOutlined,
  UserOutlined,
  FileTextOutlined,
  BarChartOutlined,
  SettingOutlined,
  WalletOutlined,
  MenuOutlined,
  CloseOutlined,
  MenuFoldOutlined,
  LogoutOutlined,
  MenuUnfoldOutlined
} from '@ant-design/icons'
import { useRouter, usePathname } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkingProject } from '@/contexts/WorkingProjectContext'
import { isCloudMode, isAuthenticated } from '@/services/apiClient'
import { apiBridge } from '@/services/apiBridge'
import BreadcrumbNavigation from './BreadcrumbNavigation'
import CommandPalette from './CommandPalette'
import { useCommandPalette } from '@/hooks/useCommandPalette'

const { Sider, Content, Header } = AntLayout

interface AppShellProps {
  children: React.ReactNode
}

function useDebounce<T extends (...args: unknown[]) => void>(
  callback: T,
  delay: number
): T {
  const timeoutRef = useRef<NodeJS.Timeout | null>(null)

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
      }
    }
  }, [])

  return useCallback((...args: unknown[]) => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current)
    }
    timeoutRef.current = setTimeout(() => {
      callback(...args)
    }, delay)
  }, [callback, delay]) as T
}

const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const autoCollapseBreakpoint = 1180
  const desktopSidebarWidth = 288
  const tabletSidebarWidth = 240
  const collapsedSidebarWidth = 88
  const [collapsed, setCollapsed] = useState(false)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  const [isTablet, setIsTablet] = useState(false)
  const [isSmallMobile, setIsSmallMobile] = useState(false)
  const router = useRouter()
  const pathname = usePathname()
  const { hasPermission, user, logout } = useAuth()
  const { workingProjectId, setWorkingProjectId } = useWorkingProject()
  const [projects, setProjects] = useState<Array<{ id: number; name: string }>>([])
  const {
    token: { colorBgContainer }
  } = theme.useToken()

  // Command palette
  const { open: paletteOpen, close: closePalette } = useCommandPalette()

  useEffect(() => {
    const width = window.innerWidth
    setCollapsed(width < autoCollapseBreakpoint)
    setIsMobile(width < 768)
    setIsTablet(width >= 768 && width < 1024)
    setIsSmallMobile(width < 480)
  }, [])

  useEffect(() => {
    // D16: skip the fetch while unauthenticated (e.g. the public /login screen
    // mounts inside AppShell) — otherwise the probe 401s and logs a console
    // error on every fresh session. The pathname dep refetches after login.
    if (!isCloudMode() || !isAuthenticated()) return
    let cancelled = false
    // Refetch on route change so projects created/renamed on other pages
    // appear in the society switcher without a manual reload.
    apiBridge.projects.getAll().then((data) => {
      if (cancelled) return
      const list = (data as unknown as Array<{ id: number; name: string }>).map((p) => ({ id: p.id, name: p.name }))
      setProjects(list)
      // Auto-select only if the user has no saved working project yet.
      // Read the persisted value freshly instead of the stale closure value —
      // otherwise a slow in-flight fetch can overwrite the user's selection.
      let saved: number | null = null
      try {
        const raw = Number(window.localStorage.getItem('barkat-working-project'))
        if (Number.isFinite(raw) && raw > 0) saved = raw
      } catch { /* ignore */ }
      if (saved === null && list.length > 0) {
        setWorkingProjectId(list[0].id)
      }
    }).catch(() => { /* ignore */ })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  const routeMeta = useMemo(() => {
    const routes: Record<string, { title: string }> = {
      '/': {
        title: 'Dashboard'
      },
      '/projects': {
        title: 'Projects'
      },
      '/units': {
        title: 'Units'
      },
      '/billing': {
        title: 'Maintenance Letters'
      },
      '/payments': {
        title: 'Payments & Receipts'
      },
      '/reports': {
        title: 'Reports'
      },
      '/settings': {
        title: 'Settings'
      }
    }

    return routes[pathname] || routes['/']
  }, [pathname])

  const breadcrumbItems = useMemo(
    () => (pathname === '/' ? [] : [{ label: routeMeta.title }]),
    [pathname, routeMeta.title]
  )

  const sidebarWidth = isTablet ? tabletSidebarWidth : desktopSidebarWidth
  const contentOffset = isMobile ? 0 : collapsed ? collapsedSidebarWidth : sidebarWidth
  const mobileSidebarWidth = isSmallMobile ? 256 : 304
  const mainContentWidth = isMobile ? '100%' : `calc(100% - ${contentOffset}px)`

  const allMenuItems = [
    {
      key: '/',
      icon: <DashboardOutlined />,
      label: 'Dashboard',
      title: 'Dashboard',
      permission: 'dashboard:read',
    },
    {
      key: '/projects',
      icon: <HomeOutlined />,
      label: 'Projects',
      title: 'Projects',
      permission: 'projects:read',
    },
    {
      key: '/units',
      icon: <UserOutlined />,
      label: 'Units',
      title: 'Units',
      permission: 'units:read',
    },
    {
      key: '/billing',
      icon: <FileTextOutlined />,
      label: 'Maintenance Letters',
      title: 'Maintenance Letters',
      permission: 'letters:read',
    },
    {
      key: '/payments',
      icon: <WalletOutlined />,
      label: 'Payments & Receipts',
      title: 'Payments & Receipts',
      permission: 'payments:read',
    },
    {
      key: '/reports',
      icon: <BarChartOutlined />,
      label: 'Reports',
      title: 'Reports',
      permission: 'reports:read',
    },
    {
      key: '/settings',
      icon: <SettingOutlined />,
      label: 'Settings',
      title: 'Settings',
      permission: 'settings:read',
    },
  ]

  const menuItems = useMemo(() => {
    if (!isCloudMode()) return allMenuItems
    return allMenuItems.filter((item) => hasPermission(item.permission))
  }, [hasPermission])

  const handleResize = useDebounce(() => {
    const width = window.innerWidth
    const mobile = width < 768
    const tablet = width >= 768 && width < 1024
    const smallMobile = width < 480
    setIsMobile(mobile)
    setIsTablet(tablet)
    setIsSmallMobile(smallMobile)
    if (!mobile) {
      setMobileDrawerOpen(false)
      setCollapsed(width < autoCollapseBreakpoint)
    }
  }, 150)

  useEffect(() => {
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [handleResize])

  useEffect(() => {
    if (isMobile) {
      const closeTimer = window.setTimeout(() => {
        setMobileDrawerOpen(false)
      }, 0)

      return () => window.clearTimeout(closeTimer)
    }

    return undefined
  }, [isMobile, pathname])

  const handleMenuClick = useCallback((key: string) => {
    try {
      router.push(key)
    } catch (error) {
      console.error('Navigation failed:', error)
    }
    if (isMobile) {
      setMobileDrawerOpen(false)
    }
  }, [router, isMobile])

  const renderMenu = () => (
    <>
      <div className="app-shell-brand">
        <div className="app-shell-brand-mark">
          <HomeOutlined style={{ color: '#9de4c9' }} />
        </div>
        {!isMobile && !collapsed && (
          <div className="app-shell-brand-text">
            <span className="app-shell-eyebrow">Workspace</span>
            <span className="app-shell-brand-title">Barkat</span>
            <span className="app-shell-brand-subtitle">Management dashboard</span>
          </div>
        )}
      </div>
      <Menu
        className="app-shell-menu"
        selectedKeys={[pathname]}
        mode="inline"
        inlineCollapsed={!isMobile && collapsed}
        items={menuItems}
        aria-label="Primary navigation"
        onClick={({ key }) => handleMenuClick(key)}
      />
      {isCloudMode() && user && (isMobile || !collapsed) && (
        <div style={{
          // PRA-W5 (readiness audit): reachable on mobile too — the drawer body
          // scrolls, so the block flows below the menu instead of overlaying it.
          position: isMobile ? 'static' : 'absolute',
          bottom: isMobile ? undefined : 0,
          left: isMobile ? undefined : 0,
          right: isMobile ? undefined : 0,
          marginTop: isMobile ? 'auto' : undefined,
          padding: '12px 16px',
          paddingBottom: isMobile ? 24 : undefined,
          borderTop: '1px solid rgba(255, 255, 255, 0.08)',
          background: 'rgba(0, 0, 0, 0.15)',
        }}>
          <Typography.Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {user.name || user.email}
          </Typography.Text>
          <div style={{ marginTop: 4 }}>
            {user.roles.map((r) => (
              <Tag key={r} color="green" style={{ fontSize: 11, margin: 0, marginRight: 4 }}>
                {r.replace(/_/g, ' ')}
              </Tag>
            ))}
          </div>
          {/* D18: log-out control — the AuthContext.logout API existed but no UI
              called it (desktop parity: neither app had a control). Wired here
              so the session-destroy / protected-route workflow is exercisable. */}
          <Button
            type="link"
            size="small"
            icon={<LogoutOutlined />}
            onClick={() => { void logout(); router.push('/login') }}
            aria-label="Log out"
            style={{
              color: 'rgba(255,255,255,0.85)',
              margin: '8px 0 0',
              padding: 0,
            }}
          >
            Log out
          </Button>
        </div>
      )}
    </>
  )

  return (
    <AntLayout className="app-shell" style={{ minHeight: '100vh', overflowX: 'hidden' }}>
      {/* Desktop Sidebar - hidden on mobile */}
      {!isMobile && (
        <Sider
          className="app-shell-sidebar"
          collapsible
          trigger={null}
          collapsed={collapsed}
          onCollapse={(value) => setCollapsed(value)}
          width={sidebarWidth}
          collapsedWidth={collapsedSidebarWidth}
          style={{
            overflow: 'auto',
            height: '100vh',
            position: 'fixed',
            left: 0,
            top: 0,
            bottom: 0,
            zIndex: 1001,
            background: 'linear-gradient(180deg, #0d1f1a 0%, #102822 100%)',
            borderRight: '1px solid rgba(255, 255, 255, 0.08)'
          }}
        >
          {renderMenu()}
        </Sider>
      )}

      {/* Mobile Drawer */}
      <Drawer
        placement="left"
        closable
        onClose={() => setMobileDrawerOpen(false)}
        open={mobileDrawerOpen}
        size={mobileSidebarWidth}
        title={<span className="app-shell-drawer-title">Navigation</span>}
        className="mobile-sidebar-drawer"
        closeIcon={<CloseOutlined />}
        styles={{
          body: {
            padding: 0,
            background: 'linear-gradient(180deg, #0d1f1a 0%, #102822 100%)',
            // PRA-W5: flex column so the Log out block pins to the drawer bottom.
            display: 'flex',
            flexDirection: 'column'
          },
          header: {
            background: 'linear-gradient(180deg, #0d1f1a 0%, #102822 100%)',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)'
          }
        }}
      >
        {renderMenu()}
      </Drawer>

        <AntLayout className="app-shell-main" style={{
          marginLeft: contentOffset,
          transition: 'margin-left 0.2s ease, width 0.2s ease',
          minWidth: 0,
          width: mainContentWidth,
          maxWidth: '100%',
          flex: '1 1 auto',
          minHeight: '100vh',
          height: '100vh',
          overflow: 'hidden'
        }}
      >
        <Header
          className="app-shell-header"
          style={{
            padding: isMobile ? '0 16px' : (isTablet ? '0 20px' : '0 32px'),
            background: colorBgContainer,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: 64,
            flexShrink: 0,
            borderBottom: '1px solid rgba(15, 23, 42, 0.08)',
            position: 'sticky',
            top: 0,
            zIndex: 1000,
            width: '100%',
            backdropFilter: 'blur(14px)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, minWidth: 0, flex: 1 }}>
            {isMobile ? (
              <Button
                className="app-shell-header-toggle"
                type="text"
                icon={<MenuOutlined />}
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Open navigation"
                aria-expanded={mobileDrawerOpen}
              />
            ) : (
              <Button
                className="app-shell-header-toggle"
                type="text"
                icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
                onClick={() => setCollapsed((prev) => !prev)}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-expanded={!collapsed}
              />
            )}
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <span className="app-shell-header-title">{routeMeta.title}</span>
            </div>
          </div>
          {!isMobile && isCloudMode() && projects.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginRight: 12 }}>
              <Select
                style={{ minWidth: 200 }}
                placeholder="Select Society"
                value={workingProjectId}
                onChange={(val) => setWorkingProjectId(val)}
                options={projects.map((p) => ({ label: p.name, value: p.id }))}
                showSearch
                filterOption={(input, option) =>
                  (option?.label as string)?.toLowerCase().includes(input.toLowerCase()) ?? false
                }
                size="middle"
              />
            </div>
          )}
          {!isMobile && (
            <div className="app-shell-header-status" aria-label="Workspace active" title="Workspace active">
              <span className="app-shell-status-dot" />
            </div>
          )}
        </Header>
        <Content
          className="app-shell-content"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            background:
              'radial-gradient(circle at top, rgba(116, 198, 157, 0.15), transparent 28%), linear-gradient(180deg, #f6fbf8 0%, #f3f6f7 100%)'
          }}
        >
          <div className="app-shell-content-inner responsive-page-container">
            <BreadcrumbNavigation items={breadcrumbItems} />
            {children}
          </div>
        </Content>
        <CommandPalette open={paletteOpen} onClose={closePalette} />
      </AntLayout>
    </AntLayout>
  )
}

export default AppShell
