import test from 'node:test'
import assert from 'node:assert/strict'
import { createHoldToTalkController, selectRecordingMimeType } from '../src/holdToTalk.js'

class FakeTrack {
  constructor() { this.stopped = false }
  stop() { this.stopped = true }
}

class FakeStream {
  constructor() { this.tracks = [new FakeTrack()] }
  getTracks() { return this.tracks }
}

class FakeMediaRecorder {
  static instances = []
  static isTypeSupported(mime) {
    return mime === 'audio/webm;codecs=opus' || mime === 'audio/webm'
  }
  constructor(stream, options = {}) {
    this.stream = stream
    this.mimeType = options.mimeType || 'audio/webm'
    this.state = 'inactive'
    this.stopCount = 0
    FakeMediaRecorder.instances.push(this)
  }
  start() { this.state = 'recording' }
  stop() {
    this.stopCount += 1
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob([new Uint8Array(1024)], { type: this.mimeType }) })
    this.onstop?.()
  }
}

function makeHarness(overrides = {}) {
  FakeMediaRecorder.instances = []
  const stream = new FakeStream()
  let currentTime = 1000
  const recordingEvents = []
  const errors = []
  const completed = []
  const controller = createHoldToTalkController({
    getUserMedia: async () => stream,
    MediaRecorderImpl: FakeMediaRecorder,
    AudioContextImpl: null,
    onRecording: (value) => recordingEvents.push(value),
    onError: (value) => errors.push(value),
    onComplete: (capture) => completed.push(capture),
    now: () => currentTime,
    ...overrides,
  })
  controller.activate()
  return {
    controller,
    stream,
    recordingEvents,
    errors,
    completed,
    advance(ms) { currentTime += ms },
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

test('selects opus webm when supported', () => {
  assert.equal(selectRecordingMimeType(FakeMediaRecorder), 'audio/webm;codecs=opus')
})

test('press starts MediaRecorder capture and release emits audio blob once', async () => {
  const harness = makeHarness()
  assert.equal(harness.controller.press(), true)
  assert.equal(harness.controller.press(), false)
  await flush()
  assert.equal(FakeMediaRecorder.instances.length, 1)
  harness.advance(1200)
  harness.controller.release()
  assert.equal(FakeMediaRecorder.instances[0].stopCount, 1)
  assert.equal(harness.stream.tracks[0].stopped, true)
  assert.equal(harness.completed.length, 1)
  assert.ok(harness.completed[0].blob.size > 0)
  assert.equal(harness.completed[0].mimeType, 'audio/webm;codecs=opus')
})

test('release before getUserMedia resolves stops tracks without emitting audio', async () => {
  let resolveStream
  const stream = new FakeStream()
  const harness = makeHarness({
    getUserMedia: () => new Promise((resolve) => { resolveStream = resolve }),
  })
  harness.controller.press()
  harness.controller.release()
  resolveStream(stream)
  await flush()
  assert.equal(FakeMediaRecorder.instances.length, 0)
  assert.equal(stream.tracks[0].stopped, true)
  assert.equal(harness.completed.length, 0)
})

test('too-short press reports a clear error instead of emitting empty audio', async () => {
  const harness = makeHarness()
  harness.controller.press()
  await flush()
  harness.advance(100)
  harness.controller.release()
  assert.equal(harness.completed.length, 0)
  assert.match(harness.errors.at(-1), /hold the microphone a little longer/i)
})

test('permission denied error is surfaced clearly', async () => {
  const harness = makeHarness({
    getUserMedia: async () => {
      const error = new Error('denied')
      error.name = 'NotAllowedError'
      throw error
    },
  })
  harness.controller.press()
  await flush()
  assert.match(harness.errors.at(-1), /microphone access was blocked/i)
  assert.equal(harness.recordingEvents.at(-1), false)
})

test('cancelRecording stops tracks cleanly without invoking onComplete', async () => {
  const harness = makeHarness()
  harness.controller.press()
  await flush()
  harness.advance(1000)
  harness.controller.cancelRecording()
  assert.equal(harness.stream.tracks[0].stopped, true)
  assert.equal(harness.completed.length, 0)
})

test('unsupported browser reports a clear error without throwing', () => {
  const errors = []
  const controller = createHoldToTalkController({
    MediaRecorderImpl: null,
    getUserMedia: null,
    onError: (msg) => errors.push(msg),
  })
  controller.activate()
  assert.equal(controller.press(), false)
  assert.match(errors.at(-1), /not supported/i)
})
