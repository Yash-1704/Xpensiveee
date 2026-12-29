import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft, Check, CheckCircle2, ChevronRight, GitMerge, Mic, Pencil, Plus,
  Search, Trash2, Users, X,
} from 'lucide-react'
import { createHoldToTalkController, isAudioCaptureSupported } from './holdToTalk.js'
import { requestTranscription } from './transactionExtraction.js'

const formatMoney = (paise, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Math.abs(paise) / 100)

const todayIso = () => new Date().toISOString().slice(0, 10)

function isTodayDate(value) {
  return String(value || '').slice(0, 10) === todayIso()
}

function formatExplicitDate(value) {
  const iso = String(value || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const date = new Date(`${iso}T00:00:00.000Z`)
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function normalizeName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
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

function netLabel(netPaise, currency) {
  if (netPaise > 0) return `Owes you ${formatMoney(netPaise, currency)}`
  if (netPaise < 0) return `You owe ${formatMoney(netPaise, currency)}`
  return 'Settled up'
}

function netClass(netPaise) {
  if (netPaise > 0) return 'owed-positive'
  if (netPaise < 0) return 'owed-negative'
  return 'owed-settled'
}

function PersonPicker({ people, value, personId, onSelect }) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const handleClick = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  const trimmed = String(value || '').trim().replace(/\s+/g, ' ')
  const normalizedQuery = normalizeName(trimmed)
  const filtered = useMemo(() => {
    if (!normalizedQuery) return people
    return people.filter((p) => normalizeName(p.name).includes(normalizedQuery))
  }, [people, normalizedQuery])
  const exactMatch = people.find((p) => normalizeName(p.name) === normalizedQuery)

  return (
    <div className="person-picker" ref={wrapRef}>
      <div className="person-picker-input">
        <Search size={15} aria-hidden="true" />
        <input
          value={value || ''}
          placeholder="Search or add person"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            const next = event.target.value
            setOpen(true)
            const matched = people.find((p) => normalizeName(p.name) === normalizeName(next))
            onSelect({ personId: matched ? matched._id : null, personName: next })
          }}
        />
        {personId && <span className="person-matched-tag" title="Existing contact">Saved</span>}
      </div>
      {open && (
        <div className="person-picker-menu glass-surface" role="listbox">
          {filtered.map((person) => (
            <button
              key={person._id}
              type="button"
              className={`person-picker-option${person._id === personId ? ' active' : ''}`}
              onClick={() => {
                onSelect({ personId: person._id, personName: person.name })
                setOpen(false)
              }}
            >
              <span className="person-avatar mini">{person.name.charAt(0).toUpperCase()}</span>
              <strong>{person.name}</strong>
              {person._id === personId && <Check size={14} />}
            </button>
          ))}
          {trimmed && !exactMatch && (
            <button
              type="button"
              className="person-picker-option add-new"
              onClick={() => {
                onSelect({ personId: null, personName: trimmed })
                setOpen(false)
              }}
            >
              <Plus size={15} />
              <span>Add “{trimmed}”</span>
            </button>
          )}
          {!filtered.length && !trimmed && (
            <div className="person-picker-empty">Type a name to add someone</div>
          )}
        </div>
      )}
    </div>
  )
}

