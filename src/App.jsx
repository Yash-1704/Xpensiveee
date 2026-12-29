import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  BarChart3, Calendar, Check, ChevronLeft, ChevronRight, Download, ImagePlus, LayoutDashboard,
  Layers3, Mic, Moon, Plus, ReceiptText, Search, Settings as SettingsIcon, Sun, Trash2, Users, WalletCards,
  X, Sparkles, LogOut, UserRound,
} from 'lucide-react'
import {
  Area, AreaChart, BarChart, Bar, CartesianGrid, PieChart, Pie, Cell,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  applyExtraction, createExtractionGate, createReviewDraft, requestExtraction,
  requestScreenshotScan, requestTranscription, saveReviewBatch, validateReviewDraft,
} from './transactionExtraction.js'
import { resolveApiUrl } from './lib/apiBase.js'
import { Capacitor } from '@capacitor/core'
import { CapacitorUpdater } from '@capgo/capacitor-updater'
import { createHoldToTalkController, isAudioCaptureSupported } from './holdToTalk.js'
import { createTransactionRevision } from './transactionRevision.js'
import { createDataCache } from './dataCache.js'
import OwesView from './OwesView.jsx'

const categories = ['Food & Dining', 'Transport', 'Shopping', 'Bills', 'Health', 'Entertainment', 'Education', 'Salary', 'Other']
const colors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--brand-strong)', 'var(--muted)']
const navItems = [
  { id: 'dashboard', label: 'Overview', mobileLabel: 'Overview', icon: LayoutDashboard },
  { id: 'transactions', label: 'Transactions', mobileLabel: 'Transactions', icon: ReceiptText },
  { id: 'owes', label: 'Owes', mobileLabel: 'Owes', icon: Users },
  { id: 'analytics', label: 'Analytics', mobileLabel: 'Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', mobileLabel: 'Settings', icon: SettingsIcon, desktopOnly: true },
]
const mobileNavItems = navItems.filter((item) => !item.desktopOnly)
const mobileSlotMap = { dashboard: 0, transactions: 1, owes: 3, analytics: 4 }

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
const todayIso = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function toDateIso(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

function isValidDateIso(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function isTodayDate(value) {
  return toDateIso(value) === todayIso()
}

function formatHumanDate(value) {
  const iso = toDateIso(value)
  if (!iso) return ''
  const date = new Date(`${iso}T00:00:00.000Z`)
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function DatePillInput({ value, onChange, disabled = false, placeholder = 'Select date', ariaLabel = 'Date' }) {
  const label = value ? formatHumanDate(value) : placeholder
  const today = value && isTodayDate(value)
  return (
    <div className={`date-pill-wrap${value ? ' has-value' : ''}${disabled ? ' is-disabled' : ''}`}>
      <Calendar size={14} aria-hidden="true" />
      <span className={today ? 'date-today' : undefined}>{label}</span>
      <input
        type="date"
        value={value || ''}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        aria-label={ariaLabel}
      />
    </div>
  )
}

const necessityOptions = [
  { id: 'essential', label: 'Essential' },
  { id: 'useful', label: 'Useful' },
  { id: 'avoidable', label: 'Avoidable' },
]

function NecessitySelector({ value = 'useful', onChange, disabled = false }) {
  return <div className="necessity-selector" role="group" aria-label="Spending necessity">
    {necessityOptions.map((option) => <button type="button" key={option.id} className={`necessity-choice necessity-${option.id}${value === option.id ? ' is-active' : ''}`} onClick={() => onChange(option.id)} disabled={disabled} aria-pressed={value === option.id}>
      <i aria-hidden="true" />{option.label}
    </button>)}
  </div>
}

function InlineMicButton({ onTranscribed, onStart, disabled = false, label = 'Dictate into field' }) {
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const buttonRef = useRef(null)
  const recognitionRef = useRef(null)
  const [controller] = useState(() => createHoldToTalkController({
    minDurationMs: 200,
    onRecording: (active) => { if (!active) setRecording(false) },
    onError: () => { setRecording(false); setBusy(false) },
    onComplete: async (capture) => {
      if (!capture?.blob) return
      setBusy(true)
      try {
        const audioBase64 = await blobToBase64(capture.blob)
        const result = await requestTranscription(audioBase64, capture.mimeType, (path, options) => api(path, {
          ...options,
          signal: AbortSignal.timeout(20000),
        }))
        if (result.transcript) onTranscribed?.(result.transcript)
      } catch {
        // Leave existing field value untouched if snippet fails.
      } finally {
        setBusy(false)
      }
    },
  }))

  useEffect(() => {
    controller.activate()
    return () => {
      recognitionRef.current?.abort?.()
      recognitionRef.current = null
      controller.cancel()
    }
  }, [controller])

  useEffect(() => {
    if (!recording) return undefined
    const stopOutside = (event) => {
      if (buttonRef.current?.contains(event.target)) return
      if (recognitionRef.current) {
        const recognition = recognitionRef.current
        recognitionRef.current = null
        recognition.stop()
        setRecording(false)
      } else {
        controller.release()
        setRecording(false)
      }
    }
    document.addEventListener('pointerdown', stopOutside, true)
    return () => document.removeEventListener('pointerdown', stopOutside, true)
  }, [recording, controller])

  const speechSupported = typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  if (!speechSupported && !isAudioCaptureSupported()) return null

  function toggle() {
    if (disabled || busy) return
    if (recording) {
      if (recognitionRef.current) {
        const recognition = recognitionRef.current
        recognitionRef.current = null
        recognition.stop()
      } else controller.release()
      setRecording(false)
    } else {
      onStart?.()
      setRecording(true)
      const SpeechRecognitionImpl = window.SpeechRecognition || window.webkitSpeechRecognition
      if (SpeechRecognitionImpl) {
        const recognition = new SpeechRecognitionImpl()
        recognition.continuous = true
        recognition.interimResults = true
        recognition.lang = 'en-IN'
        recognition.onresult = (event) => {
          const transcript = Array.from(event.results).map((result) => result[0]?.transcript || '').join(' ').trim()
          if (transcript) onTranscribed?.(transcript)
        }
        recognition.onerror = () => {
          if (recognitionRef.current === recognition) recognitionRef.current = null
          setRecording(false)
        }
        recognition.onend = () => {
          if (recognitionRef.current === recognition) recognitionRef.current = null
          setRecording(false)
        }
        recognitionRef.current = recognition
        try { recognition.start() } catch {
          recognitionRef.current = null
          setRecording(false)
        }
      } else if (!controller.press()) setRecording(false)
    }
  }

  return (
    <button
      type="button"
      ref={buttonRef}
      className={`inline-mic-btn${recording ? ' is-recording' : ''}${busy ? ' is-busy' : ''}`}
      onClick={toggle}
      disabled={disabled || busy}
      aria-label={recording ? 'Stop dictation' : busy ? 'Transcribing…' : label}
      aria-pressed={recording}
      title={recording ? 'Tap to stop' : 'Tap to dictate'}
    >
      <Mic size={14} />
    </button>
  )
}

async function api(path, options = {}) {
  const response = await fetch(resolveApiUrl(path), { ...options, credentials: 'include',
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
      const response = await api('/api/auth', { method: 'POST', body: JSON.stringify({ password }) })
      onLogin(await response.json())
    } catch (err) { setError(err.message || 'Unable to sign in') }
    finally { setLoading(false) }
  }
  return (
    <main className="login-shell">
      <form className="login-card glass-surface" onSubmit={submit}>
        <div className="brand-mark"><img src="/icon.svg" alt="" /></div>
        <h1>Xpensivee</h1>
        <p>Personal finance tracker</p>
        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Password"
          autoComplete="current-password"
          autoFocus
        />
        {error && <div className="error-text">{error}</div>}
        <button className="primary-button" disabled={loading}>{loading ? 'Logging in…' : 'Log in'}</button>
      </form>
    </main>
  )
}

function SplashScreen({ exiting = false }) {
  return (
    <div className={`splash-screen${exiting ? ' is-exiting' : ''}`} role="status" aria-label="Loading Xpensivee">
      <div className="splash-glow" aria-hidden="true" />
      <div className="splash-center">
        <div className="splash-logo-shell">
          <span className="splash-specular-ring" aria-hidden="true" />
          <div className="splash-logo">
            <img src="/icon.svg" alt="" />
          </div>
        </div>
        <strong className="splash-wordmark">Xpensivee</strong>
        <div className="splash-progress-track" aria-hidden="true">
          <span className="splash-progress-bar" />
        </div>
      </div>
    </div>
  )
}

function formatRecordingTimer(seconds) {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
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

function useMultiSelect() {
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const selectionMode = selectedIds.size > 0
  const toggle = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const selectOnly = useCallback((id) => {
    setSelectedIds(new Set([id]))
  }, [])
  const selectAll = useCallback((ids) => {
    setSelectedIds(new Set(ids))
  }, [])
  const clear = useCallback(() => {
    setSelectedIds(new Set())
  }, [])
  useEffect(() => {
    if (!selectionMode) return undefined
    function onKeyDown(event) {
      if (event.key === 'Escape') clear()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectionMode, clear])
  return { selectedIds, selectionMode, toggle, selectOnly, selectAll, clear }
}

function SelectionBar({ count, totalCount, onSelectAll, onClear, onDeleteSelected, onGroup }) {
  if (count === 0) return null
  const allSelected = totalCount > 0 && count >= totalCount
  return (
    <div className="selection-bar-wrap" role="region" aria-label="Bulk selection actions">
      <div className="selection-bar glass-surface">
        <span className="selection-bar-count">{count} selected</span>
        <button type="button" className="selection-bar-btn" onClick={allSelected ? onClear : onSelectAll}>
          {allSelected ? 'Clear' : 'Select all'}
        </button>
        <button type="button" className="selection-bar-btn danger" onClick={onDeleteSelected}>
          <Trash2 size={14} /><span>Delete ({count})</span>
        </button>
        {count >= 2 && <button type="button" className="selection-bar-btn" onClick={onGroup}><Layers3 size={14} /><span>Group</span></button>}
        <button type="button" className="selection-bar-btn" onClick={onClear}>Done</button>
      </div>
    </div>
  )
}

function TransactionRow({
  item, currency, onEdit, onDelete, isNew = false, index = 0,
  selected = false, selectionMode = false, onToggleSelect, onStartSelect,
}) {
  const holdTimerRef = useRef(null)
  const startPosRef = useRef(null)
  const longPressedRef = useRef(false)

  function cancelHold() {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
  }

  function handlePointerDown(event) {
    if (event.button !== 0 || event.target.closest('button')) return
    longPressedRef.current = false
    startPosRef.current = { x: event.clientX, y: event.clientY }
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null
      longPressedRef.current = true
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        try { navigator.vibrate(12) } catch {}
      }
      onStartSelect?.(item._id)
    }, 450)
  }

  function handlePointerMove(event) {
    if (!holdTimerRef.current || !startPosRef.current) return
    const dx = event.clientX - startPosRef.current.x
    const dy = event.clientY - startPosRef.current.y
    if (Math.hypot(dx, dy) > 8) cancelHold()
  }

  function finishPointer() {
    cancelHold()
    startPosRef.current = null
  }

  function handleRowClick(event) {
    if (event.target.closest('button')) return
    if (longPressedRef.current) {
      longPressedRef.current = false
      return
    }
    if (selectionMode || event.shiftKey || event.ctrlKey || event.metaKey) {
      onToggleSelect?.(item._id)
    } else {
      onEdit(item)
    }
  }

  function handleKeyDown(event) {
    if (event.target.closest('button')) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (selectionMode) onToggleSelect?.(item._id)
      else onEdit(item)
    } else if (event.key === 'Delete' && !selectionMode) {
      event.preventDefault()
      onDelete(item)
    }
  }

  return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`${item.title}, ${item.type === 'income' ? 'plus' : 'minus'} ${formatMoney(item.amountPaise, currency)}. Tap to edit. Press and hold for actions.`}
        className={`transaction-row necessity-${item.necessity || 'useful'}${item.linkedOweId ? ' lending-row' : ''}${item.isSettled ? ' lending-settled' : ''}${isNew ? ' is-new' : ''}${selected ? ' is-selected' : ''}${selectionMode ? ' in-select-mode' : ''}`}
        style={{
          '--row-delay': `${Math.min(index, 6) * 40}ms`,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onClick={handleRowClick}
        onKeyDown={handleKeyDown}
      >
        <div className="row-select-wrap">
          <div className={`category-dot necessity-${item.necessity || 'useful'}`}>{item.title?.trim().charAt(0)?.toLocaleUpperCase() || 'O'}</div>
          <button
            type="button"
            className="row-select-check"
            aria-label={selected ? `Deselect ${item.title}` : `Select ${item.title}`}
            aria-pressed={selected}
            onClick={(event) => {
              event.stopPropagation()
              onToggleSelect?.(item._id)
            }}
          >
            {selected && <Check size={14} strokeWidth={3} />}
          </button>
        </div>
        <div className="transaction-main">
          <div className="transaction-title-line"><strong>{item.title}</strong><span className="transaction-category">· {item.category}{item.linkedOweId && <> · <em className={`lending-inline-status${item.isSettled ? ' is-settled' : ''}`}>{item.isSettled ? 'Settled' : 'Pending'}</em></>}</span></div>
          <span className={`transaction-date${isTodayDate(item.transactionDate) ? ' date-today' : ''}`}>{formatHumanDate(item.transactionDate)}</span>
        </div>
        <div className={`transaction-amount ${item.type}`}>
          <span>{item.type === 'income' ? '+' : '-'}{formatMoney(item.amountPaise, currency)}</span>
        </div>
      </div>
  )
}

function shiftMonthKey(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
function formatMonthKey(monthKey) {
  const [y, m] = monthKey.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}
function currentMonthKey() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).formatToParts(new Date())
  const year = parts.find((p) => p.type === 'year')?.value
  const month = parts.find((p) => p.type === 'month')?.value
  return `${year}-${month}`
}

