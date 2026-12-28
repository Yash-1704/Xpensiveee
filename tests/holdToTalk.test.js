import test from 'node:test'
import assert from 'node:assert/strict'
import { createHoldToTalkController } from '../src/holdToTalk.js'

class FakeRecognition {
  static instances = []
  constructor() {
    this.stopCount = 0
    this.abortCount = 0
    FakeRecognition.instances.push(this)
  }
  start() { this.started = true; this.onstart?.() }
  stop() { this.stopCount += 1 }
  abort() { this.abortCount += 1 }
  result(value, isFinal = true) {
    this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript: value }, isFinal }] })
  }
  end() { this.onend?.() }
}

function makeHarness() {
  FakeRecognition.instances = []
  const timers = []
  const transcriptEvents = []
  const recordingEvents = []
  const errors = []
  const completed = []
  const controller = createHoldToTalkController({
    Recognition: FakeRecognition,
    onTranscript: (value) => transcriptEvents.push(value),
    onRecording: (value) => recordingEvents.push(value),
    onError: (value) => errors.push(value),
    onComplete: (value) => completed.push(value),
    schedule: (callback) => { const timer = { callback, cancelled: false }; timers.push(timer); return timer },
    cancelSchedule: (timer) => { timer.cancelled = true },
  })
  controller.activate()
  return { controller, timers, transcriptEvents, recordingEvents, errors, completed }
}

test('press starts continuous recognition and release stops then processes once', () => {
  const harness = makeHarness()
  assert.equal(harness.controller.press(), true)
  assert.equal(harness.controller.press(), false)
  assert.equal(FakeRecognition.instances.length, 1)
  const recognition = FakeRecognition.instances[0]
  assert.equal(recognition.continuous, true)
  assert.equal(recognition.interimResults, true)
  recognition.result('spent 500 on momos')
  harness.controller.release()
  assert.equal(recognition.stopCount, 1)
  recognition.end()
  recognition.end()
  assert.deepEqual(harness.completed, ['spent 500 on momos'])
})

test('automatically restarts after service end during a hold and merges segment overlap', () => {
  const harness = makeHarness()
  harness.controller.press()
  const first = FakeRecognition.instances[0]
  first.result('I spent 500 on momos')
  first.end()
  assert.equal(harness.completed.length, 0)
  assert.equal(harness.timers.length, 1)
  harness.timers[0].callback()
  const second = FakeRecognition.instances[1]
  assert.ok(second)
  second.result('momos and another 300 on travelling')
  harness.controller.release()
  second.end()
  assert.deepEqual(harness.completed, ['I spent 500 on momos and another 300 on travelling'])
})

test('release while restart is pending does not start another recognition session', () => {
  const harness = makeHarness()
  harness.controller.press()
  FakeRecognition.instances[0].end()
  harness.controller.release()
  harness.timers[0].callback()
  assert.equal(FakeRecognition.instances.length, 1)
  assert.equal(harness.completed.length, 0)
})

test('pointer cancellation aborts cleanly without processing a partial recording', () => {
  const harness = makeHarness()
  harness.controller.press()
  const recognition = FakeRecognition.instances[0]
  recognition.result('partial words')
  harness.controller.cancelRecording()
  assert.equal(recognition.abortCount, 1)
  assert.deepEqual(harness.completed, [])
})

test('unmount aborts recognition and cancels a pending restart', () => {
  const harness = makeHarness()
  harness.controller.press()
  const recognition = FakeRecognition.instances[0]
  recognition.result('partial words')
  recognition.end()
  harness.controller.cancel()
  assert.equal(harness.timers[0].cancelled, true)
  assert.deepEqual(harness.completed, [])
})

test('permission errors are surfaced and prevent automatic restarts', () => {
  const harness = makeHarness()
  harness.controller.press()
  const recognition = FakeRecognition.instances[0]
  recognition.onerror({ error: 'not-allowed' })
  recognition.end()
  assert.match(harness.errors.at(-1), /microphone access was blocked/i)
  assert.equal(harness.timers.length, 0)
  assert.deepEqual(harness.completed, [])
})

test('unsupported recognition provides a clear error without creating a session', () => {
  const errors = []
  const controller = createHoldToTalkController({ Recognition: null, onError: (message) => errors.push(message) })
  controller.activate()
  controller.press()
  assert.match(errors.at(-1), /not supported/i)
})

test('a completed hold with no speech reports an empty-transcription error once', () => {
  const harness = makeHarness()
  harness.controller.press()
  const recognition = FakeRecognition.instances[0]
  harness.controller.release()
  recognition.end()
  recognition.end()
  assert.equal(harness.completed.length, 0)
  assert.equal(harness.errors.filter((error) => /no speech was recognized/i.test(error)).length, 1)
})
