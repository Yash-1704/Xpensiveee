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
  const separator = /[\s,.;:!?]$/.test(left) ? ' ' : ' '
  return `${left}${separator}${remainder}`.replace(/\s+([,.;!?])/g, '$1')
}

export function createHoldToTalkController({ Recognition, onTranscript, onRecording, onError, onComplete, schedule = setTimeout, cancelSchedule = clearTimeout }) {
  let held = false
  let disposed = false
  let recognition = null
  let restartTimer = null
  let finalTranscript = ''
  let interimTranscript = ''
  let completed = false
  let failureReported = false

  function publishTranscript() {
    const combined = mergeTranscript(finalTranscript, interimTranscript)
    onTranscript?.(combined)
    return combined
  }

  function finish() {
    if (completed || disposed) return
    completed = true
    const transcript = publishTranscript()
    onRecording?.(false)
    if (transcript.trim()) onComplete?.(transcript.trim())
    else if (!failureReported) onError?.('No speech was recognized. Hold the microphone and try again.')
  }

  function startRecognition() {
    if (!held || disposed || recognition || restartTimer !== null) return
    if (!Recognition) {
      held = false
      onRecording?.(false)
      failureReported = true
      onError?.('Voice recognition is not supported in this browser. You can type the transaction instead.')
      return
    }
    let instance
    try {
      instance = new Recognition()
      instance.lang = 'en-IN'
      instance.continuous = true
      instance.interimResults = true
      recognition = instance
      instance.onstart = () => {
        failureReported = false
        onError?.('')
        onRecording?.(true)
      }
      instance.onresult = (event) => {
        const startIndex = Math.max(0, Number(event.resultIndex) || 0)
        const interim = []
        for (let index = startIndex; index < event.results.length; index += 1) {
          const result = event.results[index]
          const value = result?.[0]?.transcript?.trim()
          if (!value) continue
          if (result.isFinal) finalTranscript = mergeTranscript(finalTranscript, value)
          else interim.push(value)
        }
        interimTranscript = interim.join(' ')
        publishTranscript()
      }
      instance.onerror = (event) => {
        const code = event?.error
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          held = false
          failureReported = true
          onError?.('Microphone access was blocked. Allow microphone access or type the transaction instead.')
        } else if (code === 'audio-capture') {
          held = false
          failureReported = true
          onError?.('No microphone was available. Check your device settings and try again.')
        } else if (code !== 'no-speech' && code !== 'aborted') {
          failureReported = true
          onError?.('Voice recognition was interrupted. Release and hold the microphone to try again.')
        }
      }
      instance.onend = () => {
        if (recognition === instance) recognition = null
        if (interimTranscript) {
          finalTranscript = mergeTranscript(finalTranscript, interimTranscript)
          interimTranscript = ''
          publishTranscript()
        }
        if (held && !disposed && restartTimer === null) {
          restartTimer = schedule(() => {
            restartTimer = null
            startRecognition()
          }, 120)
        } else {
          finish()
        }
      }
      instance.start()
    } catch {
      if (recognition === instance) recognition = null
      held = false
      onRecording?.(false)
      failureReported = true
      onError?.('Microphone could not start. Allow microphone access or type the transaction instead.')
    }
  }

  function press() {
    if (disposed || held || recognition || restartTimer !== null) return false
    held = true
    completed = false
    failureReported = false
    finalTranscript = ''
    interimTranscript = ''
    onTranscript?.('')
    onError?.('')
    onRecording?.(true)
    startRecognition()
    return true
  }

  function release() {
    if (!held && !recognition && restartTimer === null) return false
    held = false
    if (restartTimer !== null) {
      cancelSchedule(restartTimer)
      restartTimer = null
    }
    if (recognition) {
      try { recognition.stop() } catch { finish() }
    } else {
      finish()
    }
    return true
  }

  function cancelRecording(notify = true) {
    held = false
    if (restartTimer !== null) {
      cancelSchedule(restartTimer)
      restartTimer = null
    }
    const current = recognition
    recognition = null
    if (current) {
      current.onresult = null
      current.onend = null
      current.onerror = null
      current.onstart = null
      try { current.abort() } catch {}
    }
    finalTranscript = ''
    interimTranscript = ''
    completed = true
    if (notify) {
      onTranscript?.('')
      onRecording?.(false)
    }
  }

  function cancel() {
    cancelRecording(false)
    disposed = true
  }

  function activate() {
    disposed = false
    completed = false
  }

  return { press, release, cancelRecording, cancel, activate }
}
