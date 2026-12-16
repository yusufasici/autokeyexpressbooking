import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode, type Ref, type TouchEvent } from 'react'
import {
  ArrowDownToLine, ArrowRight, BadgeDollarSign, Banknote, BarChart3, CalendarDays, Check,
  ChevronDown, ChevronLeft, ChevronRight, CircleSlash, Clock3, Download, FileText, Filter,
  HandCoins, KeyRound, LayoutDashboard, Megaphone, MessageCircle, Navigation, Package,
  Phone, Plus, Search, Settings, ShieldCheck, Trash2, Truck, Utensils, WalletCards, X, Upload
} from 'lucide-react'
import { parseBudgetWorkbook } from './budgetImport'
import { deleteBookingIncome, deleteBudgetRecord, getBackupHistory, getBudgetRecords, getLastBackupDate, getRecords, newId, normalizePhone, replaceAllData, replaceBudgetRecords, saveBooking, saveBookingIncome, saveBudgetRecord, saveCustomer, setLastBackupDate, updateBudgetRecord } from './db'
import type { BackupData, BackupHistoryEntry, Booking, BookingStatus, BudgetRecord, Customer, CustomerSource, ItemToolVendor, Page, ServiceType, TimeQualifier, ToolPickupRecord } from './types'
import { SERVICES, SOURCES, STATUSES } from './types'
import { VEHICLE_MAKES, VEHICLE_MODELS } from './vehicleCatalog'

const navigation: { name: Page; icon: typeof LayoutDashboard }[] = [
  { name: 'Bookings', icon: CalendarDays },
  { name: 'Financials', icon: BarChart3 },
  { name: 'Transactions', icon: FileText },
  { name: 'More', icon: Settings }
]
const statusActionIcons: Record<BookingStatus, typeof Plus> = {
  New: Plus,
  Completed: Check,
  Cancelled: X,
  Rescheduled: CalendarDays
}
const reviewRequestMessage = 'Thanks for choosing AutoKey Express for your locksmith needs! If you’re happy with our service, we’d really appreciate a quick Google review: https://g.page/r/CXycv55inB51EBM/review'
const DEFAULT_BOOKING_STATUSES = new Set<BookingStatus>(['New', 'Rescheduled'])

