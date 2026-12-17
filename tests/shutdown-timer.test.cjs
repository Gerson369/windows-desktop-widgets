const assert = require('node:assert/strict')
const { test } = require('node:test')
const { loadTypeScript } = require('./load-typescript.cjs')
const { ShutdownTimer } = loadTypeScript('src/main/shutdown-timer.ts')

function createTimer(shutDown = async () => {}) {
  const calls = []
  const timer = new ShutdownTimer({
    onChange: () => {},
    onReminder: () => calls.push('reminder'),
    shutDown: () => {
      calls.push('shutdown')
      return shutDown()
    },
    onError: error => calls.push(error.message)
  })
  return { timer, calls }
}

test('reminds once and runs the shutdown at the deadline only', async () => {
  const { timer, calls } = createTimer()
  timer.schedule(2, 1000)
  assert.deepEqual(timer.snapshot, { status: 'scheduled', deadline: 121000 })
  await timer.tick(60999)
  assert.deepEqual(calls, [])
  await timer.tick(61000)
  await timer.tick(120999)
  assert.deepEqual(calls, ['reminder'])
  await Promise.all([timer.tick(121000), timer.tick(121001)])
  assert.deepEqual(calls, ['reminder', 'shutdown'])
  assert.deepEqual(timer.snapshot, { status: 'idle' })
})

test('validates duration and cancels instead of shutting down after a missed reminder', async () => {
  const { timer, calls } = createTimer()
  for (const invalid of [null, '30', 0, 0.5, 1441, NaN, Infinity]) {
    assert.throws(() => timer.schedule(invalid, 1000), /分钟/)
  }
  timer.schedule(2, 1000)
  assert.throws(() => timer.schedule(5, 1000), /先取消/)
  await timer.tick(121001)
  assert.deepEqual(calls, [])

  timer.schedule(1, 0)
  timer.cancel()
  await timer.tick(60000)
  assert.deepEqual(calls, ['reminder'])
  assert.deepEqual(timer.snapshot, { status: 'idle' })
})

test('reports Windows errors and allows another timer afterward', async () => {
  const { timer, calls } = createTimer(async () => { throw new Error('permission denied') })
  timer.schedule(1, 0)
  await timer.tick(60000)
  assert.deepEqual(calls, ['reminder', 'shutdown', 'permission denied'])
  timer.schedule(15, 60000)
  assert.equal(timer.snapshot.status, 'scheduled')
})
