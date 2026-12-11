import React, { createContext, useContext, useState, useCallback, useEffect, ReactNode } from 'react'

export interface ModalConfig {
  id: string
  title: string
  content: ReactNode
  width?: number | string
  footer?: ReactNode
  okText?: string
  cancelText?: string
  onOk?: () => Promise<void> | void
  onCancel?: () => void
  centered?: boolean
  closable?: boolean
  maskClosable?: boolean
  keyboard?: boolean
  destroyOnClose?: boolean
  zIndex?: number
  className?: string
  styles?: {
    wrapper?: React.CSSProperties
    header?: React.CSSProperties
    body?: React.CSSProperties
    footer?: React.CSSProperties
  }
}

export interface ConfirmConfig {
  id: string
  title: string
  content: ReactNode
  okText?: string
  cancelText?: string
  onOk?: () => Promise<void> | void
  onCancel?: () => void
  okType?: 'primary' | 'danger' | 'default'
  icon?: ReactNode
}

interface ModalManagerState {
  modals: Map<string, ModalConfig>
  confirms: Map<string, ConfirmConfig>
}

interface ModalManagerActions {
  openModal: (config: ModalConfig) => void
  closeModal: (id: string) => void
  closeAllModals: () => void
  updateModal: (id: string, partial: Partial<ModalConfig>) => void
  confirm: (config: ConfirmConfig) => Promise<boolean>
}

type ModalManagerContextType = ModalManagerState & ModalManagerActions

const ModalManagerContext = createContext<ModalManagerContextType | null>(null)

export const ModalManagerProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [modals, setModals] = useState<Map<string, ModalConfig>>(new Map())
  const [confirms, setConfirms] = useState<Map<string, ConfirmConfig>>(new Map())

  const openModal = useCallback((config: ModalConfig) => {
    setModals((prev) => {
      const next = new Map(prev)
      next.set(config.id, config)
      return next
    })
  }, [])

  const closeModal = useCallback((id: string) => {
    setModals((prev) => {
      const next = new Map(prev)
      next.delete(id)
      return next
    })
  }, [])

  const closeAllModals = useCallback(() => {
    setModals(new Map())
  }, [])

  const updateModal = useCallback((id: string, partial: Partial<ModalConfig>) => {
    setModals((prev) => {
      const existing = prev.get(id)
      if (!existing) return prev
      const next = new Map(prev)
      next.set(id, { ...existing, ...partial })
      return next
    })
  }, [])

  const confirm = useCallback((config: ConfirmConfig): Promise<boolean> => {
    return new Promise((resolve) => {
      const confirmId = config.id || `confirm-${Date.now()}`
      const confirmConfig: ConfirmConfig = {
        ...config,
        id: confirmId,
        onOk: async () => {
          setConfirms((prev) => {
            const next = new Map(prev)
            next.delete(confirmId)
            return next
          })
          if (config.onOk) {
            await config.onOk()
          }
          resolve(true)
        },
        onCancel: () => {
          setConfirms((prev) => {
            const next = new Map(prev)
            next.delete(confirmId)
            return next
          })
          if (config.onCancel) {
            config.onCancel()
          }
          resolve(false)
        }
      }
      setConfirms((prev) => {
        const next = new Map(prev)
        next.set(confirmId, confirmConfig)
        return next
      })
    })
  }, [])

  return (
    <ModalManagerContext.Provider
      value={{
        modals,
        confirms,
        openModal,
        closeModal,
        closeAllModals,
        updateModal,
        confirm
      }}
    >
      {children}
      <ModalManagerRenderer modals={modals} confirms={confirms} closeModal={closeModal} />
    </ModalManagerContext.Provider>
  )
}

interface ModalManagerRendererProps {
  modals: Map<string, ModalConfig>
  confirms: Map<string, ConfirmConfig>
  closeModal: (id: string) => void
}

