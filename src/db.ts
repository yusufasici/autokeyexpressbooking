import type { BackupData, BackupHistoryEntry, Booking, BudgetRecord, Customer, ToolPickupRecord } from './types'

const DB_NAME = 'autokey-express'
const DB_VERSION = 6
const CUSTOMER_STORE = 'customers'
const BOOKING_STORE = 'bookings'
const TOOL_PICKUP_STORE = 'toolPickups'
const SETTINGS_STORE = 'settings'
const BUDGET_RECORD_STORE = 'budgetRecords'
const BACKUP_HISTORY_STORE = 'backupHistory'

let databasePromise: Promise<IDBDatabase> | undefined
let backupSnapshotQueue: Promise<void> = Promise.resolve()

function toolPickupForBooking(booking: Booking): ToolPickupRecord | null {
  if (!booking.itemToolNeeded || !booking.itemToolVendor ||
    booking.status === 'Completed' || booking.status === 'Cancelled') return null
  return {
    id: booking.id,
    bookingId: booking.id,
    vendor: booking.itemToolVendor,
    customerName: booking.customerName,
    year: booking.year,
    make: booking.make,
    model: booking.model,
    appointmentDate: booking.date,
    appointmentTime: booking.time,
    createdAt: booking.createdAt
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise
  databasePromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available in this browser.'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      const customers = db.objectStoreNames.contains(CUSTOMER_STORE)
        ? request.transaction!.objectStore(CUSTOMER_STORE)
        : db.createObjectStore(CUSTOMER_STORE, { keyPath: 'id' })
      if (customers.indexNames.contains('phone')) customers.deleteIndex('phone')
      customers.createIndex('phone', 'phone', { unique: false })
      if (!db.objectStoreNames.contains(BOOKING_STORE)) {
        const bookings = db.createObjectStore(BOOKING_STORE, { keyPath: 'id' })
        bookings.createIndex('customerId', 'customerId', { unique: false })
        bookings.createIndex('date', 'date', { unique: false })
        bookings.createIndex('status', 'status', { unique: false })
      }
      if (!db.objectStoreNames.contains(TOOL_PICKUP_STORE)) {
        const toolPickups = db.createObjectStore(TOOL_PICKUP_STORE, { keyPath: 'id' })
        const cursorRequest = request.transaction!.objectStore(BOOKING_STORE).openCursor()
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result
          if (!cursor) return
          const pickup = toolPickupForBooking(cursor.value as Booking)
          if (pickup) toolPickups.put(pickup)
          cursor.continue()
        }
      }
      if (!db.objectStoreNames.contains(SETTINGS_STORE)) db.createObjectStore(SETTINGS_STORE)
      if (!db.objectStoreNames.contains(BUDGET_RECORD_STORE)) {
        db.createObjectStore(BUDGET_RECORD_STORE, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(BACKUP_HISTORY_STORE)) {
        db.createObjectStore(BACKUP_HISTORY_STORE, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
    request.onerror = () => {
      databasePromise = undefined
      reject(request.error ?? new Error('Unable to open the local database.'))
    }
    request.onblocked = () => {
      databasePromise = undefined
      reject(new Error('Close other AutoKey Express tabs to update the local database.'))
    }
  })
  return databasePromise
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('A database request failed.'))
  })
}

export async function getAll<T>(storeName: string): Promise<T[]> {
  const db = await openDatabase()
  const transaction = db.transaction(storeName, 'readonly')
  return requestResult(transaction.objectStore(storeName).getAll())
}

export async function getRecords(): Promise<{ customers: Customer[]; bookings: Booking[]; toolPickups: ToolPickupRecord[] }> {
  const [customers, bookings, toolPickups] = await Promise.all([
    getAll<Customer>(CUSTOMER_STORE),
    getAll<Booking>(BOOKING_STORE),
    getAll<ToolPickupRecord>(TOOL_PICKUP_STORE)
  ])
  return { customers, bookings, toolPickups }
}

export async function getBudgetRecords(): Promise<BudgetRecord[]> {
  const db = await openDatabase()
  return requestResult<BudgetRecord[]>(db.transaction(BUDGET_RECORD_STORE, 'readonly').objectStore(BUDGET_RECORD_STORE).getAll())
}

async function getAllBackupHistory(): Promise<BackupHistoryEntry[]> {
  const db = await openDatabase()
  return requestResult<BackupHistoryEntry[]>(
    db.transaction(BACKUP_HISTORY_STORE, 'readonly').objectStore(BACKUP_HISTORY_STORE).getAll()
  )
}

export async function getBackupHistory(): Promise<BackupHistoryEntry[]> {
  const entries = await getAllBackupHistory()
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5)
}

