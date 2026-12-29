import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  BarChart3, ChevronLeft, ChevronRight, Download, LayoutDashboard,
  Mic, Moon, Plus, ReceiptText, Search, Settings as SettingsIcon, Sun, Trash2, WalletCards,
  X, Pencil, Sparkles, LogOut,
} from 'lucide-react'
import {
  BarChart, Bar, CartesianGrid, LineChart, Line, PieChart, Pie, Cell,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  applyExtraction, createExtractionGate, createReviewDraft, requestExtraction,
  requestTranscription, saveReviewBatch, validateReviewDraft,
} from './transactionExtraction.js'
import { createHoldToTalkController, isAudioCaptureSupported } from './holdToTalk.js'
import { createTransactionRevision } from './transactionRevision.js'

const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']
const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--brand-strong)', 'var(--muted)']
const navItems = [
  { id: 'dashboard', label: 'Overview', mobileLabel: 'Home', icon: LayoutDashboard },
  { id: 'transactions', label: 'Transactions', mobileLabel: 'Entries', icon: ReceiptText },
  { id: 'analytics', label: 'Analytics', mobileLabel: 'Insights', icon: BarChart3 },
  { id: 'settings', label: 'Settings', mobileLabel: 'Settings', icon: SettingsIcon },
]
const mobileSlotMap = { dashboard: 0, transactions: 1, analytics: 3, settings: 4 }

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return undefined
    const handle = (event) => setReduced(event.matches)
    query.addEventListener('change', handle)
    return () => query.removeEventListener('change', handle)
  }, [])
  return reduced
}

const formatMoney = (paise, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(paise / 100)
const todayIso = () => new Date().toISOString().slice(0, 10)

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'include', ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers } })
  if (response.status === 401) throw new Error('AUTH_REQUIRED')
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || 'Request failed')
  }
  return response
}

function Login({ onLogin }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setLoading(true); setError('')
    try {
      await api('/api/auth', { method: 'POST', body: JSON.stringify({ password }) })
      onLogin()
    } catch (err) { setError(err.message === 'Incorrect password' ? err.message : 'Unable to sign in') }
    finally { setLoading(false) }
  }
  return (
    <main className="login-shell">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-mark"><img src="/icon.svg" alt="" /></div>
        <h1>Xpensivee</h1>
        <p>Private expense tracker</p>
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Application password" autoFocus />
        {error && <div className="error-text">{error}</div>}
        <button className="primary-button" disabled={loading}>{loading ? 'Signing in...' : 'Open tracker'}</button>
      </form>
    </main>
  )
}

function EmptyState({ text = 'Your first entry will show up here.', onAction, actionLabel = 'Add transaction' }) {
  return (
    <div className="empty-state">
      <ReceiptText size={28} />
      <span>{text}</span>
      {onAction && <button className="secondary-button empty-action" onClick={onAction}>{actionLabel}</button>}
    </div>
  )
}

function PageSkeleton({ variant = 'dashboard' }) {
  return (
    <div className={`page-stack page-skeleton ${variant}`} role="status" aria-label={`Loading ${variant}`} aria-busy="true">
      <span className="skeleton-title" />
      {variant === 'dashboard' && <><span className="skeleton-hero" /><div className="skeleton-panels"><span /><span /></div></>}
      {variant === 'analytics' && <div className="skeleton-panels"><span /><span /></div>}
      {variant === 'transactions' && <div className="skeleton-rows">{Array.from({ length: 5 }, (_, index) => <span key={index} />)}</div>}
      <span className="sr-only">Loading content</span>
    </div>
  )
}