const ModalManagerRenderer: React.FC<ModalManagerRendererProps> = ({ modals, confirms, closeModal }) => {
  // Import Modal dynamically to avoid circular dependency
  const [Modal, setModal] = useState<React.ComponentType<any> | null>(null)

  useEffect(() => {
    import('antd').then(({ Modal: AntdModal }) => {
      setModal(() => AntdModal)
    })
  }, [])

  if (!Modal) return null

  return (
    <>
      {Array.from(modals.values()).map((config) => (
        <Modal
          key={config.id}
          open={true}
          title={config.title}
          width={config.width}
          footer={config.footer}
          okText={config.okText}
          cancelText={config.cancelText}
          onOk={async () => {
            if (config.onOk) {
              await config.onOk()
            }
            closeModal(config.id)
          }}
          onCancel={() => {
            if (config.onCancel) {
              config.onCancel()
            }
            closeModal(config.id)
          }}
          centered={config.centered}
          closable={config.closable ?? true}
          maskClosable={config.maskClosable ?? true}
          keyboard={config.keyboard ?? true}
          destroyOnClose={config.destroyOnClose ?? true}
          zIndex={config.zIndex}
          className={config.className}
          styles={config.styles}
        >
          {config.content}
        </Modal>
      ))}
      {Array.from(confirms.values()).map((config) => (
        <Modal
          key={config.id}
          open={true}
          title={config.title}
          content={config.content}
          okText={config.okText || 'Confirm'}
          cancelText={config.cancelText || 'Cancel'}
          onOk={config.onOk}
          onCancel={config.onCancel}
          okType={config.okType || 'primary'}
          icon={config.icon}
          centered
          maskClosable={false}
        />
      ))}
    </>
  )
}

export const useModalManager = (): ModalManagerActions => {
  const context = useContext(ModalManagerContext)
  if (!context) {
    throw new Error('useModalManager must be used within a ModalManagerProvider')
  }
  return {
    openModal: context.openModal,
    closeModal: context.closeModal,
    closeAllModals: context.closeAllModals,
    updateModal: context.updateModal,
    confirm: context.confirm
  }
}

export const useModals = (): Map<string, ModalConfig> => {
  const context = useContext(ModalManagerContext)
  if (!context) {
    throw new Error('useModals must be used within a ModalManagerProvider')
  }
  return context.modals
}

export const useConfirms = (): Map<string, ConfirmConfig> => {
  const context = useContext(ModalManagerContext)
  if (!context) {
    throw new Error('useConfirms must be used within a ModalManagerProvider')
  }
  return context.confirms
}

/**
 * Hook for simple confirmation dialogs
 */
export const useConfirm = () => {
  const { confirm } = useModalManager()

  return useCallback(
    (options: Omit<ConfirmConfig, 'id'>): Promise<boolean> => {
      return confirm({ ...options, id: `confirm-${Date.now()}-${Math.random().toString(36).slice(2)}` })
    },
    [confirm]
  )
}

/**
 * Hook for form modals with consistent pattern
 */
export const useFormModal = <T extends Record<string, unknown>>(
  modalId: string,
  initialValues: T,
  onSubmit: (values: T) => Promise<void>
) => {
  const { openModal, closeModal, updateModal } = useModalManager()
  const [form, setForm] = useState<T>(initialValues)
  const [loading, setLoading] = useState(false)

  const open = useCallback(() => {
    setForm(initialValues)
    openModal({
      id: modalId,
      title: '',
      content: null, // Will be set by consumer via updateModal
      width: 600,
      destroyOnClose: true,
      onOk: async () => {
        setLoading(true)
        try {
          await onSubmit(form)
          closeModal(modalId)
        } catch (error) {
          // Error handled by form validation
        } finally {
          setLoading(false)
        }
      }
    })
  }, [openModal, closeModal, modalId, initialValues, onSubmit, form])

  const setContent = useCallback((content: ReactNode, title: string) => {
    updateModal(modalId, { content, title })
  }, [updateModal, modalId])

  const updateForm = useCallback((partial: Partial<T>) => {
    setForm((prev) => ({ ...prev, ...partial }))
  }, [])

  return { open, close: () => closeModal(modalId), form, setForm: updateForm, loading, setContent }
}