const emptyForm = {
  customerId: '', customerName: '', phone: '', customerSearch: '', year: '', make: '', makeOther: '', model: '', modelOther: '',
  service: SERVICES[0] as ServiceType, source: SOURCES[0] as CustomerSource,
  itemToolNeeded: false, itemToolVendor: '' as '' | ItemToolVendor,
  customPrice: '',
  address: '', date: '', time: '', timeQualifier: '' as '' | TimeQualifier, notes: '', status: 'New' as BookingStatus
}
type BookingForm = typeof emptyForm
const PRICE_PRESETS = [
  { label: '$150 - $225', startingPrice: '150' },
  { label: '$200 - $300', startingPrice: '200' },
  { label: '$120 - $180', startingPrice: '120' },
  { label: '$175 - $250', startingPrice: '175' }
] as const
const SINGLE_PRICE_OPTIONS = ['100', '120', '150', '175', '200', '225', '250', '300'] as const
const ADDRESS_PRESETS = [
  { label: 'Dukkan', address: '1270 Finch Ave W. Unit 5' },
  { label: 'Ev', address: '28 Eugenia Court' },
  { label: 'Eski Dukkan', address: '12 Milford Ave' }
] as const

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
function formatDate(value: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }): string {
  if (!value) return '—'
  return new Date(`${value}T12:00:00`).toLocaleDateString('en-CA', options)
}
type AddressSuggestion = { id: string; label: string }
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function photonAddressSuggestions(payload: unknown): AddressSuggestion[] {
  const features = asRecord(payload)?.features
  if (!Array.isArray(features)) return []
  const seen = new Set<string>()
  return features.flatMap((feature, index) => {
    const properties = asRecord(asRecord(feature)?.properties)
    if (!properties) return []
    const text = (key: string) => typeof properties[key] === 'string' ? properties[key] as string : ''
    const isOntario = text('state').trim().toLowerCase() === 'ontario'
    const isCanada = text('country').trim().toLowerCase() === 'canada'
    if (!isOntario || !isCanada) return []
    const street = [text('housenumber'), text('street')].filter(Boolean).join(' ') || text('name')
    const city = text('city') || text('town') || text('village') || text('municipality') || text('district')
    const label = [...new Set([text('name'), street, text('postcode'), city, text('state'), text('country')].filter(Boolean))].join(', ')
    return label ? [{ id: `${index}-${label}`, label }] : []
  }).filter(suggestion => {
    const key = suggestion.label.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
function money(value: number | null | undefined): string {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 2 }).format(value ?? 0)
}
function googleMapsDirectionsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address.trim())}`
}
function shortTime(value: string): string {
  if (!value) return ''
  const [hours, minutes] = value.split(':').map(Number)
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' })
}
function timeOptionLabel(value: string): string {
  const [hours, minutes] = value.split(':').map(Number)
  const suffix = hours >= 12 ? 'pm' : 'am'
  const hour = hours % 12 || 12
  return `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}${suffix}`
}
function appointmentTime(value: string, qualifier?: TimeQualifier): string {
  return `${qualifier ? `${qualifier} ` : ''}${shortTime(value)}`
}
function customerDisplayName(name: string): string {
  return name.trim() || 'Name not provided'
}
function customerPhoneLabel(phone: string): string {
  return phone.trim() || 'No phone number'
}
function customerProfileLabel(customer: Pick<Customer, 'name' | 'phone'>): string {
  return `${customerDisplayName(customer.name)}${customer.phone.trim() ? ` · ${customer.phone}` : ''}`
}
function customerInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?'
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isBudgetRecord(value: unknown): value is BudgetRecord {
  return isObject(value) &&
    typeof value.id === 'string' && typeof value.date === 'string' &&
    (value.bookingId === undefined || typeof value.bookingId === 'string') &&
    (value.time === undefined || typeof value.time === 'string') &&
    (value.recordType === 'income' || value.recordType === 'expense' || value.recordType === 'refund') &&
    typeof value.category === 'string' && typeof value.subcategory === 'string' &&
    typeof value.account === 'string' && typeof value.amount === 'number' &&
    Number.isFinite(value.amount) && value.amount >= 0 && typeof value.note === 'string' &&
    (value.paymentType === undefined || typeof value.paymentType === 'string')
}

function isBackupData(value: unknown): value is BackupData {
  if (!isObject(value) || (value.version !== 1 && value.version !== 2) || typeof value.exportedAt !== 'string' ||
    !Array.isArray(value.customers) || !Array.isArray(value.bookings)) return false
  if (value.version === 2) {
    if (!Array.isArray(value.budgetRecords) || !value.budgetRecords.every(isBudgetRecord)) return false
    const budgetIds = new Set<string>()
    if (!value.budgetRecords.every(record => {
      if (budgetIds.has(record.id)) return false
      budgetIds.add(record.id)
      return true
    })) return false
  }
  const customers = value.customers
  const bookings = value.bookings
  const customerIds = new Set<string>()
  if (!customers.every(item => isObject(item) && typeof item.id === 'string' &&
    typeof item.name === 'string' && typeof item.phone === 'string' &&
    typeof item.createdAt === 'string' && typeof item.updatedAt === 'string' &&
    !customerIds.has(item.id) && Boolean(customerIds.add(item.id)))) return false
  const bookingIds = new Set<string>()
  return bookings.every(item => isObject(item) && typeof item.id === 'string' &&
    !bookingIds.has(item.id) && Boolean(bookingIds.add(item.id)) &&
    typeof item.customerId === 'string' && customerIds.has(item.customerId) &&
    typeof item.customerName === 'string' && typeof item.phone === 'string' &&
    typeof item.year === 'string' && typeof item.make === 'string' && typeof item.model === 'string' &&
    SERVICES.includes(item.service as ServiceType) && SOURCES.includes(item.source as CustomerSource) &&
    STATUSES.includes(item.status as BookingStatus) &&
    (item.itemToolNeeded === undefined || typeof item.itemToolNeeded === 'boolean') &&
    (item.itemToolVendor === undefined || item.itemToolVendor === 'KeyDirect' || item.itemToolVendor === 'Maple Leaf') &&
    (item.itemToolNeeded !== true || item.itemToolVendor === 'KeyDirect' || item.itemToolVendor === 'Maple Leaf') &&
    (item.priceSelection === undefined || item.priceSelection === 'one' || item.priceSelection === 'two' || item.priceSelection === 'custom') &&
    (item.priceOne === null || (typeof item.priceOne === 'number' && Number.isFinite(item.priceOne) && item.priceOne >= 0)) &&
    (item.priceTwo === null || (typeof item.priceTwo === 'number' && Number.isFinite(item.priceTwo) && item.priceTwo >= 0)) &&
    (item.agreedPrice === null || (typeof item.agreedPrice === 'number' && Number.isFinite(item.agreedPrice) && item.agreedPrice >= 0)) &&
    typeof item.address === 'string' && typeof item.date === 'string' && typeof item.time === 'string' &&
    typeof item.notes === 'string' && Array.isArray(item.history) &&
    (item.timeQualifier === undefined || item.timeQualifier === 'Before' || item.timeQualifier === 'After') &&
    item.history.every(entry => isObject(entry) && typeof entry.date === 'string' &&
      typeof entry.time === 'string' && typeof entry.changedAt === 'string' &&
      (entry.timeQualifier === undefined || entry.timeQualifier === 'Before' || entry.timeQualifier === 'After')) &&
    typeof item.createdAt === 'string' && typeof item.updatedAt === 'string')
}
function statusClass(status: BookingStatus): string {
  return `status status-${status.toLowerCase()}`
}

export default function App() {
  const [page, setPage] = useState<Page>('Bookings')
  const [bookings, setBookings] = useState<Booking[]>([])
  const [toolPickups, setToolPickups] = useState<ToolPickupRecord[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [budgetRecords, setBudgetRecords] = useState<BudgetRecord[]>([])
  const [backupHistory, setBackupHistory] = useState<BackupHistoryEntry[]>([])
  const [completionBooking, setCompletionBooking] = useState<Booking | null>(null)
  const [reviewMessageHref, setReviewMessageHref] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [modal, setModal] = useState<'booking' | 'customer' | ''>('')
  const [editing, setEditing] = useState<Booking | null>(null)
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const [form, setForm] = useState<BookingForm>(emptyForm)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('default')
  const [sourceFilter, setSourceFilter] = useState('')
  const [serviceFilter, setServiceFilter] = useState('')
  const [dateFilter, setDateFilter] = useState('')
  const [calendarMode, setCalendarMode] = useState<'Month' | 'Week' | 'Day'>('Month')
  const [calendarDate, setCalendarDate] = useState(new Date())
  const [lastBackup, setLastBackup] = useState('')

  const reload = async () => {
    try {
      const [data, budgetData, history] = await Promise.all([getRecords(), getBudgetRecords(), getBackupHistory()])
      setCustomers(data.customers.sort((a, b) => a.name.localeCompare(b.name)))
      setBookings(data.bookings.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)))
      setToolPickups(data.toolPickups.sort((a, b) => `${a.appointmentDate} ${a.appointmentTime}`.localeCompare(`${b.appointmentDate} ${b.appointmentTime}`)))
      setBudgetRecords(budgetData)
      setBackupHistory(history)
      if (history[0]) setLastBackup(history[0].createdAt)
      setError('')
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void reload() }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3000)
    return () => window.clearTimeout(timer)
  }, [toast])

  async function uploadBudgetData(file?: File) {
    if (!file) return
    try {
      const records = await parseBudgetWorkbook(file)
      await replaceBudgetRecords(records)
      setBudgetRecords(await getBudgetRecords())
      setToast(`${records.length} budget records uploaded`)
      setError('')
    } catch (reason) {
      setError(errorText(reason))
    }
  }

  const today = dateKey(new Date())
  const activeBookings = bookings.filter(item => item.status !== 'Cancelled')
  const todays = activeBookings.filter(item => item.date === today)
  const upcoming = activeBookings.filter(item => item.date >= today && item.status !== 'Completed').slice(0, 5)
  const completed = bookings.filter(item => item.status === 'Completed')
  const revenue = (items: Booking[]) => items.reduce((sum, item) => sum + (item.agreedPrice ?? 0), 0)
  const filteredBookings = useMemo(() => {
    const query = search.trim().toLowerCase()
    return bookings.filter(item => {
      const matchesSearch = !query || [item.customerName, item.phone, item.make, item.model, item.year].join(' ').toLowerCase().includes(query)
      const matchesStatus = statusFilter === 'all' || (statusFilter === 'default'
        ? DEFAULT_BOOKING_STATUSES.has(item.status)
        : item.status === statusFilter)
      return matchesSearch && matchesStatus &&
        (!sourceFilter || item.source === sourceFilter) && (!serviceFilter || item.service === serviceFilter) &&
        (!dateFilter || item.date === dateFilter)
    })
  }, [bookings, search, statusFilter, sourceFilter, serviceFilter, dateFilter])

  function openNewBooking() {
    setError('')
    setEditing(null)
    setForm({ ...emptyForm, date: today })
    setModal('booking')
  }
  function openEditBooking(booking: Booking) {
    setError('')
    setEditing(booking)
    const makeIsListed = VEHICLE_MAKES.includes(booking.make as typeof VEHICLE_MAKES[number])
    const modelIsListed = makeIsListed && VEHICLE_MODELS[booking.make as typeof VEHICLE_MAKES[number]].includes(booking.model)
    setForm({
      customerId: booking.customerId, customerName: booking.customerName, phone: booking.phone, customerSearch: '',
      year: booking.year, make: makeIsListed ? booking.make : 'Other', makeOther: makeIsListed ? '' : booking.make,
      model: modelIsListed ? booking.model : 'Other', modelOther: modelIsListed ? '' : booking.model, service: booking.service,
      source: booking.source, itemToolNeeded: booking.itemToolNeeded ?? false, itemToolVendor: booking.itemToolVendor ?? '',
      customPrice: booking.agreedPrice?.toString() ?? '', address: booking.address, date: booking.date,
      time: booking.time, timeQualifier: booking.timeQualifier ?? '', notes: booking.notes, status: booking.status
    })
    setModal('booking')
  }
  function updateForm<K extends keyof BookingForm>(key: K, value: BookingForm[K]) {
    setForm(current => ({ ...current, [key]: value }))
  }
  function chooseCustomer(id: string) {
    const customer = customers.find(item => item.id === id)
    if (!customer) {
      setForm(current => ({ ...current, customerId: '', customerName: '', phone: '', customerSearch: '', address: '' }))
      return
    }
    const previousAddress = bookings
      .filter(booking => booking.customerId === customer.id && booking.address.trim())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.address ?? ''
    setForm(current => ({
      ...current,
      customerId: customer.id,
      customerName: customer.name,
      phone: customer.phone,
      customerSearch: '',
      address: previousAddress || (current.customerId === customer.id ? current.address : '')
    }))
  }
  async function submitBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!form.date) {
      setError('Choose an appointment date.')
      return
    }
    const enteredPrice = form.customPrice.trim()
    const agreedPrice = enteredPrice ? Number(enteredPrice) : null
    const enteredPhone = form.phone.trim()
    const normalizedPhone = normalizePhone(enteredPhone)
    if (enteredPhone && normalizedPhone.length < 7) {
      setError('Enter at least 7 digits for the phone number, or leave it blank.')
      return
    }
    if (agreedPrice !== null && (!Number.isFinite(agreedPrice) || agreedPrice < 0)) {
      setError('Enter a valid agreed price of $0 or more.')
      return
    }
    if (form.itemToolNeeded && !form.itemToolVendor) {
      setError('Choose KeyDirect or Maple Leaf for the item tool.')
      return
    }
    const vehicleMake = form.make === 'Other' ? form.makeOther.trim() : form.make.trim()
    const vehicleModel = form.model === 'Other' ? form.modelOther.trim() : form.model.trim()
    if (!vehicleMake) {
      setError('Select or enter a vehicle make.')
      return
    }
    const phoneMatch = normalizedPhone ? customers.find(item => normalizePhone(item.phone) === normalizedPhone) : undefined
    if (phoneMatch && form.customerId && phoneMatch.id !== form.customerId) {
      setError('This phone number belongs to another customer. Select that profile or enter a different number.')
      return
    }
    const existing = customers.find(item => item.id === form.customerId) ?? phoneMatch
    const appointmentChanged = Boolean(editing && (
      editing.date !== form.date || editing.time !== form.time || (editing.timeQualifier ?? '') !== form.timeQualifier
    ))
    try {
      const customer: Customer = {
        id: existing?.id ?? newId(),
        name: form.customerName.trim() || existing?.name || '',
        phone: enteredPhone,
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
      const booking: Booking = {
        id: editing?.id ?? newId(), customerId: customer.id, customerName: customer.name, phone: customer.phone,
        year: form.year.trim(), make: vehicleMake, model: vehicleModel, service: form.service,
        source: form.source, itemToolNeeded: form.itemToolNeeded,
        itemToolVendor: form.itemToolNeeded ? form.itemToolVendor || undefined : undefined,
        priceOne: editing?.priceOne ?? null, priceTwo: editing?.priceTwo ?? null,
        priceSelection: editing?.priceSelection ?? 'custom', agreedPrice, address: form.address.trim(),
        date: form.date, time: form.time, timeQualifier: form.timeQualifier || undefined, notes: form.notes.trim(),
        status: appointmentChanged && form.status !== 'Cancelled' && form.status !== 'Completed' ? 'Rescheduled' : form.status,
        history: editing ? [...editing.history, ...(appointmentChanged ? [{
          date: editing.date, time: editing.time, timeQualifier: editing.timeQualifier, changedAt: new Date().toISOString()
        }] : [])] : [],
        createdAt: editing?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString()
      }
      await saveBooking(booking, customer)
      await reload()
      setModal('')
      setError('')
      setToast(editing ? 'Booking updated' : 'Booking created')
    } catch (reason) { setError(errorText(reason)) }
  }
  async function changeStatus(booking: Booking, status: BookingStatus) {
    if (status === 'Completed') {
      setCompletionBooking(booking)
      return
    }
    const updated = { ...booking, status, updatedAt: new Date().toISOString() }
    const customer = customers.find(item => item.id === booking.customerId) ?? {
      id: booking.customerId, name: booking.customerName, phone: booking.phone, createdAt: booking.createdAt, updatedAt: new Date().toISOString()
    }
    try {
      if (status === 'Cancelled') await deleteBookingIncome(booking.id)
      await saveBooking(updated, customer)
      await reload()
      setToast(`Marked ${status.toLowerCase()}`)
    } catch (reason) { setError(errorText(reason)) }
  }

  async function completeBooking(booking: Booking, amount: number, account: string, subcategory: string) {
    const customer = customers.find(item => item.id === booking.customerId) ?? {
      id: booking.customerId, name: booking.customerName, phone: booking.phone,
      createdAt: booking.createdAt, updatedAt: new Date().toISOString()
    }
    const now = new Date()
    await saveBookingIncome(booking.id, {
      date: dateKey(now),
      time: now.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }),
      recordType: 'income',
      category: 'Job Income',
      subcategory,
      account,
      amount,
      note: ''
    })
    await saveBooking({ ...booking, status: 'Completed', agreedPrice: amount, updatedAt: now.toISOString() }, customer)
    await reload()
    setCompletionBooking(null)
    const phone = normalizePhone(booking.phone)
    if (booking.status !== 'Completed' && phone) {
      const href = `sms:${phone}?body=${encodeURIComponent(reviewRequestMessage)}`
      setReviewMessageHref(href)
      try {
        window.location.href = href
      } catch (reason) {
        console.error('Unable to open the review message', reason)
      }
    } else {
      setToast(booking.status !== 'Completed' ? 'Booking completed. No phone number for a review message.' : 'Booking completed and transaction added')
    }
  }
  async function addCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const name = String(data.get('name') ?? '').trim()
    const phone = String(data.get('phone') ?? '').trim()
    const normalizedPhone = normalizePhone(phone)
    if (phone && normalizedPhone.length < 7) { setError('Enter at least 7 digits for the phone number, or leave it blank.'); return }
    if (normalizedPhone && customers.some(item => normalizePhone(item.phone) === normalizedPhone)) {
      setError('A customer with this phone number already exists.')
      return
    }
    const now = new Date().toISOString()
    try {
      await saveCustomer({ id: newId(), name, phone, createdAt: now, updatedAt: now })
      await reload()
      setModal('')
      setError('')
      setToast('Customer added')
    } catch (reason) { setError(errorText(reason)) }
  }
  async function exportBackup() {
    const data: BackupData = {
      version: 2,
      exportedAt: new Date().toISOString(),
      customers,
      bookings,
      budgetRecords: await getBudgetRecords()
    }
    downloadFile(`autokey-express-backup-${today}.json`, JSON.stringify(data, null, 2), 'application/json')
    const savedAt = new Date().toISOString()
    try { await setLastBackupDate(savedAt) } catch (reason) { setError(errorText(reason)) }
    setLastBackup(savedAt)
    setToast('Backup exported')
  }
  async function importBackup(file?: File) {
    if (!file) return
    if (!window.confirm('Replace all current customers and bookings with this backup? This cannot be undone.')) return
    try {
      const data: unknown = JSON.parse(await file.text())
      if (!isBackupData(data)) {
        throw new Error('This file is not a valid AutoKey Express backup.')
      }

      await replaceAllData(data)
      await reload()
      await setLastBackupDate(data.exportedAt)
      setLastBackup(data.exportedAt)
      setToast('Backup restored')
      setError('')
    } catch (reason) { setError(errorText(reason)) }
  }

  async function saveBackupToFiles(entry: BackupHistoryEntry) {
    const file = new File(
      [JSON.stringify(entry.data, null, 2)],
      `autokey-express-backup-${entry.createdAt.slice(0, 10)}.json`,
      { type: 'application/json' }
    )
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({ files: [file], title: 'AutoKey Express Backup' })
      } else {
        downloadFile(file.name, await file.text(), 'application/json')
      }
      setToast('Backup saved')
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return
      setError(errorText(reason))
    }
  }

  async function clearBudgetData() {
    if (!window.confirm('Clear all budget records? This cannot be undone.')) return
    try {
      await replaceBudgetRecords([])
      await reload()
      setToast('Budget data cleared')
      setError('')
    } catch (reason) {
      setError(errorText(reason))
    }
  }
  useEffect(() => { void getLastBackupDate().then(setLastBackup).catch(reason => setError(errorText(reason))) }, [])

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <nav className="side-nav" aria-label="Main navigation">
          {navigation.map(({ name, icon: Icon }) => (
            <button key={name} onClick={() => setPage(name)} className={`nav-item ${page === name ? 'active' : ''}`}>
              <Icon size={19} strokeWidth={1.8} /><span>{name}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-note"><span className="online-dot" />Your data stays on this device</div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand"><Brand compact /></div>
          <div className="breadcrumb"><span>AutoKey Express</span><ChevronRight size={15} /><strong>{page}</strong></div>
          <button className="header-add" onClick={openNewBooking}><Plus size={17} /> Add booking</button>
        </header>
        <div className="content">
          {error && <div className="alert" role="alert"><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={17} /></button></div>}
          {loading ? <div className="loading">Opening your local workspace…</div> : (
            <>
              {page === 'Dashboard' && <Dashboard bookings={bookings} today={today} todays={todays} upcoming={upcoming} completed={completed} revenue={revenue} onAdd={openNewBooking} onOpen={openEditBooking} onPage={setPage} />}
              {page === 'Bookings' && <BookingsPage bookings={filteredBookings} toolPickups={toolPickups} search={search} setSearch={setSearch} statusFilter={statusFilter} setStatusFilter={setStatusFilter} sourceFilter={sourceFilter} setSourceFilter={setSourceFilter} serviceFilter={serviceFilter} setServiceFilter={setServiceFilter} dateFilter={dateFilter} setDateFilter={setDateFilter} onAdd={openNewBooking} onEdit={openEditBooking} onStatus={changeStatus} />}
              {page === 'Calendar' && <CalendarPage bookings={bookings} mode={calendarMode} setMode={setCalendarMode} date={calendarDate} setDate={setCalendarDate} onOpen={openEditBooking} onAdd={openNewBooking} />}
              {page === 'Customers' && <CustomersPage customers={customers} bookings={bookings} onAdd={() => { setError(''); setModal('customer') }} onOpen={setSelectedCustomer} />}
              {page === 'Reports' && <ReportsPage bookings={bookings} revenue={revenue} />}
              {page === 'Financials' && <BudgetPage records={budgetRecords} onSave={async record => {
                await saveBudgetRecord(record)
                await reload()
                setToast('Budget record saved')
              }} />}
              {page === 'Transactions' && <TransactionsPage records={budgetRecords} onUpdate={async record => {
                await updateBudgetRecord(record)
                await reload()
                setToast('Transaction updated')
              }} onDelete={async id => {
                try {
                  await deleteBudgetRecord(id)
                  setBudgetRecords(await getBudgetRecords())
                  setToast('Transaction deleted')
                } catch (reason) {
                  setError(errorText(reason))
                }
              }} />}
              {page === 'More' && <MorePage lastBackup={lastBackup} backupHistory={backupHistory} onExport={exportBackup} onImport={importBackup} onUploadBudget={uploadBudgetData} onSaveToFiles={saveBackupToFiles} onClearBudget={clearBudgetData} onPage={setPage} />}
            </>
          )}
        </div>
        <footer className="desktop-footer">AutoKey Express <span>·</span> Offline-first job manager</footer>
      </main>
      <nav className="bottom-nav" aria-label="Mobile navigation">
        {navigation.map(({ name, icon: Icon }) => <button key={name} className={page === name ? 'active' : ''} onClick={() => setPage(name)} aria-label={name}><Icon size={20} /><span>{name}</span></button>)}
      </nav>
      {modal === 'booking' && <BookingModal form={form} editing={editing} customers={customers} error={error} onChange={updateForm} onChooseCustomer={chooseCustomer} onSubmit={submitBooking} onClose={() => { setModal(''); setError('') }} />}
      {modal === 'customer' && <Modal title="Add customer" onClose={() => { setModal(''); setError('') }}><form className="form-stack" onSubmit={addCustomer}>{error && <div className="alert" role="alert">{error}</div>}<Field label="Customer name"><input name="name" autoFocus placeholder="Optional" /></Field><Field label="Phone number"><input name="phone" type="tel" placeholder="Optional" /></Field><div className="form-actions"><button type="button" className="button secondary" onClick={() => { setModal(''); setError('') }}>Cancel</button><button className="button primary">Add customer</button></div></form></Modal>}
      {selectedCustomer && <CustomerModal customer={selectedCustomer} bookings={bookings.filter(item => item.customerId === selectedCustomer.id)} onOpen={booking => { setSelectedCustomer(null); openEditBooking(booking) }} onClose={() => setSelectedCustomer(null)} />}
      {completionBooking && <BookingCompletionModal booking={completionBooking} onSave={completeBooking} onClose={() => setCompletionBooking(null)} />}
      {reviewMessageHref && <Modal title="Review message" onClose={() => setReviewMessageHref('')}>
        <p className="muted">Booking completed and transaction added. If your messaging app did not open, use the button below.</p>
        <div className="form-actions"><button type="button" className="button secondary" onClick={() => setReviewMessageHref('')}>Close</button><a className="button primary" href={reviewMessageHref}>Open review message</a></div>
      </Modal>}
      {toast && <div className="toast"><Check size={17} />{toast}</div>}
    </div>
  )
}

function downloadFile(filename: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'brand-compact' : ''}`}><img className="brand-logo" src={`${import.meta.env.BASE_URL}brand/wordmark.png`} alt="AutoKey Express" /></div>
}