function TransactionRow({ item, currency, onEdit, onDelete, isNew = false, index = 0 }) {
  return (
    <div
      className={`transaction-row${isNew ? ' is-new' : ''}`}
      style={{ '--row-delay': `${Math.min(index, 6) * 40}ms` }}
    >
      <div className={`category-dot ${item.type === 'income' ? 'income' : ''}`}>{item.category?.charAt(0) || 'O'}</div>
      <div className="transaction-main">
        <strong>{item.title}</strong>
        <span>{item.category} · {new Date(item.transactionDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
      </div>
      <div className={`transaction-amount ${item.type}`}>
        {item.type === 'income' ? '+' : '-'}{formatMoney(item.amountPaise, currency)}
      </div>
      <button className="icon-button row-action" aria-label={`Edit ${item.title}`} onClick={() => onEdit(item)}><Pencil size={15} /></button>
      <button className="icon-button row-action danger" aria-label={`Delete ${item.title}`} onClick={() => onDelete(item)}><Trash2 size={15} /></button>
    </div>
  )
}

function Dashboard({ currency, onEdit, onDelete, onAdd, revision, reducedMotion }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [newIds, setNewIds] = useState(() => new Set())
  const knownIdsRef = useRef(null)
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  useEffect(() => {
    const controller = new AbortController()
    api('/api/dashboard', { signal: controller.signal }).then((response) => response.json()).then((nextData) => {
      const nextIds = (nextData.recent || []).map((row) => row._id)
      if (knownIdsRef.current) {
        const added = nextIds.filter((id) => !knownIdsRef.current.has(id))
        if (added.length) setNewIds(new Set(added))
      }
      knownIdsRef.current = new Set(nextIds)
      setData(nextData)
      setError('')
    }).catch((err) => { if (err.name !== 'AbortError') setError(err.message) })
    return () => controller.abort()
  }, [revision, revisionNumber])
  if (error && !data) return <div className="page-stack"><div className="error-banner" role="alert">{error}</div></div>
  if (!data) return <PageSkeleton />
  const categorySpend = data.categoryRows.reduce((total, row) => total + row.amountPaise, 0)
  const months = data.monthlyRows.map((row) => ({
    name: new Date(row.year, row.month - 1).toLocaleDateString('en-IN', { month: 'short' }),
    amount: row.amountPaise / 100,
  }))
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}>
        <div><p>Your money, at a glance</p><h1>Overview</h1></div>
      </header>
      {error && <div className="error-banner" role="alert">Could not refresh the latest totals. Showing the last saved view.</div>}
      <section className="balance-hero glass-surface reveal" style={{ '--stagger': '50ms' }} aria-label="Balance summary">
        <div className="balance-hero-top">
          <div><span className="balance-label">Available balance</span><strong className="balance-amount">{formatMoney(data.balance, currency)}</strong></div>
          <div className="balance-mark"><WalletCards size={23} /></div>
        </div>
        <div className="balance-details">
          <div><span>Income this month</span><strong className="positive">{formatMoney(data.monthIncome, currency)}</strong></div>
          <div><span>Spent this month</span><strong className="negative">{formatMoney(data.monthExpense, currency)}</strong></div>
          <div><span>Spent today</span><strong>{formatMoney(data.todayExpense, currency)}</strong></div>
        </div>
      </section>
      <div className="dashboard-grid">
        <section className="chart-section editorial-card reveal" style={{ '--stagger': '110ms' }}>
          <div className="panel-head"><div><span>Spending trend</span><small>Last 6 months</small></div></div>
          {months.length ? (
            <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={months} barCategoryGap="36%" margin={{ top: 8, right: 6, bottom: 0, left: -24 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--muted)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }} axisLine={false} tickLine={false} />
                <Tooltip wrapperClassName="chart-tooltip" allowEscapeViewBox={{ x: false, y: true }} cursor={{ fill: 'var(--panel-2)', radius: 8 }} formatter={(value) => formatMoney(value * 100, currency)} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16, color: 'var(--text)' }} />
                <Bar dataKey="amount" fill="var(--brand)" maxBarSize={42} radius={[10, 10, 4, 4]} isAnimationActive={!reducedMotion} animationDuration={520} animationEasing="ease-out" />
              </BarChart>
            </ResponsiveContainer></div>
          ) : <EmptyState text="Log an expense to start your spending trend." />}
        </section>
        <section className="category-section editorial-card reveal" style={{ '--stagger': '160ms' }}>
          <div className="panel-head"><div><span>By category</span><small>This month</small></div></div>
          {data.categoryRows.length ? (
            <>
              <div className="category-chart"><ResponsiveContainer width="100%" height="100%">
                <PieChart><Pie data={data.categoryRows} dataKey="amountPaise" nameKey="category" innerRadius={48} outerRadius={70} paddingAngle={3} isAnimationActive={!reducedMotion} animationDuration={560} animationEasing="ease-out">
                  {data.categoryRows.map((row, index) => <Cell key={row.category} fill={colors[index % colors.length]} />)}
                </Pie><Tooltip formatter={(value) => formatMoney(value, currency)} wrapperClassName="chart-tooltip" contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16, color: 'var(--text)' }} /></PieChart>
              </ResponsiveContainer><div className="category-center"><span>Spent this month</span><strong>{formatMoney(categorySpend, currency)}</strong></div></div>
              <div className="category-list">{data.categoryRows.slice(0, 5).map((row, index) => (
                <div key={row.category}><span><i style={{ background: colors[index % colors.length] }} />{row.category}</span><strong>{formatMoney(row.amountPaise, currency)}</strong></div>
              ))}</div>
            </>
          ) : <EmptyState text="No expenses this month" />}
        </section>
      </div>
      <section className="recent-section reveal" style={{ '--stagger': '210ms' }}>
        <div className="panel-head"><div><span>Recent transactions</span><small>Latest activity</small></div></div>
        <div className="transaction-group">
          {data.recent.length ? data.recent.map((item, index) => (
            <TransactionRow
              key={item._id}
              item={item}
              currency={currency}
              onEdit={onEdit}
              onDelete={onDelete}
              isNew={newIds.has(item._id)}
              index={index}
            />
          )) : <EmptyState text="Your first entry will show up here." onAction={onAdd} />}
        </div>
      </section>
    </div>
  )
}

