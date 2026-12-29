export function mergeTranscript(existing, incoming) {
  const left = String(existing || '').trim()
  const right = String(incoming || '').trim()
  if (!left) return right
  if (!right) return left

  const tokens = (value) => [...value.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => ({
    value: match[0].toLocaleLowerCase(),
    end: match.index + match[0].length,
  }))
  const leftTokens = tokens(left)
  const rightTokens = tokens(right)
  const maximum = Math.min(leftTokens.length, rightTokens.length, 16)
  let overlap = 0
  for (let size = maximum; size > 0; size -= 1) {
    const suffix = leftTokens.slice(-size).map((token) => token.value)
    const prefix = rightTokens.slice(0, size).map((token) => token.value)
    if (suffix.every((token, index) => token === prefix[index])) {
      overlap = size
      break
    }
  }
  const remainder = overlap ? right.slice(rightTokens[overlap - 1].end).trim() : right
  if (!remainder) return left
  return `${left} ${remainder}`.replace(/\s+([,.;!?])/g, '$1')
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
]

export function selectRecordingMimeType(MediaRecorderImpl = globalThis.MediaRecorder) {
  if (!MediaRecorderImpl || typeof MediaRecorderImpl.isTypeSupported !== 'function') return ''
  for (const candidate of PREFERRED_MIME_TYPES) {
    try {
      if (MediaRecorderImpl.isTypeSupported(candidate)) return candidate
    } catch {}
  }
  return ''
}

export function isAudioCaptureSupported(nav = globalThis.navigator, MediaRecorderImpl = globalThis.MediaRecorder) {
  return Boolean(nav?.mediaDevices?.getUserMedia && MediaRecorderImpl)
}

