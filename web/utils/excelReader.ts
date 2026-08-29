export interface WorkbookSheetRows {
  [sheetName: string]: Array<Array<unknown>>
}

export async function readExcelWorkbook(_file: File): Promise<WorkbookSheetRows> {
  throw new Error('Excel workbook reading is not available in web mode. Use cloud import instead.')
}