const BUDGET_SUBCATEGORIES: Record<string, string[]> = {
  'Additional Key + Tools': ['Tool License', 'Code', 'Tools', 'Key'],
  'Futurprenuer Payments': [],
  Transport: ['Van Insurance', '407', 'Gas', 'Maintenance'],
  Marketing: ['Google Ads', 'Meta Ads', 'Flyer', 'Events'],
  'Food & Drink': ['Tim Hortons'],
  'Car & Business Insurance': [],
  'Job Income': ['Europeans', 'House Locked Out', 'Car Locked Out']
}
const BUDGET_ACCOUNT_GROUPS = [
  { label: 'Debit', accounts: ['Square', 'Cash', 'TD Bank', 'RBC - Debit'] },
  { label: 'Credit', accounts: ['Clover', 'RBC - Credit'] },
  { label: 'Other', accounts: ['N/A'] }
]

function accountLogo(account: string): string | null {
  if (account === 'Square') return 'square.ico'
  if (account === 'TD Bank') return 'td-bank.ico'
  if (account.startsWith('RBC')) return 'rbc.svg'
  if (account === 'Clover') return 'clover.png'
  return null
}

function accountFallbackIcon(account: string) {
  if (account === 'Cash') return Banknote
  return CircleSlash
}

function accountIconClass(account: string) {
  if (account === 'Square') return 'account-square'
  if (account === 'Cash') return 'account-cash'
  if (account === 'TD Bank') return 'account-td-bank'
  if (account.startsWith('RBC')) return 'account-rbc'
  if (account === 'Clover') return 'account-clover'
  return 'account-na'
}

function BookingCompletionModal({ booking, onSave, onClose }: {
  booking: Booking
  onSave: (booking: Booking, amount: number, account: string, subcategory: string) => Promise<void>
  onClose: () => void
}) {
  const [amount, setAmount] = useState(booking.agreedPrice ?? 0)
  const [account, setAccount] = useState('')
  const [subcategory, setSubcategory] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const accounts = BUDGET_ACCOUNT_GROUPS.flatMap(group => group.accounts)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!Number.isFinite(amount) || amount < 0) {
      setError('Enter a valid final price.')
      return
    }
    if (!account) {
      setError('Select an account.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave(booking, amount, account, subcategory)
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }

  return <Modal title="Complete booking" onClose={onClose}>
    <form className="form-stack" onSubmit={submit}>
      <div className="completion-booking"><strong>{customerDisplayName(booking.customerName)}</strong><span>{booking.year} {booking.make} {booking.model}</span></div>
      <Field label="Final price" required><div className="money-input custom-price-input"><b>$</b><input type="number" min="0" step="0.01" value={amount} onChange={event => setAmount(Number(event.target.value))} required /></div></Field>
      <Field label="Account" required><select value={account} onChange={event => setAccount(event.target.value)} required><option value="">Select account</option>{accounts.map(item => <option key={item}>{item}</option>)}</select></Field>
      <Field label="Subcategory"><select value={subcategory} onChange={event => setSubcategory(event.target.value)}><option value="">None</option>{BUDGET_SUBCATEGORIES['Job Income'].map(item => <option key={item}>{item}</option>)}</select></Field>
      {error && <div className="alert" role="alert">{error}</div>}
      <div className="form-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Complete & add income'}</button></div>
    </form>
  </Modal>
}

function BudgetEntryModal({ category, onClose, onSave }: {
  category: string
  onClose: () => void
  onSave: (record: Omit<BudgetRecord, 'id'>) => Promise<void>
}) {
  const [amountText, setAmountText] = useState('0')
  const [subcategory, setSubcategory] = useState('')
  const [account, setAccount] = useState('')
  const [accountPickerOpen, setAccountPickerOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const subcategories = BUDGET_SUBCATEGORIES[category] ?? []
  const amount = Number(amountText)

  function appendDigit(digit: string) {
    setAmountText(current => {
      const [, decimals] = current.split('.')
      if (decimals !== undefined && decimals.length >= 2) return current
      if (current === '0') return digit
      if (current.length >= 10) return current
      return `${current}${digit}`
    })
  }

  function appendDecimal() {
    setAmountText(current => current.includes('.') ? current : `${current}.`)
  }

  function backspace() {
    setAmountText(current => current.length <= 1 ? '0' : current.slice(0, -1))
  }

  async function save() {
    if (!amount || amount < 0) {
      setError('Enter an amount greater than zero.')
      return
    }
    if (!account) {
      setError('Select an account.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave({
        date: dateKey(new Date()),
        time: new Date().toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' }),
        recordType: category === 'Job Income' ? 'income' : 'expense',
        category,
        subcategory,
        account,
        amount,
        note: ''
      })
      onClose()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }

  const keypadKeys = ['7', '8', '9', 'back', '4', '5', '6', 'clear', '1', '2', '3', '', 'CAD', '0', '.', 'save']
  return <div className="budget-entry-overlay" role="dialog" aria-modal="true" aria-label={`${category} record`}>
    <div className="budget-entry-screen">
      <header className="budget-entry-header">
        <button type="button" aria-label="Close" onClick={onClose}><X size={23} /></button>
        <strong>{category}</strong>
        <span />
      </header>
      <div className="budget-entry-main">
        <div className="budget-entry-amount">{money(amount)}</div>
        {subcategories.length > 0 && <div className="budget-entry-subcategories" aria-label="Subcategory">
          <button type="button" className={!subcategory ? 'selected' : ''} onClick={() => setSubcategory('')}>None</button>
          {subcategories.map(item => <button key={item} type="button" className={subcategory === item ? 'selected' : ''} onClick={() => setSubcategory(item)}>{item}</button>)}
        </div>}
        <button type="button" className="budget-entry-account" onClick={() => setAccountPickerOpen(true)}>
          <span>Account</span><strong>{account || 'Select account'}</strong><ChevronDown size={17} />
        </button>
        {error && <div className="budget-entry-error" role="alert">{error}</div>}
      </div>
      <div className="budget-keypad">
        {keypadKeys.map(key => {
          if (!key) return <span key="blank" />
          if (key === 'back') return <button key={key} type="button" aria-label="Backspace" onClick={backspace}><X size={22} /></button>
          if (key === 'clear') return <button key={key} type="button" aria-label="Clear" onClick={() => setAmountText('0')}>C</button>
          if (key === 'CAD') return <button key={key} type="button" className="budget-keypad-currency" disabled>CAD</button>
          if (key === 'save') return <button key={key} type="button" className="budget-keypad-save" aria-label="Save record" disabled={saving} onClick={() => void save()}><Check size={25} /></button>
          if (key === '.') return <button key={key} type="button" onClick={appendDecimal}>.</button>
          return <button key={key} type="button" onClick={() => appendDigit(key)}>{key}</button>
        })}
      </div>
    </div>
    {accountPickerOpen && <div className="budget-account-backdrop" onClick={() => setAccountPickerOpen(false)}>
      <section className="budget-account-sheet" role="dialog" aria-modal="true" aria-label="Select account" onClick={event => event.stopPropagation()}>
        <div className="budget-account-sheet-header"><strong>Account</strong><button type="button" aria-label="Close account picker" onClick={() => setAccountPickerOpen(false)}><X size={20} /></button></div>
        {BUDGET_ACCOUNT_GROUPS.map(group => <div className="budget-account-group" key={group.label}>
          <h3>{group.label}</h3>
          <div>{group.accounts.map(item => {
            const logo = accountLogo(item)
            const Icon = accountFallbackIcon(item)
            return <button type="button" key={item} className={account === item ? 'selected' : ''} onClick={() => { setAccount(item); setAccountPickerOpen(false) }}>
              {logo ? <img className={`budget-account-logo ${accountIconClass(item)}`} src={`${import.meta.env.BASE_URL}accounts/${logo}`} alt="" /> :
                <span className={`budget-account-icon ${accountIconClass(item)}`}><Icon size={21} /></span>}
              <span>{item}</span><Check size={18} />
            </button>
          })}</div>
        </div>)}
      </section>
    </div>}
  </div>
}

function BudgetPage({ records, onSave }: { records: BudgetRecord[]; onSave: (record: Omit<BudgetRecord, 'id'>) => Promise<void> }) {
  const [period, setPeriod] = useState<'This Week' | 'This Month' | 'This Year' | 'All Time'>('This Month')
  const [selectedCategory, setSelectedCategory] = useState('')
  const today = new Date()
  const weekStart = new Date(today)
  weekStart.setDate(today.getDate() - ((today.getDay() + 6) % 7))
  const periodRecords = records.filter(record => {
    if (period === 'All Time') return true
    if (period === 'This Year') return record.date.startsWith(String(today.getFullYear()))
    if (period === 'This Month') return record.date.startsWith(dateKey(today).slice(0, 7))
    return record.date >= dateKey(weekStart) && record.date <= dateKey(today)
  })
  const categoryTotal = (category: string, recordType: 'income' | 'expense' = 'expense') => periodRecords
    .filter(record => record.recordType === recordType && record.category === category)
    .reduce((sum, record) => sum + record.amount, 0)
  const expenseTotal = periodRecords
    .filter(record => record.recordType === 'expense')
    .reduce((sum, record) => sum + record.amount, 0)
  const incomeTotal = periodRecords
    .filter(record => record.recordType === 'income')
    .reduce((sum, record) => sum + record.amount, 0)
  const expenseCards: { label: string; amount: number; icon: typeof KeyRound; tone: string }[] = [
    { label: 'Additional Key + Tools', amount: categoryTotal('Additional Key + Tools'), icon: KeyRound, tone: 'key-tools' },
    { label: 'Futurprenuer Payments', amount: categoryTotal('Futurprenuer Payments'), icon: BadgeDollarSign, tone: 'futurprenuer' },
    { label: 'Transport', amount: categoryTotal('Transport'), icon: Truck, tone: 'transport' },
    { label: 'Marketing', amount: categoryTotal('Marketing'), icon: Megaphone, tone: 'marketing' },
    { label: 'Food & Drink', amount: categoryTotal('Food & Drink'), icon: Utensils, tone: 'food' },
    { label: 'Car & Business Insurance', amount: categoryTotal('Car & Business Insurance'), icon: ShieldCheck, tone: 'insurance' }
  ]
  const incomeCards: { label: string; amount: number; icon: typeof KeyRound; tone: string }[] = [
    { label: 'Job Income', amount: categoryTotal('Job Income', 'income'), icon: HandCoins, tone: 'job-income' }
  ]

  const categoryGrid = (cards: typeof expenseCards, income = false) => (
    <div className={`budget-grid${income ? ' budget-income-grid' : ''}`}>
      {cards.map(({ label, amount, icon: Icon, tone }) => (
        <button key={label} className={`budget-card budget-${tone}`} type="button" onClick={() => setSelectedCategory(label)}>
          <span className="budget-card-label">{label}</span>
          <span className="budget-card-icon"><Icon size={25} strokeWidth={2.2} /></span>
          <strong>{money(amount)}</strong>
        </button>
      ))}
    </div>
  )

  return <div className="budget-page">
    <div className="budget-toolbar">
      <div className="budget-period">
        <label className="budget-period-select">
          <select aria-label="Budget period" value={period} onChange={event => setPeriod(event.target.value as typeof period)}>
            <option>This Week</option>
            <option>This Month</option>
            <option>This Year</option>
            <option>All Time</option>
          </select>
          <ChevronDown size={16} />
        </label>
      </div>
    </div>
    <div className="budget-total"><span>Expense</span><strong>{money(expenseTotal)}</strong></div>
    {categoryGrid(expenseCards)}
    <div className="budget-total budget-income-total"><span>Income</span><strong>{money(incomeTotal)}</strong></div>
    {categoryGrid(incomeCards, true)}
    {selectedCategory && <BudgetEntryModal category={selectedCategory} onClose={() => setSelectedCategory('')} onSave={onSave} />}
  </div>
}

type TransactionPeriod = 'This Month' | 'This Year' | 'All Time'

function TransactionEditModal({ record, onClose, onUpdate }: {
  record: BudgetRecord
  onClose: () => void
  onUpdate: (record: BudgetRecord) => Promise<void>
}) {
  const [draft, setDraft] = useState(record)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const subcategories = BUDGET_SUBCATEGORIES[draft.category] ?? []
  const categories = Object.keys(BUDGET_SUBCATEGORIES)
  const accounts = BUDGET_ACCOUNT_GROUPS.flatMap(group => group.accounts)

  async function save() {
    if (!draft.amount || draft.amount <= 0) {
      setError('Enter an amount greater than zero.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onUpdate(draft)
      onClose()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setSaving(false)
    }
  }

  return <div className="transaction-edit-overlay" role="dialog" aria-modal="true" aria-label="Edit transaction">
    <div className="transaction-edit-screen">
      <header className="transaction-edit-header">
        <button type="button" aria-label="Close" onClick={onClose}><X size={24} /></button>
        <strong>Transactions</strong>
        <button type="button" className="transaction-save" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
      </header>
      <div className="transaction-edit-amount">
        <span>$</span>
        <input aria-label="Amount" inputMode="decimal" value={draft.amount} onChange={event => setDraft({ ...draft, amount: Number(event.target.value) || 0 })} />
      </div>
      <div className="transaction-edit-fields">
        <label><span>Type</span><select value={draft.recordType} onChange={event => setDraft({ ...draft, recordType: event.target.value as BudgetRecord['recordType'] })}>
          <option value="income">Income</option>
          <option value="expense">Expense</option>
        </select></label>
        <label><span>Category</span><select value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value, subcategory: '' })}>
          {categories.map(category => <option key={category}>{category}</option>)}
        </select></label>
        <label><span>Subcategory</span><select value={draft.subcategory} onChange={event => setDraft({ ...draft, subcategory: event.target.value })}>
          <option value="">None</option>
          {subcategories.map(subcategory => <option key={subcategory}>{subcategory}</option>)}
        </select></label>
        <label><span>Account</span><select value={draft.account} onChange={event => setDraft({ ...draft, account: event.target.value })}>
          {accounts.map(account => <option key={account}>{account}</option>)}
        </select></label>
        <label><span>Time</span><input type="datetime-local" value={`${draft.date}T${draft.time ? draft.time.replace(/ (AM|PM)/, '') : '12:00'}`} onChange={event => {
          const [date, time] = event.target.value.split('T')
          setDraft({ ...draft, date, time })
        }} /></label>
        <label className="transaction-edit-note"><span>Note</span><textarea value={draft.note} placeholder="Note…" onChange={event => setDraft({ ...draft, note: event.target.value })} /></label>
        {error && <div className="transaction-edit-error" role="alert">{error}</div>}
      </div>
    </div>
  </div>
}