async function captureBackupSnapshotNow(): Promise<void> {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const [data, budgetRecords, history] = await Promise.all([
    getRecords(),
    getBudgetRecords(),
    getAllBackupHistory()
  ])
  const existingToday = history.find(item => {
    const date = new Date(item.createdAt)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` === today
  })
  if (existingToday) return
  const entry: BackupHistoryEntry = {
    id: newId(),
    createdAt: new Date().toISOString(),
    data: {
      version: 2,
      exportedAt: new Date().toISOString(),
      customers: data.customers,
      bookings: data.bookings,
      budgetRecords
    }
  }
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(BACKUP_HISTORY_STORE, 'readwrite')
    const store = transaction.objectStore(BACKUP_HISTORY_STORE)
    store.put(entry)
    history.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(4).forEach(item => store.delete(item.id))
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save the automatic backup.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The automatic backup was cancelled.'))
  })
}

function captureBackupSnapshot(): Promise<void> {
  const operation = backupSnapshotQueue.then(captureBackupSnapshotNow)
  backupSnapshotQueue = operation.catch(() => undefined)
  return operation
}

export async function saveBudgetRecord(record: Omit<BudgetRecord, 'id'>): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction(BUDGET_RECORD_STORE, 'readwrite')
  transaction.objectStore(BUDGET_RECORD_STORE).put({ ...record, id: newId() })
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save this budget record.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The budget record save was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function updateBudgetRecord(record: BudgetRecord): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction(BUDGET_RECORD_STORE, 'readwrite')
  transaction.objectStore(BUDGET_RECORD_STORE).put(record)
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to update this budget record.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The budget record update was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function deleteBudgetRecord(id: string): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction(BUDGET_RECORD_STORE, 'readwrite')
  transaction.objectStore(BUDGET_RECORD_STORE).delete(id)
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete this transaction.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The transaction deletion was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function saveBookingIncome(bookingId: string, record: Omit<BudgetRecord, 'id' | 'bookingId'>): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(BUDGET_RECORD_STORE, 'readwrite')
    const store = transaction.objectStore(BUDGET_RECORD_STORE)
    const request = store.getAll()
    request.onsuccess = () => {
      const existing = (request.result as BudgetRecord[]).find(item => item.bookingId === bookingId)
      if (existing) store.delete(existing.id)
      store.put({ ...record, id: existing?.id ?? newId(), bookingId })
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save this booking income.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The booking income save was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function deleteBookingIncome(bookingId: string): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(BUDGET_RECORD_STORE, 'readwrite')
    const store = transaction.objectStore(BUDGET_RECORD_STORE)
    const request = store.getAll()
    request.onsuccess = () => {
      const existing = (request.result as BudgetRecord[]).find(item => item.bookingId === bookingId)
      if (existing) store.delete(existing.id)
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete this booking income.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The booking income deletion was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function replaceBudgetRecords(records: BudgetRecord[]): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(BUDGET_RECORD_STORE, 'readwrite')
    const store = transaction.objectStore(BUDGET_RECORD_STORE)
    store.clear()
    records.forEach(record => store.put(record))
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to replace budget records.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The budget record replacement was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function saveBooking(booking: Booking, customer: Customer): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([CUSTOMER_STORE, BOOKING_STORE, TOOL_PICKUP_STORE], 'readwrite')
    transaction.objectStore(CUSTOMER_STORE).put(customer)
    transaction.objectStore(BOOKING_STORE).put(booking)
    const pickup = toolPickupForBooking(booking)
    if (pickup) transaction.objectStore(TOOL_PICKUP_STORE).put(pickup)
    else transaction.objectStore(TOOL_PICKUP_STORE).delete(booking.id)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save this booking.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The booking save was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function saveCustomer(customer: Customer): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction(CUSTOMER_STORE, 'readwrite')
  await new Promise<void>((resolve, reject) => {
    transaction.objectStore(CUSTOMER_STORE).put(customer)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save this customer.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The customer save was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function deleteBooking(id: string): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction([BOOKING_STORE, TOOL_PICKUP_STORE], 'readwrite')
  transaction.objectStore(BOOKING_STORE).delete(id)
  transaction.objectStore(TOOL_PICKUP_STORE).delete(id)
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to delete this booking.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The booking deletion was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function replaceAllData(data: BackupData): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([CUSTOMER_STORE, BOOKING_STORE, TOOL_PICKUP_STORE, BUDGET_RECORD_STORE], 'readwrite')
    const customers = transaction.objectStore(CUSTOMER_STORE)
    const bookings = transaction.objectStore(BOOKING_STORE)
    const toolPickups = transaction.objectStore(TOOL_PICKUP_STORE)
    const budgetRecords = transaction.objectStore(BUDGET_RECORD_STORE)
    customers.clear()
    bookings.clear()
    toolPickups.clear()
    if (data.budgetRecords) {
      budgetRecords.clear()
      data.budgetRecords.forEach(record => budgetRecords.put(record))
    }
    data.customers.forEach(customer => customers.put(customer))
    data.bookings.forEach(booking => {
      bookings.put(booking)
      const pickup = toolPickupForBooking(booking)
      if (pickup) toolPickups.put(pickup)
    })
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to restore the backup.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The restore was cancelled.'))
  })
  await captureBackupSnapshot()
}

export async function getLastBackupDate(): Promise<string> {
  const db = await openDatabase()
  return (await requestResult(db.transaction(SETTINGS_STORE, 'readonly').objectStore(SETTINGS_STORE).get('lastBackup'))) ?? ''
}

export async function setLastBackupDate(date: string): Promise<void> {
  const db = await openDatabase()
  const transaction = db.transaction(SETTINGS_STORE, 'readwrite')
  await new Promise<void>((resolve, reject) => {
    transaction.objectStore(SETTINGS_STORE).put(date, 'lastBackup')
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save the backup date.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The backup date was not saved.'))
  })
}

export function newId(): string {
  const cryptoApi = globalThis.crypto
  if (!cryptoApi?.getRandomValues) throw new Error('Secure ID generation is unavailable in this browser.')
  if (typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID()
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '')
}
