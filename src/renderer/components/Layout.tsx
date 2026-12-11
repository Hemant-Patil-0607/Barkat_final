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
  MenuUnfoldOutlined,
  LogoutOutlined
} from '@ant-design/icons'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useWorkingProject } from '../context/WorkingProjectContext'
import { isCloudMode } from '../services/apiClient'
import { apiBridge } from '../services/apiBridge'
import BreadcrumbNavigation from './BreadcrumbNavigation'
import CommandPalette from './shared/CommandPalette'
import { useCommandPalette } from '../hooks/useCommandPalette'

const { Sider, Content, Header } = AntLayout

interface LayoutProps {
  children: React.ReactNode
}

// Debounce utility for performance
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

const Layout: React.FC<LayoutProps> = ({ children }) => {
  const autoCollapseBreakpoint = 1180
  const desktopSidebarWidth = 288
  const tabletSidebarWidth = 240
  const collapsedSidebarWidth = 88
  const [collapsed, setCollapsed] = useState(window.innerWidth < autoCollapseBreakpoint)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768)
  const [isTablet, setIsTablet] = useState(window.innerWidth >= 768 && window.innerWidth < 1024)
  const [isSmallMobile, setIsSmallMobile] = useState(window.innerWidth < 480)
  const navigate = useNavigate()
  const location = useLocation()
  const { hasPermission, user, logout } = useAuth()
  const { workingProjectId, setWorkingProjectId } = useWorkingProject()
  const [projects, setProjects] = useState<Array<{ id: number; name: string }>>([])
  const {
    token: { colorBgContainer }
  } = theme.useToken()

  // Command palette
  const { open: paletteOpen, close: closePalette } = useCommandPalette()

  // Fetch projects for the society selector (cloud mode only)
  useEffect(() => {
    if (!isCloudMode()) return
    let cancelled = false
    apiBridge.projects.getAll().then((data) => {
      if (cancelled) return
      const list = (data as unknown as Array<{ id: number; name: string }>).map((p) => ({ id: p.id, name: p.name }))
      setProjects(list)
    }).catch(() => { /* ignore */ })
    return () => { cancelled = true }
  }, [])

  // Auto-select the first project when nothing is selected yet (cloud mode).
  useEffect(() => {
    if (!isCloudMode()) return
    if (workingProjectId === null && projects.length > 0) {
      setWorkingProjectId(projects[0].id)
    }
  }, [workingProjectId, projects, setWorkingProjectId])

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

    return routes[location.pathname] || routes['/']
  }, [location.pathname])

  const breadcrumbItems = useMemo(
    () => (location.pathname === '/' ? [] : [{ label: routeMeta.title }]),
    [location.pathname, routeMeta.title]
  )

  const sidebarWidth = isTablet ? tabletSidebarWidth : desktopSidebarWidth
  const contentOffset = isMobile ? 0 : collapsed ? collapsedSidebarWidth : sidebarWidth
  const mobileSidebarWidth = isSmallMobile ? 256 : 304
  const mainContentWidth = isMobile ? '100%' : `calc(100% - ${contentOffset}px)`

  // Static menu definition — memoised so its identity is stable across renders.
  const allMenuItems = useMemo(
    () => [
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
    ],
    []
  )

  // In cloud mode, filter by user permissions. In offline mode, show all.
  const menuItems = useMemo(() => {
    if (!isCloudMode()) return allMenuItems
    return allMenuItems.filter((item) => hasPermission(item.permission))
  }, [hasPermission, allMenuItems])

  // Debounced resize handler for performance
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

  // Handle responsive behavior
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
  }, [isMobile, location.pathname])

  const handleMenuClick = useCallback((key: string) => {
    try {
      navigate(key)
    } catch (error) {
      console.error('Navigation failed:', error)
    }
    if (isMobile) {
      setMobileDrawerOpen(false)
    }
  }, [navigate, isMobile])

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
        selectedKeys={[location.pathname]}
        mode="inline"
        inlineCollapsed={!isMobile && collapsed}
        items={menuItems}
        aria-label="Primary navigation"
        onClick={({ key }) => handleMenuClick(key)}
      />
      {isCloudMode() && user && !isMobile && !collapsed && (
        <div style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '12px 16px',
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
          <Button
            type="link"
            size="small"
            icon={<LogoutOutlined />}
            onClick={() => { logout(); navigate('/login') }}
            aria-label="Log out"
            style={{
              color: 'rgba(255,255,255,0.85)',
              margin: '8px 0 0',
              padding: 0,
              width: '100%',
              textAlign: 'left',
              justifyContent: 'flex-start'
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
            background: 'linear-gradient(180deg, #0d1f1a 0%, #102822 100%)'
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

export default Layout