export function createHoldToTalkController({
  getUserMedia = (constraints) => globalThis.navigator.mediaDevices.getUserMedia(constraints),
  MediaRecorderImpl = globalThis.MediaRecorder,
  AudioContextImpl = globalThis.AudioContext || globalThis.webkitAudioContext,
  onRecording,
  onLevel,
  onBands,
  onError,
  onComplete,
  now = () => Date.now(),
  minDurationMs = 250,
  requestFrame = (cb) => globalThis.requestAnimationFrame?.(cb) ?? setTimeout(cb, 50),
  cancelFrame = (id) => globalThis.cancelAnimationFrame?.(id) ?? clearTimeout(id),
} = {}) {
  let held = false
  let disposed = false
  let cancelled = false
  let starting = false
  let recorder = null
  let stream = null
  let audioContext = null
  let analyser = null
  let meterFrame = null
  let chunks = []
  let startedAt = 0
  let activeMimeType = ''

  function stopTracks() {
    if (!stream) return
    try {
      for (const track of stream.getTracks()) track.stop()
    } catch {}
    stream = null
  }

  function stopLevelMeter() {
    if (meterFrame !== null) {
      cancelFrame(meterFrame)
      meterFrame = null
    }
    if (audioContext) {
      try { audioContext.close?.() } catch {}
      audioContext = null
    }
    analyser = null
    onLevel?.(0)
    onBands?.([0, 0, 0, 0, 0, 0, 0, 0, 0])
  }

  function startLevelMeter(activeStream) {
    if (!AudioContextImpl || (!onLevel && !onBands)) return
    try {
      const ctx = new AudioContextImpl()
      const source = ctx.createMediaStreamSource(activeStream)
      const node = ctx.createAnalyser()
      node.fftSize = 256
      node.smoothingTimeConstant = 0.72
      source.connect(node)
      audioContext = ctx
      analyser = node
      const data = new Uint8Array(node.frequencyBinCount)
      const symmetricalOrder = [4, 3, 2, 1, 0, 1, 2, 3, 4]

      const tick = () => {
        if (!analyser || disposed || !held) return
        analyser.getByteFrequencyData(data)
        let sum = 0
        for (let i = 0; i < data.length; i += 1) sum += data[i]
        const avg = sum / Math.max(1, data.length)
        const normalized = Math.min(1, avg / 90)
        onLevel?.(normalized)
        if (onBands) {
          // Sample 5 speech-focused bins (roughly low-mid vocal range) and mirror into 9 symmetrical bars.
          const core = [0, 1, 2, 3, 4].map((band) => {
            const start = 2 + band * 4
            let bandSum = 0
            for (let j = start; j < start + 4 && j < data.length; j += 1) bandSum += data[j]
            return Math.min(1, (bandSum / 4) / 145)
          })
          onBands(symmetricalOrder.map((idx) => core[idx]))
        }
        meterFrame = requestFrame(tick)
      }
      meterFrame = requestFrame(tick)
    } catch {
      // Metering is decorative; never block audio capture if AudioContext fails.
    }
  }

  function mapMediaError(error) {
    const name = error?.name || ''
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone access was blocked. Allow microphone permission in your browser settings or type the transaction instead.'
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone was found on this device. Connect a mic or type the transaction instead.'
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is busy in another app. Close it and try again.'
    }
    return 'Microphone could not start. Check permissions or type the transaction instead.'
  }

  function finalizeRecording() {
    const recordedChunks = chunks
    const mimeType = activeMimeType || recorder?.mimeType || 'audio/webm'
    const elapsed = now() - startedAt
    chunks = []
    recorder = null
    activeMimeType = ''
    stopLevelMeter()
    stopTracks()
    onRecording?.(false)

    if (cancelled || disposed) return
    if (elapsed < minDurationMs || !recordedChunks.length) {
      onError?.('Hold the microphone a little longer while speaking.')
      return
    }
    const BlobImpl = globalThis.Blob
    const blob = BlobImpl ? new BlobImpl(recordedChunks, { type: mimeType }) : null
    if (!blob || blob.size === 0) {
      onError?.('No audio was captured. Hold the microphone and try again.')
      return
    }
    onComplete?.({ blob, mimeType: blob.type || mimeType })
  }

  function beginRecorder(activeStream) {
    stream = activeStream
    if (!held || cancelled || disposed) {
      stopTracks()
      onRecording?.(false)
      return
    }

    activeMimeType = selectRecordingMimeType(MediaRecorderImpl)
    let instance
    try {
      instance = activeMimeType
        ? new MediaRecorderImpl(activeStream, { mimeType: activeMimeType })
        : new MediaRecorderImpl(activeStream)
    } catch {
      stopTracks()
      held = false
      onRecording?.(false)
      onError?.('This browser could not start audio recording. Try Text AI instead.')
      return
    }

    recorder = instance
    chunks = []
    startedAt = now()
    instance.ondataavailable = (event) => {
      if (event?.data && event.data.size > 0) chunks.push(event.data)
    }
    instance.onerror = () => {
      cancelled = true
      held = false
      stopLevelMeter()
      stopTracks()
      recorder = null
      onRecording?.(false)
      onError?.('Recording was interrupted. Hold the microphone to try again.')
    }
    instance.onstop = () => finalizeRecording()

    try {
      instance.start()
      onError?.('')
      onRecording?.(true)
      startLevelMeter(activeStream)
    } catch {
      recorder = null
      stopTracks()
      held = false
      onRecording?.(false)
      onError?.('Recording could not start. Hold the microphone to try again.')
    }
  }

  function press() {
    if (disposed || held || starting || recorder) return false
    if (!MediaRecorderImpl || typeof getUserMedia !== 'function') {
      onError?.('Voice recording is not supported in this browser. Use Text AI instead.')
      return false
    }
    held = true
    cancelled = false
    starting = true
    onError?.('')
    onRecording?.(true)

    let streamPromise
    try {
      streamPromise = getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
    } catch (error) {
      starting = false
      held = false
      onRecording?.(false)
      onError?.(mapMediaError(error))
      return false
    }

    Promise.resolve(streamPromise).then(
      (activeStream) => {
        starting = false
        beginRecorder(activeStream)
      },
      (error) => {
        starting = false
        held = false
        onRecording?.(false)
        if (!cancelled && !disposed) onError?.(mapMediaError(error))
      },
    )
    return true
  }

  function release() {
    if (!held && !starting && !recorder) return false
    held = false
    stopLevelMeter()
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        finalizeRecording()
      }
      return true
    }
    if (!starting) {
      stopTracks()
      onRecording?.(false)
    }
    return true
  }

  function cancelRecording(notify = true) {
    cancelled = true
    held = false
    stopLevelMeter()
    const current = recorder
    recorder = null
    chunks = []
    if (current) {
      current.ondataavailable = null
      current.onerror = null
      current.onstop = null
      if (current.state !== 'inactive') {
        try { current.stop() } catch {}
      }
    }
    stopTracks()
    if (notify) onRecording?.(false)
  }

  function cancel() {
    cancelRecording(false)
    disposed = true
  }

  function activate() {
    disposed = false
    cancelled = false
  }

  return { press, release, cancelRecording, cancel, activate }
}
