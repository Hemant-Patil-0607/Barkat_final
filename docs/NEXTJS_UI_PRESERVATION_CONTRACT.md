# NEXT.JS MIGRATION — UI PRESERVATION CONTRACT

> **Phase 0 — Audit Only**
> **Date:** 2026-08-30
> **Status:** FROZEN — Do not modify any source files
> **Purpose:** Record the exact current UI state so that the Next.js migration can be verified pixel-by-pixel against this contract.

---

## TABLE OF CONTENTS

1. [Visual Contract — Theme Tokens](#1-visual-contract--theme-tokens)
2. [CSS Architecture](#2-css-architecture)
3. [Screen Inventory](#3-screen-inventory)
4. [Component Reuse Map](#4-component-reuse-map)
5. [Route Migration Map](#5-route-migration-map)
6. [State / Context Map](#6-state--context-map)
7. [API Contract](#7-api-contract)
8. [Electron Safety Map](#8-electron-safety-map)
9. [Business Logic Safety Map](#9-business-logic-safety-map)
10. [Next.js Migration Plan](#10-nextjs-migration-plan)
11. [Migration Risks](#11-migration-risks)
12. [Git Checkpoint Status](#12-git-checkpoint-status)

---

## 1. VISUAL CONTRACT — THEME TOKENS

All values below are extracted directly from the source code. Do not change them.

### 1.1 Ant Design ConfigProvider Theme

**Source:** `src/renderer/src/App.tsx` lines 53-83

```typescript
{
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
}
```

### 1.2 Message & Notification Config

**Source:** `src/renderer/src/App.tsx` lines 23-37

```typescript
MESSAGE_CONFIG = {
  top: 88,
  duration: 3,
  maxCount: 3,
  pauseOnHover: true
}

NOTIFICATION_CONFIG = {
  top: 88,
  placement: 'topRight',
  duration: 6,
  maxCount: 3,
  showProgress: true,
  pauseOnHover: true
}
```

### 1.3 CSS Custom Properties (base.css)

**Source:** `src/renderer/src/assets/base.css` lines 1-28

```css
:root {
  --ev-c-white: #ffffff;
  --ev-c-white-soft: #f8f8f8;
  --ev-c-white-mute: #f2f2f2;
  --shell-sidebar-bg: #102822;
  --shell-sidebar-bg-strong: #0d1f1a;
  --shell-sidebar-border: rgba(255, 255, 255, 0.08);
  --shell-sidebar-text: rgba(234, 248, 242, 0.86);
  --shell-sidebar-text-muted: rgba(214, 235, 226, 0.6);
  --shell-sidebar-active: rgba(116, 198, 157, 0.18);
  --shell-sidebar-active-border: rgba(157, 228, 201, 0.22);
  --shell-panel-bg: rgba(255, 255, 255, 0.88);
  --shell-panel-border: rgba(15, 23, 42, 0.08);
  --shell-panel-shadow: 0 18px 40px rgba(15, 23, 42, 0.08);

  /* Global font contrast overrides */
  --ant-color-text: #111111;
  --ant-color-text-secondary: #555555;
  --ant-color-text-tertiary: #666666;
  --ant-color-text-quaternary: #777777;
  --ant-color-text-description: #555555;
  --ant-color-text-disabled: #999999;
  --ant-color-heading: #111111;
  --ant-color-label: #222222;
  --ant-color-form-text: #222222;
  --ant-color-input-text: #111111;
  --ant-color-input-placeholder: #888888;
}
```

### 1.4 Color Palette (Hardcoded Across Codebase)

| Token | Hex | Usage |
|-------|-----|-------|
| Primary | `#2D7A5E` | App primary color, brand, login button bg, sidebar brand icon |
| Primary Light | `#9de4c9` | Sidebar brand icon color |
| Success Green | `#389e0d` / `#3f8600` / `#52c41a` / `#059669` | Ready status, paid amounts, success icons, collected stats |
| Danger Red | `#cf1322` / `#ff4d4f` | Blockers, errors, overdue, failed, outstanding amounts |
| Warning Amber | `#d48806` | Warnings |
| Info Blue | `#1890ff` / `#40a9ff` | Links, primary buttons, active tabs, focus states |
| Secondary Text | `#555555` / `#666666` / `#999999` | Helper text, subtitles, descriptions |
| Dark Text | `#111111` / `#222222` | Headings, body text, labels |
| Background Light | `#fafafa` / `#f5f5f5` / `#f8fafc` | Breadcrumb bars, info cards, repair log bg |
| Border Light | `#e2e8f0` / `#f0f0f0` | Card borders, dividers, table borders |
| Sidebar BG | `#0d1f1a` → `#102822` | Sidebar gradient background |
| Content BG | `#f6fbf8` → `#f3f6f7` | Main content area gradient |
| Quick Action Cards | `#f6ffed` (green), `#e6f7ff` (blue), `#fff7e6` (orange) | Dashboard quick actions |

### 1.5 Typography

**Source:** `base.css` + component inline styles

| Element | Size | Weight | Color | Notes |
|---------|------|--------|-------|-------|
| Body text | 14px | 400 | `#111111` | Base antd font |
| h1 | 24px | 700 | `#111111` | Page titles |
| h2 | 20px | 700 | `#111111` | Section titles |
| h3 | 17px | 700 | `#111111` | Subsection titles |
| h4 | 16px | 700 | `#111111` | Card titles |
| Statistic content | 22px | 700 | varies | Dashboard/Reports stats |
| Statistic title | 14px | 600 | `#4f5d57` | Card stat labels |
| Table header | 14px | 700 | `#111111` | Column headers |
| Table body | 14px | 400 | `#111111` | Cell content |
| Form label | 14px | 600 | `#222222` | Field labels |
| Form error | 14px | 400 | `#4f5d57` | Validation messages |
| Button text | 14px | 400 | varies | Default buttons |
| Sidebar menu item | 15px | 500 | `rgba(234,248,242,0.86)` | Navigation items |
| Breadcrumb | 13px | 400 | `#111111` | Breadcrumb text |
| Tag | 13px | 400 | varies | Status tags |
| Alert message | 15px | 600 | `#111111` | Alert titles |
| Alert description | 14px | 400 | `#555555` | Alert body |
| Helper/subtitle | 12-13px | 400 | `#555555` / `#666666` / `#999999` | Secondary info |

### 1.6 Spacing & Layout

| Property | Value | Source |
|----------|-------|--------|
| Sidebar width (desktop) | 288px | Layout.tsx:56 |
| Sidebar width (tablet) | 240px | Layout.tsx:57 |
| Sidebar collapsed width | 88px | Layout.tsx:58 |
| Mobile drawer width (small) | 256px | Layout.tsx:124 |
| Mobile drawer width (normal) | 304px | Layout.tsx:124 |
| Header height | 64px | Layout.tsx:349 |
| Header padding (mobile) | `0 16px` | Layout.tsx:344 |
| Header padding (tablet) | `0 20px` | Layout.tsx:344 |
| Header padding (desktop) | `0 32px` | Layout.tsx:344 |
| Content area padding | varies by breakpoint | base.css responsive |
| Form item margin-bottom | 16px | base.css:942 |
| Card margin-bottom | 12px | base.css:947 |
| Table cell padding | 10px 14px | base.css:951 |
| Modal body padding | 20px | base.css:956 |
| Modal footer padding | 14px 20px | base.css:960 |
| Button min-height | 38px | base.css:1252 |
| Menu item min-height | 42px | base.css:1297 |
| Input min-height | 40px | base.css:1281 |
| Grid gap (stats) | 20px | Dashboard.tsx:288 |
| Grid gap (quick actions) | 16px | Dashboard.tsx:367 |

### 1.7 Breakpoints

| Breakpoint | Range | Behavior |
|-----------|-------|----------|
| Small mobile | < 480px | Narrowest sidebar drawer (256px), compact everything |
| Mobile | < 768px | Drawer sidebar, stacked layouts, fullscreen modals |
| Tablet | 768px - 1023px | Collapsible sidebar (240px), responsive grid |
| Auto-collapse | < 1180px | Sidebar auto-collapses |
| Desktop | ≥ 1024px | Full sidebar (288px), multi-column layouts |
| Large desktop | ≥ 1366px | Max content width 1600px |

### 1.8 Sidebar Visual Design

**Source:** Layout.tsx + base.css

```
Background: linear-gradient(180deg, #0d1f1a 0%, #102822 100%)
Border right: 1px solid rgba(255, 255, 255, 0.08)
Brand section: sticky, top: 0, z-index: 2
  BG: linear-gradient(180deg, rgba(13,31,26,0.98), rgba(13,31,26,0.92))
  Backdrop filter: blur(8px)
  Min height: 88px
  Padding: 20px 18px
  Border bottom: 1px solid rgba(255, 255, 255, 0.08)
Brand mark: 44px × 44px, border-radius: 14px
  BG: linear-gradient(180deg, rgba(116,198,157,0.28), rgba(116,198,157,0.12))
  Border: 1px solid rgba(157,228,201,0.16)
  Icon color: #9de4c9, size: 22px
Brand title: #f7fffb, 20px, font-weight: 700
Brand eyebrow: var(--shell-sidebar-text-muted), 11px, uppercase, letter-spacing: 0.12em
Brand subtitle: var(--shell-sidebar-text-muted), 12px
Menu items: height 48px, margin 4px 0, border-radius 14px
  Color: var(--shell-sidebar-text)
  Padding-inline: 14px
  Font-size: 14px, font-weight: 500
  Icon size: 16px, margin-inline-end: 12px
User info: absolute bottom, padding 12px 16px
  Border top: 1px solid rgba(255,255,255,0.08)
  BG: rgba(0,0,0,0.15)
  Name: 13px, color: rgba(255,255,255,0.85)
  Role tag: green, 11px
```

### 1.9 Header Design

**Source:** Layout.tsx lines 341-403

```
Background: colorBgContainer (rgba(255,255,255,0.88))
Height: 64px
Border bottom: 1px solid rgba(15, 23, 42, 0.08)
Position: sticky, top: 0, z-index: 1000
Backdrop filter: blur(14px)
Left section: sidebar toggle button + route title
Right section: society selector (cloud mode) + status dot
```

### 1.10 Content Area Design

**Source:** Layout.tsx lines 405-419

```
Background: radial-gradient(circle at top, rgba(116,198,157,0.15), transparent 28%),
            linear-gradient(180deg, #f6fbf8 0%, #f3f6f7 100%)
Overflow: y auto, x hidden
Inner container: .app-shell-content-inner.responsive-page-container
```

### 1.11 Modal Styles

| Property | Value | Notes |
|----------|-------|-------|
| Default width | 640-720px | Varies by modal |
| maxWidth (mobile) | 95vw | Responsive constraint |
| Centered | true | All modals |
| Body padding | `12px 16px` | Custom modals |
| Body maxHeight | 70vh | Scroll overflow |
| Body overflowY | auto | Scrollable content |
| Mobile fullscreen class | `mobile-fullscreen-modal` | 100vw on ≤576px |
| Border radius | 20px (from theme) | ConfigProvider borderRadiusLG |

### 1.12 Button Styles

| Type | Background | Border | Text | Hover |
|------|-----------|--------|------|-------|
| Primary | `#2D7A5E` | `#2D7A5E` | white | Darker green |
| Default | white | `#d9d9d9` | `#111111` | Blue border |
| Danger | `#ff4d4f` | `#ff4d4f` | white | Lighter red |
| Link | transparent | none | `#1890ff` | `#40a9ff` |
| Text | transparent | none | `#111111` | Blue |
| Dashed | transparent | `#d9d9d9` dashed | `#111111` | Blue border |

### 1.13 Table Styles

| Property | Value |
|----------|-------|
| Header background | `#fafafa` |
| Header border radius | 12px |
| Header font weight | 700 |
| Cell padding block | 12px |
| Cell padding | 10px 14px (from CSS override) |
| Cell font size | 14px |
| Mobile min-width | 800px (scrollable) |

### 1.14 Tag Colors

| Status | Color | Background |
|--------|-------|------------|
| Active / Sold / Paid / Ready | Green | `#f6ffed` border `#b7eb8f` |
| Inactive / Overdue / Failed | Red | `#fff2f0` border `#ffccc7` |
| Generated / Info | Blue | `#e6f7ff` border `#91d5ff` |
| Modified / Warning | Orange | `#fff7e6` border `#ffd591` |
| Pending | Default | default antd |
| Setup Ready | `#389e0d` | text color |
| Setup Needs Setup | `#cf1322` | text color |

---

## 2. CSS ARCHITECTURE

### 2.1 Files

| File | Lines | Purpose |
|------|-------|---------|
| `src/renderer/src/assets/base.css` | ~1700 | Global resets, Ant Design overrides, accessibility, responsive rules, sidebar styles, mobile card table pattern |
| `src/renderer/src/assets/main.css` | ~326 | Body reset, logo styles, responsive modal overrides, page responsive helpers |
| Component inline styles | varies | Per-component hardcoded values |

### 2.2 Key CSS Classes

| Class | Purpose |
|-------|---------|
| `.app-shell` | Main layout wrapper with background gradient |
| `.app-shell-sidebar` | Sidebar container |
| `.app-shell-brand` | Brand/logo section |
| `.app-shell-menu` | Navigation menu |
| `.app-shell-header` | Top header bar |
| `.app-shell-content` | Main content area |
| `.app-shell-content-inner` | Content inner wrapper |
| `.page-screen` | Page root wrapper |
| `.page-hero` | Page header section |
| `.responsive-page-header` | Flex header with title + actions |
| `.responsive-page-container` | Width-constrained content |
| `.responsive-action-bar` | Action button row |
| `.responsive-filters` | Filter panel row |
| `.responsive-form-grid` | 2-column form grid |
| `.table-scroll-wrapper` | Horizontal scroll table container |
| `.table-scroll-hint` | Mobile scroll indicator |
| `.mobile-card-table` | Card-style table on mobile |
| `.mobile-fullscreen-modal` | Full-screen modal on mobile |
| `.mobile-single-column` | Single column forms on mobile |
| `.page-toolbar-card` | Filter panel card wrapper |
| `.page-stat-card` | Dashboard stat card |
| `.page-action-card` | Quick action card |
| `.dashboard-stats-row` | Dashboard stats grid |
| `.admin-stat-card` | Stat card variant |

### 2.3 Responsive Content Padding

| Breakpoint | Padding |
|-----------|---------|
| ≤ 375px | `16px 12px` |
| 376px - 767px | `20px 16px` |
| 768px - 1023px | `24px 20px` |
| 1024px - 1365px | `28px 24px` |
| ≥ 1366px | `32px 32px` |

---

## 3. SCREEN INVENTORY

### 3.1 Login (`/login`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Login.tsx` |
| Lines | 181 |
| Layout | Centered card on dark gradient background |
| Background | `linear-gradient(135deg, #0d1f1a 0%, #1a3d2e 100%)` |
| Card | Width 420px, borderRadius 20px, boxShadow `0 20px 60px rgba(0,0,0,0.3)` |
| Title | "Barkat" — color `#2D7A5E`, level 3 |
| Subtitle | "Society & Property Management" |
| Form | Email (with MailOutlined prefix), Password (with LockOutlined prefix) |
| Submit | "Sign In" — primary, block, background `#2D7A5E`, borderRadius 12, height 44 |
| Links | "Forgot password?" — type="link", fontSize 13 |
| Error state | Alert type="error" with closable |
| Dev mode | Shows `admin@barkat.local / Admin@123` when `import.meta.env.DEV` |
| Offline mode | Shows "Offline Mode — No login required" card with "Continue to Dashboard" button |
| Auth required | No |
| API | `apiClient.auth.login()`, `apiClient.auth.me()` |
| Responsive | Full-screen centered, card fixed width |

### 3.2 Reset Password (`/reset-password`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/ResetPassword.tsx` |
| Lines | 132 |
| Layout | Centered card (same as login) |
| Background | Same gradient as Login |
| Card | Width 420px, borderRadius 20px |
| Title | "Barkat" — color `#2D7A5E` |
| Subtitle | "Reset your password" |
| Form fields | Token (TextArea, monospace, fontSize 12), New Password (min 8), Confirm Password |
| Submit | "Reset Password" — primary, same style as login |
| Success state | Alert success + "Sign In with New Password" button |
| Error state | Alert type="error" |
| Back link | "Back to Sign In" |
| Token from URL | `?token=` search param |
| Auth required | No |
| API | `apiClient.post('/api/auth/reset-password', ...)` |
| Offline mode | Shows "Password reset is only available in cloud mode" |

### 3.3 Dashboard (`/`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Dashboard.tsx` |
| Lines | 436 |
| Permission | `dashboard:read` |
| Layout | Page hero → Filter card → Stats grid (5 cards) → Quick actions (3 cards) |
| API calls | `apiBridge.projects.getAll()`, `apiBridge.reports.getAvailableFinancialYears()`, `apiBridge.projects.getDashboardStats()` |
| Filters | Financial Year (select), Unit Type (select: Plot/Bungalow/Garden), Status (select: Active/Inactive) |
| Stat cards | Projects, Units, Defaulter Units (red), Total Balance Due (red, currency), Collected This FY (green, currency) |
| Stat card colors | Green `#2D7A5E`, Red `#cf1322`, Green success `#3f8600` |
| Stat card grid | Row gutter [20,20], Cols: xs=24 sm=12 md=12 lg=8 xl=8 |
| Quick actions | Generate Maintenance Letters (green bg `#f6ffed`), Add Unit (blue bg `#e6f7ff`), Record Payment (orange bg `#fff7e6`) |
| Loading state | `<Skeleton loading={loading}>` on stat cards |
| Navigation | Click stat card → navigate to matching page |
| Responsive | Cards stack on mobile, full-width filters |

### 3.4 Projects (`/projects`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Projects.tsx` |
| Lines | 1,890 |
| Permission | `projects:read` |
| Layout | Page hero → FY selector card → Selection bar → Filter card → Setup alert → Table |
| API calls | `apiBridge.projects.*` (getAll, create, update, delete, bulkDelete, getDashboardStats, getSetupSummary, getSetupSummaries, getSectorPaymentConfigs, saveSectorPaymentConfigs, getChargesConfig, saveChargesConfig, importStandardWorkbookProject, getAddonTemplates) |
| Table columns | Code (110), Name, City (140), Workflow (220, Tags), Setup (320, Tag+text), Status (Tag), Actions (200) |
| Filters | Search (name/code/address/city), Status (Active/Inactive), City (dynamic select) |
| Actions per row | Rates (button), Edit (menu), Delete (menu) |
| Header actions | Import Workbook (upload), Add Project (primary) |
| Modals | Add/Edit (width 720, tabbed: Basic Info, Maintenance Rate, Bank Details), Import Workbook (width 860), Import Summary (width 600), Delete Confirm (custom modal.confirm) |
| Setup alert | Warning Alert when projects need setup |
| Selection bar | Bulk delete with count |
| Working FY | Selector in card above table |
| Loading | Table loading prop |
| Responsive | Table scrollable on mobile |

### 3.5 Units (`/units`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Units.tsx` |
| Lines | 738 |
| Permission | `units:read` |
| Layout | Page hero → Selection bar → Filter + Table card → Modals |
| API calls | `apiBridge.units.*`, `apiBridge.projects.getAll()` |
| Table columns | Project (140, fixed left), Unit No (100), Type (80, colored Tag), Owner (150), Contact (responsive: md), Email (responsive: md), Area (100, right), Status (80, Tag), Actions (252, fixed right) |
| Filters | Search (unit/owner/email), Status (Sold/Unsold), Unit Type (Plot/Bungalow/Garden), Area (range) |
| Actions per row | Letter (navigate to /billing), Payment (navigate to /payments), Edit (menu), Delete (menu) |
| Header actions | Add Unit (primary) |
| Selection bar | Generate Letters (navigates), Delete (bulk) |
| Modal | Add/Edit (width 640, 3 sections: Unit Info, Owner Details, Address) |
| Modal sections | Breadcrumb-style step navigation when editing |
| Loading | Table loading prop |
| Responsive | Contact/Email columns responsive: md |

### 3.6 Billing (`/billing`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Billing.tsx` |
| Lines | 3,125 |
| Permission | `letters:read` |
| Layout | Navigation guard → Page hero → Action bar → Selection bar → Filter card → Table → Modals |
| API calls | `apiBridge.letters.*`, `apiBridge.projects.*`, `apiBridge.units.*`, `apiBridge.rates.*`, `apiBridge.detailedLetters.*`, `apiBridge.worker.*`, `apiBridge.shell.*`, `apiBridge.dialog.*`, `apiBridge.files.*`, `apiBridge.batch.*` |
| Table columns | Unit (220, owner sub-text), Financial Year (148), Add-ons (120, right), Final (132, right, bold), Balance Due (138, right, colored), Letter Date (126, DD MMM YYYY), Due Date (156, red Overdue tag), Status (118, colored Tags), Actions (288, fixed right) |
| Filters | Search, Status (Generated/Modified/Pending/Paid/Overdue), Financial Year, Unit Type |
| Actions per row | Record Payment (navigate), PDF (view), Edit (menu), Generate Next FY (menu), Recalculate (menu), Delete (menu) |
| Header actions | Letters Folder (dropdown menu), Bulk PDF (N), Generate Maintenance Letters (primary) |
| Selection bar | Generate PDFs (N), Delete Selected (N) |
| Modals | Batch PDF Progress (width 560), Generate/Edit/NextFY (width 720, two-step wizard), Letter Breakdown (width 900) |
| Generate wizard | Step 1: Config (project, FY, dates, add-ons), Step 2: Unit selection table |
| Letter breakdown | KPI cards, current bill table, arrears collapse, summary |
| Loading states | Table loading, PDF generation progress, unit loading, setup summary loading |
| Empty states | No projects → Alert info, No letters → Alert warning, No units → Alert warning |
| Status tags | red/Overdue, green/Paid, blue/Generated, purple/Modified, orange/Pending |

### 3.7 Payments (`/payments`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Payments.tsx` |
| Lines | 2,341 |
| Permission | `payments:read` |
| Layout | Navigation guard → Page hero → Action bar → Selection bar → Filter card → Table → Modals |
| API calls | `apiBridge.payments.*`, `apiBridge.projects.*`, `apiBridge.units.*`, `apiBridge.letters.*`, `apiBridge.batch.*`, `apiBridge.worker.*`, `apiBridge.shell.*`, `apiBridge.dialog.*` |
| Table columns | Unit (250, owner sub-text), Date (138, DD-MM-YYYY), Receipt # (126), Amount (132, right, bold), Balance Due (142, right, colored), Mode (112, center, blue Tag), Reference # (132), For FY (104, center), Actions (212, fixed right) |
| Filters | Search, Financial Year, Payment Mode (Transfer/Cheque/Cash) |
| Actions per row | Receipt (button), Edit (menu), Delete (menu) |
| Header actions | Receipts Folder (dropdown), Bulk Receipts (N), Record Bulk Payments, Record Payment (primary) |
| Selection bar | Batch Receipts (N), Delete Selected (N) |
| Modals | Batch Receipt Progress (width 500), Record Single Payment (width 640, 3 sections), Bulk Payment (width 820, two-step wizard), Receipt Preview (width 700) |
| Single payment form | Project filter, Unit select, Letter select (optional), FY, Date, Amount, Mode, Cheque #, Remarks |
| Receipt preview | Info cards (background `#f8fafc`, border `#e2e8f0`, borderRadius 12px), payment details, action buttons |
| Loading | Table loading, receipt generation progress |

### 3.8 Reports (`/reports`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Reports.tsx` |
| Lines | 766 |
| Permission | `reports:read` |
| Layout | Page hero → Filter card → Yearly summary cards → Summary stats → Pivot table |
| API calls | `apiBridge.projects.getAll()`, `apiBridge.reports.getFinancialSummary()`, `apiBridge.reports.getAvailableFinancialYears()` |
| Filters | Search (unit/owner/project), Status (Sold/Unsold), Unit Type (dynamic), Outstanding (range) |
| Summary cards | Year cards with Billed/Collected/Outstanding per year, collapsible |
| Stat cards | Total Billed, Total Collected (green `#3f8600`), Total Outstanding (red/green) |
| Table columns | Project (150, fixed left), Unit (100, fixed left, owner sub-text), Owner (200, fixed left), Type (80, blue Tag), Status (80, green/red Tag), [Year].Billed/Paid/Balance (100 each), Total Billed (120), Total Paid (120), Outstanding (120, fixed right, bold) |
| Summary row | Fixed bottom row with "GRAND TOTAL" / "APPLIED TOTAL" |
| Empty state | Custom: BarChartOutlined icon (48px, `#d9d9d9`), "No report data yet" (16px, `#555`), description (13px, `#999`) |
| Export | Excel export button in header |
| Responsive | Year columns collapse on mobile, scrollable table |

### 3.9 Settings (`/settings`)

| Property | Value |
|----------|-------|
| File | `src/renderer/src/pages/Settings.tsx` |
| Lines | 463 |
| Permission | `settings:read` |
| Layout | Page hero → Info grid (3-4 cards) → System diagnostics card → Modal |
| API calls | `apiBridge.backup.*`, `apiBridge.dialog.*`, `apiBridge.database.*`, `apiBridge.system.*`, `apiClient` (password change) |
| Info cards | Export Backup, Restore Backup, Repair Data, Change Password (cloud only) |
| Diagnostics | Workspace info, Backup Readiness alert, Recent Backups list |
| Change Password form | Current Password, New Password (min 8), Confirm Password |
| Repair modal | Width 700, Alert + FK violations list + repair log in `<pre>` |
| Loading | Exporting, Importing, Repairing, Diagnostics loading, Changing password |
| Max width | 1100px page wrapper |
| Recent backups | List component, 3 items max, green/gold tags |

---

## 4. COMPONENT REUSE MAP

| Existing Component | File | Next.js Reuse | Changes Required | Risk |
|-------------------|------|---------------|-----------------|------|
| **Layout** | `Layout.tsx` | ADAPT | Convert to App Router layout.tsx, replace react-router with next/navigation | MEDIUM |
| **ProtectedRoute** | `ProtectedRoute.tsx` | REPLACE | Use Next.js middleware.ts for route guards | LOW |
| **ErrorBoundary** | `ErrorBoundary.tsx` | REPLACE | Use Next.js error.tsx boundary | LOW |
| **BreadcrumbNavigation** | `BreadcrumbNavigation.tsx` | REUSE WITH CLIENT | Replace `Link` with `next/link`, add "use client" | LOW |
| **ConfirmationDialog** | `ConfirmationDialog.tsx` | REUSE AS-IS | No changes needed | NONE |
| **MaintenanceRateModal** | `MaintenanceRateModal.tsx` | REUSE WITH CLIENT | Add "use client", same apiBridge calls | LOW |
| **DetailedMaintenanceLetterModal** | `DetailedMaintenanceLetterModal.tsx` | REUSE WITH CLIENT | Add "use client", same apiBridge calls | LOW |
| **EntityTable** | `shared/EntityTable.tsx` | REUSE AS-IS | Pure UI, no API deps | NONE |
| **EntityFormModal** | `shared/EntityFormModal.tsx` | REUSE AS-IS | Pure UI, no API deps | NONE |
| **FilterPanel** | `shared/FilterPanel.tsx` | REUSE AS-IS | Pure UI, no API deps | NONE |
| **ActionMenuButton** | `shared/ActionMenuButton.tsx` | REUSE AS-IS | Pure UI, no API deps | NONE |
| **ImportWizard** | `shared/ImportWizard.tsx` | REUSE AS-IS | Callback-based, no API deps | NONE |
| **Dashboard** | `pages/Dashboard.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router | LOW |
| **Projects** | `pages/Projects.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router, remove Electron dialog/files calls | MEDIUM |
| **Units** | `pages/Units.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router | LOW |
| **Billing** | `pages/Billing.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router, stub worker/shell/dialog | HIGH |
| **Payments** | `pages/Payments.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router, stub worker/shell/dialog | HIGH |
| **Reports** | `pages/Reports.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router, stub dialog/shell for export | MEDIUM |
| **Settings** | `pages/Settings.tsx` | REUSE WITH CLIENT | Add "use client", stub backup/repair/database | MEDIUM |
| **Login** | `pages/Login.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router, remove offline mode | LOW |
| **ResetPassword** | `pages/ResetPassword.tsx` | REUSE WITH CLIENT | Add "use client", replace react-router, remove offline mode | LOW |
| **apiBridge** | `services/apiBridge.ts` | REUSE (cloud-only) | Remove IPC path, keep cloud object only | LOW |
| **apiClient** | `services/apiClient.ts` | REUSE AS-IS | Already HTTP-based | NONE |
| **AuthContext** | `context/AuthContext.tsx` | REUSE WITH CLIENT | Add "use client", adapt to App Router | LOW |
| **WorkingFinancialYearContext** | `context/WorkingFinancialYearContext.tsx` | REUSE AS-IS | Works in browser | NONE |
| **WorkingProjectContext** | `context/WorkingProjectContext.tsx` | REUSE AS-IS | Works in browser | NONE |
| **useAsyncOperation** | `hooks/useAsyncOperation.ts` | REUSE AS-IS | No changes needed | NONE |
| **useAutoSave** | `hooks/useAutoSave.ts` | REUSE AS-IS | No changes needed | NONE |
| **useOperationHistory** | `hooks/useOperationHistory.ts` | REUSE AS-IS | No changes needed | NONE |
| **useProgress** | `hooks/useProgress.ts` | REUSE AS-IS | No changes needed | NONE |
| **useUndoRedo** | `hooks/useUndoRedo.ts` | REUSE AS-IS | No changes needed | NONE |
| **appMessage** | `utils/appMessage.ts` | REUSE AS-IS | No changes needed | NONE |
| **appNotification** | `utils/appNotification.ts` | REUSE AS-IS | No changes needed | NONE |
| **financialYear** | `utils/financialYear.ts` | REUSE AS-IS | Pure functions | NONE |
| **importHelpers** | `utils/importHelpers.ts` | REUSE AS-IS | Pure functions | NONE |
| **excelReader** | `utils/excelReader.ts` | REUSE AS-IS | Browser-compatible | NONE |
| **standardWorkbook** | `utils/standardWorkbook.ts` | REUSE AS-IS | Pure parsing | NONE |
| **workflowGuidance** | `utils/workflowGuidance.tsx` | REUSE WITH CLIENT | Add "use client" | LOW |
| **base.css** | `assets/base.css` | REUSE AS-IS | Import in root layout | NONE |
| **main.css** | `assets/main.css` | REUSE AS-IS | Import in root layout | NONE |

### Classification Summary

| Category | Count |
|----------|-------|
| REUSE AS-IS | 18 |
| REUSE WITH CLIENT | 13 |
| ADAPT | 1 |
| REPLACE | 2 |
| ELECTRON-ONLY | 0 |

---

## 5. ROUTE MIGRATION MAP

| Existing Route | Next.js Route | Existing Page | Migration Notes |
|---------------|--------------|---------------|-----------------|
| `/login` | `/login` | Login.tsx | Standalone page (no Layout wrapper). Add `page.tsx`. |
| `/reset-password` | `/reset-password` | ResetPassword.tsx | Standalone page. Add `page.tsx`. Reads `?token=` search param. |
| `/` | `/` | Dashboard.tsx | Inside Layout. Add `page.tsx` in `(dashboard)` group or root. |
| `/projects` | `/projects` | Projects.tsx | Inside Layout. Add `page.tsx`. |
| `/units` | `/units` | Units.tsx | Inside Layout. Add `page.tsx`. |
| `/billing` | `/billing` | Billing.tsx | Inside Layout. Add `page.tsx`. |
| `/payments` | `/payments` | Payments.tsx | Inside Layout. Add `page.tsx`. |
| `/reports` | `/reports` | Reports.tsx | Inside Layout. Add `page.tsx`. |
| `/settings` | `/settings` | Settings.tsx | Inside Layout. Add `page.tsx`. |

### Route Grouping (Proposed)

```
app/
├── layout.tsx              # Root layout (ConfigProvider, contexts)
├── page.tsx                # Redirect to /dashboard or /login
├── login/
│   └── page.tsx            # Login (no sidebar)
├── reset-password/
│   └── page.tsx            # ResetPassword (no sidebar)
├── (authenticated)/        # Route group with Layout
│   ├── layout.tsx          # App shell (sidebar + header)
│   ├── dashboard/
│   │   └── page.tsx
│   ├── projects/
│   │   └── page.tsx
│   ├── units/
│   │   └── page.tsx
│   ├── billing/
│   │   └── page.tsx
│   ├── payments/
│   │   └── page.tsx
│   ├── reports/
│   │   └── page.tsx
│   └── settings/
│       └── page.tsx
```

---

## 6. STATE / CONTEXT MAP

### 6.1 AuthContext

| Property | Value |
|----------|-------|
| File | `src/renderer/src/context/AuthContext.tsx` |
| Lines | 114 |
| State | `user: AuthUser \| null`, `isLoading: boolean` |
| Persistence | localStorage: `barkat_access_token`, `barkat_refresh_token`, `barkat_user` |
| Initialization | Check localStorage for existing token → call `apiClient.auth.me()` to verify |
| Consumers | Layout.tsx, ProtectedRoute.tsx, Login.tsx, all pages (indirectly via hasPermission) |
| API deps | `apiClient.auth.login()`, `apiClient.auth.me()`, `apiClient.auth.logout()` |
| AuthUser shape | `{ id, email, name, roles: string[], permissions: string[], projectIds: number[] \| null }` |
| Methods | `login()`, `logout()`, `hasPermission()`, `hasRole()`, `refreshUser()` |
| super_admin | Gets all permissions automatically via `hasPermission()` |

### 6.2 WorkingFinancialYearContext

| Property | Value |
|----------|-------|
| File | `src/renderer/src/context/WorkingFinancialYearContext.tsx` |
| Lines | 70 |
| State | `workingFY: string` (format: "YYYY-YY", e.g. "2025-26") |
| Persistence | localStorage key: `barkat-working-financial-year` |
| Initialization | `getCurrentFinancialYear()` (Indian FY: April-March) |
| Consumers | Dashboard, Billing, Payments, Projects (FY selector) |
| API deps | None |
| Auto-migration | Legacy "upcoming FY" values auto-corrected to current FY |

### 6.3 WorkingProjectContext

| Property | Value |
|----------|-------|
| File | `src/renderer/src/context/WorkingProjectContext.tsx` |
| Lines | 57 |
| State | `workingProjectId: number \| null` |
| Persistence | localStorage key: `barkat-working-project` |
| Initialization | From localStorage, default null (all projects) |
| Consumers | Layout (society selector), all data pages (project filter) |
| API deps | None |
| Behavior | null = all projects, number = filter to that project |

### Context Provider Order (App.tsx)

```
ConfigProvider (Antd theme)
  └── AntdApp (message/notification)
    └── AntdAppBridge (bind message/notification APIs)
      └── AuthProvider
        └── WorkingFinancialYearProvider
          └── WorkingProjectProvider
            └── Router
              └── ErrorBoundary
                └── Suspense (loading fallback: centered Spin)
                  └── Routes
```

---

## 7. API CONTRACT

### 7.1 Architecture

```
Next.js Frontend
  → apiBridge.ts (cloud path only — remove IPC path)
    → apiClient.ts (HTTP + JWT + auto-refresh)
      → Express Backend (https://barkat-api.vercel.app)
        → Prisma ORM
          → PostgreSQL (Supabase)
```

### 7.2 Key Points

- **apiBridge** already has a complete cloud path (`cloud` object) that uses `apiClient`
- **apiClient** already handles JWT auth, token refresh on 401, key normalization (camelCase → snake_case)
- **No backend changes needed** — all 90 endpoints already exist
- **No API logic moves into Next.js** — frontend remains a pure consumer

### 7.3 Auth Endpoints Used

| Endpoint | Method | Used By |
|----------|--------|---------|
| `/api/auth/login` | POST | Login.tsx |
| `/api/auth/refresh` | POST | apiClient (auto) |
| `/api/auth/logout` | POST | AuthContext |
| `/api/auth/me` | GET | AuthContext |
| `/api/auth/change-password` | POST | Settings.tsx |
| `/api/auth/forgot-password` | POST | Login.tsx |
| `/api/auth/reset-password` | POST | ResetPassword.tsx |

### 7.4 Data Endpoints Used

| Module | Endpoints Used |
|--------|---------------|
| Projects | GET/POST/PATCH/DELETE `/api/projects/`, stats, setup summaries, sector configs, charges config |
| Units | GET/POST/PATCH/DELETE `/api/units/`, bulk-delete |
| Letters | GET/POST/PATCH/DELETE `/api/letters/`, batch, addons, detailed-calculation |
| Rates | GET/POST/PATCH/DELETE `/api/rates/`, slabs |
| Payments | GET/POST/PATCH/DELETE `/api/payments/`, bulk-delete |
| Reports | GET `/api/reports/financial`, financial-years |
| Settings | GET/PUT/DELETE `/api/settings/` |
| Addon Templates | GET/POST/PATCH/DELETE `/api/addon-templates/` |
| Backups | GET/POST `/api/backups/` |

---

## 8. ELECTRON SAFETY MAP

### Files That MUST NOT Be Modified

| Directory | Files | Reason |
|-----------|-------|--------|
| `src/main/` | ALL files (index.ts, ipcHandlers.ts, db/*, services/*, workers/*, utils/*, config/*, types/*) | Electron main process — desktop app |
| `src/preload/` | ALL files (index.ts, types.ts, index.d.ts) | Electron preload bridge |
| `src/main/db/database.ts` | Singleton SQLite wrapper | Electron database |
| `src/main/db/schema.ts` | SQLite schema | Electron database |
| `src/main/services/*.ts` | All 13 service files | Electron business logic |
| `src/main/workers/*.ts` | All 4 worker files | Electron background tasks |
| `electron.vite.config.ts` | Build config | Electron build |
| `electron-builder.yml` | Package config | Electron packaging |
| `tsconfig.node.json` | Node types | Electron types |
| `barkat.db` | SQLite database | User data |

### Shared Files (Used by Both Electron and Web)

| File | Used In | Safe to Modify? |
|------|---------|-----------------|
| `src/renderer/src/services/apiBridge.ts` | Electron + Web | YES — remove IPC path, keep cloud path |
| `src/renderer/src/services/apiClient.ts` | Electron + Web | YES — already web-compatible |
| `src/renderer/src/utils/financialYear.ts` | Both | YES — pure functions, no changes needed |
| `src/renderer/src/utils/importHelpers.ts` | Both | YES — pure functions |
| `src/renderer/src/utils/appMessage.ts` | Both | YES — no changes needed |
| `src/renderer/src/utils/appNotification.ts` | Both | YES — no changes needed |
| `src/renderer/src/context/*.tsx` | Both | YES — add "use client" |
| `src/renderer/src/hooks/*.ts` | Both | YES — no changes needed |
| `src/renderer/src/components/shared/*` | Both | YES — add "use client" where needed |
| `src/renderer/src/assets/*.css` | Both | YES — import in Next.js |

### Rule

> **Do NOT touch any file under `src/main/` or `src/preload/`.**
> **Shared renderer files may be copied to Next.js but the originals must remain untouched.**
> **Create the Next.js app in a NEW directory (e.g., `web/` or `nextjs/`) separate from the Electron app.**

---

## 9. BUSINESS LOGIC SAFETY MAP

### Calculations That Must Remain Identical

| Calculation | Formula | Location |
|-------------|---------|----------|
| Base amount | `area_sqft × rate_per_sqft` | Backend letterService + Electron MaintenanceLetterService |
| GST | `base_amount × (gst_percent / 100)` | Same |
| Arrears | Sum of unpaid prior-FY letters + penalty on each | Same |
| Discount | From MaintenanceSlab if before due date | Same |
| Penalty | `arrears × penalty_percent / 100` | Same |
| Add-ons sum | Sum of letter's AddOn records | Same |
| Final amount | `base + GST + arrears + addOns - discount` | Same |
| Receipt number | Auto-generated sequential | Same |
| Financial year | Indian FY: April-March | `utils/financialYear.ts` |
| Number to words | Indian numbering: Lakhs/Crores | Electron `numberToWords.ts` |

### What the Frontend Does NOT Calculate

The Next.js frontend **displays** data but does **not** perform financial calculations. All calculations happen in:
- **Backend** (cloud mode): `letterService.ts`, `paymentService.ts`
- **Electron main process** (offline mode): `MaintenanceLetterService.ts`, `LetterBalanceService.ts`

### Frontend Display-Only Logic

- Currency formatting: `Rs. ${value.toLocaleString()}`
- Date formatting: `DD MMM YYYY`, `DD-MM-YYYY`
- Status tag computation: is_paid → "Paid", is_overdue → "Overdue", etc.
- Balance due display: `final_amount - total_paid`

---

## 10. NEXT.JS MIGRATION PLAN

### Recommended Architecture

```
OPTION A (RECOMMENDED):
Next.js Frontend (Vercel)
  → App Router
  → apiClient.ts (HTTP + JWT)
  → Existing Express Backend (Vercel)
    → Prisma + PostgreSQL (Supabase)

Electron Desktop (preserved as-is in same repo)
  → React + Vite + electron-vite
  → apiBridge → IPC → SQLite
```

### Migration Order

| Step | Task | Dependencies |
|------|------|-------------|
| 1 | Git checkpoint: `nextjs-migration-start` | None |
| 2 | Create Next.js app shell (`npx create-next-app`) | None |
| 3 | Install Ant Design 6 + dependencies | Step 2 |
| 4 | Port CSS files (base.css, main.css) | Step 2 |
| 5 | Port Ant Design theme config | Step 3 |
| 6 | Port TypeScript types (remove Electron-specific) | Step 2 |
| 7 | Port apiClient.ts + apiBridge.ts (cloud-only) | Step 2 |
| 8 | Create root layout (ConfigProvider + contexts) | Steps 3-7 |
| 9 | Implement middleware.ts (auth guard) | Step 7 |
| 10 | Port Login page | Steps 7-9 |
| 11 | Port ResetPassword page | Steps 7-9 |
| 12 | Port App shell layout (sidebar + header) | Steps 3-8 |
| 13 | Port Dashboard page | Steps 8-12 |
| 14 | Port Projects page | Steps 8-12 |
| 15 | Port Units page | Steps 8-12 |
| 16 | Port Billing page | Steps 8-12 |
| 17 | Port Payments page | Steps 8-12 |
| 18 | Port Reports page | Steps 8-12 |
| 19 | Port Settings page | Steps 8-12 |
| 20 | Verify all routes load | All |
| 21 | Verify auth flow end-to-end | All |
| 22 | Verify RBAC permissions | All |
| 23 | Verify project isolation | All |
| 24 | Visual regression testing | All |
| 25 | Performance testing | All |

### Post-Migration Verification Checklist

After every page migration:
- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm run build` succeeds
- [ ] API calls work (verify in Network tab)
- [ ] Permissions enforced (test with restricted role)
- [ ] Responsive UI matches (desktop, tablet, mobile)
- [ ] Visual comparison against existing app

---

## 11. MIGRATION RISKS

| Risk | Severity | Mitigation |
|------|----------|------------|
| Billing.tsx complexity (3125 lines) | HIGH | May need to split during migration, but keep same visual output |
| Payments.tsx complexity (2341 lines) | HIGH | Same as above |
| Worker tasks (PDF batch, letter batch) | HIGH | Stub as "not available in web mode" initially |
| Electron shell/dialog APIs | HIGH | No-op stubs in cloud mode (already implemented) |
| process.env.NODE_ENV usage | MEDIUM | Replace with import.meta.env.DEV (9 occurrences) |
| Buffer polyfill (main.tsx) | LOW | May not be needed in pure web build |
| HashRouter → BrowserRouter | LOW | Standard migration, test all routes |
| CSS specificity conflicts | MEDIUM | Ant Design overrides in base.css are aggressive |
| antd v6 compatibility | LOW | Already using antd 6, same version |

---

## 12. GIT CHECKPOINT STATUS

| Checkpoint | Hash | Date | Status |
|-----------|------|------|--------|
| `pre-phase2` | existing tag | — | PRESERVED |
| `nextjs-migration-start` | — | — | **NOT YET CREATED** |

### Action Required

Before starting migration, create:

```bash
git tag nextjs-migration-start
git push origin nextjs-migration-start
```

---

## APPENDIX A: COMPLETE ANTD COMPONENT USAGE

| Component | Used In | Count |
|-----------|---------|-------|
| Table | Dashboard, Projects, Units, Billing, Payments, Reports | 6 |
| Button | All pages | 10 |
| Card | Dashboard, Projects, Units, Billing, Payments, Reports, Settings, Login | 8 |
| Modal | Projects, Units, Billing, Payments, Settings | 5 |
| Form | Projects, Units, Billing, Payments, Settings, Login, ResetPassword | 7 |
| Input | Projects, Units, Billing, Payments, Settings, Login, ResetPassword | 7 |
| InputNumber | Projects, Units, Billing, Payments | 4 |
| Select | Layout, Dashboard, Projects, Units, Billing, Payments, Reports | 7 |
| DatePicker | Billing, Payments | 2 |
| Tag | Layout, Dashboard, Projects, Units, Billing, Payments, Reports, Settings | 8 |
| Typography | All pages | 10 |
| Space | Layout, Login, ResetPassword, various | 5 |
| Row/Col | Dashboard, Reports, various | 4 |
| Alert | Billing, Payments, Projects, Settings | 4 |
| Spin | App (Suspense), Billing, Payments | 3 |
| Skeleton | Dashboard | 1 |
| Tooltip | Dashboard, Reports, EntityTable | 3 |
| Menu | Layout | 1 |
| Drawer | Layout (mobile) | 1 |
| Sider | Layout | 1 |
| Divider | Billing, Payments | 2 |
| Collapse | Billing (arrears) | 1 |
| Progress | Billing, Payments | 2 |
| List | Settings (backups) | 1 |
| Steps | ImportWizard | 1 |
| Upload | ImportWizard, Projects | 2 |
| Statistic | Dashboard, Reports | 2 |
| Breadcrumb | BreadcrumbNavigation | 1 |
| ConfigProvider | App.tsx | 1 |
| App (AntdApp) | App.tsx | 1 |

---

## APPENDIX B: HOOK DEPENDENCY MAP

| Hook | Used By | Dependencies |
|------|---------|-------------|
| `useAsyncOperation` | Dashboard, Projects, Units, Billing, Payments, Reports, Settings | `appMessage` |
| `useAutoSave` | (available but not currently used in pages) | `appMessage` |
| `useOperationHistory` | (available but not currently used in pages) | `appMessage` |
| `useProgress` | Billing, Payments | `appMessage` |
| `useUndoRedo` | (available but not currently used in pages) | `appMessage` |
| `useAuth` | Layout, ProtectedRoute, Login, Settings | AuthContext |
| `useWorkingFinancialYear` | Dashboard, Projects, Billing, Payments | WorkingFinancialYearContext |
| `useWorkingProject` | Layout, Dashboard, Projects, Units, Billing, Payments, Reports | WorkingProjectContext |

---

## APPENDIX C: LOCALSTORAGE KEYS

| Key | Purpose | Set By |
|-----|---------|--------|
| `barkat_access_token` | JWT access token | apiClient |
| `barkat_refresh_token` | JWT refresh token | apiClient |
| `barkat_user` | Cached user profile | AuthContext |
| `barkat-working-financial-year` | Active FY selection | WorkingFinancialYearContext |
| `barkat-working-project` | Active project selection | WorkingProjectContext |
| `barkat_api_url` | Backend API URL (for cloud mode) | Manual or env |

---

*This document is the single source of truth for UI preservation during Next.js migration.*
*Do not modify any source code until this contract is approved.*
