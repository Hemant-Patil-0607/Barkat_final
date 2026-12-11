import { PrismaClient } from '@prisma/client'
import * as bcrypt from 'bcryptjs'

const prisma = new PrismaClient()

const PERMISSIONS = [
  // Dashboard
  { key: 'dashboard:read', displayName: 'View Dashboard', module: 'dashboard', action: 'read' },
  // Projects
  { key: 'projects:read', displayName: 'View Projects', module: 'projects', action: 'read' },
  {
    key: 'projects:write',
    displayName: 'Create/Edit Projects',
    module: 'projects',
    action: 'write'
  },
  { key: 'projects:delete', displayName: 'Delete Projects', module: 'projects', action: 'delete' },
  // Units
  { key: 'units:read', displayName: 'View Units', module: 'units', action: 'read' },
  { key: 'units:write', displayName: 'Create/Edit Units', module: 'units', action: 'write' },
  { key: 'units:delete', displayName: 'Delete Units', module: 'units', action: 'delete' },
  { key: 'units:export', displayName: 'Export Units', module: 'units', action: 'export' },
  // Billing
  { key: 'billing:read', displayName: 'View Billing', module: 'billing', action: 'read' },
  { key: 'billing:write', displayName: 'Generate Billing', module: 'billing', action: 'write' },
  { key: 'billing:delete', displayName: 'Delete Billing', module: 'billing', action: 'delete' },
  // Letters
  { key: 'letters:read', displayName: 'View Letters', module: 'letters', action: 'read' },
  { key: 'letters:write', displayName: 'Generate Letters', module: 'letters', action: 'write' },
  { key: 'letters:delete', displayName: 'Delete Letters', module: 'letters', action: 'delete' },
  // Payments
  { key: 'payments:read', displayName: 'View Payments', module: 'payments', action: 'read' },
  { key: 'payments:write', displayName: 'Record Payments', module: 'payments', action: 'write' },
  { key: 'payments:delete', displayName: 'Delete Payments', module: 'payments', action: 'delete' },
  // Reports
  { key: 'reports:read', displayName: 'View Reports', module: 'reports', action: 'read' },
  { key: 'reports:export', displayName: 'Export Reports', module: 'reports', action: 'export' },
  // Users
  { key: 'users:read', displayName: 'View Users', module: 'users', action: 'read' },
  { key: 'users:write', displayName: 'Manage Users', module: 'users', action: 'write' },
  { key: 'users:delete', displayName: 'Delete Users', module: 'users', action: 'delete' },
  // Settings
  { key: 'settings:read', displayName: 'View Settings', module: 'settings', action: 'read' },
  { key: 'settings:write', displayName: 'Edit Settings', module: 'settings', action: 'write' },
  // Backup
  { key: 'backup:read', displayName: 'View Backups', module: 'backup', action: 'read' },
  { key: 'backup:write', displayName: 'Create/Restore Backups', module: 'backup', action: 'write' },
  // Payment config
  {
    key: 'payment_config:read',
    displayName: 'View Payment Config',
    module: 'payment_config',
    action: 'read'
  },
  {
    key: 'payment_config:write',
    displayName: 'Edit Payment Config',
    module: 'payment_config',
    action: 'write'
  },
  // WhatsApp
  { key: 'whatsapp:read', displayName: 'View WhatsApp Logs', module: 'whatsapp', action: 'read' },
  { key: 'whatsapp:write', displayName: 'Send WhatsApp', module: 'whatsapp', action: 'write' }
] as const

/**
 * Platform-level rights. These are deliberately NOT part of PERMISSIONS: the
 * `administrator` role also receives every ordinary permission, and it is a
 * tenant role (a society's administration). Only the platform operator may hold
 * `platform:admin`.
 */
const PLATFORM_PERMISSIONS = [
  {
    key: 'platform:admin',
    displayName: 'Platform Administration',
    module: 'platform',
    action: 'admin'
  }
] as const