function Transactions({ currency, onEdit, onDelete, revision }) {
  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [pageState, setPageState] = useState(() => ({ page: 1, revision: revision.getSnapshot() }))
  const [filters, setFilters] = useState({ search: '', type: '', category: '', from: '', to: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [newIds, setNewIds] = useState(() => new Set())
  const knownIdsRef = useRef(null)
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  const page = pageState.revision === revisionNumber ? pageState.page : 1
  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ page, limit: '20', ...filters })
    api(`/api/transactions?${params}`, { signal: controller.signal }).then((response) => response.json()).then((data) => {
      const nextIds = (data.items || []).map((row) => row._id)
      if (knownIdsRef.current) {
        const added = nextIds.filter((id) => !knownIdsRef.current.has(id))
        if (added.length) setNewIds(new Set(added))
      }
      knownIdsRef.current = new Set(nextIds)
      setItems(data.items); setTotal(data.total)
      setError('')
      setLoading(false)
    }).catch((err) => { if (err.name !== 'AbortError') { setError(err.message); setLoading(false) } })
    return () => controller.abort()
  }, [page, filters, revisionNumber])
  const pages = Math.max(1, Math.ceil(total / 20))
  function updateFilter(key, value) {
    knownIdsRef.current = null
    setNewIds(new Set())
    setLoading(true)
    setPageState({ page: 1, revision: revisionNumber })
    setFilters((current) => ({ ...current, [key]: value }))
  }
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}><div><p>Money log</p><h1>Transactions</h1></div></header>
      <section className="filter-bar reveal" style={{ '--stagger': '45ms' }}>
        <label className="search-box"><Search size={17} /><input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search transactions" /></label>
        <select value={filters.type} onChange={(event) => updateFilter('type', event.target.value)}><option value="">All types</option><option value="expense">Expenses</option><option value="income">Income</option></select>
        <select value={filters.category} onChange={(event) => updateFilter('category', event.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category}>{category}</option>)}</select>
        <input type="date" value={filters.from} onChange={(event) => updateFilter('from', event.target.value)} aria-label="From date" />
        <input type="date" value={filters.to} onChange={(event) => updateFilter('to', event.target.value)} aria-label="To date" />
      </section>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <section className="transaction-list transaction-group reveal" style={{ '--stagger': '90ms' }}>
        {loading ? <PageSkeleton variant="transactions" /> : items.length ? items.map((item, index) => (
          <TransactionRow
            key={item._id}
            item={item}
            currency={currency}
            onEdit={onEdit}
            onDelete={onDelete}
            isNew={newIds.has(item._id)}
            index={index}
          />
        )) : <EmptyState text="No transactions match these filters" />}
        {total > 0 && <div className="pagination">
          <span>{(page - 1) * 20 + 1}-{Math.min(page * 20, total)} of {total}</span>
          <button className="icon-button" disabled={page === 1} onClick={() => { knownIdsRef.current = null; setLoading(true); setPageState({ page: page - 1, revision: revisionNumber }) }}><ChevronLeft size={18} /></button>
          <button className="icon-button" disabled={page >= pages} onClick={() => { knownIdsRef.current = null; setLoading(true); setPageState({ page: page + 1, revision: revisionNumber }) }}><ChevronRight size={18} /></button>
        </div>}
      </section>
    </div>
  )
}

function Analytics({ currency, revision, reducedMotion }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  useEffect(() => {
    const controller = new AbortController()
    api('/api/analytics', { signal: controller.signal }).then((response) => response.json()).then((nextData) => {
      setData(nextData)
      setError('')
    }).catch((err) => { if (err.name !== 'AbortError') setError(err.message) })
    return () => controller.abort()
  }, [revision, revisionNumber])
  if (error && !data) return <div className="page-stack"><div className="error-banner" role="alert">{error}</div></div>
  if (!data) return <PageSkeleton variant="analytics" />
  const daily = data.daily.map((row) => ({ ...row, expense: row.expense / 100, income: row.income / 100 }))
  const monthly = data.monthly.map((row) => ({ ...row, expense: row.expense / 100, income: row.income / 100 }))
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}><div><p>Insights</p><h1>Analytics</h1></div></header>
      {error && <div className="error-banner" role="alert">Could not refresh analytics. Showing the last saved view.</div>}
      <div className="analytics-grid">
        <section className="analytics-panel editorial-card reveal" style={{ '--stagger': '50ms' }}>
          <div className="panel-head"><div><span>Income vs expense</span><small>Monthly</small></div></div>
          {monthly.length ? <div className="analytics-chart"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthly} barCategoryGap="28%" margin={{ top: 8, right: 4, bottom: 0, left: -25 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="month" tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }} axisLine={false} tickLine={false} />
              <Tooltip wrapperClassName="chart-tooltip" allowEscapeViewBox={{ x: false, y: true }} formatter={(value) => formatMoney(value * 100, currency)} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16, color: 'var(--text)' }} />
              <Bar dataKey="income" fill="var(--income)" maxBarSize={36} radius={[9, 9, 3, 3]} isAnimationActive={!reducedMotion} animationDuration={520} animationEasing="ease-out" />
              <Bar dataKey="expense" fill="var(--expense)" maxBarSize={36} radius={[9, 9, 3, 3]} isAnimationActive={!reducedMotion} animationDuration={520} animationEasing="ease-out" />
            </BarChart>
          </ResponsiveContainer></div> : <EmptyState />}
        </section>
        <section className="analytics-panel editorial-card reveal" style={{ '--stagger': '105ms' }}>
          <div className="panel-head"><div><span>Daily expenditure</span><small>Recent activity</small></div></div>
          {daily.length ? <div className="analytics-chart"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={daily} margin={{ top: 8, right: 8, bottom: 0, left: -25 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="date" hide />
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }} axisLine={false} tickLine={false} />
              <Tooltip wrapperClassName="chart-tooltip" allowEscapeViewBox={{ x: false, y: true }} formatter={(value) => formatMoney(value * 100, currency)} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16, color: 'var(--text)' }} />
              <Line type="monotone" dataKey="expense" stroke="var(--expense)" strokeWidth={2.5} dot={false} isAnimationActive={!reducedMotion} animationDuration={580} animationEasing="ease-out" />
            </LineChart>
          </ResponsiveContainer></div> : <EmptyState />}
        </section>
        <section className="analytics-category editorial-card reveal" style={{ '--stagger': '160ms' }}>
          <div className="panel-head"><div><span>Category breakdown</span><small>All recorded spending</small></div></div>
          {data.category.length ? data.category.map((row, index) => (
            <div className="category-progress" key={row.category}>
              <div><span><i style={{ background: colors[index % colors.length] }} />{row.category}</span><strong>{formatMoney(row.amountPaise, currency)}</strong></div>
              <div className="progress-track"><b style={{ width: `${Math.max(5, row.amountPaise / data.category[0].amountPaise * 100)}%`, background: colors[index % colors.length] }} /></div>
            </div>
          )) : <EmptyState />}
        </section>
      </div>
    </div>
  )
}

