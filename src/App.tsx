import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode, type Ref, type TouchEvent } from 'react'
import {
  ArrowDownToLine, ArrowRight, BarChart3, CalendarDays, Check,
  ChevronDown, ChevronLeft, ChevronRight, Clock3, Download, FileText, Filter, LayoutDashboard,
  MapPin, MessageCircle, Navigation, Package, Phone, Plus, Search, Settings, X, Upload
} from 'lucide-react'
import { getLastBackupDate, getRecords, newId, normalizePhone, replaceAllData, saveBooking, saveCustomer, setLastBackupDate } from './db'
import type { BackupData, Booking, BookingStatus, Customer, CustomerSource, ItemToolVendor, Page, ServiceType, TimeQualifier, ToolPickupRecord } from './types'
import { SERVICES, SOURCES, STATUSES } from './types'
import { VEHICLE_MAKES, VEHICLE_MODELS } from './vehicleCatalog'

const navigation: { name: Page; icon: typeof LayoutDashboard }[] = [
  { name: 'Dashboard', icon: LayoutDashboard },
  { name: 'Calendar', icon: CalendarDays },
  { name: 'Bookings', icon: FileText },
  { name: 'Reports', icon: BarChart3 },
  { name: 'Settings', icon: Settings }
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
function isBackupData(value: unknown): value is BackupData {
  if (!isObject(value) || value.version !== 1 || typeof value.exportedAt !== 'string' ||
    !Array.isArray(value.customers) || !Array.isArray(value.bookings)) return false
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
  const [page, setPage] = useState<Page>('Dashboard')
  const [bookings, setBookings] = useState<Booking[]>([])
  const [toolPickups, setToolPickups] = useState<ToolPickupRecord[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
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
      const data = await getRecords()
      setCustomers(data.customers.sort((a, b) => a.name.localeCompare(b.name)))
      setBookings(data.bookings.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)))
      setToolPickups(data.toolPickups.sort((a, b) => `${a.appointmentDate} ${a.appointmentTime}`.localeCompare(`${b.appointmentDate} ${b.appointmentTime}`)))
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
    const updated = { ...booking, status, updatedAt: new Date().toISOString() }
    const customer = customers.find(item => item.id === booking.customerId) ?? {
      id: booking.customerId, name: booking.customerName, phone: booking.phone, createdAt: booking.createdAt, updatedAt: new Date().toISOString()
    }
    try {
      await saveBooking(updated, customer)
      await reload()
      setToast(status === 'Completed' && !normalizePhone(booking.phone)
        ? 'Marked completed; no phone number available for review text'
        : `Marked ${status.toLowerCase()}`)
    } catch (reason) { setError(errorText(reason)) }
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
    const data: BackupData = { version: 1, exportedAt: new Date().toISOString(), customers, bookings }
    downloadFile(`autokey-express-backup-${today}.json`, JSON.stringify(data, null, 2), 'application/json')
    const savedAt = new Date().toISOString()
    try { await setLastBackupDate(savedAt) } catch (reason) { setError(errorText(reason)) }
    setLastBackup(savedAt)
    setToast('Backup exported')
  }
  function exportCsv() {
    const headers = ['Customer', 'Phone', 'Vehicle year', 'Make', 'Model', 'Service', 'Source', 'Item tool needed', 'Status', 'Date', 'Time', 'Address', 'Agreed price (CAD)', 'Notes']
    const rows = bookings.map(item => [customerDisplayName(item.customerName), item.phone, item.year, item.make, item.model, item.service, item.source, item.itemToolNeeded ? item.itemToolVendor ?? 'Yes' : 'No', item.status, item.date, item.time, item.address, item.agreedPrice ?? '', item.notes])
    const csv = [headers, ...rows].map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n')
    downloadFile(`autokey-express-bookings-${today}.csv`, csv, 'text/csv;charset=utf-8')
    setToast('Bookings exported')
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
              {page === 'Settings' && <SettingsPage lastBackup={lastBackup} onExport={exportBackup} onCsv={exportCsv} onImport={importBackup} />}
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
            onPointerDown={event => {
              event.preventDefault()
              chooseSuggestion(suggestion)
            }}
            onClick={event => {
              if (event.detail === 0) chooseSuggestion(suggestion)
            }}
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
    if (step < steps.length - 1) {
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
          {editing && form.address.trim() && <a className="address-directions" href={googleMapsDirectionsUrl(form.address)} target="_blank" rel="noreferrer" aria-label="Open directions to the service address in Google Maps"><MapPin size={14} /> Directions</a>}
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
        <button type="submit" className="button primary">{step < steps.length - 1 ? <>Next <ArrowRight size={16} /></> : <><Check size={17} /> {editing ? 'Save changes' : 'Create booking'}</>}</button>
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
  const reviewMessageHref = phoneHref ? `sms:${phoneHref}?body=${encodeURIComponent(reviewRequestMessage)}` : ''
  const directionsHref = booking.address.trim() ? googleMapsDirectionsUrl(booking.address) : ''
  return <div className={`booking-entry ${toolPickup ? 'has-tool-pickup' : ''}`}>
    <div className={`booking-swipe-shell ${actionsOpen ? `actions-open actions-${actionsOpen}` : ''}`} onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd} onKeyDown={event => { if (event.key === 'Escape') onActionsOpenChange(null) }}>
      {actionsOpen && <div className={`booking-swipe-actions actions-${actionsOpen}`} role="group" aria-label="Booking actions">
        {(actionsOpen === 'right' || actionsOpen === 'all') && visibleStatuses.map(status => {
          const Icon = statusActionIcons[status]
          const actionLabel = status === 'Completed' ? 'Done' : status === 'Cancelled' ? 'Cancel' : status
          const prepareReviewText = actionsOpen === 'right' && status === 'Completed' && booking.status !== 'Completed' && reviewMessageHref
          const onSelectStatus = () => { onStatus(status); onActionsOpenChange(null) }
          if (prepareReviewText) return <a key={status} className={`status-action ${statusClass(status)}`} href={reviewMessageHref} aria-label="Mark done and open review text" title="Done" onClick={onSelectStatus}>
            <Icon size={20} aria-hidden="true" />
          </a>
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

function SettingsPage({ lastBackup, onExport, onCsv, onImport }: { lastBackup: string; onExport: () => void; onCsv: () => void; onImport: (file?: File) => void }) {
  return <div>
    <div className="page-heading"><div><p className="eyebrow">YOUR DATA, YOUR DEVICE</p><h1>Settings</h1><p className="muted">Manage your local data and application preferences.</p></div></div>
    <div className="settings-layout">
      <section className="panel settings-panel">
        <div className="settings-heading"><div className="settings-icon"><ArrowDownToLine size={19} /></div><div><h2>Backup & restore</h2><p>Keep a safe copy of your customers and bookings.</p></div></div>
        <div className="backup-meta"><span>Last backup</span><strong>{lastBackup ? new Date(lastBackup).toLocaleString('en-CA') : 'No backup created yet'}</strong></div>
        <div className="settings-actions">
          <button className="button primary" onClick={onExport}><Download size={17} /> Export JSON backup</button>
          <label className="button secondary file-button"><Upload size={17} /> Restore from backup<input type="file" accept="application/json,.json" onChange={event => { void onImport(event.target.files?.[0]); event.target.value = '' }} /></label>
        </div>
        <div className="settings-divider" />
        <div className="settings-heading compact"><div className="settings-icon muted-icon"><FileText size={18} /></div><div><h3>Bookings spreadsheet</h3><p>Export your bookings in a format you can open in spreadsheet apps.</p></div></div>
        <button className="button secondary" onClick={onCsv}><Download size={16} /> Export bookings to CSV</button>
      </section>
    </div>
  </div>
}
