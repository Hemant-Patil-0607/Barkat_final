"use client"

import React from 'react'
import { Modal } from 'antd'

interface MaintenanceRateModalProps {
  projectId: number
  projectName: string
  workingFinancialYear?: string
  visible: boolean
  onCancel: () => void
}

const MaintenanceRateModal: React.FC<MaintenanceRateModalProps> = ({
  visible,
  onCancel,
  projectName
}) => {
  return (
    <Modal
      title={`Maintenance Rates — ${projectName}`}
      open={visible}
      onCancel={onCancel}
      footer={null}
      width={800}
    >
      <div style={{ padding: 16, textAlign: 'center' }}>
        MaintenanceRateModal — to be fully implemented
      </div>
    </Modal>
  )
}

export default MaintenanceRateModal
