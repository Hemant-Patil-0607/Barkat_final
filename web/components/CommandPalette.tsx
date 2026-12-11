"use client"

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Modal, Input } from 'antd'
import { SearchOutlined, MenuOutlined, SettingOutlined, FileTextOutlined, WalletOutlined, UserOutlined, HomeOutlined, BarChartOutlined, PlusOutlined, DownloadOutlined, UploadOutlined, KeyOutlined, LogoutOutlined } from '@ant-design/icons'
import { useRouter, usePathname } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'
import { useWorkingProject } from '@/contexts/WorkingProjectContext'
import { isCloudMode } from '@/services/apiClient'

const { TextArea } = Input

interface CommandItem {
  id: string
  label: string
  description: string
  icon: React.ReactNode
  keywords: string[]
  action: () => void
  shortcut?: string
  category: 'navigation' | 'action' | 'settings' | 'help'
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
}

const CATEGORIES = [
  { id: 'navigation', label: 'Navigation', icon: MenuOutlined },
  { id: 'action', label: 'Actions', icon: PlusOutlined },
  { id: 'settings', label: 'Settings', icon: SettingOutlined },
  { id: 'help', label: 'Help', icon: KeyOutlined }
] as const

const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose }) => {
  const router = useRouter()
  const pathname = usePathname()
  const { user, hasPermission, logout } = useAuth()
  const { workingProjectId } = useWorkingProject()
  const [searchText, setSearchText] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [filteredItems, setFilteredItems] = useState<CommandItem[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0
  const modifierKey = isMac ? '⌘' : 'Ctrl'

  const allCommands = useMemo<CommandItem[]>(() => {
    const commands: CommandItem[] = [
      // Navigation
      {
        id: 'nav.dashboard',
        label: 'Dashboard',
        description: 'View overview and statistics',
        icon: <HomeOutlined />,
        keywords: ['dashboard', 'home', 'overview', 'stats'],
        action: () => router.push('/'),
        shortcut: `${modifierKey}1`,
        category: 'navigation'
      },
      {
        id: 'nav.projects',
        label: 'Projects',
        description: 'Manage housing society projects',
        icon: <FileTextOutlined />,
        keywords: ['projects', 'societies', 'manage'],
        action: () => router.push('/projects'),
        shortcut: `${modifierKey}2`,
        category: 'navigation'
      },
      {
        id: 'nav.units',
        label: 'Units',
        description: 'Manage units and owners',
        icon: <UserOutlined />,
        keywords: ['units', 'owners', 'properties', 'flats'],
        action: () => router.push('/units'),
        shortcut: `${modifierKey}3`,
        category: 'navigation'
      },
      {
        id: 'nav.billing',
        label: 'Maintenance Letters',
        description: 'Generate and manage maintenance letters',
        icon: <FileTextOutlined />,
        keywords: ['billing', 'letters', 'maintenance', 'generate'],
        action: () => router.push('/billing'),
        shortcut: `${modifierKey}4`,
        category: 'navigation'
      },
      {
        id: 'nav.payments',
        label: 'Payments & Receipts',
        description: 'Record payments and print receipts',
        icon: <WalletOutlined />,
        keywords: ['payments', 'receipts', 'money', 'collect'],
        action: () => router.push('/payments'),
        shortcut: `${modifierKey}5`,
        category: 'navigation'
      },
      {
        id: 'nav.reports',
        label: 'Reports',
        description: 'View financial reports and export data',
        icon: <BarChartOutlined />,
        keywords: ['reports', 'analytics', 'export', 'excel'],
        action: () => router.push('/reports'),
        shortcut: `${modifierKey}6`,
        category: 'navigation'
      },
      {
        id: 'nav.settings',
        label: 'Settings',
        description: 'Configure application settings',
        icon: <SettingOutlined />,
        keywords: ['settings', 'preferences', 'config', 'backup'],
        action: () => router.push('/settings'),
        shortcut: `${modifierKey},`,
        category: 'navigation'
      },

      // Actions
      {
        id: 'action.newProject',
        label: 'New Project',
        description: 'Create a new housing society project',
        icon: <PlusOutlined />,
        keywords: ['new', 'create', 'project', 'society', 'add'],
        action: () => router.push('/projects'),
        category: 'action'
      },
      {
        id: 'action.importUnits',
        label: 'Import Units from Excel',
        description: 'Bulk import units using standard workbook',
        icon: <UploadOutlined />,
        keywords: ['import', 'excel', 'units', 'bulk', 'upload'],
        action: () => router.push('/units'),
        category: 'action'
      },
      {
        id: 'action.generateLetters',
        label: 'Generate Maintenance Letters',
        description: 'Create maintenance letters for current financial year',
        icon: <FileTextOutlined />,
        keywords: ['generate', 'letters', 'maintenance', 'billing'],
        action: () => router.push('/billing'),
        category: 'action'
      },
      {
        id: 'action.recordPayment',
        label: 'Record Payment',
        description: 'Record a new payment and print receipt',
        icon: <WalletOutlined />,
        keywords: ['payment', 'record', 'receipt', 'collect'],
        action: () => router.push('/payments'),
        category: 'action'
      },
      {
        id: 'action.exportReport',
        label: 'Export Report to Excel',
        description: 'Download current report as Excel file',
        icon: <DownloadOutlined />,
        keywords: ['export', 'excel', 'download', 'report'],
        action: () => router.push('/reports'),
        category: 'action'
      },

      // Settings (permission-based)
      ...(hasPermission('settings:read') ? [{
        id: 'settings.backup',
        label: 'Backup Database',
        description: 'Create a backup of all data',
        icon: <DownloadOutlined />,
        keywords: ['backup', 'database', 'save', 'export'],
        action: () => router.push('/settings'),
        category: 'settings'
      }] : []),

      // Help
      {
        id: 'help.shortcuts',
        label: 'Keyboard Shortcuts',
        description: 'View all available keyboard shortcuts',
        icon: <KeyOutlined />,
        keywords: ['shortcuts', 'keys', 'hotkeys', 'help'],
        action: () => { /* Could open a help modal */ },
        shortcut: `${modifierKey}/`,
        category: 'help'
      },
      {
        id: 'help.logout',
        label: 'Log Out',
        description: 'Sign out of your account',
        icon: <LogoutOutlined />,
        keywords: ['logout', 'signout', 'exit', 'leave'],
        action: () => { logout(); router.push('/login') },
        category: 'help'
      }
    ]

    // Filter by permissions for cloud mode
    if (isCloudMode()) {
      return commands.filter((cmd) => {
        if (cmd.id === 'nav.projects') return hasPermission('projects:read')
        if (cmd.id === 'nav.units') return hasPermission('units:read')
        if (cmd.id === 'nav.billing') return hasPermission('letters:read')
        if (cmd.id === 'nav.payments') return hasPermission('payments:read')
        if (cmd.id === 'nav.reports') return hasPermission('reports:read')
        if (cmd.id === 'nav.settings') return hasPermission('settings:read')
        return true
      })
    }

    return commands
  }, [router, hasPermission, user, logout, isCloudMode()])

  // Filter commands based on search text
  useEffect(() => {
    if (!searchText.trim()) {
      setFilteredItems(allCommands)
      setSelectedIndex(0)
      return
    }

    const query = searchText.toLowerCase()
    const scored = allCommands
      .map((cmd) => {
        let score = 0
        const labelMatch = cmd.label.toLowerCase().includes(query)
        const descMatch = cmd.description.toLowerCase().includes(query)
        const keywordMatch = cmd.keywords.some((k) => k.includes(query))

        if (cmd.label.toLowerCase().startsWith(query)) score += 100
        else if (labelMatch) score += 50
        if (descMatch) score += 20
        if (keywordMatch) score += 10

        // Boost score for current page context
        if (pathname === '/' && cmd.id === 'nav.dashboard') score += 5
        if (pathname === '/projects' && cmd.id === 'nav.projects') score += 5
        if (pathname === '/units' && cmd.id === 'nav.units') score += 5
        if (pathname === '/billing' && cmd.id === 'nav.billing') score += 5
        if (pathname === '/payments' && cmd.id === 'nav.payments') score += 5
        if (pathname === '/reports' && cmd.id === 'nav.reports') score += 5
        if (pathname === '/settings' && cmd.id === 'nav.settings') score += 5

        return { cmd, score }
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)

    setFilteredItems(scored.map((item) => item.cmd))
    setSelectedIndex(0)
  }, [searchText, allCommands, pathname])

  // Handle keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!open) return

      switch (e.key) {
        case 'ArrowDown':
          e.preventDefault()
          setSelectedIndex((prev) => Math.min(prev + 1, filteredItems.length - 1))
          break
        case 'ArrowUp':
          e.preventDefault()
          setSelectedIndex((prev) => Math.max(prev - 1, 0))
          break
        case 'Enter':
          e.preventDefault()
          if (filteredItems[selectedIndex]) {
            filteredItems[selectedIndex].action()
            onClose()
          }
          break
        case 'Escape':
          e.preventDefault()
          onClose()
          break
        default:
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, filteredItems, selectedIndex, onClose])

  // Focus input on open
  useEffect(() => {
    if (open) {
      setSearchText('')
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  if (!open) return null

  const groupedItems = useMemo(() => {
    const groups: Record<string, CommandItem[]> = {}
    filteredItems.forEach((item) => {
      if (!groups[item.category]) groups[item.category] = []
      groups[item.category].push(item)
    })
    return groups
  }, [filteredItems])

  return (
    <Modal
      open={open}
      onCancel={onClose}
      centered
      width={720}
      footer={null}
      maskClosable={true}
      closable={false}
      keyboard={false}
      className="command-palette-modal"
      style={{ top: 80 }}
      bodyStyle={{ padding: 0 }}
    >
      <div style={{ padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
          <SearchOutlined style={{ fontSize: 18, color: '#8c8c8c', flexShrink: 0 }} />
          <Input
            ref={inputRef}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder={`Press ${modifierKey}K to open, type to search...`}
            size="large"
            style={{ flex: 1, fontSize: 16 }}
            autoComplete="off"
          />
          <span style={{ color: '#bfbfbf', fontSize: 12, fontFamily: 'monospace' }}>
            {modifierKey}K
          </span>
        </div>

        {filteredItems.length === 0 ? (
          <div style={{ padding: 32, textAlign: 'center', color: '#8c8c8c' }}>
            No commands found for "{searchText}"
          </div>
        ) : (
          <div style={{ maxHeight: 400, overflow: 'auto' }}>
            {CATEGORIES.map((cat) => {
              const items = groupedItems[cat.id]
              if (!items || items.length === 0) return null

              return (
                <div key={cat.id} style={{ marginBottom: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 4px', color: '#8c8c8c', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
                    <cat.icon style={{ fontSize: 12 }} />
                    {cat.label}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {items.map((item, index) => {
                      const isSelected = filteredItems.indexOf(item) === selectedIndex
                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            item.action()
                            onClose()
                          }}
                          onMouseEnter={() => setSelectedIndex(filteredItems.indexOf(item))}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 12,
                            padding: '10px 12px',
                            borderRadius: 8,
                            background: isSelected ? '#e6f7ff' : 'transparent',
                            cursor: 'pointer',
                            transition: 'background 0.1s',
                            border: isSelected ? '1px solid #91d5ff' : 'none'
                          }}
                        >
                          <span style={{ fontSize: 18, color: isSelected ? '#1890ff' : '#595959', flexShrink: 0 }}>
                            {item.icon}
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <strong style={{ fontSize: 14, color: isSelected ? '#1890ff' : '#1a1a1a' }}>
                                {item.label}
                              </strong>
                              <span style={{ fontSize: 12, color: '#8c8c8c' }}>{item.description}</span>
                            </div>
                          </div>
                          {item.shortcut && (
                            <span style={{
                              fontSize: 11,
                              color: '#bfbfbf',
                              background: '#f5f5f5',
                              padding: '2px 8px',
                              borderRadius: 4,
                              fontFamily: 'monospace',
                              flexShrink: 0
                            }}>
                              {item.shortcut}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Modal>
  )
}

import { useMemo } from 'react'

export default CommandPalette