function TransactionsPage({ records, onUpdate, onDelete }: {
  records: BudgetRecord[]
  onUpdate: (record: BudgetRecord) => Promise<void>
  onDelete: (id: string) => Promise<void>
}) {
  const [period, setPeriod] = useState<TransactionPeriod>('This Month')
  const [calendarOpen, setCalendarOpen] = useState(true)
  const [selectedDate, setSelectedDate] = useState('')
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null)
  const [selectedYear, setSelectedYear] = useState<string | null>(null)
  const [editingRecord, setEditingRecord] = useState<BudgetRecord | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null)
  const touchStartY = useRef<number | null>(null)
  const today = new Date()
  const periodRecords = records.filter(record => {
    if (period === 'All Time') return true
    if (period === 'This Year') return record.date.startsWith(String(today.getFullYear()))
    if (period === 'This Month') return record.date.startsWith(dateKey(today).slice(0, 7))
  })
  const visibleRecords = periodRecords.filter(record => {
    if (selectedDate) return record.date === selectedDate
    if (selectedMonth !== null) return record.date.startsWith(selectedMonth)
    if (selectedYear !== null) return record.date.startsWith(selectedYear)
    return true
  })
  const income = visibleRecords.filter(record => record.recordType === 'income').reduce((sum, record) => sum + record.amount, 0)
  const expense = visibleRecords.filter(record => record.recordType === 'expense').reduce((sum, record) => sum + record.amount, 0)
  const sortedRecords = [...visibleRecords].sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`))
  const groups = sortedRecords.reduce<Map<string, BudgetRecord[]>>((map, record) => {
    const group = map.get(record.date) ?? []
    group.push(record)
    map.set(record.date, group)
    return map
  }, new Map())

  const monthGrid = () => {
    const year = today.getFullYear()
    const month = today.getMonth()
    const first = new Date(year, month, 1)
    const gridStart = new Date(year, month, 1 - ((first.getDay() + 6) % 7))
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(gridStart)
      date.setDate(gridStart.getDate() + index)
      const key = dateKey(date)
      const dayRecords = periodRecords.filter(record => record.date === key)
      const dayIncome = dayRecords.filter(record => record.recordType === 'income').reduce((sum, record) => sum + record.amount, 0)
      const dayExpense = dayRecords.filter(record => record.recordType === 'expense').reduce((sum, record) => sum + record.amount, 0)
      return { date, key, outside: date.getMonth() !== month, income: dayIncome, expense: dayExpense }
    })
  }

  const yearGrid = (year = today.getFullYear()) => Array.from({ length: 12 }, (_, month) => {
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`
    const monthRecords = periodRecords.filter(record => record.date.startsWith(prefix))
    return {
      month,
      income: monthRecords.filter(record => record.recordType === 'income').reduce((sum, record) => sum + record.amount, 0),
      expense: monthRecords.filter(record => record.recordType === 'expense').reduce((sum, record) => sum + record.amount, 0)
    }
  })

  const allTimeYears = [...new Set(records.map(record => record.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a))
  const allTimeYearTotals = allTimeYears.map(year => {
    const yearRecords = records.filter(record => record.date.startsWith(year))
    return {
      year,
      income: yearRecords.filter(record => record.recordType === 'income').reduce((sum, record) => sum + record.amount, 0),
      expense: yearRecords.filter(record => record.recordType === 'expense').reduce((sum, record) => sum + record.amount, 0)
    }
  })

  const transactionIcon = (category: string) => {
    if (category === 'Transport') return Truck
    if (category === 'Marketing') return Megaphone
    if (category === 'Food & Drink') return Utensils
    if (category === 'Additional Key + Tools') return KeyRound
    if (category === 'Futurprenuer Payments') return BadgeDollarSign
    if (category === 'Car & Business Insurance') return ShieldCheck
    if (category === 'Job Income') return HandCoins
    return WalletCards
  }

  function handleCalendarTouchStart(event: TouchEvent<HTMLDivElement>) {
    touchStartY.current = event.touches[0]?.clientY ?? null
  }

  function handleCalendarTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const startY = touchStartY.current
    touchStartY.current = null
    const endY = event.changedTouches[0]?.clientY
    if (startY === null || endY === undefined) return
    const distance = endY - startY
    if (distance > 45) {
      setCalendarOpen(false)
    } else if (distance < -45) {
      setCalendarOpen(true)
      window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }))
    }
  }

  return <div className="transactions-page" onTouchStart={handleCalendarTouchStart} onTouchEnd={handleCalendarTouchEnd}>
    <div className="transactions-toolbar">
      <label className="budget-period-select">
        <select aria-label="Transaction period" value={period} onChange={event => {
          setPeriod(event.target.value as TransactionPeriod)
          setSelectedDate('')
          setSelectedMonth(null)
          setSelectedYear(null)
        }}>
          <option>This Month</option>
          <option>This Year</option>
          <option>All Time</option>
        </select>
        <ChevronDown size={16} />
      </label>
    </div>
    {calendarOpen ? (
      <div className="transactions-stats">
        {period === 'This Month' ? (
          <>
            <div className="transactions-calendar-head">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day}>{day}</span>)}</div>
            <div className="transactions-calendar-grid">
              {monthGrid().map(day => <button type="button" key={day.key} className={`${day.outside ? 'outside' : ''} ${day.key === dateKey(today) ? 'today' : ''} ${selectedDate === day.key ? 'selected' : ''}`} onClick={() => setSelectedDate(selectedDate === day.key ? '' : day.key)}>
                <strong>{day.date.getDate()}</strong>
                {day.income > 0 && <span className="income">{money(day.income)}</span>}
                {day.expense > 0 && <span className="expense">{money(day.expense)}</span>}
              </button>)}
            </div>
          </>
        ) : period === 'This Year' ? (
          <div className="transactions-year-grid">
            {yearGrid().map(item => {
              const prefix = `${today.getFullYear()}-${String(item.month + 1).padStart(2, '0')}`
              return <button type="button" key={item.month} className={`${item.month === today.getMonth() ? 'today' : ''} ${selectedMonth === prefix ? 'selected' : ''}`} onClick={() => setSelectedMonth(selectedMonth === prefix ? null : prefix)}>
              <strong>{item.month + 1}</strong>
              <span className="income">{money(item.income)}</span>
              <span className="expense">{money(item.expense)}</span>
            </button>
            })}
          </div>
        ) : selectedYear ? (
          <div>
            <button type="button" className="transactions-all-years" onClick={() => {
              setSelectedYear(null)
              setSelectedMonth(null)
            }}>All Years</button>
            <div className="transactions-year-grid">
              {yearGrid(Number(selectedYear)).map(item => {
                const prefix = `${selectedYear}-${String(item.month + 1).padStart(2, '0')}`
                return <button type="button" key={item.month} className={`${selectedMonth === prefix ? 'selected' : ''}`} onClick={() => setSelectedMonth(selectedMonth === prefix ? null : prefix)}>
                  <strong>{item.month + 1}</strong>
                  <span className="income">{money(item.income)}</span>
                  <span className="expense">{money(item.expense)}</span>
                </button>
              })}
            </div>
          </div>
        ) : (
          <div className="transactions-year-grid transactions-all-time-grid">
            {allTimeYearTotals.map(item => <button type="button" key={item.year} className={selectedYear === item.year ? 'selected' : ''} onClick={() => {
              setSelectedYear(item.year)
              setSelectedMonth(null)
            }}>
              <strong>{item.year}</strong>
              <span className="income">{money(item.income)}</span>
              <span className="expense">{money(item.expense)}</span>
            </button>)}
          </div>
        )}
      </div>
    ) : null}
    <button type="button" className="transactions-summary" aria-label="Open transaction summary" onClick={() => setSummaryOpen(true)}>
      <div><span>Income</span><strong>{money(income)}</strong></div>
      <div><span>Expense</span><strong>{money(expense)}</strong></div>
      <div><span>Balance</span><strong>{money(income - expense)}</strong></div>
    </button>
    <div className="transactions-records">
        {[...groups.entries()].map(([date, items]) => {
          const dayIncome = items.filter(item => item.recordType === 'income').reduce((sum, item) => sum + item.amount, 0)
          const dayExpense = items.filter(item => item.recordType === 'expense').reduce((sum, item) => sum + item.amount, 0)
          return <section className="transactions-day" key={date}>
            <div className="transactions-day-heading">
              <strong>{formatDate(date, { weekday: 'short', month: 'short', day: 'numeric' })}</strong>
              <span><b>IN</b> {money(dayIncome)} <b>OUT</b> {money(dayExpense)}</span>
            </div>
            {items.map(record => {
              const Icon = transactionIcon(record.category)
              const isIncome = record.recordType === 'income'
              const accountLogoFile = accountLogo(record.account)
              const AccountFallbackIcon = accountFallbackIcon(record.account)
              return <TransactionListItem
                key={record.id}
                record={record}
                Icon={Icon}
                isIncome={isIncome}
                accountLogoFile={accountLogoFile}
                AccountFallbackIcon={AccountFallbackIcon}
                actionsOpen={openSwipeId === record.id}
                onActionsOpenChange={open => setOpenSwipeId(open ? record.id : null)}
                onEdit={() => setEditingRecord(record)}
                onDelete={async () => {
                  setOpenSwipeId(null)
                  await onDelete(record.id)
                }}
              />
            })}
          </section>
        })}
        {!visibleRecords.length && <div className="transactions-empty">No transactions for this period.</div>}
    </div>
    {editingRecord && <TransactionEditModal record={editingRecord} onClose={() => setEditingRecord(null)} onUpdate={onUpdate} />}
    {summaryOpen && <TransactionSummaryModal records={records} onClose={() => setSummaryOpen(false)} />}
  </div>
}