const ROLES: Record<string, string[]> = {
  super_admin: [...PERMISSIONS.map((p) => p.key), ...PLATFORM_PERMISSIONS.map((p) => p.key)],
  administrator: PERMISSIONS.map((p) => p.key),
  manager: [
    'dashboard:read',
    'projects:read',
    'projects:write',
    'units:read',
    'units:write',
    'units:export',
    'billing:read',
    'billing:write',
    'letters:read',
    'letters:write',
    'payments:read',
    'payments:write',
    'reports:read',
    'reports:export',
    'settings:read',
    'backup:read',
    'whatsapp:read',
    'whatsapp:write'
  ],
  accountant: [
    'dashboard:read',
    'projects:read',
    'units:read',
    'billing:read',
    'letters:read',
    'payments:read',
    'payments:write',
    'reports:read',
    'reports:export'
  ],
  billing_staff: [
    'dashboard:read',
    'projects:read',
    'units:read',
    'units:write',
    'billing:read',
    'billing:write',
    'letters:read',
    'letters:write',
    'payments:read',
    'payments:write',
    'whatsapp:read',
    'whatsapp:write'
  ],
  viewer: [
    'dashboard:read',
    'projects:read',
    'units:read',
    'billing:read',
    'letters:read',
    'payments:read',
    'reports:read'
  ]
}

const ROLE_DISPLAY: Record<string, string> = {
  super_admin: 'Super Admin',
  administrator: 'Administrator',
  manager: 'Manager',
  accountant: 'Accountant',
  billing_staff: 'Billing Staff',
  viewer: 'Viewer'
}

async function main(): Promise<void> {
  console.log('Seeding permissions...')
  for (const perm of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: perm.key },
      update: { displayName: perm.displayName, module: perm.module, action: perm.action },
      create: {
        key: perm.key,
        displayName: perm.displayName,
        description: perm.displayName,
        module: perm.module,
        action: perm.action
      }
    })
  }
  console.log(`  ${PERMISSIONS.length} permissions seeded`)

  console.log('Seeding platform permissions...')
  for (const perm of PLATFORM_PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: perm.key },
      update: { displayName: perm.displayName, module: perm.module, action: perm.action },
      create: {
        key: perm.key,
        displayName: perm.displayName,
        description: perm.displayName,
        module: perm.module,
        action: perm.action
      }
    })
  }
  console.log(`  ${PLATFORM_PERMISSIONS.length} platform permissions seeded`)

  console.log('Seeding roles...')
  for (const [roleName, permKeys] of Object.entries(ROLES)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      update: { displayName: ROLE_DISPLAY[roleName], isSystem: true },
      create: {
        name: roleName,
        displayName: ROLE_DISPLAY[roleName],
        description: `${ROLE_DISPLAY[roleName]} role`,
        isSystem: true
      }
    })
    // Connect permissions
    const perms = await prisma.permission.findMany({ where: { key: { in: permKeys } } })
    await prisma.role.update({
      where: { id: role.id },
      data: { permissions: { set: perms.map((p) => ({ id: p.id })) } }
    })
    console.log(`  Role "${roleName}" → ${perms.length} permissions`)
  }

  console.log('Seeding default super admin...')
  // The seed password is never fixed in production: supply SEED_ADMIN_PASSWORD.
  // Local development keeps the well-known value so E2E runs keep working.
  function resolveSeedAdminPassword(): string {
    const fromEnv = process.env.SEED_ADMIN_PASSWORD?.trim()
    if (fromEnv) {
      if (fromEnv.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters')
      return fromEnv
    }
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SEED_ADMIN_PASSWORD is required to seed an admin user in production')
    }
    return 'Admin@123'
  }
  const seedAdminPassword = resolveSeedAdminPassword()
  const passwordHash = await bcrypt.hash(seedAdminPassword, 10)
  const admin = await prisma.user.upsert({
    where: { email: 'admin@barkat.local' },
    update: {},
    create: {
      email: 'admin@barkat.local',
      passwordHash,
      name: 'Super Admin',
      isActive: true
    }
  })
  const superAdminRole = await prisma.role.findUnique({ where: { name: 'super_admin' } })
  if (superAdminRole) {
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: superAdminRole.id } },
      update: {},
      create: { userId: admin.id, roleId: superAdminRole.id }
    })
  }
  // PRA-D1 (readiness audit): the default admin password is only for first
  // local setup — never print it in production run logs.
  if (process.env.NODE_ENV !== 'production') {
    console.log(`  Admin: ${admin.email} / ${seedAdminPassword}`)
  }
  else {
    console.log('  Admin user seeded (rotate the temporary password immediately).')
  }

  console.log('Seed complete.')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