function Dashboard({ currency, userName, revision, dataCache, reducedMotion }) {
  const thisMonth = useMemo(currentMonthKey, [])
  const [categoryMonth, setCategoryMonth] = useState(thisMonth)
  const cacheKey = 'dashboard:base'
  const cachedEntry = useSyncExternalStore(dataCache.subscribe, () => dataCache.get(cacheKey))
  const data = cachedEntry?.data || null
  const [error, setError] = useState('')
  const [categoryLoading, setCategoryLoading] = useState(false)
  const [categoryError, setCategoryError] = useState('')
  const [activeCategoryIndex, setActiveCategoryIndex] = useState(null)
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  const categoryCacheKey = `dashboard:category:${categoryMonth}`
  const categoryEntry = useSyncExternalStore(dataCache.subscribe, () => dataCache.get(categoryCacheKey))
  useEffect(() => {
    let active = true
    if (dataCache.isFresh(cacheKey, revisionNumber)) return undefined
    dataCache.fetchOnce(
      cacheKey,
      () => api(`/api/dashboard?categoryMonth=${thisMonth}`).then((response) => response.json()),
      { revision: revisionNumber },
    ).then(() => {
      if (!active) return
      setError('')
    }).catch((err) => {
      if (active && err.name !== 'AbortError') setError(err.message)
    })
    return () => { active = false }
  }, [cacheKey, dataCache, revisionNumber, thisMonth])
  useEffect(() => {
    if (!data || categoryMonth === thisMonth || dataCache.isFresh(categoryCacheKey, revisionNumber)) {
      setCategoryLoading(false)
      setCategoryError('')
      return undefined
    }
    let active = true
    setCategoryLoading(true)
    dataCache.fetchOnce(
      categoryCacheKey,
      () => api(`/api/dashboard?categoryMonth=${categoryMonth}`).then((response) => response.json()).then((result) => ({ categoryRows: result.categoryRows || [] })),
      { revision: revisionNumber },
    ).then(() => { if (active) setCategoryError('') })
      .catch((err) => { if (active && err.name !== 'AbortError') setCategoryError(err.message) })
      .finally(() => { if (active) setCategoryLoading(false) })
    return () => { active = false }
  }, [categoryCacheKey, categoryMonth, data, dataCache, revisionNumber, thisMonth])
  if (error && !data) return <div className="page-stack"><div className="error-banner" role="alert">{error}</div></div>
  if (!data) return <PageSkeleton />
  const categoryRows = categoryMonth === thisMonth ? data.categoryRows : (categoryEntry?.data?.categoryRows || data.categoryRows)
  const categorySpend = categoryRows.reduce((total, row) => total + row.amountPaise, 0)
  const elapsedDays = Number(todayIso().slice(-2))
  const dailyAverage = elapsedDays ? Math.round(data.monthExpense / elapsedDays) : 0
  const miscellaneousPaise = data.categoryRows.find((row) => row.category === 'Other')?.amountPaise || 0
  const activeCategory = activeCategoryIndex !== null ? categoryRows[activeCategoryIndex] : null
  const months = data.monthlyRows.map((row) => ({
    name: new Date(row.year, row.month - 1).toLocaleDateString('en-IN', { month: 'short' }),
    amount: row.amountPaise / 100,
  }))
  return (
    <div className="page-stack dashboard-page">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}>
        <div><p>{userName ? `Hi, ${userName}` : 'Your money, at a glance'}</p><h1>Overview</h1></div>
      </header>
      {error && <div className="error-banner" role="alert">Could not refresh the latest totals. Showing the last saved view.</div>}
      <section className="balance-hero glass-surface reveal" style={{ '--stagger': '50ms' }} aria-label="Spending summary">
        <div className="balance-hero-top">
          <div><span className="balance-label">Spent this month</span><strong className="balance-amount">{formatMoney(data.monthExpense, currency)}</strong></div>
          <div className="balance-mark"><WalletCards size={23} /></div>
        </div>
        <div className="balance-details">
          <div><span>Spent today</span><strong>{formatMoney(data.todayExpense, currency)}</strong></div>
          <div><span>Daily average</span><strong>{formatMoney(dailyAverage, currency)}</strong></div>
          <div><span>Miscellaneous</span><strong>{formatMoney(miscellaneousPaise, currency)}</strong></div>
        </div>
      </section>
      <div className="dashboard-grid">
        <section className="chart-section editorial-card reveal" style={{ '--stagger': '110ms' }}>
          <div className="panel-head"><div><span>Spending trend</span><small>Last 6 months</small></div></div>
          {months.length ? (
            <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={months} barCategoryGap={months.length <= 3 ? '22%' : months.length <= 6 ? '28%' : '36%'} margin={{ top: 8, right: 6, bottom: 0, left: -24 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="name" tick={{ fill: 'var(--muted)', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--muted)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }} axisLine={false} tickLine={false} />
                <Tooltip wrapperClassName="chart-tooltip" allowEscapeViewBox={{ x: false, y: true }} cursor={false} formatter={(value) => formatMoney(value * 100, currency)} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16, color: 'var(--text)' }} />
                <Bar dataKey="amount" fill="var(--brand)" barSize={months.length <= 3 ? 82 : months.length <= 6 ? 52 : 30} radius={[10, 10, 4, 4]} isAnimationActive={!reducedMotion} animationDuration={520} animationEasing="ease-out" />
              </BarChart>
            </ResponsiveContainer></div>
          ) : <EmptyState text="Log an expense to start your spending trend." />}
        </section>
        <section className="category-section editorial-card reveal" style={{ '--stagger': '160ms' }}>
          <div className="panel-head">
            <div><span>By category</span></div>
            <div className="category-month-nav" role="group" aria-label="Select month for category breakdown">
              <button type="button" onClick={() => { setActiveCategoryIndex(null); setCategoryMonth((m) => shiftMonthKey(m, -1)) }} aria-label="Previous month">
                <ChevronLeft size={14} />
              </button>
              <span>{formatMonthKey(categoryMonth)}</span>
              <button type="button" disabled={categoryMonth >= thisMonth} onClick={() => { setActiveCategoryIndex(null); setCategoryMonth((m) => shiftMonthKey(m, 1)) }} aria-label="Next month">
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
          <div className={`category-content${categoryLoading ? ' is-loading' : ''}`} aria-busy={categoryLoading}>
          {categoryRows.length ? (
            <>
              <div className="category-chart" onMouseLeave={() => setActiveCategoryIndex(null)}><ResponsiveContainer width="100%" height="100%">
                <PieChart><Pie
                  data={categoryRows}
                  dataKey="amountPaise"
                  nameKey="category"
                  innerRadius={58}
                  outerRadius={73}
                  paddingAngle={4}
                  cornerRadius={6}
                  stroke="none"
                  isAnimationActive={!reducedMotion}
                  animationDuration={560}
                  animationEasing="ease-out"
                >
                  {categoryRows.map((row, index) => {
                    const isActive = activeCategoryIndex === index
                    const isDimmed = activeCategoryIndex !== null && !isActive
                    return (
                      <Cell
                        key={row.category}
                        fill={colors[index % colors.length]}
                        fillOpacity={isDimmed ? 0.3 : 1}
                        onMouseEnter={() => setActiveCategoryIndex(index)}
                        onClick={() => setActiveCategoryIndex((prev) => (prev === index ? null : index))}
                      />
                    )
                  })}
                </Pie></PieChart>
              </ResponsiveContainer><div className="category-center"><span>{activeCategory ? activeCategory.category : (categoryMonth === thisMonth ? 'Spent this month' : formatMonthKey(categoryMonth))}</span><strong>{formatMoney(activeCategory ? activeCategory.amountPaise : categorySpend, currency)}</strong></div></div>
              <div className="category-list" onMouseLeave={() => setActiveCategoryIndex(null)}>{categoryRows.slice(0, 5).map((row, index) => {
                const isActive = activeCategoryIndex === index
                const isDimmed = activeCategoryIndex !== null && !isActive
                const pct = categorySpend > 0 ? Math.round((row.amountPaise / categorySpend) * 100) : 0
                return (
                  <button
                    type="button"
                    key={row.category}
                    className={`${isActive ? 'is-active' : ''}${isDimmed ? ' is-dimmed' : ''}`}
                    onMouseEnter={() => setActiveCategoryIndex(index)}
                    onFocus={() => setActiveCategoryIndex(index)}
                    onBlur={() => setActiveCategoryIndex(null)}
                    onClick={() => setActiveCategoryIndex((prev) => (prev === index ? null : index))}
                  >
                    <span><i style={{ background: colors[index % colors.length] }} />{row.category}</span>
                    <span className="category-row-meta">
                      <em className="category-pct">{pct}%</em>
                      <strong>{formatMoney(row.amountPaise, currency)}</strong>
                    </span>
                  </button>
                )
              })}</div>
            </>
          ) : <EmptyState text={categoryLoading ? 'Loading categories…' : 'No expenses this month'} />}
          {categoryError && <div className="category-load-error" role="status">Could not refresh this month’s categories.</div>}
          </div>
        </section>
      </div>
    </div>
  )
}