function TransactionListItem({ record, Icon, isIncome, accountLogoFile, AccountFallbackIcon, actionsOpen, onActionsOpenChange, onEdit, onDelete }: {
  record: BudgetRecord
  Icon: typeof WalletCards
  isIncome: boolean
  accountLogoFile: string | null
  AccountFallbackIcon: typeof Banknote
  actionsOpen: boolean
  onActionsOpenChange: (open: boolean) => void
  onEdit: () => void
  onDelete: () => Promise<void>
}) {
  const touchStartX = useRef<number | null>(null)
  const suppressClick = useRef(false)

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    touchStartX.current = event.changedTouches[0]?.clientX ?? null
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const startX = touchStartX.current
    touchStartX.current = null
    if (startX === null) return
    const endX = event.changedTouches[0]?.clientX
    if (endX === undefined || Math.abs(endX - startX) <= 40) return
    suppressClick.current = true
    onActionsOpenChange(endX < startX)
    window.setTimeout(() => { suppressClick.current = false }, 300)
  }

  return <div className={`transaction-swipe-shell ${actionsOpen ? 'actions-open' : ''}`} onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
    {actionsOpen && <button type="button" className="transaction-delete-action" aria-label="Delete transaction" onClick={() => void onDelete()}><Trash2 size={20} /><span>Delete</span></button>}
    <button type="button" className="transactions-row" onClick={() => {
      if (suppressClick.current) return
      if (actionsOpen) onActionsOpenChange(false)
      else onEdit()
    }}>
      <span className={`transactions-category-icon transaction-${record.category.toLowerCase().replace(/[^a-z]+/g, '-')}`}><Icon size={24} /></span>
      <div className="transactions-row-main">
        <strong>{record.category}</strong>
        {record.subcategory && <span>{record.subcategory}</span>}
      </div>
      <div className={`transactions-row-amount ${isIncome ? 'income' : 'expense'}`}>
        <strong>{isIncome ? '+' : '-'}{money(record.amount)}</strong>
        <span>{record.time || '—'}
          {accountLogoFile ? <img className={`transaction-account-logo ${accountIconClass(record.account)}`} src={`${import.meta.env.BASE_URL}accounts/${accountLogoFile}`} alt={record.account} /> :
            <b className={`transaction-account-fallback ${accountIconClass(record.account)}`}><AccountFallbackIcon size={13} /></b>}
        </span>
      </div>
    </button>
  </div>
}

function TransactionSummaryModal({ records, onClose }: {
  records: BudgetRecord[]
  onClose: () => void
}) {
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const years = [...new Set(records.map(record => record.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a))
  const selectedYear = year
  const yearRecords = records.filter(record => record.date.startsWith(selectedYear))
  const yearIncome = yearRecords.filter(record => record.recordType === 'income').reduce((sum, record) => sum + record.amount, 0)
  const yearExpense = yearRecords.filter(record => record.recordType === 'expense').reduce((sum, record) => sum + record.amount, 0)
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const currentMonth = new Date().getMonth()
  const rows = Array.from({ length: currentMonth + 1 }, (_, index) => currentMonth - index).map(month => {
    const name = monthNames[month]
    const prefix = `${selectedYear}-${String(month + 1).padStart(2, '0')}`
    const monthRecords = records.filter(record => record.date.startsWith(prefix))
    return {
      name,
      income: monthRecords.filter(record => record.recordType === 'income').reduce((sum, record) => sum + record.amount, 0),
      expense: monthRecords.filter(record => record.recordType === 'expense').reduce((sum, record) => sum + record.amount, 0)
    }
  })
  const averageIncome = rows.reduce((sum, row) => sum + row.income, 0) / rows.length
  const averageExpense = rows.reduce((sum, row) => sum + row.expense, 0) / rows.length

  return <div className="transaction-summary-overlay" role="dialog" aria-modal="true" aria-label="Transaction summary">
    <div className="transaction-summary-screen">
      <header className="transaction-summary-header">
        <button type="button" aria-label="Close" onClick={onClose}><X size={24} /></button>
        <span className="transaction-summary-title">Monthly Summary</span>
        <label>
          <select aria-label="Summary year" value={selectedYear} onChange={event => setYear(event.target.value)}>
            {years.map(item => <option key={item}>{item}</option>)}
          </select>
          <ChevronDown size={15} />
        </label>
      </header>
      <div className="transaction-summary-card">
        <span>Balance</span>
        <strong>{money(yearIncome - yearExpense)}</strong>
        <div><span><b>+</b> {money(yearIncome)}</span><span><b>-</b> {money(yearExpense)}</span></div>
      </div>
      <div className="transaction-summary-table">
        <div className="transaction-summary-table-head"><strong>Month</strong><strong>Income</strong><strong>Expense</strong><strong>Balance</strong></div>
        {rows.map(row => <div key={row.name}>
          <strong>{row.name}</strong>
          <span>{money(row.income)}</span>
          <span>{money(row.expense)}</span>
          <b>{money(row.income - row.expense)}</b>
        </div>)}
        <div className="transaction-summary-average">
          <strong>Average</strong>
          <span>{money(averageIncome)}</span>
          <span>{money(averageExpense)}</span>
          <b>{money(averageIncome - averageExpense)}</b>
        </div>
      </div>
    </div>
  </div>
}

function Dashboard({ bookings, today, todays, upcoming, completed, revenue, onAdd, onOpen, onPage }: {
  bookings: Booking[]; today: string; todays: Booking[]; upcoming: Booking[]; completed: Booking[]
  revenue: (items: Booking[]) => number; onAdd: () => void; onOpen: (booking: Booking) => void; onPage: (page: Page) => void
}) {
  const now = new Date()
  const weekStart = new Date(now)
  weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7))
  const week = dateKey(weekStart)
  const weekEndDate = new Date(weekStart)
  weekEndDate.setDate(weekEndDate.getDate() + 7)
  const weekEnd = dateKey(weekEndDate)
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const dailyRevenue = revenue(completed.filter(item => item.date === today))
  const weeklyRevenue = revenue(completed.filter(item => item.date >= week && item.date < weekEnd))
  const monthlyRevenue = revenue(completed.filter(item => item.date.startsWith(month)))
  const statCards = [
    { label: "Today's bookings", value: todays.length, sub: formatDate(today, { weekday: 'long', month: 'short', day: 'numeric' }), icon: CalendarDays, tone: 'blue' },
    { label: 'New bookings', value: bookings.filter(item => item.status === 'New').length, sub: 'Need your attention', icon: FileText, tone: 'orange' },
    { label: 'Completed jobs', value: completed.length, sub: 'All time', icon: Check, tone: 'green' },
    { label: 'Rescheduled', value: bookings.filter(item => item.status === 'Rescheduled').length, sub: 'Bookings moved', icon: Clock3, tone: 'violet' },
    { label: 'Cancelled', value: bookings.filter(item => item.status === 'Cancelled').length, sub: 'All time', icon: X, tone: 'orange' }
  ]
  return <div>
    <div className="stat-grid">{statCards.map(({ label, value, sub, icon: Icon, tone }) => <div className="stat-card" key={label}><div className={`stat-icon ${tone}`}><Icon size={18} /></div><div className="stat-label">{label}</div><div className="stat-value">{value}</div><div className="stat-sub">{sub}</div></div>)}</div>
    <div className="revenue-card"><div className="revenue-top"><div><p className="eyebrow light">COMPLETED JOB REVENUE</p><h2>{money(monthlyRevenue)}</h2><p className="revenue-caption">This month</p></div><div className="revenue-icon"><BarChart3 size={21} /></div></div><div className="revenue-periods"><div><span>Today</span><strong>{money(dailyRevenue)}</strong></div><div><span>This week</span><strong>{money(weeklyRevenue)}</strong></div><div><span>This month</span><strong>{money(monthlyRevenue)}</strong></div></div></div>
    <div className="section-heading"><div><h2>Today’s schedule</h2><p className="muted">{todays.length ? `${todays.length} appointment${todays.length === 1 ? '' : 's'} scheduled` : 'No appointments scheduled'}</p></div><button className="text-button" onClick={() => onPage('Calendar')}>Open calendar <ArrowRight size={15} /></button></div>
    <div className="panel schedule-panel">{todays.length ? todays.sort((a, b) => a.time.localeCompare(b.time)).map(item => <BookingRow key={item.id} booking={item} onClick={() => onOpen(item)} />) : <EmptyState title="A clear schedule" text="Add a booking to get your day started." action={<button className="button secondary" onClick={onAdd}><Plus size={16} /> Add booking</button>} />}</div>
    <div className="section-heading upcoming-heading"><div><h2>Coming up</h2><p className="muted">Your next appointments</p></div><button className="text-button" onClick={() => onPage('Bookings')}>All bookings <ArrowRight size={15} /></button></div>
    <div className="panel">{upcoming.length ? upcoming.map(item => <BookingRow key={item.id} booking={item} onClick={() => onOpen(item)} />) : <EmptyState title="Nothing coming up" text="Upcoming appointments will appear here." />}</div>
  </div>
}

function Field({ label, required, children, hint }: { label: string; required?: boolean; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}{required && <b className="required"> *</b>}</span>{children}{hint && <small>{hint}</small>}</label>
}

function AddressAutocomplete({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([])
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle')
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const skipQueryForValue = useRef('')

  useEffect(() => {
    if (skipQueryForValue.current === value) {
      skipQueryForValue.current = ''
      return
    }
    const query = value.trim()
    if (query.length < 3) {
      setSuggestions([])
      setStatus('idle')
      setOpen(false)
      return
    }
    const controller = new AbortController()
    setSuggestions([])
    setStatus('idle')
    setOpen(true)
    const debounce = window.setTimeout(() => {
      void (async () => {
        setStatus('loading')
        try {
          const parameters = new URLSearchParams({ q: query, limit: '5', lang: 'en', lat: '43.6532', lon: '-79.3832' })
          const response = await fetch(`https://photon.komoot.io/api/?${parameters}`, { signal: controller.signal })
          if (!response.ok) throw new Error(`Address lookup returned ${response.status}`)
          const payload: unknown = await response.json()
          const results = photonAddressSuggestions(payload)
          setSuggestions(results)
          setStatus(results.length ? 'ready' : 'empty')
        } catch (error) {
          if (controller.signal.aborted) return
          console.error('Address suggestion lookup failed', error)
          setStatus('error')
        }
      })()
    }, 450)
    return () => {
      window.clearTimeout(debounce)
      controller.abort()
    }
  }, [value])

  useEffect(() => {
    if (!open) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [open])

  function chooseSuggestion(suggestion: AddressSuggestion) {
    skipQueryForValue.current = suggestion.label === value ? '' : suggestion.label
    onChange(suggestion.label)
    setSuggestions([])
    setStatus('idle')
    setOpen(false)
  }

  const showMenu = open && (status === 'loading' || status === 'empty' || status === 'error' || suggestions.length > 0)
  return <div className="address-autocomplete" ref={rootRef} onBlur={event => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <div className="address-autocomplete-input">
      <input
        type="text"
        value={value}
        onChange={event => onChange(event.target.value)}
        onFocus={() => { if (status !== 'idle') setOpen(true) }}
        onKeyDown={event => { if (event.key === 'Escape') setOpen(false) }}
        placeholder="Enter service address"
        autoComplete="street-address"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showMenu}
        aria-controls={showMenu ? 'service-address-suggestions' : undefined}
        aria-labelledby="service-address-label"
      />
      {showMenu && <div className="address-suggestion-menu" id="service-address-suggestions">
        {status === 'loading' && <p className="address-suggestion-message" role="status">Searching address suggestions…</p>}
        {status === 'error' && <p className="address-suggestion-message" role="status">Suggestions are unavailable right now. You can still enter the address manually.</p>}
        {status === 'empty' && <p className="address-suggestion-message" role="status">No suggestions found. You can still enter the address manually.</p>}
        {suggestions.length > 0 && <div role="listbox" aria-label="Address suggestions">
          {suggestions.map(suggestion => <button
            key={suggestion.id}
            type="button"
            className="address-suggestion-option"
            role="option"
            aria-selected="false"
            onPointerDown={event => event.preventDefault()}
            onClick={() => chooseSuggestion(suggestion)}
          >{suggestion.label}</button>)}
        </div>}
        {suggestions.length > 0 && <small className="address-suggestion-attribution">Powered by <a href="https://photon.komoot.io/" target="_blank" rel="noreferrer">Photon</a> and <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>.</small>}
      </div>}
    </div>
    <small className="address-autocomplete-note">Suggestions need internet. Manual address entry works offline.</small>
  </div>
}

function AppointmentDatePicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false)
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const date = value ? new Date(`${value}T12:00:00`) : new Date()
    return new Date(date.getFullYear(), date.getMonth(), 1)
  })
  const rootRef = useRef<HTMLDivElement>(null)
  const today = dateKey(new Date())
  const firstDay = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1)
  const calendarStart = new Date(firstDay)
  calendarStart.setDate(1 - ((firstDay.getDay() + 6) % 7))
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = new Date(calendarStart)
    day.setDate(calendarStart.getDate() + index)
    return day
  })

  useEffect(() => {
    if (!open) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  function toggleCalendar() {
    if (!open) {
      const date = value ? new Date(`${value}T12:00:00`) : new Date()
      setVisibleMonth(new Date(date.getFullYear(), date.getMonth(), 1))
    }
    setOpen(current => !current)
  }

  function shiftMonth(amount: number) {
    setVisibleMonth(current => new Date(current.getFullYear(), current.getMonth() + amount, 1))
  }

  function chooseDate(date: Date) {
    onChange(dateKey(date))
    setOpen(false)
  }

  return <div className="appointment-date-picker" ref={rootRef}>
    <button
      type="button"
      className="appointment-date-trigger"
      aria-label="Choose appointment date"
      aria-labelledby="appointment-date-label"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? 'appointment-date-calendar' : undefined}
      aria-required="true"
      onClick={toggleCalendar}
    >
      <span className="appointment-date-value">{value ? formatDate(value, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Choose date'}</span>
      <CalendarDays size={16} aria-hidden="true" />
    </button>
    {open && <div className="appointment-date-calendar" id="appointment-date-calendar" role="dialog" aria-label="Select appointment date">
      <div className="appointment-date-month-header">
        <button type="button" className="appointment-date-nav" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft size={17} /></button>
        <strong>{visibleMonth.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })}</strong>
        <button type="button" className="appointment-date-nav" aria-label="Next month" onClick={() => shiftMonth(1)}><ChevronRight size={17} /></button>
      </div>
      <div className="appointment-date-weekdays" aria-hidden="true">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => <span key={day}>{day}</span>)}
      </div>
      <div className="appointment-date-days">
        {days.map(day => {
          const key = dateKey(day)
          const selected = key === value
          const isToday = key === today
          return <button
            type="button"
            key={key}
            className={`appointment-date-day ${day.getMonth() !== visibleMonth.getMonth() ? 'outside-month' : ''} ${selected ? 'selected' : ''} ${isToday ? 'today' : ''}`}
            aria-label={day.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
            aria-pressed={selected}
            aria-current={isToday ? 'date' : undefined}
            onClick={() => chooseDate(day)}
          >{day.getDate()}</button>
        })}
      </div>
    </div>}
  </div>
}

