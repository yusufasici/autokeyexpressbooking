export const STATUSES = ['New', 'Completed', 'Cancelled', 'Rescheduled'] as const
export const SOURCES = ['Call / Text', 'WhatsApp', 'Facebook Marketplace', 'Facebook Business'] as const
export const SERVICES = ['All keys lost', 'Spare key / duplication', 'Key programming', 'Lockout', 'Other'] as const

export type BookingStatus = typeof STATUSES[number]
export type CustomerSource = typeof SOURCES[number]
export type ServiceType = typeof SERVICES[number]
export type TimeQualifier = 'Before' | 'After'
export type ItemToolVendor = 'KeyDirect' | 'Maple Leaf'

export interface AppointmentHistory {
  date: string
  time: string
  timeQualifier?: TimeQualifier
  changedAt: string
}

export interface Booking {
  id: string
  customerId: string
  customerName: string
  phone: string
  year: string
  make: string
  model: string
  service: ServiceType
  source: CustomerSource
  itemToolNeeded?: boolean
  itemToolVendor?: ItemToolVendor
  priceOne: number | null
  priceTwo: number | null
  priceSelection?: 'one' | 'two' | 'custom'
  agreedPrice: number | null
  address: string
  date: string
  time: string
  timeQualifier?: TimeQualifier
  notes: string
  status: BookingStatus
  history: AppointmentHistory[]
  createdAt: string
  updatedAt: string
}

export interface ToolPickupRecord {
  id: string
  bookingId: string
  vendor: ItemToolVendor
  customerName: string
  year: string
  make: string
  model: string
  appointmentDate: string
  appointmentTime: string
  createdAt: string
}

export interface Customer {
  id: string
  name: string
  phone: string
  createdAt: string
  updatedAt: string
}

export interface BudgetRecord {
  id: string
  bookingId?: string
  date: string
  time?: string
  recordType: 'income' | 'expense' | 'refund'
  category: string
  subcategory: string
  account: string
  amount: number
  note: string
  paymentType?: string
}

export interface BackupData {
  version: 1 | 2
  exportedAt: string
  customers: Customer[]
  bookings: Booking[]
  budgetRecords?: BudgetRecord[]
}

export interface BackupHistoryEntry {
  id: string
  createdAt: string
  data: BackupData
}

export type Page = 'Dashboard' | 'Calendar' | 'Bookings' | 'Customers' | 'Reports' | 'Financials' | 'Transactions' | 'More'
