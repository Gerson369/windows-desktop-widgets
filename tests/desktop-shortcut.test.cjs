const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { loadTypeScript } = require('./load-typescript.cjs')

function fixture(t, fileSystem = fs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gerson-shortcut-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const desktop = path.join(root, 'redirected-desktop')
  const commonDesktop = path.join(root, 'shared-desktop')
  for (const directory of [desktop, commonDesktop]) fs.mkdirSync(directory)
  const shell = {
    readShortcutLink: file => JSON.parse(fs.readFileSync(file, 'utf8')),
    writeShortcutLink: (file, _operation, details) => {
      fs.writeFileSync(file, JSON.stringify(details))
      return true
    }
  }
  const { desktopShortcut, registerDesktopShortcut } = loadTypeScript('src/main/desktop-shortcut.ts', {
    'node:fs': fileSystem,
    electron: { shell, app: { isPackaged: false, getVersion: () => '2.9.3' },
      ipcMain: { handle: (name, handler) => handlers.set(name, handler) } }
  })
  const handlers = new Map()
  const target = path.join(root, 'current', 'GersonToolbox.exe')
  const options = { desktop, commonDesktop, target, version: '2.9.3', portable: false }
  return { root, desktop, file: path.join(desktop, '桌面搭子.lnk'), common: path.join(commonDesktop, '桌面搭子.lnk'),
    options, shell, manager: overrides => desktopShortcut({ ...options, ...overrides }), registerDesktopShortcut, handlers }
}

test('creates and removes the standard link in the redirected desktop, including a renamed portable launcher', t => {
  const { root, file, manager, shell } = fixture(t)
  const target = path.join(root, '助手收藏', '自己改过名字.exe')
  const shortcut = manager({ target, portable: true })
  assert.equal(shortcut.get(), false)
  assert.equal(shortcut.set(true), true)
  assert.equal(shortcut.set(true), true)
  assert.equal(shortcut.get(), true)
  const link = shell.readShortcutLink(file)
  assert.equal(link.target, target)
  assert.equal(link.cwd, path.dirname(target))
  assert.equal(link.icon, target)
  assert.equal(link.appUserModelId, 'com.gerson.desktoptoolbox')
  assert.equal(shortcut.set(false), false)
  assert.equal(shortcut.get(), false)
  assert.equal(shortcut.set(false), false)
})

test('does not replace an unrelated, malformed, or custom-argument link, or a separately named shortcut', t => {
  const { desktop, file, options, manager } = fixture(t)
  const manual = path.join(desktop, '桌面搭子-2.8.4-x64-portable.exe - 快捷方式.lnk')
  fs.writeFileSync(manual, 'user shortcut')
  for (const entry of ['user data', JSON.stringify({ target: 'other.exe' }), JSON.stringify({ target: options.target, args: '--custom' })]) {
    fs.writeFileSync(file, entry)
    assert.equal(manager().get(), false)
    assert.throws(() => manager().set(true), /同名文件/)
    assert.equal(manager().set(false), false)
    manager().repair()
    assert.equal(fs.readFileSync(file, 'utf8'), entry)
  }
  assert.equal(fs.readFileSync(manual, 'utf8'), 'user shortcut')
})

test('repairs only an existing older installed product and leaves missing, newer or foreign targets untouched', t => {
  const { root, common, file, options, shell, manager } = fixture(t)
  const legacy = path.join(root, 'legacy', 'GersonToolbox.exe')
  const manifestDirectory = path.join(path.dirname(legacy), 'resources', 'app.asar')
  fs.mkdirSync(manifestDirectory, { recursive: true })
  manager().repair()
  assert.equal(fs.existsSync(file), false)
  for (const [name, version, repair] of [
    ['unrelated', '2.8.9', false], ['gerson-desktop-toolbox', '2.9.10', false],
    ['gerson-desktop-toolbox', '2.9.3', false], ['gerson-desktop-toolbox', '2.8.9', true]
  ]) {
    fs.writeFileSync(path.join(manifestDirectory, 'package.json'), JSON.stringify({ name, version }))
    shell.writeShortcutLink(common, 'create', { target: legacy, args: '' })
    manager({ portable: true }).repair()
    assert.equal(shell.readShortcutLink(common).target, legacy)
    manager().repair()
    assert.equal(shell.readShortcutLink(common).target, repair ? options.target : legacy)
  }
  assert.equal(manager().get(), true)
  manager().set(false)
  assert.equal(fs.existsSync(common), false)
})

test('restores the common link if removal of a second owned link fails', t => {
  const fileSystem = { ...fs, unlinkSync(file) {
    if (path.basename(path.dirname(file)) === 'redirected-desktop') throw new Error('Access denied')
    fs.unlinkSync(file)
  } }
  const { common, file, manager } = fixture(t, fileSystem)
  manager().set(true)
  fs.copyFileSync(file, common)
  assert.throws(() => manager().set(false), /权限/)
  assert.deepEqual(fs.readFileSync(common), fs.readFileSync(file))
})

test('only settings can use the IPC switch and isolated runs use their test desktop', { skip: process.platform !== 'win32' }, t => {
  const { desktop, file, registerDesktopShortcut, handlers, shell, root } = fixture(t)
  const original = process.env.PORTABLE_EXECUTABLE_FILE
  const launcher = path.join(root, '桌面搭子便携.exe')
  process.env.PORTABLE_EXECUTABLE_FILE = launcher
  t.after(() => {
    if (original === undefined) delete process.env.PORTABLE_EXECUTABLE_FILE
    else process.env.PORTABLE_EXECUTABLE_FILE = original
  })
  const frame = {}
  const sender = { mainFrame: frame }
  registerDesktopShortcut(event => event.sender === sender, desktop)
  const set = handlers.get('desktop-shortcut:set')
  const get = handlers.get('desktop-shortcut:get')
  const settings = { senderFrame: frame, sender }
  assert.throws(() => set({ ...settings, senderFrame: {} }, true))
  assert.throws(() => set({ ...settings, sender: { mainFrame: frame } }, true))
  assert.throws(() => set(settings, 'yes'))
  assert.equal(get(settings), false)
  assert.equal(set(settings, true), true)
  assert.equal(shell.readShortcutLink(file).target, launcher)
  assert.equal(get(settings), true)
  assert.equal(set(settings, false), false)
})