function OweModal({
  api,
  people,
  initialMode = 'manual',
  initialPerson = null,
  editItem = null,
  InlineMicButton,
  DatePillInput,
  onClose,
  onSaved,
}) {
  const [mode, setMode] = useState(editItem ? 'manual' : initialMode)
  const [direction, setDirection] = useState(editItem?.direction || 'i_owe')
  const [personId, setPersonId] = useState(editItem?.personId || initialPerson?._id || null)
  const [personName, setPersonName] = useState(() => {
    if (editItem) return people.find((p) => p._id === editItem.personId)?.name || ''
    return initialPerson?.name || ''
  })
  const [amount, setAmount] = useState(editItem ? (editItem.amountPaise / 100).toFixed(2) : '')
  const [note, setNote] = useState(editItem?.note || '')
  const [date, setDate] = useState(editItem?.date || todayIso())
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // Voice IOU capture state
  const voiceSupported = isAudioCaptureSupported()
  const [listening, setListening] = useState(false)
  const [audioLevel, setAudioLevel] = useState(0)
  const [audioBands, setAudioBands] = useState([0, 0, 0, 0, 0, 0, 0, 0, 0])
  const [voiceStage, setVoiceStage] = useState('idle')
  const [transcript, setTranscript] = useState('')
  const [drafts, setDrafts] = useState([])
  const activePointer = useRef(null)

  const processVoiceCapture = useCallback(async (capture) => {
    if (!capture?.blob) return
    setLoading(true)
    setError('')
    setVoiceStage('transcribing')
    try {
      const audioBase64 = await blobToBase64(capture.blob)
      const transcribed = await requestTranscription(audioBase64, capture.mimeType, (path, options) => api(path, {
        ...options,
        signal: AbortSignal.timeout(22000),
      }))
      setTranscript(transcribed.transcript)
      setVoiceStage('extracting')
      const response = await api('/api/extract-owes', {
        method: 'POST',
        signal: AbortSignal.timeout(18000),
        body: JSON.stringify({
          text: transcribed.transcript,
          existingPeople: people.map((p) => ({ _id: p._id, name: p.name, normalizedName: p.normalizedName })),
        }),
      })
      const payload = await response.json()
      const items = (payload.owes || []).map((entry, idx) => ({
        id: `owe-draft-${Date.now()}-${idx}`,
        direction: entry.direction || 'i_owe',
        personId: entry.personId || null,
        personName: entry.personName || '',
        isExistingPerson: Boolean(entry.isExistingPerson),
        amount: entry.amount == null ? '' : String(entry.amount),
        note: entry.note || '',
        date: entry.date || todayIso(),
        needsReview: Boolean(entry.needsReview),
        selected: true,
      }))
      if (!items.length) throw new Error('No clear IOU found. Try saying "I owe 70 to Shreyas".')
      setDrafts(items)
      setMode('review')
    } catch (err) {
      setError(err.message || 'Could not process voice IOU.')
    } finally {
      setLoading(false)
      setVoiceStage('idle')
    }
  }, [api, people])

  const [voiceController] = useState(() => createHoldToTalkController({
    onRecording: (active) => {
      setListening(active)
      if (active) setVoiceStage('listening')
    },
    onLevel: setAudioLevel,
    onBands: setAudioBands,
    onError: (msg) => {
      setError(msg)
      if (msg) setVoiceStage('idle')
    },
    onComplete: (capture) => { void processVoiceCapture(capture) },
  }))

  useEffect(() => {
    voiceController.activate()
    return () => voiceController.cancel()
  }, [voiceController])

  function pressMic(event) {
    if (!voiceSupported || loading) return
    if (event.isPrimary === false || activePointer.current !== null) return
    event.preventDefault()
    activePointer.current = event.pointerId
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
    voiceController.press()
  }

  function releaseMic(event) {
    if (event?.pointerId !== undefined && activePointer.current !== event.pointerId) return
    activePointer.current = null
    voiceController.release()
  }

  async function submitManual(event) {
    event.preventDefault()
    const parsedAmount = Number(amount)
    if (!personId && !personName.trim()) { setError('Choose or add a person.'); return }
    if (!amount || !Number.isFinite(parsedAmount) || parsedAmount <= 0) { setError('Enter a valid amount.'); return }
    setLoading(true); setError('')
    try {
      await api(`/api/owes${editItem ? `?id=${editItem._id}` : ''}`, {
        method: editItem ? 'PUT' : 'POST',
        body: JSON.stringify({
          direction,
          personId,
          personName: personName.trim(),
          amountPaise: Math.round(parsedAmount * 100),
          note: note.trim(),
          date,
        }),
      })
      onSaved(editItem ? 'IOU updated' : 'IOU added')
    } catch (err) {
      setError(err.message || 'Could not save IOU.')
    } finally {
      setLoading(false)
    }
  }

  async function submitBatch() {
    const selected = drafts.filter((d) => d.selected)
    if (!selected.length) return
    setLoading(true); setError('')
    let savedCount = 0
    try {
      for (const draft of selected) {
        const parsedAmount = Number(draft.amount)
        if (!draft.personName.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
          throw new Error('Every selected IOU needs a person and valid amount.')
        }
        await api('/api/owes', {
          method: 'POST',
          body: JSON.stringify({
            direction: draft.direction,
            personId: draft.personId,
            personName: draft.personName.trim(),
            amountPaise: Math.round(parsedAmount * 100),
            note: draft.note.trim(),
            date: draft.date || todayIso(),
          }),
        })
        savedCount += 1
      }
      onSaved(savedCount === 1 ? 'IOU added' : `${savedCount} IOUs added`)
    } catch (err) {
      setError(err.message || 'Could not save IOUs.')
    } finally {
      setLoading(false)
    }
  }

  return createPortal(
    <div className="modal-backdrop" role="dialog" aria-modal="true" onMouseDown={(e) => e.target === e.currentTarget && !loading && onClose()}>
      <div className="modal-card glass-surface">
        <header className="modal-header">
          <div>
            <p>{editItem ? 'Edit IOU' : 'People & IOUs'}</p>
            <h2>{editItem ? 'Update entry' : mode === 'review' ? 'Confirm IOUs' : 'Add an owe'}</h2>
          </div>
          <button className="icon-button" onClick={onClose} disabled={loading} aria-label="Close modal"><X size={19} /></button>
        </header>

        {!editItem && (mode === 'voice' || mode === 'manual') && (
          <div className="entry-options two-col">
            <button type="button" className={mode === 'voice' ? 'active' : ''} onClick={() => { setError(''); setMode('voice') }}><Mic size={18} /><span>Voice</span></button>
            <button type="button" className={mode === 'manual' ? 'active' : ''} onClick={() => { setError(''); setMode('manual') }}><Users size={18} /><span>Manual</span></button>
          </div>
        )}

        {error && <div className="error-text" role="alert">{error}</div>}

        {mode === 'voice' && (
          <div className="voice-entry">
            <div className={`voice-ring${listening ? ' listening' : ''}${voiceStage === 'transcribing' || voiceStage === 'extracting' ? ' processing' : ''}`} style={{ '--audio-level': audioLevel.toFixed(3) }}>
              <span className="voice-ring-outer" aria-hidden="true" />
              <button
                type="button"
                className={`voice-button ${listening ? 'listening' : ''}`}
                onPointerDown={pressMic}
                onPointerUp={releaseMic}
                onPointerCancel={releaseMic}
                onContextMenu={(e) => e.preventDefault()}
                disabled={!voiceSupported || loading}
                aria-label={listening ? 'Release to process IOU' : 'Hold to speak an IOU'}
              ><Mic size={28} /></button>
            </div>
            <div className={`voice-waveform nine-bar${listening ? ' active' : ''}${voiceStage === 'transcribing' || voiceStage === 'extracting' ? ' processing' : ''}`} aria-hidden="true">
              {audioBands.map((band, index) => (
                <span key={index} style={{ '--bar-index': index, transform: listening ? `scaleY(${Math.max(0.22, Math.min(1, band * 1.15 + 0.16)).toFixed(3)})` : undefined }} />
              ))}
            </div>
            <strong>
              {voiceStage === 'transcribing' ? 'Processing audio…' : voiceStage === 'extracting' ? 'Matching person…' : listening ? 'Listening… release to process' : 'Hold to speak an IOU'}
            </strong>
            <span className="voice-hint">Try: “Shreyas owes me 90 for snacks”</span>
          </div>
        )}

        {mode === 'review' && (
          <section className="voice-review">
            {transcript && <details className="source-transcript" open><summary>Transcript</summary><p>{transcript}</p></details>}
            <div className="voice-review-list">
              {drafts.map((draft, idx) => (
                <article className={`voice-review-item${draft.selected ? '' : ' is-unchecked'}${draft.needsReview && draft.selected ? ' needs-review' : ''}`} key={draft.id}>
                  <div className="voice-review-item-head">
                    <button
                      type="button"
                      className={`review-check${draft.selected ? ' is-checked' : ''}`}
                      onClick={() => setDrafts((list) => list.map((d) => d.id === draft.id ? { ...d, selected: !d.selected } : d))}
                    >{draft.selected && <Check size={13} strokeWidth={3} />}</button>
                    <strong>IOU {idx + 1}</strong>
                    {draft.isExistingPerson && <span className="review-saved">Matched</span>}
                  </div>
                  <div className="voice-review-grid">
                    <label>
                      <span>Direction</span>
                      <select value={draft.direction} onChange={(e) => setDrafts((list) => list.map((d) => d.id === draft.id ? { ...d, direction: e.target.value } : d))}>
                        <option value="i_owe">I owe</option>
                        <option value="they_owe">Owes me</option>
                      </select>
                    </label>
                    <label>
                      <span>Amount (₹)</span>
                      <input inputMode="decimal" value={draft.amount} onChange={(e) => setDrafts((list) => list.map((d) => d.id === draft.id ? { ...d, amount: e.target.value } : d))} />
                    </label>
                    <label className="review-description">
                      <span>Person</span>
                      <PersonPicker
                        people={people}
                        personId={draft.personId}
                        value={draft.personName}
                        onSelect={({ personId: pid, personName: pname }) => setDrafts((list) => list.map((d) => d.id === draft.id ? { ...d, personId: pid, personName: pname, isExistingPerson: Boolean(pid) } : d))}
                      />
                    </label>
                    <label className="review-description">
                      <span>Note</span>
                      <input value={draft.note} onChange={(e) => setDrafts((list) => list.map((d) => d.id === draft.id ? { ...d, note: e.target.value } : d))} placeholder="Optional" />
                    </label>
                  </div>
                </article>
              ))}
            </div>
            <button type="button" className="primary-button" onClick={submitBatch} disabled={loading || !drafts.some((d) => d.selected)}>
              {loading ? 'Saving…' : `Save IOUs (${drafts.filter((d) => d.selected).length})`}
            </button>
          </section>
        )}

        {mode === 'manual' && (
          <form className="transaction-form" onSubmit={submitManual}>
            <div className="type-toggle">
              <button type="button" className={direction === 'i_owe' ? 'active expense' : ''} onClick={() => setDirection('i_owe')}>I owe</button>
              <button type="button" className={direction === 'they_owe' ? 'active income' : ''} onClick={() => setDirection('they_owe')}>Owes me</button>
            </div>
            <label className="form-field-block">
              <span>Person</span>
              <PersonPicker
                people={people}
                personId={personId}
                value={personName}
                onSelect={({ personId: pid, personName: pname }) => { setPersonId(pid); setPersonName(pname) }}
              />
            </label>
            <label className="amount-field"><span>Amount</span><div><b>₹</b><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></div></label>
            <div className="form-grid">
              <label>
                <span>Note</span>
                <div className="input-with-mic">
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Snacks, dinner…" />
                  <InlineMicButton label="Dictate note" onStart={() => setNote('')} onTranscribed={setNote} />
                </div>
              </label>
              <label>
                <span>Date</span>
                <DatePillInput value={date} onChange={setDate} />
              </label>
            </div>
            <button className="primary-button" disabled={loading}>{loading ? 'Saving…' : editItem ? 'Save changes' : 'Save IOU'}</button>
          </form>
        )}
      </div>
    </div>,
    document.body,
  )
}

