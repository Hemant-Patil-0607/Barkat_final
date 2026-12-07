/* Generate real XLSX files for the import runtime batch (run from web/, uses backend's exceljs). */
const path = require('path')
const exceljs = require(path.join('..', '..', 'backend', 'node_modules', 'exceljs'))

const ART = __dirname

async function main() {
  // ---- units import file: 3 valid units -------------------------------------
  const wb = new exceljs.Workbook()
  const ws = wb.addWorksheet('Units')
  ws.addRow(['Unit Number', 'Owner Name', 'Area', 'Unit Type', 'Sector', 'Status', 'Contact Number', 'Email'])
  const rows = [
    ['RT-103', 'Ledger Owner C', 1200, 'Bungalow', 'A', 'Sold', '9800011101', 'c@runtime.test'],
    ['RT-104', 'Ledger Owner D', 1300, 'Bungalow', 'A', 'Sold', '9800011102', 'd@runtime.test'],
    ['RT-105', 'Ledger Owner E', 1400, 'Bungalow', 'A', 'Sold', '9800011103', 'e@runtime.test']
  ]
  rows.forEach((r) => ws.addRow(r))
  await wb.xlsx.writeFile(path.join(ART, 'rt-units.xlsx'))

  // ---- units import file with invalid rows (error rows block commit) --------
  const wb2 = new exceljs.Workbook()
  const ws2 = wb2.addWorksheet('Units')
  ws2.addRow(['Unit Number', 'Owner Name', 'Area', 'Unit Type', 'Sector', 'Status'])
  ws2.addRow(['RT-106', 'Valid Owner', 1000, 'Bungalow', 'A', 'Sold']) // valid
  ws2.addRow(['RT-107', '', 1000, 'Bungalow', 'A', 'Sold']) // missing owner -> error
  ws2.addRow(['RT-108', 'No Area Man', '', 'Bungalow', 'A', 'Sold']) // missing area -> error
  await wb2.xlsx.writeFile(path.join(ART, 'rt-units-bad.xlsx'))

  // ---- ledger import file: FY 2026-27 letters for RT-103..105 ---------------
  const wb3 = new exceljs.Workbook()
  const ws3 = wb3.addWorksheet('Ledger')
  ws3.addRow(['Unit Number', 'Owner Name', 'Area', 'Unit Type', 'Sector', 'Status', 'Financial Year', 'Maintenance Amount', 'Arrears', 'Discount Amount', 'Final Amount', 'Due Date'])
  const ledger = [
    ['RT-103', 'Ledger Owner C', 1200, 'Bungalow', 'A', 'Sold', '2026-27', 3000, 0, 0, 3000, '2026-04-30'],
    ['RT-104', 'Ledger Owner D', 1300, 'Bungalow', 'A', 'Sold', '2026-27', 3250, 0, 100, 3150, '2026-04-30'],
    ['RT-105', 'Ledger Owner E', 1400, 'Bungalow', 'A', 'Sold', '2026-27', 3500, 250, 0, 3750, '2026-04-30']
  ]
  ledger.forEach((r) => ws3.addRow(r))
  await wb3.xlsx.writeFile(path.join(ART, 'rt-ledger.xlsx'))

  console.log('generated: rt-units.xlsx, rt-units-bad.xlsx, rt-ledger.xlsx in', ART)
}

main().catch((e) => { console.error(e); process.exit(1) })