function BookingModal({ form, editing, customers, error, onChange, onChooseCustomer, onSubmit, onClose }: {
  form: BookingForm; editing: Booking | null; customers: Customer[]
  error: string
  onChange: <K extends keyof BookingForm>(key: K, value: BookingForm[K]) => void
  onChooseCustomer: (id: string) => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void
}) {
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false)
  const [selectedPricePreset, setSelectedPricePreset] = useState('')
  const [step, setStep] = useState(0)
  const customerPickerRef = useRef<HTMLDivElement>(null)
  const modalContentRef = useRef<HTMLDivElement>(null)
  const steps = ['Customer & Vehicle', 'Pricing', 'Appointment']
  const setText = (key: keyof BookingForm) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => onChange(key, event.target.value as never)
  const years = Array.from({ length: new Date().getFullYear() + 2 - 2000 }, (_, index) => String(new Date().getFullYear() + 1 - index))
  const firstSlotMinutes = 9 * 60
  const lastSlotMinutes = 22 * 60
  const timeSlots = Array.from({ length: (lastSlotMinutes - firstSlotMinutes) / 30 + 1 }, (_, index) => {
    const totalMinutes = firstSlotMinutes + index * 30
    const hour = Math.floor(totalMinutes / 60)
    const minute = totalMinutes % 60
    const value = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
    return { value, label: timeOptionLabel(value) }
  })
  const availableTimes = editing?.time && !timeSlots.some(slot => slot.value === editing.time)
    ? [{ value: editing.time, label: `${timeOptionLabel(editing.time)} (existing)` }, ...timeSlots]
    : timeSlots
  const todayDate = dateKey(new Date())
  const tomorrowDate = new Date()
  tomorrowDate.setDate(tomorrowDate.getDate() + 1)
  const tomorrowKey = dateKey(tomorrowDate)
  const makeOptions = Array.from(new Set([...VEHICLE_MAKES, ...(form.make && form.make !== 'Other' && !VEHICLE_MAKES.includes(form.make as typeof VEHICLE_MAKES[number]) ? [form.make] : [])]))
  const modelOptions = VEHICLE_MAKES.includes(form.make as typeof VEHICLE_MAKES[number])
    ? VEHICLE_MODELS[form.make as typeof VEHICLE_MAKES[number]]
    : []
  const searchTerm = form.customerSearch.trim().toLowerCase()
  const normalizedSearch = normalizePhone(form.customerSearch)
  const matchingCustomers = customers.filter(customer =>
    !searchTerm || customer.name.toLowerCase().includes(searchTerm) ||
    customer.phone.toLowerCase().includes(searchTerm) ||
    (normalizedSearch.length > 0 && normalizePhone(customer.phone).includes(normalizedSearch))
  )
  const selectedCustomer = customers.find(customer => customer.id === form.customerId)
  useEffect(() => {
    if (!customerPickerOpen) return
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !customerPickerRef.current?.contains(event.target)) {
        setCustomerPickerOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick)
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [customerPickerOpen])
  useEffect(() => {
    modalContentRef.current?.parentElement?.scrollTo(0, 0)
  }, [step])
  function handleStepSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null
    const saveRequested = submitter instanceof HTMLButtonElement && submitter.value === 'save'
    if (step < steps.length - 1 && !saveRequested) {
      event.preventDefault()
      setStep(current => current + 1)
      return
    }
    onSubmit(event)
  }
  return <Modal title={editing ? 'Edit booking' : 'Add a booking'} onClose={onClose} wide contentRef={modalContentRef}>
    {error && <div className="alert form-alert" role="alert">{error}</div>}
    <form className="booking-form" onSubmit={handleStepSubmit}>
      <ol className="booking-stepper" aria-label="Booking steps">
        {steps.map((label, index) => <li key={label} className={index === step ? 'active' : index < step ? 'completed' : ''} aria-current={index === step ? 'step' : undefined}>
          <span className="booking-step-number">{index < step ? <Check size={12} /> : index + 1}</span><span className="booking-step-label">{label}</span>
        </li>)}
      </ol>
      {step === 0 && <>
      <div className="form-section-title"><span>01</span><div><strong>Customer & Vehicle</strong><small>Customer, vehicle, and service details</small></div></div>
      {customers.length > 0 && <div className="field">
        <span id="customer-profile-label">Choose customer profile</span>
        <div className="customer-picker" ref={customerPickerRef}>
          <button
            type="button"
            className="customer-picker-trigger"
            aria-label="Choose customer profile"
            aria-haspopup="listbox"
            aria-expanded={customerPickerOpen}
            aria-controls="customer-profile-options"
            onClick={() => setCustomerPickerOpen(open => !open)}
          >
            <span className="customer-picker-value">{selectedCustomer ? customerProfileLabel(selectedCustomer) : 'New customer'}</span>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
          {customerPickerOpen && <div className="customer-picker-menu">
            <div className="searchbox customer-picker-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search customer profiles"
                autoFocus
                value={form.customerSearch}
                onChange={setText('customerSearch')}
                onKeyDown={event => { if (event.key === 'Escape') setCustomerPickerOpen(false) }}
                placeholder="Search by name or phone"
              />
            </div>
            <div id="customer-profile-options" className="customer-picker-options" role="listbox" aria-label="Customer profiles">
              <button type="button" className={`customer-picker-option ${!form.customerId ? 'selected' : ''}`} role="option" aria-selected={!form.customerId} onClick={() => { onChooseCustomer(''); setCustomerPickerOpen(false) }}>
                <strong>New customer</strong><small>Create a new profile</small>
              </button>
              {matchingCustomers.map(item => <button
                key={item.id}
                type="button"
                className={`customer-picker-option ${form.customerId === item.id ? 'selected' : ''}`}
                role="option"
                aria-selected={form.customerId === item.id}
                onClick={() => { onChooseCustomer(item.id); setCustomerPickerOpen(false) }}
              >
                <strong>{customerDisplayName(item.name)}</strong><small>{customerPhoneLabel(item.phone)}</small>
              </button>)}
              {!matchingCustomers.length && <div className="customer-picker-empty">No matching customers</div>}
            </div>
          </div>}
        </div>
      </div>}
      <div className="form-grid two"><Field label="Customer name"><input value={form.customerName} onChange={setText('customerName')} autoFocus={!editing} placeholder="Optional" /></Field><Field label="Phone number"><input type="tel" value={form.phone} onChange={setText('phone')} placeholder="Optional" /></Field></div>
      <div className="form-grid vehicle-grid"><Field label="Year"><select value={form.year} onChange={setText('year')}><option value="">Year</option>{years.map(year => <option key={year} value={year}>{year}</option>)}</select></Field><Field label="Make" required><select value={form.make} onChange={event => { onChange('make', event.target.value); onChange('makeOther', ''); onChange('model', ''); onChange('modelOther', '') }} required><option value="">Make</option>{makeOptions.map(make => <option key={make} value={make}>{make}</option>)}<option value="Other">Other / not listed</option></select></Field><Field label="Model">{form.make === 'Other' || (!VEHICLE_MAKES.includes(form.make as typeof VEHICLE_MAKES[number]) && Boolean(form.make)) ? <input value={form.modelOther} onChange={setText('modelOther')} placeholder="Enter model (optional)" /> : <select value={form.model} onChange={event => { onChange('model', event.target.value); onChange('modelOther', '') }} disabled={!form.make}><option value="">Model</option>{modelOptions.map(model => <option key={model} value={model}>{model}</option>)}<option value="Other">Other / not listed</option></select>}</Field></div>
      {form.make === 'Other' && <Field label="Enter make" required><input value={form.makeOther} onChange={setText('makeOther')} required placeholder="Type vehicle make" /></Field>}
      {form.model === 'Other' && form.make !== 'Other' && <Field label="Enter model"><input value={form.modelOther} onChange={setText('modelOther')} placeholder="Type vehicle model (optional)" /></Field>}
      <div className="form-grid two"><Field label="Service type" required><select value={form.service} onChange={setText('service')}>{SERVICES.map(item => <option key={item}>{item}</option>)}</select></Field><Field label="Customer source" required><select value={form.source} onChange={setText('source')}>{SOURCES.map(item => <option key={item}>{item}</option>)}</select></Field></div>
      </>}
      {step === 1 && <>
      <div className="form-section-title"><span>02</span><div><strong>Pricing</strong><small>Choose a range or single price, then adjust the amount if needed</small></div></div>
      <div className="price-presets" aria-label="Quick price ranges">{PRICE_PRESETS.map(preset => <button
        key={preset.label}
        type="button"
        className={selectedPricePreset === preset.label ? 'selected' : ''}
        aria-pressed={selectedPricePreset === preset.label}
        onClick={() => { setSelectedPricePreset(preset.label); onChange('customPrice', preset.startingPrice) }}
      >{preset.label}</button>)}</div>
      <Field label="Single price"><select
        aria-label="Single price"
        value={!selectedPricePreset && SINGLE_PRICE_OPTIONS.some(price => price === form.customPrice) ? form.customPrice : ''}
        onChange={event => { setSelectedPricePreset(''); onChange('customPrice', event.target.value) }}
      ><option value="">Choose a price (optional)</option>{SINGLE_PRICE_OPTIONS.map(price => <option key={price} value={price}>${price}</option>)}</select></Field>
      <Field label="Custom price"><div className="money-input custom-price-input"><b>$</b><input type="number" min="0" step="0.01" value={form.customPrice} onChange={event => { setSelectedPricePreset(''); onChange('customPrice', event.target.value) }} placeholder="Optional" aria-label="Custom price" /></div></Field>
      <label className="item-tool-checkbox"><input type="checkbox" checked={form.itemToolNeeded} onChange={event => { onChange('itemToolNeeded', event.target.checked); if (!event.target.checked) onChange('itemToolVendor', '') }} /><span>Item tool needed</span></label>
      {form.itemToolNeeded && <Field label="Item tool supplier" required><select value={form.itemToolVendor} onChange={setText('itemToolVendor')} required><option value="">Supplier</option><option value="KeyDirect">KeyDirect</option><option value="Maple Leaf">Maple Leaf</option></select></Field>}
      </>}
      {step === 2 && <>
      <div className="form-section-title"><span>03</span><div><strong>Appointment</strong><small>When and where?</small></div></div>
      <div className="field address-field">
        <span id="service-address-label">Service address</span>
        <AddressAutocomplete value={form.address} onChange={value => onChange('address', value)} />
        <div className="address-field-tools">
          <div className="address-quick-options" aria-label="Address shortcuts">{ADDRESS_PRESETS.map(preset => <button key={preset.label} type="button" className={form.address === preset.address ? 'selected' : ''} aria-pressed={form.address === preset.address} onClick={() => onChange('address', preset.address)}>{preset.label}</button>)}</div>
        </div>
      </div>
      <div className="form-grid appointment-grid">
        <div className="field appointment-date-field">
          <span id="appointment-date-label">Appointment date <b className="required">*</b></span>
          <AppointmentDatePicker value={form.date} onChange={value => onChange('date', value)} />
          <div className="date-quick-options"><button type="button" className={form.date === todayDate ? 'selected' : ''} aria-pressed={form.date === todayDate} onClick={() => onChange('date', todayDate)}>Today</button><button type="button" className={form.date === tomorrowKey ? 'selected' : ''} aria-pressed={form.date === tomorrowKey} onClick={() => onChange('date', tomorrowKey)}>Tomorrow</button></div>
        </div>
        <Field label="Appointment time" required><div className="time-field-controls"><select aria-label="Appointment time" value={form.time} onChange={setText('time')} required><option value="">Time</option>{availableTimes.map(slot => <option key={slot.value} value={slot.value}>{slot.label}</option>)}</select><select aria-label="Time preference (optional)" value={form.timeQualifier} onChange={setText('timeQualifier')}><option value="">No preference</option><option value="Before">Before</option><option value="After">After</option></select></div></Field>
      </div>
      <Field label="Additional notes"><textarea className="notes-input" rows={4} value={form.notes} onChange={setText('notes')} placeholder="Optional details" /></Field>
      {editing?.history.length ? <div className="history-note"><Clock3 size={15} /> Previous appointments: {editing.history.map(item => `${formatDate(item.date)} at ${appointmentTime(item.time, item.timeQualifier)}`).join(' · ')}</div> : null}
      </>}
      <div className="form-actions">
        <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
        {step > 0 && <button type="button" className="button secondary" onClick={() => setStep(current => current - 1)}><ChevronLeft size={16} /> Back</button>}
        {step < steps.length - 1 && <button type="submit" className={`button ${editing ? 'secondary' : 'primary'}`} value="next">Next <ArrowRight size={16} /></button>}
        {editing && <button type="submit" className="button primary" value="save"><Check size={17} /> Save</button>}
        {!editing && step === steps.length - 1 && <button type="submit" className="button primary" value="create"><Check size={17} /> Create booking</button>}
      </div>
    </form>
  </Modal>
}

