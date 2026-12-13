import type { BudgetRecord } from './types'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim()
}

function recordType(value: unknown): BudgetRecord['recordType'] {
  const type = text(value)
  if (type === 'income' || type === 'expense' || type === 'refund') return type
  throw new Error(`Unsupported budget record type: ${type || '(blank)'}`)
}

export async function parseBudgetWorkbook(file: File): Promise<BudgetRecord[]> {
  if (!file.name.toLowerCase().endsWith('.xlsx')) throw new Error('Select a .xlsx Budget workbook.')
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const sheet = workbook.Sheets.Records
  if (!sheet) throw new Error('The workbook does not contain a Records sheet.')

  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
  if (!rows.length) throw new Error('The Records sheet is empty.')

  const ids = new Set<string>()
  return rows.map((row, index) => {
    const id = text(row.source_uid)
    const date = text(row.Date)
    const amount = Number(row.system_amount)
    if (!id) throw new Error(`Record ${index + 1} has no source UID.`)
    if (ids.has(id)) throw new Error(`Record ${index + 1} has a duplicate source UID.`)
    ids.add(id)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Record ${index + 1} has an invalid date.`)
    if (!Number.isFinite(amount)) throw new Error(`Record ${index + 1} has an invalid amount.`)
    return {
      id,
      date,
      time: text(row.Time),
      recordType: recordType(row.record_type),
      category: text(row.category_name),
      subcategory: text(row.subcategory_name),
      account: text(row.account_name),
      amount,
      note: text(row.note)
    }
  })
}