export default function OwesView({ api, currency, dataCache, revision, InlineMicButton, DatePillInput, onNotify }) {
  const cacheKey = 'owes'
  const cachedEntry = useSyncExternalStore(dataCache.subscribe, () => dataCache.get(cacheKey))
  const data = cachedEntry?.data || null
  const revisionNumber = useSyncExternalStore(revision.subscribe, revision.getSnapshot)
  const [error, setError] = useState('')
  const [selectedPersonId, setSelectedPersonId] = useState(null)
  const [actionPerson, setActionPerson] = useState(null)
  const [modalState, setModalState] = useState(null)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [mergeOpen, setMergeOpen] = useState(false)
  const [mergeTargetId, setMergeTargetId] = useState('')
  const [mergeBusy, setMergeBusy] = useState(false)

  useEffect(() => {
    let active = true
    if (dataCache.isFresh(cacheKey, revisionNumber)) return undefined
    dataCache.fetchOnce(
      cacheKey,
      () => api('/api/owes').then((res) => res.json()),
      { revision: revisionNumber },
    ).then(() => { if (active) setError('') })
      .catch((err) => { if (active && err.name !== 'AbortError') setError(err.message) })
    return () => { active = false }
  }, [api, dataCache, revisionNumber])

  useEffect(() => {
    if (!actionPerson) return undefined
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setActionPerson(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [actionPerson])

  function refresh(message) {
    dataCache.invalidateAll()
    revision.invalidate()
    if (message) onNotify?.({ message, kind: 'success' })
  }

  async function settlePerson(person) {
    if (!window.confirm(`Settle all open balances with ${person.name}?`)) return
    try {
      await api('/api/owes', { method: 'PUT', body: JSON.stringify({ action: 'settle_person', personId: person._id }) })
      refresh(`Settled up with ${person.name}`)
    } catch (err) { onNotify?.({ message: err.message, kind: 'error' }) }
  }

  async function deletePerson(person) {
    if (!window.confirm(`Delete ${person.name} and all associated owe entries?`)) return
    try {
      await api(`/api/people?id=${encodeURIComponent(person._id)}`, { method: 'DELETE' })
      setActionPerson(null)
      if (selectedPersonId === person._id) setSelectedPersonId(null)
      refresh(`${person.name} deleted`)
    } catch (err) { onNotify?.({ message: err.message || 'Could not delete person.', kind: 'error' }) }
  }

  async function toggleSettled(entry) {
    try {
      await api(`/api/owes?id=${entry._id}`, { method: 'PUT', body: JSON.stringify({ settled: !entry.settled }) })
      refresh(entry.settled ? 'Marked open' : 'Marked settled')
    } catch (err) { onNotify?.({ message: err.message, kind: 'error' }) }
  }

  async function deleteEntry(entry) {
    if (!window.confirm('Delete this IOU entry?')) return
    try {
      await api(`/api/owes?id=${entry._id}`, { method: 'DELETE' })
      refresh('IOU removed')
    } catch (err) { onNotify?.({ message: err.message, kind: 'error' }) }
  }

  async function submitRename(person) {
    if (!renameValue.trim()) return
    try {
      await api(`/api/people?id=${person._id}`, { method: 'PUT', body: JSON.stringify({ name: renameValue.trim() }) })
      setRenaming(false)
      refresh('Person renamed')
    } catch (err) { onNotify?.({ message: err.message, kind: 'error' }) }
  }

  async function mergePeople() {
    const source = activePerson
    const target = people.find((person) => person._id === mergeTargetId)
    if (!source || !target || source._id === target._id) return
    if (!window.confirm(`Merge ${source.name} into ${target.name}? All owe entries will move to ${target.name}.`)) return
    setMergeBusy(true)
    try {
      await api('/api/people', { method: 'PUT', body: JSON.stringify({ action: 'merge', sourceId: source._id, targetId: target._id }) })
      setMergeOpen(false)
      setMergeTargetId('')
      setSelectedPersonId(target._id)
      refresh(`${source.name} merged into ${target.name}`)
    } catch (err) { onNotify?.({ message: err.message || 'Could not merge people.', kind: 'error' }) }
    finally { setMergeBusy(false) }
  }

  const people = data?.summary?.people || []
  const owes = data?.owes || []
  const summary = data?.summary || { totalOwedToYouPaise: 0, totalYouOwePaise: 0, netPaise: 0 }
  const activePerson = selectedPersonId ? people.find((p) => p._id === selectedPersonId) : null
  const personEntries = activePerson ? owes.filter((o) => String(o.personId) === activePerson._id) : []

  if (error && !data) return <div className="page-stack"><div className="error-banner" role="alert">{error}</div></div>
  if (!data) {
    return (
      <div className="page-stack page-skeleton" role="status" aria-busy="true">
        <span className="skeleton-title" />
        <span className="skeleton-hero" />
        <div className="skeleton-rows"><span /><span /><span /></div>
      </div>
    )
  }

  if (activePerson) {
    return (
      <div className="page-stack">
        <header className="page-header reveal owes-detail-header">
          <div>
          <button type="button" className="text-link-button owes-back" onClick={() => { setSelectedPersonId(null); setRenaming(false); setMergeOpen(false) }}>
              <ArrowLeft size={16} /><span>All people</span>
            </button>
            <h1 className="owes-person-title">{activePerson.name}
              {!renaming && <button type="button" className="owes-rename-icon" aria-label="Rename person" onClick={() => { setRenameValue(activePerson.name); setRenaming(true) }}><Pencil size={15} /></button>}
            </h1>
            {renaming && <div className="owes-inline-edit"><input value={renameValue} onChange={(e) => setRenameValue(e.target.value)} placeholder="New name" /><button type="button" className="review-add-pill" onClick={() => submitRename(activePerson)}>Save</button><button type="button" className="modal-subtle-action" onClick={() => setRenaming(false)}>Cancel</button></div>}
          </div>
          <div className="owes-header-actions">
            {people.length >= 2 && <button type="button" className="secondary-button owes-action-btn" onClick={() => { setMergeOpen((open) => !open); setMergeTargetId('') }} aria-expanded={mergeOpen}><GitMerge size={16} /><span>Merge</span></button>}
            {activePerson.openCount > 0 && (
              <button type="button" className="secondary-button owes-action-btn" onClick={() => settlePerson(activePerson)}>
                <CheckCircle2 size={16} /><span>Settle up</span>
              </button>
            )}
            <button type="button" className="primary-button owes-action-btn" onClick={() => setModalState({ mode: 'manual', person: activePerson })}>
              <Plus size={16} /><span>Add owe</span>
            </button>
          </div>
        </header>

        {mergeOpen && <section className="merge-people-panel merge-person-detail glass-surface" aria-label={`Merge ${activePerson.name}`}>
          <div><strong>Merge {activePerson.name}</strong><span>Move this person’s owe entries into another person.</span></div>
          <label className="merge-target-field"><span>Merge into</span><select value={mergeTargetId} onChange={(event) => setMergeTargetId(event.target.value)} disabled={mergeBusy}><option value="">Choose target person</option>{people.filter((person) => person._id !== activePerson._id).map((person) => <option key={person._id} value={person._id}>{person.name}</option>)}</select></label>
          <button type="button" className="primary-button" disabled={mergeBusy || !mergeTargetId} onClick={mergePeople}>{mergeBusy ? 'Merging…' : 'Merge into target'}</button>
          <button type="button" className="modal-subtle-action" disabled={mergeBusy} onClick={() => { setMergeOpen(false); setMergeTargetId('') }}>Cancel</button>
        </section>}

        <section className="balance-hero glass-surface reveal" style={{ '--stagger': '40ms' }}>
          <div className="balance-hero-top">
            <div>
              <span className="balance-label">Net balance with {activePerson.name}</span>
              <strong className={`balance-amount ${netClass(activePerson.netPaise)}`}>
                {netLabel(activePerson.netPaise, currency)}
              </strong>
            </div>
            <div className="person-avatar lg">{activePerson.name.charAt(0).toUpperCase()}</div>
          </div>
        </section>

        <section className="transaction-group reveal" style={{ '--stagger': '90ms' }}>
          {personEntries.length ? personEntries.map((entry) => (
            <div className={`transaction-row owe-entry-row${entry.settled ? ' is-settled' : ''}`} key={entry._id} onClick={(event) => { if (!event.target.closest('button')) setModalState({ editItem: entry }) }}>
              <div className="owe-entry-copy">
                <button
                  type="button"
                  className={`review-check${entry.settled ? ' is-checked' : ''}`}
                  onClick={() => toggleSettled(entry)}
                  title={entry.settled ? 'Mark open' : 'Mark settled'}
                  aria-label={entry.settled ? 'Mark open' : 'Mark settled'}
                >{entry.settled && <Check size={13} strokeWidth={3} />}</button>
                <div className="transaction-main">
                  <strong>{entry.note || (entry.direction === 'they_owe' ? `${activePerson.name} owes you` : `You owe ${activePerson.name}`)}</strong>
                  <span>
                    {entry.direction === 'they_owe' ? 'Owes you' : 'You owe'} ·{' '}
                    <span className={isTodayDate(entry.date) ? 'date-today' : undefined}>{formatExplicitDate(entry.date)}</span>
                    {entry.settled ? ' · Settled' : ''}
                  </span>
                </div>
              </div>
              <div className="owe-entry-actions">
                <div className={`transaction-amount ${entry.direction === 'they_owe' ? 'income' : 'expense'}`}>
                  {entry.direction === 'they_owe' ? '+' : '-'}{formatMoney(entry.amountPaise, currency)}
                </div>
                <button type="button" className="icon-button row-action danger" aria-label="Delete entry" onClick={() => deleteEntry(entry)}><Trash2 size={15} /></button>
              </div>
            </div>
          )) : <div className="empty-state"><Users size={26} /><span>No entries yet with {activePerson.name}.</span></div>}
        </section>

        {modalState && (
          <OweModal
            api={api}
            people={people}
            initialMode={modalState.mode || 'manual'}
            initialPerson={modalState.person || activePerson}
            editItem={modalState.editItem || null}
            InlineMicButton={InlineMicButton}
            DatePillInput={DatePillInput}
            onClose={() => setModalState(null)}
            onSaved={(msg) => { setModalState(null); refresh(msg) }}
          />
        )}
      </div>
    )
  }

  return (
    <div className="page-stack">
      <header className="page-header reveal">
        <div><p>Shared balances</p><h1>Owes</h1></div>
        <div className="owes-header-actions">
          <button type="button" className="primary-button owes-action-btn" onClick={() => setModalState({ mode: 'voice' })}>
            <Plus size={16} /><span>Add owe</span>
          </button>
        </div>
      </header>

      <section className="balance-hero glass-surface reveal" style={{ '--stagger': '50ms' }} aria-label="Owes summary">
        <div className="balance-details owes-summary-grid">
          <div><span>Owed to you</span><strong className="positive">{formatMoney(summary.totalOwedToYouPaise, currency)}</strong></div>
          <div><span>You owe</span><strong className="negative">{formatMoney(summary.totalYouOwePaise, currency)}</strong></div>
          <div><span>Overall net</span><strong className={netClass(summary.netPaise)}>{netLabel(summary.netPaise, currency)}</strong></div>
        </div>
      </section>

      <section className="recent-section reveal" style={{ '--stagger': '100ms' }}>
        <div className="panel-head"><div><span>People</span><small>{people.length} contact{people.length === 1 ? '' : 's'}</small></div></div>
        <div className="transaction-group">
          {people.length ? people.map((person) => {
            let holdTimer = null
            let startPos = null
            let didLongPress = false
            const cancel = () => {
              if (holdTimer) {
                window.clearTimeout(holdTimer)
                holdTimer = null
              }
            }
            return (
              <button
                type="button"
                className="person-row"
                key={person._id}
                onPointerDown={(event) => {
                  if (event.button !== 0) return
                  didLongPress = false
                  startPos = { x: event.clientX, y: event.clientY }
                  holdTimer = window.setTimeout(() => {
                    holdTimer = null
                    didLongPress = true
                    if (typeof navigator !== 'undefined' && navigator.vibrate) {
                      try { navigator.vibrate(14) } catch {}
                    }
                    setActionPerson(person)
                  }, 480)
                }}
                onPointerMove={(event) => {
                  if (!holdTimer || !startPos) return
                  if (Math.hypot(event.clientX - startPos.x, event.clientY - startPos.y) > 8) cancel()
                }}
                onPointerUp={cancel}
                onPointerCancel={cancel}
                onPointerLeave={cancel}
                onContextMenu={(event) => { event.preventDefault(); cancel(); didLongPress = true; setActionPerson(person) }}
                onClick={() => {
                  if (didLongPress) {
                    didLongPress = false
                    return
                  }
                  setSelectedPersonId(person._id)
                }}
              >
                <span className="person-avatar">{person.name.charAt(0).toUpperCase()}</span>
                <span className="transaction-main">
                  <strong>{person.name}</strong>
                  <span>{person.openCount > 0 ? `${person.openCount} open · hold for options` : 'All settled'}</span>
                </span>
                <strong className={`person-net ${netClass(person.netPaise)}`}>{netLabel(person.netPaise, currency)}</strong>
                <ChevronRight size={17} className="person-chevron" aria-hidden="true" />
              </button>
            )
          }) : (
            <div className="empty-state">
              <Users size={28} />
              <span>Track money owed between friends.</span>
              <button type="button" className="secondary-button empty-action" onClick={() => setModalState({ mode: 'voice' })}>Add your first IOU</button>
            </div>
          )}
        </div>
      </section>

      {actionPerson && <div className="person-actions-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setActionPerson(null) }}>
        <section className="person-actions-sheet glass-surface" role="dialog" aria-modal="true" aria-labelledby="person-actions-title">
          <div className="person-actions-handle" aria-hidden="true" />
          <div className="person-actions-heading"><div><h2 id="person-actions-title">{actionPerson.name}</h2><p>{actionPerson.openCount > 0 ? `${actionPerson.openCount} open · ${netLabel(actionPerson.netPaise, currency)}` : 'All settled'}</p></div></div>
          {actionPerson.openCount > 0 && <button type="button" className="person-action-button" onClick={() => { const person = actionPerson; setActionPerson(null); void settlePerson(person) }}><CheckCircle2 size={17} /><span>Settle up</span></button>}
          <button type="button" className="person-action-button is-destructive" onClick={() => void deletePerson(actionPerson)}><Trash2 size={17} /><span>Delete person</span></button>
        </section>
      </div>}

      {modalState && (
        <OweModal
          api={api}
          people={people}
          initialMode={modalState.mode || 'manual'}
          InlineMicButton={InlineMicButton}
          DatePillInput={DatePillInput}
          onClose={() => setModalState(null)}
          onSaved={(msg) => { setModalState(null); refresh(msg) }}
        />
      )}
    </div>
  )
}
