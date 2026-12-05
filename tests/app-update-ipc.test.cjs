const assert = require('node:assert/strict')
const test = require('node:test')
const { loadTypeScript } = require('./load-typescript.cjs')

const windowsTest = process.platform === 'win32' && process.arch === 'x64' ? test : test.skip

function harness(portablePath) {
  const handlers = new Map()
  const calls = []
  const sender = { mainFrame: {}, isDestroyed: () => false, send: (_channel, percent) => calls.push(percent) }
  const event = { sender, senderFrame: sender.mainFrame }
  const targets = [{ version: '3.0.0', edition: 'setup' }, { version: '3.0.0', edition: 'portable' }]
  const downloads = [], handoffs = [], saved = []
  const dialog = { showSaveDialog: async () => ({ canceled: true }) }
  const app = { isPackaged: true, getVersion: () => '2.9.0', getPath: () => 'temp', quit: () => calls.push('quit') }
  const operations = {
    createUpdateFetcher: () => () => { throw new Error('unexpected network access in IPC test') },
    checkForAppUpdates: async () => targets,
    downloadAppUpdate: async (asset, _dir, _fetch, progress) => {
      downloads.push(asset.edition)
      for (const received of [1, 2, 41, 42, 200]) progress(received, 200)
      return 'temp/update-1/new.exe'
    },
    startAppUpdateInstall: async paths => { handoffs.push(paths); calls.push('install') },
    savePortable: async (_file, destination, flags) => { saved.push({ destination, flags }) },
    restoreDesktop: async () => { calls.push('restore') }
  }
  const { registerAppUpdates } = loadTypeScript('src/main/app-update-ipc.ts', {
    electron: { app, BrowserWindow: { fromWebContents: () => null }, dialog, ipcMain: { handle: (name, callback) => handlers.set(name, callback) }, net: {} },
    './app-update': operations,
    './app-update-install': operations,
    'node:fs/promises': {
      copyFile: (...args) => operations.savePortable(...args),
      rm: async () => { calls.push('cleanup') }
    }
  })
  const original = process.env.PORTABLE_EXECUTABLE_FILE
  if (portablePath === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE
  else process.env.PORTABLE_EXECUTABLE_FILE = portablePath
  try {
    registerAppUpdates(e => e.sender === sender, () => operations.restoreDesktop(), () => calls.push('resume'))
  } finally {
    if (original === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE
    else process.env.PORTABLE_EXECUTABLE_FILE = original
  }
  return { app, event, calls, operations, dialog, downloads, handoffs, saved, invoke: (name, e = event, ...args) => handlers.get('app-update:' + name)(e, ...args) }
}

windowsTest('only the settings window which checked for a release can start it', async () => {
  const { app, event, invoke, calls } = harness()
  assert.equal((await invoke('check', { ...event, senderFrame: {} })).status, 'error')
  assert.equal((await invoke('install')).status, 'error')
  assert.deepEqual(await invoke('check'), { status: 'available', version: '3.0.0', currentEdition: 'setup', editions: ['setup', 'portable'] })
  assert.equal((await invoke('install')).status, 'error')
  app.isPackaged = false
  assert.equal((await invoke('install')).status, 'error')
  app.isPackaged = true
  assert.equal((await invoke('install', { ...event, sender: { mainFrame: event.senderFrame } })).status, 'error')
  const result = invoke('install', event, 'setup')
  assert.equal((await invoke('install', event, 'portable')).status, 'error')
  assert.equal((await result).status, 'installing')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [0, 1, 20, 21, 100, 'restore', 'install', 'quit'])
})

windowsTest('failed handoff resumes the desktop and allows a new check', async () => {
  const { operations, invoke, calls } = harness()
  await invoke('check')
  operations.startAppUpdateInstall = async () => { throw new Error('目录只读') }
  assert.deepEqual(await invoke('install', undefined, 'setup'), { status: 'error', message: '目录只读' })
  assert.deepEqual(calls.slice(-3), ['restore', 'resume', 'cleanup'])
  operations.checkForAppUpdates = async () => []
  assert.equal((await invoke('check')).status, 'current')
  assert.equal((await invoke('install')).status, 'error')
  assert.ok(!calls.includes('quit'))
})

windowsTest('portable can replace itself or explicitly choose the setup package without replacing its launcher', async () => {
  const path = 'C:\\应用\\桌面搭子.exe'
  for (const edition of ['portable', 'setup']) {
    const { invoke, downloads, handoffs, saved } = harness(path)
    assert.equal((await invoke('check')).currentEdition, 'portable')
    assert.equal((await invoke('install', undefined, edition)).status, 'installing')
    assert.deepEqual(downloads, [edition])
    assert.equal(handoffs[0].portablePath, edition === 'portable' ? path : undefined)
    assert.deepEqual(saved, [])
  }
})

windowsTest('installed app saves the selected portable file independently, and cancel keeps the offer', async () => {
  const { invoke, dialog, downloads, handoffs, saved } = harness()
  const offer = await invoke('check')
  assert.deepEqual(await invoke('install', undefined, 'portable'), offer)
  assert.deepEqual(downloads, [])
  const destination = 'C:\\应用\\桌面搭子免安装版.exe'
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination })
  assert.equal((await invoke('install', undefined, 'portable')).status, 'installing')
  assert.deepEqual(downloads, ['portable'])
  assert.equal(handoffs[0].portablePath, undefined)
  assert.equal(handoffs[0].savedPortablePath, destination)
  assert.deepEqual(saved, [{ destination, flags: require('node:fs').constants.COPYFILE_EXCL }])
})

windowsTest('switching to portable leaves an existing destination untouched and keeps the installed app running', async () => {
  const { invoke, operations, dialog, handoffs, calls } = harness()
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: 'C:\\应用\\已存在.exe' })
  operations.savePortable = async () => { throw Object.assign(new Error('File exists'), { code: 'EEXIST' }) }
  await invoke('check')
  assert.match((await invoke('install', undefined, 'portable')).message, /已存在/)
  assert.equal(handoffs.length, 0)
  assert.deepEqual(calls.slice(-2), [100, 'cleanup'])
  assert.equal((await invoke('check')).status, 'available')
})