function Modal({ title, children, onClose, wide = false, contentRef }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean; contentRef?: Ref<HTMLDivElement> }) {
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}><div className="modal-header"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="Close"><X size={20} /></button></div><div className="modal-content" ref={contentRef}>{children}</div></section></div>
}

function BookingRow({ booking, onClick }: { booking: Booking; onClick: () => void }) {
  return <button className="booking-row" onClick={onClick}><div className="booking-time"><strong>{appointmentTime(booking.time, booking.timeQualifier)}</strong><span>{formatDate(booking.date, { month: 'short', day: 'numeric' })}</span></div><div className="booking-avatar">{customerInitials(booking.customerName)}</div><div className="booking-main"><strong>{customerDisplayName(booking.customerName)}</strong><span>{booking.year} {booking.make} {booking.model} <i>·</i> {booking.service}</span></div><StatusBadge status={booking.status} /><ChevronRight className="row-chevron" size={17} /></button>
}

function StatusBadge({ status }: { status: BookingStatus }) {
  return <span className={statusClass(status)}><span />{status}</span>
}

function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><CalendarDays size={20} /></div><strong>{title}</strong><p>{text}</p>{action}</div>
}

function BookingsPage({ bookings, toolPickups, search, setSearch, statusFilter, setStatusFilter, sourceFilter, setSourceFilter, serviceFilter, setServiceFilter, dateFilter, setDateFilter, onAdd, onEdit, onStatus }: {
  bookings: Booking[]; toolPickups: ToolPickupRecord[]; search: string; setSearch: (value: string) => void; statusFilter: string; setStatusFilter: (value: string) => void
  sourceFilter: string; setSourceFilter: (value: string) => void; serviceFilter: string; setServiceFilter: (value: string) => void; dateFilter: string; setDateFilter: (value: string) => void
  onAdd: () => void; onEdit: (booking: Booking) => void; onStatus: (booking: Booking, status: BookingStatus) => void
}) {
  const [openSwipe, setOpenSwipe] = useState<{ bookingId: string; direction: 'left' | 'right' | 'all' } | null>(null)
  useEffect(() => {
    if (!openSwipe) return
    const timeout = window.setTimeout(() => setOpenSwipe(null), 5000)
    return () => window.clearTimeout(timeout)
  }, [openSwipe])
  const today = dateKey(new Date())
  const tomorrowDate = new Date()
  tomorrowDate.setDate(tomorrowDate.getDate() + 1)
  const tomorrow = dateKey(tomorrowDate)
  const quickDate = dateFilter === today || dateFilter === tomorrow
  const advancedFilterCount = [statusFilter !== 'default' ? statusFilter : '', sourceFilter, serviceFilter, dateFilter && !quickDate ? dateFilter : ''].filter(Boolean).length
  const active = Boolean(search || advancedFilterCount || dateFilter)
  return <div><div className="page-heading"><div><p className="eyebrow">KEEP EVERY JOB IN ORDER</p><h1>Bookings</h1><p className="muted">Search, filter and manage your appointments.</p></div><button className="button primary desktop-only" onClick={onAdd}><Plus size={17} /> Add booking</button></div>
    <div className="toolbar">
      <div className="searchbox"><Search size={18} /><input placeholder="Search name, phone or vehicle…" value={search} onChange={event => setSearch(event.target.value)} /></div>
      <div className="booking-date-shortcuts" role="group" aria-label="Quick date filters">
        <button type="button" className={dateFilter === today ? 'selected' : ''} aria-pressed={dateFilter === today} onClick={() => setDateFilter(dateFilter === today ? '' : today)}>Today</button>
        <button type="button" className={dateFilter === tomorrow ? 'selected' : ''} aria-pressed={dateFilter === tomorrow} onClick={() => setDateFilter(dateFilter === tomorrow ? '' : tomorrow)}>Tomorrow</button>
      </div>
      <details className="booking-filters">
        <summary><Filter size={15} />Filters{advancedFilterCount > 0 && <span>{advancedFilterCount}</span>}</summary>
        <div className="booking-filter-controls">
          <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)} aria-label="Filter by status"><option value="default">New &amp; Rescheduled</option><option value="all">All statuses</option>{STATUSES.map(item => <option key={item}>{item}</option>)}</select>
          <select value={sourceFilter} onChange={event => setSourceFilter(event.target.value)} aria-label="Filter by source"><option value="">All sources</option>{SOURCES.map(item => <option key={item}>{item}</option>)}</select>
          <select value={serviceFilter} onChange={event => setServiceFilter(event.target.value)} aria-label="Filter by service"><option value="">All services</option>{SERVICES.map(item => <option key={item}>{item}</option>)}</select>
          <input type="date" value={dateFilter} onChange={event => { setDateFilter(event.currentTarget.value); event.currentTarget.closest('details')?.removeAttribute('open') }} aria-label="Filter by date" />
        </div>
      </details>
      {active && <button className="clear-filters" onClick={() => { setSearch(''); setStatusFilter('default'); setSourceFilter(''); setServiceFilter(''); setDateFilter('') }}>Clear</button>}
    </div>
    <div className="list-meta">{bookings.length} {bookings.length === 1 ? 'booking' : 'bookings'}{active ? ' found' : ''}</div>
    <div className="panel booking-list">{bookings.length ? bookings.map(item => <BookingListItem key={item.id} booking={item} toolPickup={toolPickups.find(pickup => pickup.bookingId === item.id)} actionsOpen={openSwipe?.bookingId === item.id ? openSwipe.direction : null} onActionsOpenChange={direction => setOpenSwipe(current => direction ? { bookingId: item.id, direction } : current?.bookingId === item.id ? null : current)} onEdit={() => onEdit(item)} onStatus={status => onStatus(item, status)} />) : <EmptyState title="No bookings found" text={active ? 'Try adjusting your search or filters.' : 'Your appointments will show up here.'} action={!active ? <button className="button secondary" onClick={onAdd}><Plus size={16} /> Add booking</button> : undefined} />}</div>
  </div>
}

function BookingListItem({ booking, toolPickup, actionsOpen, onActionsOpenChange, onEdit, onStatus }: { booking: Booking; toolPickup?: ToolPickupRecord; actionsOpen: 'left' | 'right' | 'all' | null; onActionsOpenChange: (direction: 'left' | 'right' | 'all' | null) => void; onEdit: () => void; onStatus: (status: BookingStatus) => void }) {
  const touchStartX = useRef<number | null>(null)
  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    touchStartX.current = event.changedTouches[0]?.clientX ?? null
  }
  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const startX = touchStartX.current
    touchStartX.current = null
    if (startX === null) return
    const endX = event.changedTouches[0]?.clientX
    if (endX !== undefined && Math.abs(endX - startX) > 40) onActionsOpenChange(endX < startX ? 'left' : 'right')
  }
  const visibleStatuses: readonly BookingStatus[] = actionsOpen === 'right'
    ? ['Cancelled', 'New', 'Completed']
    : STATUSES
  const phoneHref = booking.phone.trim() ? normalizePhone(booking.phone) : ''
  const callHref = phoneHref ? `tel:${phoneHref}` : ''
  const messageHref = phoneHref ? `sms:${phoneHref}` : ''
  const directionsHref = booking.address.trim() ? googleMapsDirectionsUrl(booking.address) : ''
  return <div className={`booking-entry ${toolPickup ? 'has-tool-pickup' : ''}`}>
    <div className={`booking-swipe-shell ${actionsOpen ? `actions-open actions-${actionsOpen}` : ''}`} onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd} onKeyDown={event => { if (event.key === 'Escape') onActionsOpenChange(null) }}>
      {actionsOpen && <div className={`booking-swipe-actions actions-${actionsOpen}`} role="group" aria-label="Booking actions">
        {(actionsOpen === 'right' || actionsOpen === 'all') && visibleStatuses.map(status => {
          const Icon = statusActionIcons[status]
          const actionLabel = status === 'Completed' ? 'Done' : status === 'Cancelled' ? 'Cancel' : status
          const onSelectStatus = () => { onStatus(status); onActionsOpenChange(null) }
          return <button type="button" key={status} className={`status-action ${statusClass(status)} ${status === booking.status ? 'current' : ''}`} aria-label={`Set status to ${actionLabel}`} title={actionLabel} aria-pressed={status === booking.status} onClick={onSelectStatus}>
            <Icon size={20} aria-hidden="true" />
          </button>
        })}
        {actionsOpen === 'left' && <>
          <a className={`status-action call-action${callHref ? '' : ' unavailable'}`} href={callHref || undefined} aria-disabled={!callHref} aria-label="Call customer" title="Call" onClick={event => { if (!callHref) event.preventDefault(); else onActionsOpenChange(null) }}>
            <Phone size={20} aria-hidden="true" />
          </a>
          <a className={`status-action message-action${messageHref ? '' : ' unavailable'}`} href={messageHref || undefined} aria-disabled={!messageHref} aria-label="Text customer" title="Text" onClick={event => { if (!messageHref) event.preventDefault(); else onActionsOpenChange(null) }}>
            <MessageCircle size={20} aria-hidden="true" />
          </a>
          <a className={`status-action navigation-action${directionsHref ? '' : ' unavailable'}`} href={directionsHref || undefined} target="_blank" rel="noreferrer" aria-disabled={!directionsHref} aria-label="Open directions to this booking in Google Maps" title="Navigate" onClick={event => { if (!directionsHref) event.preventDefault(); else onActionsOpenChange(null) }}>
            <Navigation size={20} aria-hidden="true" />
          </a>
        </>}
      </div>}
      <div className="booking-list-row">
        <button className="list-item-main" onClick={onEdit}><div className="booking-avatar">{customerInitials(booking.customerName)}</div><div className="booking-main"><strong>{customerDisplayName(booking.customerName)}</strong><span>{booking.phone && <>{booking.phone} <i>·</i> </>}{booking.year} {booking.make} {booking.model}</span><span className="list-detail">{formatDate(booking.date)} at {appointmentTime(booking.time, booking.timeQualifier)} <i>·</i> {booking.service}</span></div></button>
        <div className="list-item-side"><button type="button" className={`${statusClass(booking.status)} status-control`} aria-label={`Change status, currently ${booking.status}`} aria-expanded={Boolean(actionsOpen)} onClick={() => onActionsOpenChange(actionsOpen ? null : 'all')}><span />{booking.status}<ChevronDown size={12} /></button><strong>{booking.agreedPrice === null ? '—' : money(booking.agreedPrice)}</strong></div>
      </div>
    </div>
    {toolPickup && <div className="tool-pickup-record" role="note" aria-label={`Tool pickup needed from ${toolPickup.vendor}`}>
      <Package size={16} aria-hidden="true" />
      <span className="tool-pickup-copy"><strong>Tool pickup needed</strong><small>{toolPickup.year} {toolPickup.make} {toolPickup.model} · Before {formatDate(toolPickup.appointmentDate, { month: 'short', day: 'numeric' })} at {appointmentTime(toolPickup.appointmentTime)}</small></span>
      <b>{toolPickup.vendor}</b>
    </div>}
  </div>
}

