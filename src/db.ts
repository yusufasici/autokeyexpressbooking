import type { BackupData, Booking, Customer } from './types'

const DB_NAME = 'autokey-express'
const DB_VERSION = 2
const CUSTOMER_STORE = 'customers'
const BOOKING_STORE = 'bookings'
const SETTINGS_STORE = 'settings'

let databasePromise: Promise<IDBDatabase> | undefined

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
      if (!db.objectStoreNames.contains(SETTINGS_STORE)) db.createObjectStore(SETTINGS_STORE)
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

export async function getRecords(): Promise<{ customers: Customer[]; bookings: Booking[] }> {
  const [customers, bookings] = await Promise.all([
    getAll<Customer>(CUSTOMER_STORE),
    getAll<Booking>(BOOKING_STORE)
  ])
  return { customers, bookings }
}

export async function saveBooking(booking: Booking, customer: Customer): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([CUSTOMER_STORE, BOOKING_STORE], 'readwrite')
    transaction.objectStore(CUSTOMER_STORE).put(customer)
    transaction.objectStore(BOOKING_STORE).put(booking)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to save this booking.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The booking save was cancelled.'))
  })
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
}

export async function deleteBooking(id: string): Promise<void> {
  const db = await openDatabase()
  await requestResult(db.transaction(BOOKING_STORE, 'readwrite').objectStore(BOOKING_STORE).delete(id))
}

export async function replaceAllData(data: BackupData): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([CUSTOMER_STORE, BOOKING_STORE], 'readwrite')
    const customers = transaction.objectStore(CUSTOMER_STORE)
    const bookings = transaction.objectStore(BOOKING_STORE)
    customers.clear()
    bookings.clear()
    data.customers.forEach(customer => customers.put(customer))
    data.bookings.forEach(booking => bookings.put(booking))
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error ?? new Error('Unable to restore the backup.'))
    transaction.onabort = () => reject(transaction.error ?? new Error('The restore was cancelled.'))
  })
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