function Settings({ currency, setCurrency, theme, setTheme, onLogout }) {
  async function exportCsv() {
    const response = await api('/api/export')
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'xpensivee-transactions.csv'
    anchor.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}><div><p>Preferences</p><h1>Settings</h1></div></header>
      <section className="settings-list reveal" style={{ '--stagger': '50ms' }}>
        <div className="settings-row"><div><strong>Theme</strong><span>Choose your preferred appearance</span></div>
          <div className="segmented"><button className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}><Moon size={16} />Dark</button><button className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}><Sun size={16} />Light</button></div>
        </div>
        <div className="settings-row"><div><strong>Currency</strong><span>Used throughout the application</span></div>
          <select value={currency} onChange={(event) => setCurrency(event.target.value)}><option value="INR">INR · ₹</option><option value="USD">USD · $</option><option value="EUR">EUR · €</option></select>
        </div>
        <div className="settings-row"><div><strong>AI provider</strong><span>Groq or Gemini, configured by server environment</span></div><span className="status-pill">Server configured</span></div>
        <button className="settings-row settings-button" onClick={exportCsv}><div><strong>Export data</strong><span>Download all transactions as CSV</span></div><Download size={20} /></button>
        <button className="settings-row settings-button" onClick={onLogout}><div><strong>Lock application</strong><span>Clear the current session</span></div><LogOut size={20} /></button>
      </section>
      <section className="app-info"><div className="brand-mark small"><WalletCards size={20} /></div><div><strong>Xpensivee</strong><span>Personal finance tracker · Mobile PWA</span></div></section>
    </div>
  )
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error('Could not read the audio recording.'))
    reader.readAsDataURL(blob)
  })
}