function Transactions({ currency, onEdit, onDelete, onBulkDelete, revision, dataCache }) {
  const [filters, setFilters] = useState({ search: '', type: '', category: '', from: '', to: '' })
  const [selectedMonth, setSelectedMonth] = useState('')
  const { selectedIds, selectionMode, toggle, selectOnly, selectAll, clear } = useMultiSelect()
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  const [limit, setLimit] = useState(20)
  const [loadingMore, setLoadingMore] = useState(false)
  const [expandedGroups, setExpandedGroups] = useState(() => new Set())
  const sentinelRef = useRef(null)
  const thisMonth = useMemo(currentMonthKey, [])
  const monthOptions = useMemo(() => {
    const opts = [{ value: '', label: 'All months' }]
    for (let i = 0; i < 6; i += 1) {
      const key = shiftMonthKey(thisMonth, -i)
      opts.push({ value: key, label: i === 0 ? 'This month' : formatMonthKey(key) })
    }
    return opts
  }, [thisMonth])
  const effectiveFilters = useMemo(() => {
    if (!selectedMonth) return filters
    const [y, m] = selectedMonth.split('-').map(Number)
    const from = `${y}-${String(m).padStart(2, '0')}-01`
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const to = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    return { ...filters, from, to }
  }, [filters, selectedMonth])
  const queryString = useMemo(() => new URLSearchParams({ page: '1', limit: String(limit), ...effectiveFilters }).toString(), [limit, effectiveFilters])
  const cacheKey = `transactions:${queryString}`
  const cachedEntry = useSyncExternalStore(dataCache.subscribe, () => dataCache.get(cacheKey))
  const previousQuery = limit > 20 ? new URLSearchParams({ page: '1', limit: String(limit - 20), ...effectiveFilters }).toString() : ''
  const previousItems = previousQuery ? (dataCache.get(`transactions:${previousQuery}`)?.data?.items || []) : []
  const items = cachedEntry?.data?.items || previousItems
  const monthTotals = cachedEntry?.data?.monthTotals || dataCache.get(`transactions:${previousQuery}`)?.data?.monthTotals || {}
  const total = cachedEntry?.data?.total || dataCache.get(`transactions:${previousQuery}`)?.data?.total || 0
  const hasMore = items.length < total
  const loading = !cachedEntry?.data && limit === 20
  const transactionGroups = useMemo(() => {
    const groups = new Map()
    const bundleMonths = new Map()
    for (const item of items) {
      if (!item.groupId) continue
      const monthKey = toDateIso(item.transactionDate).slice(0, 7) || 'undated'
      if (!bundleMonths.has(item.groupId) || monthKey > bundleMonths.get(item.groupId)) bundleMonths.set(item.groupId, monthKey)
    }
    for (const item of items) {
      const monthKey = item.groupId ? bundleMonths.get(item.groupId) : (toDateIso(item.transactionDate).slice(0, 7) || 'undated')
      if (!groups.has(monthKey)) groups.set(monthKey, [])
      groups.get(monthKey).push(item)
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a))
  }, [items])
  const [error, setError] = useState('')
  const [newIds, setNewIds] = useState(() => new Set())
  const knownIdsRef = useRef(cachedEntry?.data?.items ? new Set(cachedEntry.data.items.map((row) => row._id)) : null)
  useEffect(() => {
    let active = true
    if (dataCache.isFresh(cacheKey, revisionNumber)) {
      setLoadingMore(false)
      return undefined
    }
    dataCache.fetchOnce(
      cacheKey,
      () => api(`/api/transactions?${queryString}`).then((response) => response.json()),
      { revision: revisionNumber },
    ).then((data) => {
      if (!active) return
    const nextIds = (data.items || []).map((row) => row._id)
      if (knownIdsRef.current) {
        const added = nextIds.filter((id) => !knownIdsRef.current.has(id))
        if (added.length) setNewIds(new Set(added))
      }
      knownIdsRef.current = new Set(nextIds)
      if (limit > 20 && data.items?.length) {
        const previous = dataCache.get(`transactions:${new URLSearchParams({ page: '1', limit: String(limit - 20), ...effectiveFilters }).toString()}`)?.data?.items || []
        const seen = new Set(previous.map((row) => row._id))
        const appended = [...previous, ...data.items.filter((row) => !seen.has(row._id))]
        dataCache.set(cacheKey, { ...data, items: appended }, revisionNumber)
      }
      setError('')
    }).catch((err) => {
      if (active && err.name !== 'AbortError') setError(err.message)
    }).finally(() => {
      if (active) setLoadingMore(false)
    })
    return () => { active = false }
  }, [cacheKey, dataCache, effectiveFilters, limit, queryString, revisionNumber])
  useEffect(() => {
    if (!hasMore || loading || loadingMore) return undefined
    const node = sentinelRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) {
        setLoadingMore(true)
        setLimit((current) => current + 20)
      }
    }, { rootMargin: '120px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loading, loadingMore])
  function updateFilter(key, value) {
    knownIdsRef.current = null
    setNewIds(new Set())
    setLimit(20)
    setFilters((current) => ({ ...current, [key]: value }))
  }
  async function groupSelected() {
    const ids = [...selectedIds]
    const groupTitle = window.prompt('Name this transaction group')?.trim()
    if (!groupTitle) return
    try {
      await api('/api/transactions', { method: 'PUT', body: JSON.stringify({ action: 'group', ids, groupTitle }) })
      clear()
      dataCache.invalidateAll()
      revision.invalidate()
    } catch (error) {
      window.alert(error.message || 'Could not group transactions')
    }
  }
  async function ungroup(items) {
    try {
      await api('/api/transactions', { method: 'PUT', body: JSON.stringify({ action: 'ungroup', ids: items.map((item) => item._id) }) })
      dataCache.invalidateAll()
      revision.invalidate()
    } catch (error) {
      window.alert(error.message || 'Could not ungroup transactions')
    }
  }
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}>
        <div><p>Money log</p><h1>Transactions</h1></div>
      </header>
      <section className="filter-bar reveal" style={{ '--stagger': '45ms' }}>
        <label className="search-box"><Search size={17} /><input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search transactions" /></label>
        <select
          className="mobile-month-filter"
          aria-label="Filter by month"
          value={selectedMonth}
          onChange={(event) => {
            knownIdsRef.current = null
            setNewIds(new Set())
            setLimit(20)
            setSelectedMonth(event.target.value)
          }}
        >
          {monthOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
        </select>
        <select className="desktop-only-filter" value={filters.type} onChange={(event) => updateFilter('type', event.target.value)}><option value="">All types</option><option value="expense">Expenses</option><option value="income">Income</option></select>
        <select className="desktop-only-filter" value={filters.category} onChange={(event) => updateFilter('category', event.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category}>{category}</option>)}</select>
        <div className="desktop-only-filter"><DatePillInput value={filters.from} onChange={(value) => updateFilter('from', value)} placeholder="From date" ariaLabel="From date" /></div>
        <div className="desktop-only-filter"><DatePillInput value={filters.to} onChange={(value) => updateFilter('to', value)} placeholder="To date" ariaLabel="To date" /></div>
      </section>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <SelectionBar
        count={selectedIds.size}
        totalCount={items.length}
        onSelectAll={() => selectAll(items.map((row) => row._id))}
        onClear={clear}
        onDeleteSelected={async () => {
          const ok = await onBulkDelete([...selectedIds])
          if (ok) clear()
        }}
        onGroup={groupSelected}
      />
      <section className="transaction-list transaction-group reveal" style={{ '--stagger': '90ms' }}>
        {loading ? <PageSkeleton variant="transactions" /> : transactionGroups.length ? transactionGroups.map(([monthKey, monthItems], groupIndex) => (
          <div className="transaction-month-group" key={monthKey}>
            <div className="transaction-month-heading"><h2>{monthKey === 'undated' ? 'Undated' : new Date(`${monthKey}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2>{monthKey !== 'undated' && <strong>{formatMoney(monthTotals[monthKey] || 0, currency)}</strong>}</div>
            {(() => {
              const rendered = []
              const seenGroups = new Set()
              monthItems.forEach((item, index) => {
                if (!item.groupId || !item.groupTitle) {
                  rendered.push(<TransactionRow key={item._id} item={item} currency={currency} onEdit={onEdit} onDelete={onDelete} isNew={newIds.has(item._id)} index={groupIndex * 20 + index} selected={selectedIds.has(item._id)} selectionMode={selectionMode} onToggleSelect={toggle} onStartSelect={selectOnly} />)
                  return
                }
                if (seenGroups.has(item.groupId)) return
                seenGroups.add(item.groupId)
                const children = monthItems.filter((row) => row.groupId === item.groupId)
                const expanded = expandedGroups.has(item.groupId)
                const activeChildren = children.filter((row) => !row.isSettled)
                const settledCount = children.length - activeChildren.length
                const totalPaise = activeChildren.reduce((sum, row) => sum + (row.type === 'income' ? row.amountPaise : -row.amountPaise), 0)
                const countedChildren = activeChildren.length ? activeChildren : children
                const necessityCounts = { essential: 0, useful: 0, avoidable: 0 }
                countedChildren.forEach((child) => { const necessity = necessityCounts[child.necessity] === undefined ? 'useful' : child.necessity; necessityCounts[necessity] += 1 })
                const necessityPriority = { essential: 0, useful: 1, avoidable: 2 }
                const groupNecessity = Object.keys(necessityCounts).sort((a, b) => necessityCounts[b] - necessityCounts[a] || necessityPriority[b] - necessityPriority[a])[0]
                rendered.push(<div className={`transaction-bundle${expanded ? ' is-expanded' : ''}`} key={`bundle-${item.groupId}`}>
                  <button type="button" className={`bundle-header necessity-${groupNecessity}`} aria-expanded={expanded} onClick={() => setExpandedGroups((current) => { const next = new Set(current); if (next.has(item.groupId)) next.delete(item.groupId); else next.add(item.groupId); return next })}>
                    <span className="bundle-icon"><Layers3 size={17} /></span><span className="bundle-main"><span className="bundle-title-line"><strong>{item.groupTitle}</strong><small>· {children.length} items{settledCount ? ` · ${settledCount} settled` : ''}</small></span><span className="transaction-date">{formatHumanDate(item.transactionDate)}</span></span><strong className={`bundle-total transaction-amount ${totalPaise >= 0 ? 'income' : 'expense'}`}>{totalPaise > 0 ? '+' : totalPaise < 0 ? '-' : ''}{formatMoney(Math.abs(totalPaise), currency)}</strong>
                  </button>
                  <div className="bundle-body" aria-hidden={!expanded}><div className="bundle-content"><div className="bundle-children">{children.map((child, childIndex) => <TransactionRow key={child._id} item={child} currency={currency} onEdit={onEdit} onDelete={onDelete} isNew={newIds.has(child._id)} index={groupIndex * 20 + index + childIndex} selected={selectedIds.has(child._id)} selectionMode={selectionMode} onToggleSelect={toggle} onStartSelect={selectOnly} />)}</div><button type="button" className="bundle-ungroup" tabIndex={expanded ? 0 : -1} onClick={() => ungroup(children)}>Ungroup</button></div></div>
                </div>)
              })
              return rendered
            })()}
          </div>
        )) : <EmptyState text="No transactions match these filters" />}
        {hasMore && (
          <div ref={sentinelRef} className="infinite-scroll-sentinel" role="status" aria-live="polite">
            {loadingMore ? 'Loading more transactions…' : `Showing ${items.length} of ${total}`}
          </div>
        )}
      </section>
    </div>
  )
}

function Analytics({ currency, revision, dataCache, reducedMotion }) {
  const cacheKey = 'analytics:all'
  const cachedEntry = useSyncExternalStore(dataCache.subscribe, () => dataCache.get(cacheKey))
  const data = cachedEntry?.data || null
  const allPeriodCacheKey = 'analytics:period:all'
  const allPeriodEntry = useSyncExternalStore(dataCache.subscribe, () => dataCache.get(allPeriodCacheKey))
  const [error, setError] = useState('')
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  const [categoryMonth, setCategoryMonth] = useState('all')
  const [necessityPeriod, setNecessityPeriod] = useState('month')
  const [dailyRange, setDailyRange] = useState('30D')
  useEffect(() => {
    let active = true
    if (dataCache.isFresh(cacheKey, revisionNumber)) return undefined
    dataCache.fetchOnce(
      cacheKey,
      () => api('/api/analytics?categoryPeriod=all').then((response) => response.json()),
      { revision: revisionNumber },
    ).then(() => {
      if (!active) return
      setError('')
    }).catch((err) => {
      if (active && err.name !== 'AbortError') setError(err.message)
    })
    return () => { active = false }
  }, [dataCache, revisionNumber])
  useEffect(() => {
    if (dailyRange !== 'All' || dataCache.isFresh(allPeriodCacheKey, revisionNumber)) return undefined
    let active = true
    dataCache.fetchOnce(
      allPeriodCacheKey,
      () => api('/api/analytics?categoryPeriod=all&period=all').then((response) => response.json()),
      { revision: revisionNumber },
    ).catch((err) => { if (active && err.name !== 'AbortError') setError(err.message) })
    return () => { active = false }
  }, [allPeriodCacheKey, dailyRange, dataCache, revisionNumber])
  if (error && !data) return <div className="page-stack"><div className="error-banner" role="alert">{error}</div></div>
  if (!data) return <PageSkeleton variant="analytics" />
  const allPeriodDaily = allPeriodEntry?.data?.daily
  const dailySource = dailyRange === 'All' && allPeriodDaily ? allPeriodDaily : data.daily
  const rangeStart = new Date(`${todayIso()}T00:00:00.000Z`)
  if (dailyRange !== 'All') rangeStart.setUTCDate(rangeStart.getUTCDate() - (dailyRange === '30D' ? 29 : 89))
  const daily = dailySource
    .filter((row) => dailyRange === 'All' || row.date >= rangeStart.toISOString().slice(0, 10))
    .map((row) => ({ ...row, expense: row.expense / 100, income: row.income / 100 }))
  const monthly = data.monthly.map((row) => ({ ...row, expense: row.expense / 100, income: row.income / 100 }))
  const categoryRows = categoryMonth === 'all' ? data.category : Object.entries(data.categoryByMonth?.[categoryMonth] || {}).map(([category, amountPaise]) => ({ category, amountPaise })).sort((a, b) => b.amountPaise - a.amountPaise)
  const thisMonth = currentMonthKey()
  const prevMonth = shiftMonthKey(thisMonth, -1)
  const thisMonthSpend = monthly.find((row) => row.month === thisMonth)?.expense || 0
  const prevMonthSpend = monthly.find((row) => row.month === prevMonth)?.expense || 0
  const todayDay = Number(todayIso().slice(-2))
  const [, prevMonthNumber] = prevMonth.split('-').map(Number)
  const [prevYearNumber] = prevMonth.split('-').map(Number)
  const previousMonthDays = new Date(prevYearNumber, prevMonthNumber, 0).getDate()
  const yearTotalPaise = data.yearTotalPaise || 0
  const necessitySource = necessityPeriod === 'all' ? data.necessityAll : data.necessity
  const necessityStats = ['essential', 'useful', 'avoidable'].map((necessity) => ({ necessity, amountPaise: necessitySource?.find((row) => row.necessity === necessity)?.amountPaise || 0 }))
  const necessityTotal = necessityStats.reduce((sum, row) => sum + row.amountPaise, 0)
  const shortDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  const fullDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
  const dailyTickCount = Math.min(5, daily.length)
  const dailyTicks = daily.length < 2 ? daily.map((row) => row.date) : Array.from({ length: dailyTickCount }, (_, index) => daily[Math.round(index * (daily.length - 1) / (dailyTickCount - 1))].date)
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}><div><p>Insights</p><h1>Analytics</h1></div></header>
      {error && <div className="error-banner" role="alert">Could not refresh analytics. Showing the last saved view.</div>}
      <div className="analytics-grid">
        <section className="analytics-panel analytics-highlights editorial-card reveal" style={{ '--stagger': '50ms' }}>
          <div className="panel-head"><div><span>Spending pace</span><small>Year and month averages</small></div></div>
          <div className="spending-stats-grid">
            <div className="spending-stat"><span>Avg monthly spend (this year)</span><strong>{formatMoney(data.yearElapsedMonths ? yearTotalPaise / data.yearElapsedMonths : 0, currency)}</strong><small>{data.yearElapsedMonths || 0} elapsed months</small></div>
            <div className="spending-stat"><span>Avg daily spend (this year)</span><strong>{formatMoney(data.yearElapsedDays ? yearTotalPaise / data.yearElapsedDays : 0, currency)}</strong><small>{data.yearElapsedDays || 0} elapsed days</small></div>
            <div className="spending-stat"><span>Avg daily spend (this month)</span><strong>{formatMoney(todayDay ? thisMonthSpend * 100 / todayDay : 0, currency)}</strong><small>{todayDay} elapsed days</small></div>
            <div className="spending-stat"><span>Avg daily spend (last month)</span><strong>{formatMoney(previousMonthDays ? prevMonthSpend * 100 / previousMonthDays : 0, currency)}</strong><small>{formatMonthKey(prevMonth)} · {previousMonthDays} days</small></div>
          </div>
          <div className="necessity-breakdown">
            <div className="necessity-head"><strong>Essential / Useful / Avoidable</strong><select className="analytics-month-select" aria-label="Necessity spending period" value={necessityPeriod} onChange={(event) => setNecessityPeriod(event.target.value)}><option value="month">This month</option><option value="all">All time</option></select></div>
            <div className="necessity-segmented-bar" role="img" aria-label={`${necessityPeriod === 'month' ? 'Current month' : 'All time'} spending split: ${necessityStats.map((row) => `${row.necessity} ${necessityTotal ? Math.round(row.amountPaise / necessityTotal * 100) : 0}%`).join(', ')}`}>
              {necessityStats.map((row) => <span key={row.necessity} className={`necessity-fill necessity-${row.necessity}`} style={{ width: `${necessityTotal ? row.amountPaise / necessityTotal * 100 : 0}%` }} />)}
            </div>
            <div className="necessity-breakdown-legend">{necessityStats.map((row) => <div key={row.necessity}><span><i className={`necessity-dot necessity-${row.necessity}`} />{row.necessity} · {necessityTotal ? Math.round(row.amountPaise / necessityTotal * 100) : 0}%</span><strong>{formatMoney(row.amountPaise, currency)}</strong></div>)}</div>
          </div>
        </section>
        <section className="analytics-panel daily-spend-panel editorial-card reveal" style={{ '--stagger': '105ms' }}>
          <div className="panel-head"><div><span>Daily expenditure</span><small>{dailyRange === 'All' ? 'All recorded activity' : `Last ${dailyRange === '30D' ? '30' : '90'} days`}</small></div><div className="chart-range-switch" role="group" aria-label="Daily expenditure date range">{['30D', '90D', 'All'].map((range) => <button type="button" key={range} className={dailyRange === range ? 'active' : ''} aria-pressed={dailyRange === range} onClick={() => setDailyRange(range)}>{range}</button>)}</div></div>
          {daily.length ? <div className="analytics-chart"><ResponsiveContainer width="100%" height="100%">
            <AreaChart data={daily} margin={{ top: 8, right: 8, bottom: 0, left: -25 }}>
              <defs><linearGradient id="analytics-expense-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#fb7185" stopOpacity={0.22} /><stop offset="100%" stopColor="#fb7185" stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" strokeOpacity={0.48} />
              <XAxis dataKey="date" ticks={dailyTicks} padding={{ left: 8, right: 8 }} tickFormatter={shortDate} tick={{ fill: 'var(--muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: 'var(--muted)', fontSize: 11, fontVariantNumeric: 'tabular-nums' }} axisLine={false} tickLine={false} />
              <Tooltip wrapperClassName="chart-tooltip" cursor={false} allowEscapeViewBox={{ x: false, y: true }} labelFormatter={(value) => fullDate(String(value))} formatter={(value) => formatMoney(value * 100, currency)} contentStyle={{ background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 16, color: 'var(--text)' }} />
              <Area type="monotone" dataKey="expense" stroke="var(--expense)" strokeWidth={1.75} fill="url(#analytics-expense-area)" dot={false} activeDot={{ r: 3, strokeWidth: 0 }} isAnimationActive={!reducedMotion} animationDuration={580} animationEasing="ease-out" />
            </AreaChart>
          </ResponsiveContainer></div> : <EmptyState />}
        </section>
        <section className="analytics-category editorial-card reveal" style={{ '--stagger': '160ms' }}>
          <div className="panel-head"><div><span>Spend by category</span><small>{categoryMonth === 'all' ? 'All recorded spending' : formatMonthKey(categoryMonth)}</small></div>
            <select className="analytics-month-select" value={categoryMonth} onChange={(event) => setCategoryMonth(event.target.value)} aria-label="Filter category spending by month">
              <option value="all">All time</option>
              {(data.availableMonths || []).map((month) => <option key={month} value={month}>{formatMonthKey(month)}</option>)}
            </select>
          </div>
          {categoryRows.length ? categoryRows.map((row, index) => (
            <div className="category-progress" key={row.category}>
              <div><span><i style={{ background: colors[index % colors.length] }} />{row.category}</span><strong>{formatMoney(row.amountPaise, currency)}</strong></div>
              <div className="progress-track"><b style={{ width: `${Math.max(5, row.amountPaise / categoryRows[0].amountPaise * 100)}%`, background: colors[index % colors.length] }} /></div>
            </div>
          )) : <EmptyState />}
        </section>
      </div>
    </div>
  )
}

const ACCENT_PRESETS = [
  { id: 'ivory', label: 'Ivory', color: '#EFE6D8' },
  { id: 'mint', label: 'Mint', color: '#34D399' },
  { id: 'sky', label: 'Sky Blue', color: '#38BDF8' },
  { id: 'indigo', label: 'Indigo', color: '#818CF8' },
  { id: 'amber', label: 'Amber', color: '#FBBF24' },
  { id: 'rose', label: 'Coral Rose', color: '#FB7185' },
]
const VALID_ACCENT_IDS = new Set(ACCENT_PRESETS.map((preset) => preset.id))
const OTA_UPDATE_URL = String(import.meta.env.VITE_OTA_UPDATE_URL || '').trim()
const EMBEDDED_APP_VERSION = String(import.meta.env.VITE_APP_VERSION || '1.0.0')

function compareBundleVersions(left, right) {
  const parse = (version) => String(version || '').replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0)
    if (difference) return Math.sign(difference)
  }
  return 0
}

function readStoredAccent(userId = '') {
  const stored = (userId && localStorage.getItem(`xpensivee:${userId}:accent`)) || localStorage.getItem('xpensivee-accent')
  return stored && VALID_ACCENT_IDS.has(stored) ? stored : 'ivory'
}

function Settings({ currency, setCurrency, theme, setTheme, accent, setAccent, userName, email, onProfileSaved, onLogout }) {
  const [profileName, setProfileName] = useState(userName || 'Personal')
  const [profileEmail, setProfileEmail] = useState(email || '')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [profileFeedback, setProfileFeedback] = useState(null)
  const [passwordFeedback, setPasswordFeedback] = useState(null)
  const [profileBusy, setProfileBusy] = useState(false)
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [profileEditing, setProfileEditing] = useState(false)
  const [installedVersion, setInstalledVersion] = useState(EMBEDDED_APP_VERSION)
  const [otaStatus, setOtaStatus] = useState('')
  const [otaBusy, setOtaBusy] = useState(false)

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined
    let active = true
    CapacitorUpdater.current().then(({ bundle, native }) => {
      if (!active) return
      const version = bundle?.version && bundle.version !== 'builtin' ? bundle.version : native
      if (version && version !== 'builtin') setInstalledVersion(version)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  async function checkForUpdates() {
    if (!Capacitor.isNativePlatform() || otaBusy) return
    setOtaBusy(true)
    setOtaStatus('Checking for updates…')
    try {
      if (!OTA_UPDATE_URL) {
        throw new Error(`VITE_OTA_UPDATE_URL is not configured (defined: ${Boolean(OTA_UPDATE_URL)}).`)
      }
      const response = await fetch(OTA_UPDATE_URL, { cache: 'no-store', credentials: 'omit' })
      const manifestText = await response.text()
      console.info('[OTA] Manifest HTTP response', {
        url: OTA_UPDATE_URL,
        status: response.status,
        ok: response.ok,
        body: manifestText,
      })
      if (!response.ok) throw new Error(`Update manifest request failed with HTTP ${response.status}.`)

      let payload
      try {
        payload = JSON.parse(manifestText)
      } catch (err) {
        throw new Error(`Update manifest JSON parse failed (HTTP ${response.status}): ${err?.message || String(err)}`)
      }
      console.info('[OTA] Parsed manifest response JSON', payload)

      let remote = payload
      if (!payload.version && typeof payload.body === 'string') {
        try {
          remote = JSON.parse(payload.body)
        } catch (err) {
          throw new Error(`Release manifest JSON parse failed (HTTP ${response.status}): ${err?.message || String(err)}`)
        }
        console.info('[OTA] Parsed release notes manifest JSON', remote)
      }
      const remoteVersion = String(remote.version || '').trim()
      const bundleUrl = String(remote.url || remote.bundleUrl || remote.distUrl || '').trim()
      console.info('[OTA] Resolved update manifest', { remoteVersion, bundleUrl, installedVersion })
      if (!remoteVersion || !bundleUrl) throw new Error('Update manifest is missing version or bundle URL.')
      if (compareBundleVersions(remoteVersion, installedVersion) <= 0) {
        setOtaStatus("You're up to date")
        return
      }
      setOtaStatus('Downloading update…')
      const downloadOptions = { version: remoteVersion, url: bundleUrl }
      console.info('[OTA] CapacitorUpdater.download() starting', downloadOptions)
      const bundle = await CapacitorUpdater.download(downloadOptions)
      console.info('[OTA] CapacitorUpdater.download() completed', bundle)
      console.info('[OTA] Applying downloaded bundle with CapacitorUpdater.set()', { id: bundle.id })
      await CapacitorUpdater.set({ id: bundle.id })
    } catch (err) {
      const message = err?.message || String(err)
      console.error('[OTA] Update check/download/apply failed', err)
      setOtaStatus(`Update failed: ${message}`)
    } finally {
      setOtaBusy(false)
    }
  }
  async function saveProfile(event) {
    event.preventDefault()
    setProfileBusy(true); setProfileFeedback(null)
    try {
      const response = await api('/api/profile', { method: 'PUT', body: JSON.stringify({ action: 'profile', name: profileName, email: profileEmail }) })
      const result = await response.json()
      onProfileSaved?.(result)
      setProfileFeedback({ ok: true, text: 'Profile saved.' })
    } catch (err) { setProfileFeedback({ ok: false, text: err.message || 'Could not save profile.' }) }
    finally { setProfileBusy(false) }
  }
  async function changePassword(event) {
    event.preventDefault()
    setPasswordFeedback(null)
    if (newPassword.length < 4) { setPasswordFeedback({ ok: false, text: 'New password must be at least 4 characters.' }); return }
    if (newPassword !== confirmPassword) { setPasswordFeedback({ ok: false, text: 'New passwords do not match.' }); return }
    setPasswordBusy(true)
    try {
      await api('/api/profile', { method: 'PUT', body: JSON.stringify({ action: 'password', currentPassword, newPassword }) })
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('')
      setPasswordFeedback({ ok: true, text: 'Password updated.' })
    } catch (err) { setPasswordFeedback({ ok: false, text: err.message || 'Could not update password.' }) }
    finally { setPasswordBusy(false) }
  }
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
  const activeAccent = ACCENT_PRESETS.find((preset) => preset.id === accent) || ACCENT_PRESETS[0]
  return (
    <div className="page-stack">
      <header className="page-header reveal" style={{ '--stagger': '0ms' }}><div><p>Preferences</p><h1>Settings</h1></div></header>
      <section className="settings-list reveal" style={{ '--stagger': '50ms' }}>
        <div className={`settings-profile-block${profileEditing ? ' is-editing' : ''}`}>
          <div className="profile-summary">
            <span className="profile-avatar" aria-hidden="true">{(userName || profileName || 'P').trim().charAt(0).toUpperCase()}</span>
            <span className="profile-summary-copy"><strong>{userName || profileName || 'Personal'}</strong><small>{email || profileEmail || 'Personal account'}</small></span>
            <span className="profile-account-label">Personal account</span>
            {profileEditing && <button type="button" className="secondary-button profile-cancel-toggle" onClick={() => { setProfileName(userName || 'Personal'); setProfileEmail(email || ''); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); setProfileFeedback(null); setPasswordFeedback(null); setProfileEditing(false) }}>Cancel</button>}
            <button type="button" className="secondary-button profile-edit-toggle" aria-expanded={profileEditing} onClick={() => { setProfileEditing((open) => !open); setProfileFeedback(null); setPasswordFeedback(null) }}>{profileEditing ? 'Done' : 'Edit profile'}</button>
          </div>
          <div className={`settings-profile-editor${profileEditing ? ' is-open' : ''}`} aria-hidden={!profileEditing}>
            <div className="settings-profile-editor-inner">
              <form className="settings-profile-form" onSubmit={saveProfile}>
                <label><span>Name</span><input value={profileName} onChange={(event) => setProfileName(event.target.value)} maxLength={48} required tabIndex={profileEditing ? 0 : -1} /></label>
                <label><span>Email <small>Optional</small></span><input type="email" value={profileEmail} onChange={(event) => setProfileEmail(event.target.value)} placeholder="you@example.com" tabIndex={profileEditing ? 0 : -1} /></label>
                <button type="submit" className="secondary-button" disabled={profileBusy} tabIndex={profileEditing ? 0 : -1}>{profileBusy ? 'Saving…' : 'Save profile'}</button>
                {profileFeedback && <span className={`settings-feedback${profileFeedback.ok ? ' is-success' : ' is-error'}`} role="status">{profileFeedback.text}</span>}
              </form>
              <form className="settings-password-form" onSubmit={changePassword}>
                <label><span>Current password</span><input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required tabIndex={profileEditing ? 0 : -1} /></label>
                <label><span>New password</span><input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} autoComplete="new-password" minLength={4} required tabIndex={profileEditing ? 0 : -1} /></label>
                <label><span>Confirm new password</span><input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" minLength={4} required tabIndex={profileEditing ? 0 : -1} /></label>
                <button type="submit" className="secondary-button" disabled={passwordBusy} tabIndex={profileEditing ? 0 : -1}>{passwordBusy ? 'Updating…' : 'Update password'}</button>
                {passwordFeedback && <span className={`settings-feedback${passwordFeedback.ok ? ' is-success' : ' is-error'}`} role="status">{passwordFeedback.text}</span>}
              </form>
            </div>
          </div>
        </div>
        <div className="settings-row"><div><strong>Theme</strong><span>Choose your preferred appearance</span></div>
          <div className="segmented"><button className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')}><Moon size={16} />Dark</button><button className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')}><Sun size={16} />Light</button></div>
        </div>
        <div className="settings-row settings-accent-row">
          <div><strong>Accent Color</strong><span>Highlight color across the app</span></div>
          <div className="accent-picker-control">
            <span className="accent-picker-label">{activeAccent.label}</span>
            <div className="accent-swatches" role="radiogroup" aria-label="Accent color">
              {ACCENT_PRESETS.map((preset) => {
                const isSelected = preset.id === activeAccent.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={preset.label}
                    title={preset.label}
                    className={`accent-swatch${isSelected ? ' active' : ''}`}
                    style={{ '--swatch-color': preset.color }}
                    onClick={() => setAccent(preset.id)}
                  >
                    <span />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        <div className="settings-row"><div><strong>Currency</strong><span>Used throughout the application</span></div>
          <select value={currency} onChange={(event) => setCurrency(event.target.value)}><option value="INR">INR · ₹</option><option value="USD">USD · $</option><option value="EUR">EUR · €</option></select>
        </div>
        <button className="settings-row settings-button" onClick={exportCsv}><div><strong>Export data</strong><span>Download all transactions as CSV</span></div><Download size={20} /></button>
        {Capacitor.isNativePlatform() && <div className="settings-row ota-update-row"><div><strong>App version</strong><span>v{installedVersion}</span>{otaStatus && <small role="status" aria-live="polite">{otaStatus}</small>}</div><button type="button" className="secondary-button" onClick={checkForUpdates} disabled={otaBusy}>{otaBusy ? 'Checking…' : 'Check for updates'}</button></div>}
        <button className="settings-row settings-button" onClick={onLogout}><div><strong>Log out</strong><span>Sign out of this account</span></div><LogOut size={20} /></button>
      </section>
      <section className="app-info"><div className="brand-mark small"><img src="/icon.svg" alt="" /></div><div><strong>Xpensivee</strong><span>Personal finance tracker · Mobile PWA</span></div></section>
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

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error(`Could not read ${file.name || 'image'}.`))
    reader.readAsDataURL(file)
  })
}

function AddModal({ item, autoStartVoice = false, onClose, onSaved }) {
  const [mode, setMode] = useState(item ? 'manual' : 'voice')
  const [reviewSource, setReviewSource] = useState('voice')
  const [closing, setClosing] = useState(false)
  const voiceSupported = isAudioCaptureSupported()
  const [listening, setListening] = useState(false)
  const [voiceStage, setVoiceStage] = useState('idle')
  const [audioLevel, setAudioLevel] = useState(0)
  const [audioBands, setAudioBands] = useState([0, 0, 0, 0, 0, 0, 0, 0, 0])
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [text, setText] = useState('')
  const [sourceTranscript, setSourceTranscript] = useState('')
  const [confidenceWarning, setConfidenceWarning] = useState('')
  const [pendingAudio, setPendingAudio] = useState(null)
  const [scanFiles, setScanFiles] = useState([])
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const extractionGate = useMemo(() => createExtractionGate(), [])
  const saveGate = useMemo(() => createExtractionGate(), [])
  const [drafts, setDrafts] = useState([])
  const [groupAll, setGroupAll] = useState(false)
  const [groupTitle, setGroupTitle] = useState('')
  const [groupId, setGroupId] = useState('')
  const [batchSaving, setBatchSaving] = useState(false)
  const activePointer = useRef(null)
  const closeTimerRef = useRef(null)
  const scanInputRef = useRef(null)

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
    onBands: setAudioBands,
    onError: (message) => {
      setError(message)
      if (message) setVoiceStage('idle')
    },
    onComplete: (capture) => {
      setVoiceStage('transcribing')
      setPendingAudio(capture)
    },
  }))
  const autoStartRef = useRef(false)
  useEffect(() => {
    if (!autoStartVoice || !voiceSupported || autoStartRef.current) return
    autoStartRef.current = true
    const timer = window.setTimeout(() => {
      setMode('voice')
      voiceController.press()
    }, 80)
    return () => window.clearTimeout(timer)
  }, [autoStartVoice, voiceSupported, voiceController])
  const [preview, setPreview] = useState(item ? {
    amount: (item.amountPaise / 100).toFixed(2),
    type: item.type,
    title: item.title,
    category: item.category,
    necessity: item.necessity || 'useful',
    description: item.description || '',
    transactionDate: isValidDateIso(item.transactionDate) ? toDateIso(item.transactionDate) : todayIso(),
  } : {
    amount: '',
    type: 'expense',
    title: '',
    category: 'Food & Dining',
    necessity: 'useful',
    description: '',
    transactionDate: todayIso(),
  })

  function update(key, value) { setPreview((current) => ({ ...current, [key]: value })) }

  useEffect(() => {
    voiceController.activate()
    return () => voiceController.cancel()
  }, [voiceController])

  useEffect(() => {
    if (!listening) return undefined
    const started = Date.now()
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000))
    }, 250)
    return () => {
      window.clearInterval(timer)
      setElapsedSeconds(0)
    }
  }, [listening])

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
      if (/\b(?:lend(?:ing|ed)?|gave|give|owes? me)\b/i.test(description)) {
        try {
          const oweResponse = await api('/api/extract-owes', { method: 'POST', body: JSON.stringify({ text: description, existingPeople: [] }) })
          const oweResult = await oweResponse.json()
          const lendings = (oweResult.owes || []).filter((entry) => entry.direction === 'they_owe' && entry.personName && Number(entry.amount) > 0)
          if (lendings.length && lendings.length === (oweResult.owes || []).length) {
            for (const entry of lendings) {
              await api('/api/owes', { method: 'POST', body: JSON.stringify({ direction: 'they_owe', personName: entry.personName, amountPaise: Math.round(Number(entry.amount) * 100), note: entry.note || '', date: entry.date || todayIso() }) })
            }
            onSaved({ count: lendings.length })
            return
          }
        } catch {
          // Keep the normal transaction extraction path available when IOU extraction is unavailable.
        }
      }
      const extracted = await requestExtraction(description, (path, reqOptions) => api(path, {
        ...reqOptions,
        signal: AbortSignal.timeout(15000),
      }))
      setSourceTranscript(description)
      if (options.forceReview || extracted.length > 1) {
        setGroupAll(false); setGroupTitle(''); setGroupId('')
        setReviewSource(options.reviewSource || 'voice')
        setDrafts(extracted.map((entry) => createReviewDraft(entry, { lowConfidence: options.lowConfidence, selected: true })))
        setMode('review')
      } else {
        const transaction = extracted[0]
        const result = applyExtraction({}, transaction)
        setPreview((current) => {
          const applied = applyExtraction(current, transaction).preview
          return {
            ...applied,
            type: transaction.type || '',
            transactionDate: isValidDateIso(transaction.transactionDate) ? transaction.transactionDate : todayIso(),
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
  }, [extractionGate, onSaved])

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
      const selectedBatchCount = drafts.filter((draft) => draft.selected !== false).length
      const shouldGroup = groupAll && selectedBatchCount >= 2
      const suggestedTitle = drafts.find((draft) => draft.selected !== false)?.title?.trim() || 'Grouped transactions'
      const resolvedGroupId = shouldGroup ? (groupId || (globalThis.crypto?.randomUUID?.() || `group-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)) : ''
      if (shouldGroup && !groupId) setGroupId(resolvedGroupId)
      const resolvedGroupTitle = groupTitle.trim() || suggestedTitle
      const result = await saveReviewBatch(drafts, async (transaction) => {
        const response = await api('/api/transactions', {
          method: 'POST',
          body: JSON.stringify(shouldGroup ? { ...transaction, groupId: resolvedGroupId, groupTitle: resolvedGroupTitle } : transaction),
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

  async function handleScanSelection(event) {
    const files = [...(event.target.files || [])].slice(0, 5)
    event.target.value = ''
    if (!files.length) return
    setError('')
    try {
      const prepared = await Promise.all(files.map(async (file) => {
        const dataUrl = await readFileAsDataUrl(file)
        return { name: file.name, mimeType: file.type || 'image/png', dataUrl }
      }))
      setScanFiles(prepared)
    } catch (err) {
      setError(err.message || 'Could not load the selected screenshot.')
    }
  }

  async function runScreenshotScan() {
    if (!scanFiles.length || scanning) return
    setScanning(true)
    setError('')
    setConfidenceWarning('')
    setSourceTranscript('')
    try {
      const images = scanFiles.map((file) => ({ mimeType: file.mimeType, data: file.dataUrl }))
      const extracted = await requestScreenshotScan(images, (path, options) => api(path, {
        ...options,
        signal: AbortSignal.timeout(28000),
      }))
      setGroupAll(false); setGroupTitle(''); setGroupId('')
      setReviewSource('scan')
      setDrafts(extracted.map((entry) => createReviewDraft(entry, { selected: true })))
      setMode('review')
    } catch (err) {
      const message = err.name === 'TimeoutError' || err.name === 'AbortError'
        ? 'Scanning took too long. Try a smaller screenshot.'
        : err.message === 'AUTH_REQUIRED'
          ? 'Please sign in again.'
          : err.message || 'Could not extract transactions from the screenshot.'
      setError(message)
    } finally {
      setScanning(false)
    }
  }

  function addReviewDraft() {
    setDrafts((current) => [...current, createReviewDraft({ category: 'Food & Dining', type: 'expense', transactionDate: todayIso() }, { selected: true })])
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
        body: JSON.stringify({ ...preview, transactionDate: isValidDateIso(preview.transactionDate) ? preview.transactionDate : todayIso(), amountPaise }),
      })
      await response.json()
      onSaved({ count: item ? 0 : 1, updated: Boolean(item), close: true })
    } catch (err) { setError(err.message || 'Could not save transaction') }
    finally { saveGate.finish(); setLoading(false) }
  }

  const selectedCount = drafts.filter((draft) => !draft.saved && draft.selected !== false).length

  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="dialog" aria-modal="true" onMouseDown={(event) => event.target === event.currentTarget && requestClose()}>
      <div className={`modal-card glass-surface${closing ? ' is-closing' : ''}`}>
        <header className="modal-header">
          <div>
            <p>{item ? 'Edit transaction' : 'New transaction'}</p>
            <h2>{item ? 'Update details' : mode === 'scan' ? 'Import screenshots' : mode === 'text' ? 'Paste text' : 'Add an entry'}</h2>
          </div>
          <div className="modal-header-actions">
            {!item && (
              <>
                <button
                  type="button"
                  className={`modal-subtle-action${mode === 'manual' ? ' active' : ''}`}
                  onClick={() => { setError(''); setMode(mode === 'manual' ? 'voice' : 'manual') }}
                  title="Manual entry"
                  aria-label="Manual entry"
                >
                  <ReceiptText size={16} />
                  <span>Manual</span>
                </button>
                <button
                  type="button"
                  className={`modal-subtle-action${mode === 'text' ? ' active' : ''}`}
                  onClick={() => { setError(''); setMode(mode === 'text' ? 'voice' : 'text') }}
                  title="Text Extractor"
                  aria-label="Text Extractor"
                >
                  <Sparkles size={15} />
                  <span>Text</span>
                </button>
              </>
            )}
          </div>
        </header>
        {error && <div className="error-text" role="alert" aria-live="polite">{error}</div>}
        {mode === 'scan' && (
          <div className="scan-entry">
            <input
              ref={scanInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              onChange={handleScanSelection}
            />
            <button type="button" className="scan-dropzone" onClick={() => scanInputRef.current?.click()} disabled={scanning}>
              <ImagePlus size={28} />
              <strong>{scanFiles.length ? 'Add or replace screenshots' : 'Upload payment screenshots'}</strong>
              <span>GPay, PhonePe, Paytm, or bank history · up to 5 images</span>
            </button>
            {scanFiles.length > 0 && (
              <div className="scan-thumbs">
                {scanFiles.map((file, index) => (
                  <div className="scan-thumb" key={`${file.name}-${index}`}>
                    <img src={file.dataUrl} alt={file.name} />
                    <button
                      type="button"
                      aria-label={`Remove ${file.name}`}
                      onClick={() => setScanFiles((current) => current.filter((_, idx) => idx !== index))}
                      disabled={scanning}
                    ><X size={13} /></button>
                  </div>
                ))}
              </div>
            )}
            <button type="button" className="primary-button" onClick={runScreenshotScan} disabled={!scanFiles.length || scanning} aria-busy={scanning}>
              <Sparkles size={16} />{scanning ? 'Scanning screenshots…' : `Scan ${scanFiles.length || ''} screenshot${scanFiles.length === 1 ? '' : 's'}`}
            </button>
          </div>
        )}
        {mode === 'voice' && (
          <div className="voice-entry">
            <div className={`voice-ring${listening ? ' listening' : ''}${voiceStage === 'transcribing' || voiceStage === 'extracting' ? ' processing' : ''}`} style={{ '--audio-level': audioLevel.toFixed(3) }}>
              <span className="voice-ring-outer" aria-hidden="true" />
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
            <div
              className={`voice-waveform nine-bar${listening ? ' active' : ''}${voiceStage === 'transcribing' || voiceStage === 'extracting' ? ' processing' : ''}`}
              aria-hidden="true"
            >
              {audioBands.map((band, index) => (
                <span
                  key={index}
                  style={{
                    '--bar-index': index,
                    transform: listening
                      ? `scaleY(${Math.max(0.22, Math.min(1, band * 1.15 + 0.16)).toFixed(3)})`
                      : undefined,
                  }}
                />
              ))}
            </div>
            <div className="voice-status-line">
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
              {listening && <span className="voice-timer" aria-live="off">{formatRecordingTimer(elapsedSeconds)}</span>}
            </div>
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
            <button className="primary-button" onClick={() => extractText(text, { forceReview: true, reviewSource: 'text' })} disabled={loading} aria-busy={loading}><Sparkles size={16} />{loading ? 'Extracting transaction…' : 'Extract transaction'}</button>
          </div>
        )}
        {mode === 'review' && (
          <section className="voice-review" aria-label="Review extracted transactions">
            <header className="voice-review-head">
              <div>
                <h3>{drafts.length} transaction{drafts.length === 1 ? '' : 's'} found</h3>
                <p>Total expenses: <strong>{formatMoney(drafts.reduce((sum, draft) => draft.selected !== false && draft.type === 'expense' && Number.isFinite(Number(draft.amount)) && Number(draft.amount) > 0 ? sum + Number(draft.amount) * 100 : sum, 0))}</strong></p>
              </div>
              <button type="button" className="review-add-pill" onClick={addReviewDraft} disabled={batchSaving} title="Add another transaction">
                <Plus size={14} /><span>Add another</span>
              </button>
            </header>
            {confidenceWarning && <div className="confidence-banner" role="alert">{confidenceWarning}</div>}
            {sourceTranscript && <details className="source-transcript" open><summary>Transcript</summary><p>{sourceTranscript}</p></details>}
            {drafts.filter((draft) => draft.selected !== false).length >= 2 && <div className={`group-all-control${groupAll ? ' is-enabled' : ''}`}>
              <label className="group-all-toggle"><input type="checkbox" checked={groupAll} disabled={batchSaving} onChange={(event) => { const enabled = event.target.checked; setGroupAll(enabled); if (enabled) setGroupId((current) => current || (globalThis.crypto?.randomUUID?.() || `group-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)); else setGroupId('') }} /><Layers3 size={15} /><span>Group all</span></label>
              <div className={`group-name-reveal${groupAll ? ' is-open' : ''}`} aria-hidden={!groupAll}><div className="input-with-mic group-title-input"><input value={groupTitle} onChange={(event) => setGroupTitle(event.target.value)} placeholder={drafts.find((draft) => draft.selected !== false)?.title || 'Grouped transactions'} aria-label="Group name" disabled={!groupAll || batchSaving} tabIndex={groupAll ? 0 : -1} /><InlineMicButton label="Dictate group title" onStart={() => setGroupTitle('')} onTranscribed={setGroupTitle} disabled={!groupAll || batchSaving} /></div></div>
            </div>}
            <div className="voice-review-list">
              {drafts.map((draft, index) => {
                const isSelected = draft.selected !== false
                return (
                <article className={`voice-review-item ${draft.saved ? 'saved' : ''} ${!isSelected ? 'is-unchecked' : ''} ${draft.needsReview && !draft.saved && isSelected ? 'needs-review' : ''}`} key={draft.id}>
                  <div className="voice-review-item-head">
                    {!draft.saved && (
                      <button
                        type="button"
                        className={`review-check${isSelected ? ' is-checked' : ''}`}
                        onClick={() => updateDraft(draft.id, 'selected', !isSelected)}
                        aria-label={isSelected ? `Deselect transaction ${index + 1}` : `Select transaction ${index + 1}`}
                        aria-pressed={isSelected}
                        disabled={batchSaving}
                      >
                        {isSelected && <Check size={13} strokeWidth={3} />}
                      </button>
                    )}
                    <strong>Transaction {index + 1}</strong>
                    {draft.saved ? <span className="review-saved">Saved</span> : <>
                      {draft.needsReview && isSelected && <span className="review-needed">Check details</span>}
                      <button type="button" className="icon-button" aria-label={`Remove transaction ${index + 1}`} onClick={() => setDrafts((current) => current.filter((item) => item.id !== draft.id))}><Trash2 size={16} /></button>
                    </>}
                  </div>
                  <div className="voice-review-grid">
                    <label className={isSelected && (!draft.title.trim() || draft.reviewReasons?.includes('title')) ? 'field-uncertain' : ''}>
                      <span>Description</span>
                      <div className="input-with-mic">
                        <input value={draft.title} onChange={(event) => updateDraft(draft.id, 'title', event.target.value)} placeholder="Transaction title" disabled={draft.saved || batchSaving || !isSelected} />
                        {!draft.saved && isSelected && <InlineMicButton label="Dictate description" onStart={() => updateDraft(draft.id, 'title', '')} onTranscribed={(snippet) => updateDraft(draft.id, 'title', snippet)} disabled={batchSaving} />}
                      </div>
                    </label>
                    <label className={isSelected && (!draft.amount || draft.reviewReasons?.includes('amount') || draft.reviewReasons?.includes('transcript')) ? 'field-uncertain' : ''}><span>Amount (₹)</span><input inputMode="decimal" value={draft.amount} onChange={(event) => updateDraft(draft.id, 'amount', event.target.value)} placeholder="0.00" disabled={draft.saved || batchSaving || !isSelected} /></label>
                    <label className={isSelected && (!draft.type || draft.reviewReasons?.includes('type')) ? 'field-uncertain' : ''}><span>Type</span><select value={draft.type} onChange={(event) => updateDraft(draft.id, 'type', event.target.value)} disabled={draft.saved || batchSaving || !isSelected}><option value="">Choose type</option><option value="expense">Expense</option><option value="income">Income</option></select></label>
                    <label className={isSelected && (!draft.transactionDate || draft.reviewReasons?.includes('date')) ? 'field-uncertain' : ''}><span>Date</span><DatePillInput value={draft.transactionDate} onChange={(value) => updateDraft(draft.id, 'transactionDate', value)} disabled={draft.saved || batchSaving || !isSelected} /></label>
                    <label><span>Category</span><select value={draft.category} onChange={(event) => updateDraft(draft.id, 'category', event.target.value)} disabled={draft.saved || batchSaving || !isSelected}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
                    <label className="review-necessity-field"><span>Necessity</span><NecessitySelector value={draft.necessity} onChange={(value) => updateDraft(draft.id, 'necessity', value)} disabled={draft.saved || batchSaving || !isSelected} /></label>
                    <label className="review-description">
                      <span>Notes / payment method</span>
                      <div className="input-with-mic">
                        <input value={draft.description} onChange={(event) => updateDraft(draft.id, 'description', event.target.value)} placeholder="Optional" disabled={draft.saved || batchSaving || !isSelected} />
                        {!draft.saved && isSelected && <InlineMicButton label="Dictate note" onStart={() => updateDraft(draft.id, 'description', '')} onTranscribed={(snippet) => updateDraft(draft.id, 'description', snippet)} disabled={batchSaving} />}
                      </div>
                    </label>
                  </div>
                  {draft.saveError && <p className="review-row-error" role="alert">{draft.saveError}</p>}
                </article>
                )
              })}
            </div>
            <button type="button" className="primary-button" onClick={saveBatch} disabled={batchSaving || !selectedCount} aria-busy={batchSaving}>
              {batchSaving ? 'Saving…' : reviewSource === 'scan' ? `Import Selected (${selectedCount})` : `Save${selectedCount > 1 ? ` (${selectedCount})` : ''}`}
            </button>
          </section>
        )}
        {mode === 'manual' && (
          <form className="transaction-form" onSubmit={save}>
            {sourceTranscript && <details className="source-transcript" open><summary>Transcript</summary><p>{sourceTranscript}</p></details>}
            <div className="type-toggle"><button type="button" className={preview.type === 'expense' ? 'active expense' : ''} onClick={() => update('type', 'expense')}>Expense</button><button type="button" className={preview.type === 'income' ? 'active income' : ''} onClick={() => update('type', 'income')}>Income</button></div>
            <label className="amount-field"><span>Amount</span><div><b>₹</b><input inputMode="decimal" value={preview.amount} onChange={(event) => update('amount', event.target.value)} placeholder="0.00" /></div></label>
            <div className="form-grid">
              <label>
                <span>Description</span>
                <div className="input-with-mic">
                  <input value={preview.title} onChange={(event) => update('title', event.target.value)} placeholder="Lunch, salary..." />
                  <InlineMicButton label="Dictate description" onStart={() => update('title', '')} onTranscribed={(snippet) => update('title', snippet)} />
                </div>
              </label>
              <label><span>Category</span><select value={preview.category} onChange={(event) => update('category', event.target.value)}>{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
              <label className="form-necessity-field"><span>Necessity</span><NecessitySelector value={preview.necessity} onChange={(value) => update('necessity', value)} /></label>
              <label><span>Date</span><DatePillInput value={preview.transactionDate} onChange={(value) => update('transactionDate', value)} /></label>
              <label>
                <span>Notes</span>
                <div className="input-with-mic">
                  <input value={preview.description} onChange={(event) => update('description', event.target.value)} placeholder="Optional note" />
                  <InlineMicButton label="Dictate note" onStart={() => update('description', '')} onTranscribed={(snippet) => update('description', snippet)} />
                </div>
              </label>
            </div>
            <button className="primary-button" disabled={loading}>{loading ? 'Saving…' : item ? 'Save changes' : 'Save transaction'}</button>
          </form>
        )}
        {!item && (mode === 'voice' || mode === 'scan' || mode === 'manual' || mode === 'text') && (
          <div className="add-sheet-bottom-tabs" role="tablist" aria-label="Primary entry modes">
            <button type="button" role="tab" aria-selected={mode === 'voice'} className={mode === 'voice' ? 'active' : ''} onClick={() => { setError(''); setMode('voice') }}>
              <Mic size={18} /><span>Voice</span>
            </button>
            <button type="button" role="tab" aria-selected={mode === 'scan'} className={mode === 'scan' ? 'active' : ''} onClick={() => { setError(''); setMode('scan') }}>
              <ImagePlus size={18} /><span>Screenshot</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function TopNavPill({ view, onNavigate, userName }) {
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
          {navItems.filter(({ id }) => id !== 'settings').map(({ id, label }) => (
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
          <button type="button" className="top-nav-account" onClick={() => onNavigate('settings')} aria-label={`Account settings${userName ? ` for ${userName}` : ''}`} title={userName || 'Account settings'}>
            {userName ? <span>{userName.trim().charAt(0).toUpperCase()}</span> : <UserRound size={19} />}
          </button>
        </div>
      </header>
    </div>
  )
}

function MobileDock({ view, onNavigate, onAdd, onHoldAdd }) {
  const slot = mobileSlotMap[view] ?? 0
  const holdRef = useRef(null)
  const didHoldRef = useRef(false)
  const clearHold = () => {
    if (holdRef.current) {
      window.clearTimeout(holdRef.current)
      holdRef.current = null
    }
  }
  return (
    <div className="mobile-dock-wrap">
      <nav className="mobile-nav glass-surface" aria-label="Mobile navigation">
        <span
          className="mobile-dock-indicator"
          style={{ transform: `translateX(${slot * 100}%)` }}
          aria-hidden="true"
        />
        {mobileNavItems.slice(0, 2).map(({ id, mobileLabel, icon: Icon }) => (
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
        <button
          type="button"
          className="dock-add"
          aria-label="Add transaction (hold for voice)"
          onPointerDown={(event) => {
            if (event.button !== 0) return
            didHoldRef.current = false
            holdRef.current = window.setTimeout(() => {
              holdRef.current = null
              didHoldRef.current = true
              if (typeof navigator !== 'undefined' && navigator.vibrate) {
                try { navigator.vibrate(14) } catch {}
              }
              onHoldAdd?.()
            }, 350)
          }}
          onPointerUp={clearHold}
          onPointerCancel={clearHold}
          onContextMenu={(event) => event.preventDefault()}
          onClick={() => {
            if (didHoldRef.current) {
              didHoldRef.current = false
              return
            }
            onAdd()
          }}
        >
          <Plus size={24} strokeWidth={2.5} />
        </button>
        {mobileNavItems.slice(2).map(({ id, mobileLabel, icon: Icon }) => (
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
  const [userId, setUserId] = useState('')
  const [authChecked, setAuthChecked] = useState(false)
  const [showSplash, setShowSplash] = useState(true)
  const [splashExiting, setSplashExiting] = useState(false)
  const [view, setView] = useState('dashboard')
  const [modal, setModal] = useState(null)
  const [revision] = useState(createTransactionRevision)
  const [dataCache] = useState(() => createDataCache({ staleTimeMs: 30_000 }))
  const [toast, setToast] = useState(null)
  const [userName, setUserName] = useState(() => localStorage.getItem('xpensivee-user-name') || '')
  const [profileEmail, setProfileEmail] = useState('')
  const [currency, setCurrency] = useState(() => localStorage.getItem('xpensivee-currency') || 'INR')
  const [theme, setTheme] = useState(() => localStorage.getItem('xpensivee-theme') || 'dark')
  const [accent, setAccent] = useState(readStoredAccent)
  const [fabHidden, setFabHidden] = useState(false)
  const [fabHovered, setFabHovered] = useState(false)
  const reducedMotion = usePrefersReducedMotion()

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    CapacitorUpdater.notifyAppReady().catch(() => {})
  }, [])

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(null), 2400)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0a0b0e' : '#f5f7fa')
    if (userId) localStorage.setItem(`xpensivee:${userId}:theme`, theme)
  }, [theme, userId])
  useEffect(() => {
    document.documentElement.dataset.accent = accent
    if (userId) localStorage.setItem(`xpensivee:${userId}:accent`, accent)
  }, [accent, userId])
  useEffect(() => { if (userId) localStorage.setItem(`xpensivee:${userId}:currency`, currency) }, [currency, userId])
  const navigate = useCallback((nextView) => {
    setFabHidden(false)
    setView(nextView)
  }, [])
  const activateAccount = useCallback((account) => {
    const nextId = String(account.userId || '')
    setUserId(nextId)
    setUserName(account.userName || '')
    setProfileEmail(account.email || '')
    setTheme(localStorage.getItem(`xpensivee:${nextId}:theme`) || localStorage.getItem('xpensivee-theme') || 'dark')
    setAccent(readStoredAccent(nextId))
    setCurrency(localStorage.getItem(`xpensivee:${nextId}:currency`) || localStorage.getItem('xpensivee-currency') || 'INR')
    navigate('dashboard')
    setModal(null)
    dataCache.clear()
    revision.invalidate()
    setAuthenticated(true)
  }, [dataCache, navigate, revision])
  useEffect(() => {
    let timer
    api('/api/auth').then((response) => response.json()).then((data) => {
      if (data.authenticated && data.userId) activateAccount(data)
      else setAuthenticated(false)
    })
      .catch((error) => setAuthenticated(error.message === 'developmentMode'))
      .finally(() => {
        setAuthChecked(true)
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        if (reduced) {
          setShowSplash(false)
        } else {
          setSplashExiting(true)
          timer = window.setTimeout(() => setShowSplash(false), 260)
        }
      })
    return () => { if (timer) window.clearTimeout(timer) }
  }, [activateAccount])
  useEffect(() => {
    let frame = 0
    let previousY = window.scrollY
    let decisionY = previousY
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const y = window.scrollY
        const atBottom = window.innerHeight + y >= document.documentElement.scrollHeight - 4
        if (y < 40 || atBottom) {
          setFabHidden(false)
          decisionY = y
        } else if (Math.abs(y - decisionY) >= 14) {
          setFabHidden(y > previousY)
          decisionY = y
        }
        previousY = y
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); if (frame) window.cancelAnimationFrame(frame) }
  }, [])
  async function confirmDelete(item) {
    if (!window.confirm(`Delete "${item.title}"?`)) return
    try {
      await api(`/api/transactions?id=${item._id}`, { method: 'DELETE' })
      dataCache.invalidateAll()
      revision.invalidate()
      setToast({ message: 'Transaction removed', kind: 'success' })
    } catch (error) {
      setToast({ message: error.message === 'AUTH_REQUIRED' ? 'Please sign in again' : error.message || 'Could not delete transaction', kind: 'error' })
    }
  }

  async function confirmBulkDelete(ids) {
    if (!ids.length) return false
    if (!window.confirm(`Delete ${ids.length} transaction${ids.length === 1 ? '' : 's'}?`)) return false
    const results = await Promise.allSettled(
      ids.map((id) => api(`/api/transactions?id=${id}`, { method: 'DELETE' })),
    )
    const deletedCount = results.filter((result) => result.status === 'fulfilled').length
    if (deletedCount > 0) {
      dataCache.invalidateAll()
      revision.invalidate()
    }
    if (deletedCount === ids.length) {
      setToast({ message: `${deletedCount} transaction${deletedCount === 1 ? '' : 's'} deleted`, kind: 'success' })
      return true
    }
    setToast({
      message: deletedCount > 0 ? `Deleted ${deletedCount} of ${ids.length} transactions` : 'Could not delete selected transactions',
      kind: 'error',
    })
    return deletedCount > 0
  }

  function saved({ count = 0, updated = false, close = true } = {}) {
    if (close) setModal(null)
    if (count > 0 || updated) {
      dataCache.invalidateAll()
      revision.invalidate()
    }
    if (updated) setToast({ message: 'Transaction updated', kind: 'success' })
    else if (count === 1) setToast({ message: 'Transaction added', kind: 'success' })
    else if (count > 1) setToast({ message: `${count} transactions added`, kind: 'success' })
  }
  async function logout() {
    try { await api('/api/logout', { method: 'POST' }) } catch {}
    dataCache.clear()
    setUserId('')
    setAuthenticated(false)
  }
  if (!authChecked) return <SplashScreen />
  if (!authenticated) return (
    <>
      <Login onLogin={activateAccount} />
      {showSplash && <SplashScreen exiting={splashExiting} />}
    </>
  )

  return (
    <div className="app-shell">
      {showSplash && <SplashScreen exiting={splashExiting} />}
      <div className="ambient-glow" aria-hidden="true">
        <span className="glow-orb orb-emerald" />
        <span className="glow-orb orb-slate" />
        <span className="glow-orb orb-indigo" />
      </div>
      <TopNavPill view={view} onNavigate={navigate} userName={userName} />
      {view === 'dashboard' && <button type="button" className="mobile-account-button" onClick={() => navigate('settings')} aria-label={`Account settings${userName ? ` for ${userName}` : ''}`}>
        {userName ? userName.trim().charAt(0).toUpperCase() : <UserRound size={19} />}
      </button>}
      <main className={`main-content${fabHovered ? ' has-fab-depth' : ''}`}>
        <div key={view} className="page-transition">
          {view === 'dashboard' && <Dashboard currency={currency} userName={userName} revision={revision} dataCache={dataCache} reducedMotion={reducedMotion} />}
          {view === 'transactions' && <Transactions currency={currency} revision={revision} dataCache={dataCache} onEdit={(item) => setModal(item)} onDelete={confirmDelete} onBulkDelete={confirmBulkDelete} />}
          {view === 'owes' && <OwesView api={api} currency={currency} dataCache={dataCache} revision={revision} InlineMicButton={InlineMicButton} DatePillInput={DatePillInput} onNotify={setToast} />}
          {view === 'analytics' && <Analytics currency={currency} revision={revision} dataCache={dataCache} reducedMotion={reducedMotion} />}
          {view === 'settings' && <Settings currency={currency} setCurrency={setCurrency} theme={theme} setTheme={setTheme} accent={accent} setAccent={setAccent} userName={userName} email={profileEmail} onProfileSaved={(profile) => { setUserName(profile.userName); setProfileEmail(profile.email); localStorage.setItem('xpensivee-user-name', profile.userName) }} onLogout={logout} />}
        </div>
      </main>
      {view === 'dashboard' && <button type="button" className={`desktop-add-fab${showSplash ? '' : ' is-ready'}${fabHidden ? ' is-hidden' : ''}`} onClick={() => setModal({})} onPointerEnter={() => setFabHovered(true)} onPointerLeave={() => setFabHovered(false)} onFocus={() => setFabHovered(true)} onBlur={() => setFabHovered(false)} aria-label="Add transaction"><Plus size={20} strokeWidth={2.8} /><span aria-hidden="true"><i>A</i><i>d</i><i>d</i></span></button>}
      <MobileDock view={view} onNavigate={navigate} onAdd={() => setModal({})} onHoldAdd={() => setModal({ autoStartVoice: true })} />
      {modal && <AddModal item={modal._id ? modal : null} autoStartVoice={Boolean(modal.autoStartVoice)} onClose={() => setModal(null)} onSaved={saved} />}
      {toast && <div className={`toast glass-surface ${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'} aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}>{toast.message}</div>}
    </div>
  )
}