function CalendarPage({ bookings, mode, setMode, date, setDate, onOpen, onAdd }: { bookings: Booking[]; mode: 'Month' | 'Week' | 'Day'; setMode: (mode: 'Month' | 'Week' | 'Day') => void; date: Date; setDate: (date: Date) => void; onOpen: (booking: Booking) => void; onAdd: () => void }) {
  const key = dateKey(date)
  const displayed = mode === 'Day' ? [new Date(date)] : mode === 'Week' ? Array.from({ length: 7 }, (_, index) => {
    const start = new Date(date)
    start.setDate(date.getDate() - ((date.getDay() + 6) % 7) + index)
    return start
  }) : []
  const monthStart = new Date(date.getFullYear(), date.getMonth(), 1)
  const calendarStart = new Date(monthStart)
  calendarStart.setDate(1 - ((monthStart.getDay() + 6) % 7))
  const monthDays = Array.from({ length: 42 }, (_, index) => { const day = new Date(calendarStart); day.setDate(calendarStart.getDate() + index); return day })
  const shift = (amount: number) => {
    const next = new Date(date)
    if (mode === 'Month') next.setMonth(next.getMonth() + amount)
    else next.setDate(next.getDate() + amount * (mode === 'Week' ? 7 : 1))
    setDate(next)
  }
  const title = mode === 'Month' ? date.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' }) :
    mode === 'Day' ? formatDate(key, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) :
      `${formatDate(dateKey(displayed[0]), { month: 'short', day: 'numeric' })} – ${formatDate(dateKey(displayed[6]), { month: 'short', day: 'numeric', year: 'numeric' })}`
  return <div><div className="page-heading"><div><p className="eyebrow">YOUR APPOINTMENTS AT A GLANCE</p><h1>Calendar</h1><p className="muted">Select an appointment to view or make changes.</p></div><button className="button primary desktop-only" onClick={onAdd}><Plus size={17} /> Add booking</button></div>
    <div className="calendar-toolbar"><div className="calendar-title-controls"><button className="icon-button" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft size={19} /></button><strong>{title}</strong><button className="icon-button" onClick={() => shift(1)} aria-label="Next"><ChevronRight size={19} /></button><button className="today-button" onClick={() => setDate(new Date())}>Today</button></div><div className="segmented">{(['Month', 'Week', 'Day'] as const).map(item => <button key={item} className={mode === item ? 'selected' : ''} onClick={() => setMode(item)}>{item}</button>)}</div></div>
    {mode === 'Month' ? <div className="calendar-month panel"><div className="weekday-row">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(item => <span key={item}>{item}</span>)}</div><div className="month-grid">{monthDays.map(day => { const dayKeyValue = dateKey(day); const items = bookings.filter(item => item.date === dayKeyValue).sort((a, b) => a.time.localeCompare(b.time)); return <div key={dayKeyValue} className={`month-cell ${day.getMonth() !== date.getMonth() ? 'outside' : ''} ${dayKeyValue === dateKey(new Date()) ? 'is-today' : ''}`}><button className="day-number" onClick={() => { setDate(day); setMode('Day') }}>{day.getDate()}</button>{items.slice(0, 2).map(item => <button key={item.id} className={`calendar-event event-${item.status.toLowerCase()}`} onClick={() => onOpen(item)}><b>{appointmentTime(item.time, item.timeQualifier)}</b> {customerDisplayName(item.customerName).split(' ')[0]}</button>)}{items.length > 2 && <button className="more-events" onClick={() => { setDate(day); setMode('Day') }}>+{items.length - 2} more</button>}</div>})}</div></div> :
      <div className={`calendar-agenda ${mode.toLowerCase()}`}>{displayed.map(day => { const dayKeyValue = dateKey(day); const items = bookings.filter(item => item.date === dayKeyValue).sort((a, b) => a.time.localeCompare(b.time)); return <section className="agenda-day" key={dayKeyValue}><div className="agenda-date"><strong>{day.toLocaleDateString('en-CA', { weekday: 'short' })}</strong><span className={dayKeyValue === dateKey(new Date()) ? 'today-circle' : ''}>{day.getDate()}</span></div><div className="agenda-list">{items.length ? items.map(item => <button key={item.id} className="agenda-event" onClick={() => onOpen(item)}><span className="agenda-time">{appointmentTime(item.time, item.timeQualifier)}</span><span className={`agenda-dot ${item.status.toLowerCase()}`} /><span><b>{customerDisplayName(item.customerName)}</b><small>{item.year} {item.make} {item.model} · {item.service}</small></span><StatusBadge status={item.status} /></button>) : <div className="agenda-empty">No appointments</div>}</div></section> })}</div>}
  </div>
}

function CustomersPage({ customers, bookings, onAdd, onOpen }: { customers: Customer[]; bookings: Booking[]; onAdd: () => void; onOpen: (customer: Customer) => void }) {
  const [query, setQuery] = useState('')
  const result = customers.filter(customer => `${customer.name} ${customer.phone}`.toLowerCase().includes(query.toLowerCase()))
  return <div><div className="page-heading"><div><p className="eyebrow">PEOPLE YOU HELP</p><h1>Customers</h1><p className="muted">Profiles can be searched by name or phone number.</p></div></div><div className="toolbar"><div className="searchbox"><Search size={18} /><input placeholder="Search customers…" value={query} onChange={event => setQuery(event.target.value)} /></div><button className="button primary customer-add-button" onClick={onAdd}><Plus size={16} /> Add customer</button><span className="customer-count">{customers.length} customers</span></div><div className="customer-grid">{result.map(customer => { const jobs = bookings.filter(item => item.customerId === customer.id); const done = jobs.filter(item => item.status === 'Completed'); return <button className="customer-card panel" key={customer.id} onClick={() => onOpen(customer)}><div className="customer-card-top"><div className="booking-avatar large">{customerInitials(customer.name)}</div><ChevronRight size={18} /></div><strong>{customerDisplayName(customer.name)}</strong><span>{customerPhoneLabel(customer.phone)}</span><div className="customer-stats"><span>{jobs.length} booking{jobs.length === 1 ? '' : 's'}</span><span>{money(done.reduce((sum, item) => sum + (item.agreedPrice ?? 0), 0))} revenue</span></div></button>})}{!result.length && <div className="panel customer-empty"><EmptyState title="No customers yet" text="Create a customer profile or add one while booking a job." action={<button className="button secondary" onClick={onAdd}><Plus size={16} /> Add customer</button>} /></div>}</div></div>
}

function CustomerModal({ customer, bookings, onOpen, onClose }: { customer: Customer; bookings: Booking[]; onOpen: (booking: Booking) => void; onClose: () => void }) {
  const complete = bookings.filter(item => item.status === 'Completed')
  const vehicles = Array.from(new Set(bookings.map(item => `${item.year} ${item.make} ${item.model}`)))
  return <Modal title="Customer profile" onClose={onClose}><div className="profile-header"><div className="booking-avatar large">{customerInitials(customer.name)}</div><div><h3>{customerDisplayName(customer.name)}</h3>{customer.phone ? <a href={`tel:${customer.phone}`}>{customer.phone}</a> : <span className="muted">No phone number</span>}</div></div><div className="profile-metrics"><div><strong>{complete.length}</strong><span>Completed jobs</span></div><div><strong>{money(complete.reduce((sum, item) => sum + (item.agreedPrice ?? 0), 0))}</strong><span>Historical revenue</span></div></div><div className="profile-section"><h4>Vehicles serviced</h4>{vehicles.length ? vehicles.map(item => <p key={item} className="vehicle-line">{item}</p>) : <p className="muted">No vehicle history yet.</p>}</div><div className="profile-section"><h4>Previous bookings</h4>{bookings.length ? bookings.map(item => <button className="profile-booking" key={item.id} onClick={() => onOpen(item)}><span><b>{formatDate(item.date)}</b><small>{item.year} {item.make} {item.model} · {item.service}</small></span><StatusBadge status={item.status} /></button>) : <p className="muted">No bookings yet.</p>}</div></Modal>
}

function ReportsPage({ bookings, revenue }: { bookings: Booking[]; revenue: (items: Booking[]) => number }) {
  const completed = bookings.filter(item => item.status === 'Completed')
  const today = dateKey(new Date())
  const month = today.slice(0, 7)
  const weekStartDate = new Date()
  weekStartDate.setDate(weekStartDate.getDate() - ((weekStartDate.getDay() + 6) % 7))
  const week = dateKey(weekStartDate)
  const weekEndDate = new Date(weekStartDate)
  weekEndDate.setDate(weekEndDate.getDate() + 7)
  const weekEnd = dateKey(weekEndDate)
  const sources = SOURCES.map(source => ({ source, jobs: bookings.filter(item => item.source === source), complete: completed.filter(item => item.source === source) }))
  const services = SERVICES.map(service => ({ service, count: bookings.filter(item => item.service === service).length }))
  const maxService = Math.max(1, ...services.map(item => item.count))
  return <div><div className="page-heading"><div><p className="eyebrow">UNDERSTAND YOUR BUSINESS</p><h1>Reports</h1><p className="muted">Revenue is calculated from completed jobs only.</p></div></div><div className="report-stats"><div className="report-total"><span>Total completed jobs</span><strong>{completed.length}</strong></div><div className="report-total"><span>Today’s revenue</span><strong>{money(revenue(completed.filter(item => item.date === today)))}</strong></div><div className="report-total"><span>This week</span><strong>{money(revenue(completed.filter(item => item.date >= week && item.date < weekEnd)))}</strong></div><div className="report-total"><span>This month</span><strong>{money(revenue(completed.filter(item => item.date.startsWith(month))))}</strong></div></div>
    <div className="report-columns"><section className="panel report-panel"><div className="section-heading inside"><div><h2>Revenue by source</h2><p className="muted">Completed job revenue and booking count</p></div></div>{sources.map(({ source, jobs, complete: sourceComplete }) => <div className="source-row" key={source}><div><strong>{source}</strong><span>{jobs.length} booking{jobs.length === 1 ? '' : 's'}</span></div><b>{money(revenue(sourceComplete))}</b></div>)}</section>
      <section className="panel report-panel"><div className="section-heading inside"><div><h2>Jobs by service</h2><p className="muted">All booking statuses</p></div></div>{services.map(({ service, count }) => <div className="service-row" key={service}><div><span>{service}</span><b>{count}</b></div><div className="bar-track"><span style={{ width: `${count / maxService * 100}%` }} /></div></div>)}</section></div>
    <section className="panel status-report"><div className="section-heading inside"><div><h2>Booking status</h2><p className="muted">All time booking totals</p></div></div><div className="status-report-grid">{STATUSES.map(status => <div key={status}><StatusBadge status={status} /><strong>{bookings.filter(item => item.status === status).length}</strong></div>)}</div></section>
  </div>
}

function MorePage({ lastBackup, backupHistory, onExport, onImport, onUploadBudget, onSaveToFiles, onClearBudget, onPage }: {
  lastBackup: string
  backupHistory: BackupHistoryEntry[]
  onExport: () => void
  onImport: (file?: File) => void
  onUploadBudget: (file?: File) => void
  onSaveToFiles: (entry: BackupHistoryEntry) => void
  onClearBudget: () => void
  onPage: (page: Page) => void
}) {
  const morePages: { name: 'Dashboard' | 'Calendar' | 'Reports' | 'Customers'; icon: typeof LayoutDashboard; description: string }[] = [
    { name: 'Dashboard', icon: LayoutDashboard, description: 'View today’s schedule and business overview.' },
    { name: 'Calendar', icon: CalendarDays, description: 'Review appointments by month, week, or day.' },
    { name: 'Reports', icon: BarChart3, description: 'See revenue, services, and booking totals.' },
    { name: 'Customers', icon: Phone, description: 'Manage customer profiles and contact details.' }
  ]
  return <div>
    <div className="page-heading"><div><p className="eyebrow">EXPLORE YOUR WORKSPACE</p><h1>More</h1><p className="muted">Open your dashboard tools and manage your local data.</p></div></div>
    <div className="settings-layout">
      <section className="panel settings-panel">
        <div className="settings-heading"><div className="settings-icon"><ArrowDownToLine size={19} /></div><div><h2>Backup & Restore</h2><p>Keep a safe copy of your customers and bookings.</p></div></div>
        <div className="backup-meta"><span>Last backup</span><strong>{lastBackup ? new Date(lastBackup).toLocaleString('en-CA') : 'No backup created yet'}</strong></div>
        <div className="settings-actions">
          <button className="button primary" onClick={onExport}><Download size={17} /> Export JSON backup</button>
          <label className="button secondary file-button"><Upload size={17} /> Restore from backup<input type="file" accept="application/json,.json" onChange={event => { void onImport(event.target.files?.[0]); event.target.value = '' }} /></label>
        </div>
        {backupHistory.length > 0 && <div className="backup-history">
          <div className="backup-history-heading"><strong>Automatic backups</strong><span>Last {backupHistory.length}</span></div>
          {backupHistory.map(entry => <div className="backup-history-row" key={entry.id}>
            <span>{new Date(entry.createdAt).toLocaleString('en-CA')}</span>
            <button type="button" onClick={() => onSaveToFiles(entry)}><Upload size={14} /> Save to Files</button>
          </div>)}
        </div>}
      </section>
      <section className="panel settings-panel budget-upload-panel">
        <div className="settings-heading compact"><div className="settings-icon muted-icon"><FileText size={18} /></div><div><h3>Upload Budget Data</h3><p>Replace the app’s budget records with the Records sheet from your Budget workbook.</p></div></div>
        <label className="button secondary file-button"><Upload size={17} /> Select Budget workbook<input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={event => { void onUploadBudget(event.target.files?.[0]); event.target.value = '' }} /></label>
        <button type="button" className="button secondary danger-button" onClick={onClearBudget}><Trash2 size={16} /> Clear Budget Data</button>
      </section>
    </div>
    <div className="more-grid">
      {morePages.map(({ name, icon: Icon, description }) => (
        <button key={name} className="more-link" onClick={() => onPage(name)}>
          <span className="more-link-icon"><Icon size={20} /></span>
          <span><strong>{name}</strong><small>{description}</small></span>
          <ArrowRight size={18} />
        </button>
      ))}
    </div>
  </div>
}