function AddModal({ item, onClose, onSaved }) {
  const [mode, setMode] = useState(item ? 'manual' : 'manual')
  const [closing, setClosing] = useState(false)
  const voiceSupported = isAudioCaptureSupported()
  const [listening, setListening] = useState(false)
  const [voiceStage, setVoiceStage] = useState('idle')
  const [audioLevel, setAudioLevel] = useState(0)
  const [text, setText] = useState('')
  const [sourceTranscript, setSourceTranscript] = useState('')
  const [confidenceWarning, setConfidenceWarning] = useState('')
  const [pendingAudio, setPendingAudio] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const extractionGate = useMemo(() => createExtractionGate(), [])
  const saveGate = useMemo(() => createExtractionGate(), [])
  const [drafts, setDrafts] = useState([])
  const [batchSaving, setBatchSaving] = useState(false)
  const activePointer = useRef(null)
  const closeTimerRef = useRef(null)

  const requestClose = useCallback(() => {
    if (closing || batchSaving) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) { onClose(); return }
    setClosing(true)
    closeTimerRef.current = window.setTimeout(() => onClose(), 170)
  }, [closing, batchSaving, onClose])

  useEffect(() => () => { if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current) }, [])

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])
  const [voiceController] = useState(() => createHoldToTalkController({
    onRecording: (active) => {
      setListening(active)
      if (active) {
        setPendingAudio(null)
        setVoiceStage('listening')
      }
    },
    onLevel: setAudioLevel,
    onError: (message) => {
      setError(message)
      if (message) setVoiceStage('idle')
    },
    onComplete: (capture) => {
      setVoiceStage('transcribing')
      setPendingAudio(capture)
    },
  }))
  const [preview, setPreview] = useState(item ? {
    amount: (item.amountPaise / 100).toFixed(2),
    type: item.type,
    title: item.title,
    category: item.category,
    description: item.description || '',
    transactionDate: new Date(item.transactionDate).toISOString().slice(0, 10),
  } : {
    amount: '',
    type: 'expense',
    title: '',
    category: 'Food & Dining',
    description: '',
    transactionDate: todayIso(),
  })

  function update(key, value) { setPreview((current) => ({ ...current, [key]: value })) }

  useEffect(() => {
    voiceController.activate()
    return () => voiceController.cancel()
  }, [voiceController])

  function pressMicrophone(event) {
    if (!voiceSupported) return
    if (event.isPrimary === false || activePointer.current !== null) return
    if (event.button !== undefined && event.button !== 0) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    if (event.pointerId !== undefined) {
      activePointer.current = event.pointerId
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
    }
    voiceController.press()
  }

  function releaseMicrophone(event) {
    if (event?.pointerId !== undefined && activePointer.current !== event.pointerId) return
    activePointer.current = null
    voiceController.release()
  }

  function cancelMicrophone(event) {
    if (event?.pointerId !== undefined && activePointer.current !== event.pointerId) return
    activePointer.current = null
    voiceController.cancelRecording()
  }

  function handleMicrophoneKeyDown(event) {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (!event.repeat) voiceController.press()
  }

  function handleMicrophoneKeyUp(event) {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    voiceController.release()
  }

  const extractText = useCallback(async (value, options = {}) => {
    if (!extractionGate.begin()) return
    const description = String(value || '').trim()
    if (!description) { extractionGate.finish(); setError('Describe the transaction first'); return }
    setLoading(true); setError(''); setVoiceStage('extracting')
    try {
      const extracted = await requestExtraction(description, (path, reqOptions) => api(path, {
        ...reqOptions,
        signal: AbortSignal.timeout(15000),
      }))
      setSourceTranscript(description)
      if (options.forceReview || extracted.length > 1) {
        setDrafts(extracted.map((entry) => createReviewDraft(entry, { lowConfidence: options.lowConfidence })))
        setMode('review')
      } else {
        const transaction = extracted[0]
        const result = applyExtraction({}, transaction)
        setPreview((current) => {
          const applied = applyExtraction(current, transaction).preview
          return {
            ...applied,
            type: transaction.type || '',
            transactionDate: transaction.transactionDate || '',
          }
        })
        setMode('manual')
        if (!result.complete || transaction.needsReview) setError('Some details could not be identified. Review the form before saving.')
      }
    } catch (err) {
      const message = err.name === 'TimeoutError' || err.name === 'AbortError'
        ? 'Extraction took too long. Check your connection and try again.'
        : err.message === 'AUTH_REQUIRED'
          ? 'Please sign in again.'
          : err.message === 'Failed to fetch' || err instanceof TypeError
            ? 'Could not reach the extraction service. Check your connection and try again.'
            : err.message || 'Could not extract this transaction. Try again.'
      setError(message)
    } finally {
      extractionGate.finish()
      setLoading(false)
      setVoiceStage('idle')
    }
  }, [extractionGate])

  const processAudio = useCallback(async (capture) => {
    if (!capture?.blob) return
    setLoading(true)
    setError('')
    setConfidenceWarning('')
    setVoiceStage('transcribing')
    try {
      const audioBase64 = await blobToBase64(capture.blob)
      const result = await requestTranscription(audioBase64, capture.mimeType, (path, options) => api(path, {
        ...options,
        signal: AbortSignal.timeout(22000),
      }))
      setText(result.transcript)
      setSourceTranscript(result.transcript)
      setConfidenceWarning(result.lowConfidence ? (result.confidenceReason || 'Please double-check the transcript and amounts before saving.') : '')
      setLoading(false)
      await extractText(result.transcript, { forceReview: true, lowConfidence: result.lowConfidence })
    } catch (err) {
      const message = err.name === 'TimeoutError' || err.name === 'AbortError'
        ? 'Transcription took too long. Check your connection and try again.'
        : err.message === 'AUTH_REQUIRED'
          ? 'Please sign in again.'
          : err.message === 'Failed to fetch' || err instanceof TypeError
            ? 'Could not reach the transcription service. Check your connection and try again.'
            : err.message || 'Could not transcribe this recording. Try again.'
      setError(message)
      setLoading(false)
      setVoiceStage('idle')
    }
  }, [extractText])

  useEffect(() => {
    if (!pendingAudio) return
    const timer = window.setTimeout(() => { void processAudio(pendingAudio) }, 0)
    return () => window.clearTimeout(timer)
  }, [pendingAudio, processAudio])

  function updateDraft(id, key, value) {
    setDrafts((current) => current.map((draft) => {
      if (draft.id !== id) return draft
      const clearedReasons = (draft.reviewReasons || []).filter((reason) => {
        if (key === 'amount' && (reason === 'amount' || reason === 'transcript')) return false
        if (key === 'type' && reason === 'type') return false
        if (key === 'title' && reason === 'title') return false
        if (key === 'transactionDate' && reason === 'date') return false
        return true
      })
      const updated = { ...draft, [key]: value, saveError: '', reviewReasons: clearedReasons }
      return { ...updated, needsReview: Boolean(validateReviewDraft(updated)) || clearedReasons.length > 0 }
    }))
  }

  async function saveBatch() {
    if (!saveGate.begin()) return
    setBatchSaving(true)
    setError('')
    try {
      const result = await saveReviewBatch(drafts, async (transaction) => {
        const response = await api('/api/transactions', {
          method: 'POST',
          body: JSON.stringify(transaction),
        })
        await response.json()
      }, setDrafts)
      if (result.savedThisAttempt > 0) onSaved({ count: result.savedThisAttempt, close: result.remaining === 0 })
      if (result.drafts.length && result.remaining === 0) setError('')
      else {
        setError(`${result.savedThisAttempt ? `${result.savedThisAttempt} saved. ` : ''}${result.remaining} still need review or could not be saved. You can retry without resending saved transactions.`)
      }
    } catch (err) {
      setError(err.message === 'AUTH_REQUIRED' ? 'Please sign in again.' : err.message || 'Could not save transactions.')
    } finally {
      saveGate.finish()
      setBatchSaving(false)
    }
  }

  function addReviewDraft() {
    setDrafts((current) => [...current, createReviewDraft({ category: 'Food & Dining', type: 'expense', transactionDate: todayIso() })])
  }

  async function save(event) {
    event?.preventDefault()
    if (!saveGate.begin()) return
    if (!preview.amount || Number(preview.amount) <= 0) { saveGate.finish(); setError('Enter a valid amount'); return }
    if (!preview.title.trim()) { saveGate.finish(); setError('Enter a title'); return }
    setLoading(true); setError('')
    try {
      const amountPaise = Math.round(Number(preview.amount) * 100)
      const response = await api(`/api/transactions${item ? `?id=${item._id}` : ''}`, {
        method: item ? 'PUT' : 'POST',
        body: JSON.stringify({ ...preview, amountPaise }),
      })
      await response.json()
      onSaved({ count: item ? 0 : 1, updated: Boolean(item), close: true })
    } catch (err) { setError(err.message || 'Could not save transaction') }
    finally { saveGate.finish(); setLoading(false) }
  }

  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" onMouseDown={(event) => event.target === event.currentTarget && requestClose()}>
      <div className={`modal-card glass-surface${closing ? ' is-closing' : ''}`}>
        <header className="modal-header"><div><p>{item ? 'Edit transaction' : 'New transaction'}</p><h2>{item ? 'Update details' : 'Add an entry'}</h2></div><button className="icon-button" onClick={requestClose} disabled={batchSaving} aria-label="Close modal"><X size={19} /></button></header>
        {!item && <div className="entry-options">
          <button className={mode === 'manual' ? 'active' : ''} onClick={() => setMode('manual')}><ReceiptText size={18} /><span>Manual</span></button>
          <button className={mode === 'voice' ? 'active' : ''} onClick={() => setMode('voice')}><Mic size={18} /><span>Voice</span></button>
          <button className={mode === 'text' ? 'active' : ''} onClick={() => setMode('text')}><Sparkles size={18} /><span>Text AI</span></button>
        </div>}
        {error && <div className="error-text" role="alert" aria-live="polite">{error}</div>}
        {mode === 'voice' && (
          <div className="voice-entry">
            <div className={`voice-ring${listening ? ' listening' : ''}`} style={{ '--audio-level': audioLevel.toFixed(3) }}>
              <button
                className={`voice-button ${listening ? 'listening' : ''}`}
                onPointerDown={pressMicrophone}
                onPointerUp={releaseMicrophone}
                onPointerCancel={cancelMicrophone}
                onLostPointerCapture={cancelMicrophone}
                onKeyDown={handleMicrophoneKeyDown}
                onKeyUp={handleMicrophoneKeyUp}
                onBlur={() => releaseMicrophone()}
                onContextMenu={(event) => event.preventDefault()}
                aria-label={listening ? 'Recording. Release to process transaction' : 'Hold to speak a transaction'}
                aria-pressed={listening}
                disabled={!voiceSupported || loading}
              ><Mic size={28} /></button>
            </div>
            <div className={`voice-waveform${listening ? ' active' : ''}`} aria-hidden="true">
              {[0.55, 0.85, 1, 0.8, 0.5].map((weight, index) => (
                <span key={index} style={{ transform: `scaleY(${listening ? Math.max(0.22, Math.min(1, audioLevel * weight * 1.4 + 0.18)) : 0.22})` }} />
              ))}
            </div>
            <strong>
              {voiceStage === 'transcribing'
                ? 'Processing audio…'
                : voiceStage === 'extracting'
                  ? 'Extracting transaction…'
                  : listening
                    ? 'Listening… release to process'
                    : voiceSupported
                      ? 'Hold to speak'
                      : 'Voice unavailable'}
            </strong>
            <span className="voice-hint">
              {voiceSupported
                ? 'Silent capture · Indian English & Hinglish supported'
                : 'Use the Text AI option instead.'}
            </span>
            {text && !loading && <>
              <p className="transcript">“{text}”</p>
              <button className="secondary-button" onClick={() => extractText(text, { forceReview: true })} disabled={loading} aria-busy={loading}>
                <Sparkles size={16} />{loading ? 'Extracting transaction…' : 'Review extracted transaction'}
              </button>
            </>}
          </div>
        )}
        {mode === 'text' && (
          <div className="ai-entry">
            <textarea value={text} onChange={(event) => { setText(event.target.value); setError('') }} placeholder="Paid 500 rupees to Rahul for movie tickets yesterday" />
            <button className="secondary-button" onClick={() => extractText(text)} disabled={loading} aria-busy={loading}><Sparkles size={16} />{loading ? 'Extracting transaction…' : 'Extract transaction'}</button>
          </div>
        )}
        {mode === 'review' && (
          <section className="voice-review" aria-label="Review extracted transactions">
            <header className="voice-review-head">
              <div><h3>Detected {drafts.length} transaction{drafts.length === 1 ? '' : 's'}</h3><p>Review each entry before saving.</p></div>
              <strong>Total expenses <span>{formatMoney(drafts.reduce((sum, draft) => draft.type === 'expense' && Number.isFinite(Number(draft.amount)) && Number(draft.amount) > 0 ? sum + Number(draft.amount) * 100 : sum, 0))}</span></strong>
            </header>
            {confidenceWarning && <div className="confidence-banner" role="alert">{confidenceWarning}</div>}
            {sourceTranscript && <details className="source-transcript" open><summary>Transcript</summary><p>{sourceTranscript}</p></details>}
            <div className="voice-review-list">
              {drafts.map((draft, index) => (
                <article className={`voice-review-item ${draft.saved ? 'saved' : ''} ${draft.needsReview && !draft.saved ? 'needs-review' : ''}`} key={draft.id}>
                  <div className="voice-review-item-head">
                    <strong>Transaction {index + 1}</strong>
                    {draft.saved ? <span className="review-saved">Saved</span> : <>
                      {draft.needsReview && <span className="review-needed">Check details</span>}
                      <button type="button" className="icon-button" aria-label={`Remove transaction ${index + 1}`} onClick={() => setDrafts((current) => current.filter((item) => item.id !== draft.id))}><Trash2 size={16} /></button>
                    </>}
                  </div>
                  <div className="voice-review-grid">
                    <label className={!draft.title.trim() || draft.reviewReasons?.includes('title') ? 'field-uncertain' : ''}><span>Description</span><input value={draft.title} onChange={(event) => updateDraft(draft.id, 'title', event.target.value)} placeholder="Transaction title" disabled={draft.saved || batchSaving} /></label>
                    <label className={!draft.amount || draft.reviewReasons?.includes('amount') || draft.reviewReasons?.includes('transcript') ? 'field-uncertain' : ''}><span>Amount (₹)</span><input inputMode="decimal" value={draft.amount} onChange={(event) => updateDraft(draft.id, 'amount', event.target.value)} placeholder="0.00" disabled={draft.saved || batchSaving} /></label>
                    <label className={!draft.type || draft.reviewReasons?.includes('type') ? 'field-uncertain' : ''}><span>Type</span><select value={draft.type} onChange={(event) => updateDraft(draft.id, 'type', event.target.value)} disabled={draft.saved || batchSaving}><option value="">Choose type</option><option value="expense">Expense</option><option value="income">Income</option></select></label>
                    <label className={!draft.transactionDate || draft.reviewReasons?.includes('date') ? 'field-uncertain' : ''}><span>Date</span><input type="date" value={draft.transactionDate} onChange={(event) => updateDraft(draft.id, 'transactionDate', event.target.value)} disabled={draft.saved || batchSaving} /></label>
                    <label><span>Category</span><select value={draft.category} onChange={(event) => updateDraft(draft.id, 'category', event.target.value)} disabled={draft.saved || batchSaving}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                    <label className="review-description"><span>Notes / payment method</span><input value={draft.description} onChange={(event) => updateDraft(draft.id, 'description', event.target.value)} placeholder="Optional" disabled={draft.saved || batchSaving} /></label>
                  </div>
                  {draft.saveError && <p className="review-row-error" role="alert">{draft.saveError}</p>}
                </article>
              ))}
            </div>
            <button type="button" className="secondary-button review-add" onClick={addReviewDraft} disabled={batchSaving}><Plus size={16} />Add another transaction</button>
            <button type="button" className="primary-button" onClick={saveBatch} disabled={batchSaving || !drafts.length} aria-busy={batchSaving}>
              {batchSaving ? 'Saving transactions…' : 'Save valid transactions'}
            </button>
          </section>
        )}
        {(mode === 'manual' || preview.title || preview.amount) && (
          <form className="transaction-form" onSubmit={save}>
            {sourceTranscript && <details className="source-transcript" open><summary>Transcript</summary><p>{sourceTranscript}</p></details>}
            <div className="type-toggle"><button type="button" className={preview.type === 'expense' ? 'active expense' : ''} onClick={() => update('type', 'expense')}>Expense</button><button type="button" className={preview.type === 'income' ? 'active income' : ''} onClick={() => update('type', 'income')}>Income</button></div>
            <label className="amount-field"><span>Amount</span><div><b>₹</b><input inputMode="decimal" value={preview.amount} onChange={(event) => update('amount', event.target.value)} placeholder="0.00" /></div></label>
            <div className="form-grid">
              <label><span>Title</span><input value={preview.title} onChange={(event) => update('title', event.target.value)} placeholder="Lunch, salary..." /></label>
              <label><span>Category</span><select value={preview.category} onChange={(event) => update('category', event.target.value)}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
              <label><span>Date</span><input type="date" value={preview.transactionDate} onChange={(event) => update('transactionDate', event.target.value)} /></label>
              <label><span>Description</span><input value={preview.description} onChange={(event) => update('description', event.target.value)} placeholder="Optional note" /></label>
            </div>
            <button className="primary-button" disabled={loading}>{loading ? 'Saving...' : item ? 'Save changes' : 'Add transaction'}</button>
          </form>
        )}
      </div>
    </div>
  )
}

function TopNavPill({ view, onNavigate, onAdd, onLogout }) {
  const tabsRef = useRef(null)
  const tabRefs = useRef({})
  const [pill, setPill] = useState({ left: 0, width: 0, ready: false })

  const measure = useCallback(() => {
    const activeEl = tabRefs.current[view]
    const container = tabsRef.current
    if (!activeEl || !container) return
    const nextLeft = activeEl.offsetLeft
    const nextWidth = activeEl.offsetWidth
    setPill((current) =>
      current.left === nextLeft && current.width === nextWidth && current.ready
        ? current
        : { left: nextLeft, width: nextWidth, ready: true },
    )
  }, [view])

  useLayoutEffect(() => {
    measure()
  }, [measure])

  useEffect(() => {
    const container = tabsRef.current
    if (!container || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [measure])

  return (
    <div className="top-nav-wrap">
      <header className="top-nav-pill glass-surface" aria-label="Primary navigation">
        <button type="button" className="top-nav-brand" onClick={() => onNavigate('dashboard')} aria-label="Xpensivee home">
          <span className="brand-mark compact"><img src="/icon.svg" alt="" /></span>
          <strong>Xpensivee</strong>
        </button>
        <nav className="top-nav-tabs" ref={tabsRef} aria-label="Main sections">
          <span
            className={`top-nav-indicator${pill.ready ? ' is-ready' : ''}`}
            style={{ width: `${pill.width}px`, transform: `translateX(${pill.left}px)` }}
            aria-hidden="true"
          />
          {navItems.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              ref={(el) => { tabRefs.current[id] = el }}
              className={view === id ? 'active' : ''}
              aria-current={view === id ? 'page' : undefined}
              onClick={() => onNavigate(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="top-nav-actions">
          <button type="button" className="top-nav-lock" onClick={onLogout} aria-label="Lock app" title="Lock app">
            <LogOut size={16} />
          </button>
          <button type="button" className="top-nav-add" onClick={onAdd} aria-label="Add transaction">
            <Plus size={16} strokeWidth={2.6} />
            <span>Add</span>
          </button>
        </div>
      </header>
    </div>
  )
}

function MobileDock({ view, onNavigate, onAdd }) {
  const slot = mobileSlotMap[view] ?? 0
  return (
    <div className="mobile-dock-wrap">
      <nav className="mobile-nav glass-surface" aria-label="Mobile navigation">
        <span
          className="mobile-dock-indicator"
          style={{ transform: `translateX(${slot * 100}%)` }}
          aria-hidden="true"
        />
        {navItems.slice(0, 2).map(({ id, mobileLabel, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={view === id ? 'active' : ''}
            aria-current={view === id ? 'page' : undefined}
            onClick={() => onNavigate(id)}
          >
            <Icon size={19} />
            <span>{mobileLabel}</span>
          </button>
        ))}
        <button type="button" className="dock-add" onClick={onAdd} aria-label="Add transaction">
          <Plus size={24} strokeWidth={2.5} />
        </button>
        {navItems.slice(2).map(({ id, mobileLabel, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={view === id ? 'active' : ''}
            aria-current={view === id ? 'page' : undefined}
            onClick={() => onNavigate(id)}
          >
            <Icon size={19} />
            <span>{mobileLabel}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}

export default function App() {
  const [authenticated, setAuthenticated] = useState(false)
  const [authChecked, setAuthChecked] = useState(false)
  const [view, setView] = useState('dashboard')
  const [modal, setModal] = useState(null)
  const [revision] = useState(createTransactionRevision)
  const [toast, setToast] = useState(null)
  const [currency, setCurrency] = useState(() => localStorage.getItem('xpensivee-currency') || 'INR')
  const [theme, setTheme] = useState(() => localStorage.getItem('xpensivee-theme') || 'dark')
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(null), 2400)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#09090b' : '#f5f7fa')
    localStorage.setItem('xpensivee-theme', theme)
  }, [theme])
  useEffect(() => { localStorage.setItem('xpensivee-currency', currency) }, [currency])
  useEffect(() => {
    api('/api/auth').then((response) => response.json()).then((data) => setAuthenticated(Boolean(data.authenticated)))
      .catch((error) => setAuthenticated(error.message === 'developmentMode'))
      .finally(() => setAuthChecked(true))
  }, [])

  async function confirmDelete(item) {
    if (!window.confirm(`Delete "${item.title}"?`)) return
    try {
      await api(`/api/transactions?id=${item._id}`, { method: 'DELETE' })
      revision.invalidate()
      setToast({ message: 'Transaction removed', kind: 'success' })
    } catch (error) {
      setToast({ message: error.message === 'AUTH_REQUIRED' ? 'Please sign in again' : error.message || 'Could not delete transaction', kind: 'error' })
    }
  }

  function saved({ count = 0, updated = false, close = true } = {}) {
    if (close) setModal(null)
    if (count > 0 || updated) revision.invalidate()
    if (updated) setToast({ message: 'Transaction updated', kind: 'success' })
    else if (count === 1) setToast({ message: 'Transaction added', kind: 'success' })
    else if (count > 1) setToast({ message: `${count} transactions added`, kind: 'success' })
  }
  async function logout() {
    try { await api('/api/logout', { method: 'POST' }) } catch {}
    setAuthenticated(false)
  }
  if (!authChecked) return <main className="login-shell"><div className="loading">Opening Xpensivee...</div></main>
  if (!authenticated) return <Login onLogin={() => setAuthenticated(true)} />

  return (
    <div className="app-shell">
      <div className="ambient-glow" aria-hidden="true">
        <span className="glow-orb orb-emerald" />
        <span className="glow-orb orb-slate" />
        <span className="glow-orb orb-indigo" />
      </div>
      <TopNavPill view={view} onNavigate={setView} onAdd={() => setModal({})} onLogout={logout} />
      <main className="main-content">
        <div key={view} className="page-transition">
          {view === 'dashboard' && <Dashboard currency={currency} revision={revision} reducedMotion={reducedMotion} onAdd={() => setModal({})} onEdit={(item) => setModal(item)} onDelete={confirmDelete} />}
          {view === 'transactions' && <Transactions currency={currency} revision={revision} onEdit={(item) => setModal(item)} onDelete={confirmDelete} />}
          {view === 'analytics' && <Analytics currency={currency} revision={revision} reducedMotion={reducedMotion} />}
          {view === 'settings' && <Settings currency={currency} setCurrency={setCurrency} theme={theme} setTheme={setTheme} onLogout={logout} />}
        </div>
      </main>
      <MobileDock view={view} onNavigate={setView} onAdd={() => setModal({})} />
      {modal && <AddModal item={modal._id ? modal : null} onClose={() => setModal(null)} onSaved={saved} />}
      {toast && <div className={`toast glass-surface ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'} aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}>{toast.message}</div>}
    </div>
  )
}
