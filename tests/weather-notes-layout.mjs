import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { closeAll, connect, until } from '../scripts/cdp-check-client.mjs'
import loader from './load-typescript.cjs'

const { defaultData } = loader.loadTypeScript('src/main/types.ts')
const directory = await fs.mkdtemp(path.join(tmpdir(), 'gerson-weather-notes-'))
const desktop = path.join(directory, 'desktop')
await fs.mkdir(desktop)
await fs.mkdir(path.join(directory, 'data'))
const cities = ['fresh', 'cached'].map(id => ({ id, name: '广州', latitude: 23.13, longitude: 113.26 }))
const initial = defaultData()
initial.suite.cities = cities
initial.settings.shortcuts = []
initial.settings.desktopWidgetVersion = 5
Object.assign(initial.desktopModules.find(item => item.id === 'todos'), { x: 32, y: 32, width: 420, height: 720, visible: true, collapsed: false })
initial.notes = [{ id: 'old-note', title: '旧标题', content: '旧正文', color: '#fff0a8', pinned: false, updatedAt: new Date().toISOString() }]
await fs.writeFile(path.join(directory, 'data', 'toolbox-data.json'), JSON.stringify(initial))
const weather = Object.fromEntries(cities.map(city => [city.id, {
  city, temperature: 17, apparent: 16, humidity: 66, wind: 128.4, code: 3,
  updatedAt: new Date().toISOString(), days: city.id === 'cached' ? [] : [{ date: '2026-11-28', low: 12, high: 22, code: 3 }],
  stale: city.id === 'cached'
}]))
await fs.writeFile(path.join(directory, 'service-fixtures.json'), JSON.stringify({ weather }))
const env = { ...process.env, GERSON_E2E_DEBUG: '1', GERSON_E2E_DEBUG_PORT: '0',
  GERSON_E2E_SKIP_DESKTOP: '1', GERSON_E2E_DATA_DIRECTORY: directory, GERSON_E2E_DESKTOP_DIRECTORY: desktop }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(path.resolve('node_modules/electron/dist/electron.exe'), [path.resolve('scripts/compact-assistant-host.cjs')], { env, windowsHide: true, stdio: 'ignore' })
const exited = once(child, 'close')
let evaluate
const settle = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
async function resize(width) {
  await fs.writeFile(path.join(directory, 'resize'), JSON.stringify({ id: 'todos', width, height: 720 }))
  await until(() => evaluate(`innerWidth === ${width}`))
  await settle()
}

async function measureWeather(cached) {
  const layout = await evaluate(`(() => {
    const panel = document.querySelector('#overview-weather').getBoundingClientRect()
    const cells = [...document.querySelectorAll('#overview-weather .weather-details > *')].map(cell => {
      const box = cell.getBoundingClientRect(), range = document.createRange()
      range.selectNodeContents(cell)
      const text = range.getBoundingClientRect()
      return { x: box.x, y: box.y, text: cell.textContent.trim(), right: text.right, left: text.left }
    })
    return { cells, left: panel.left, right: panel.right, height: panel.height }
  })()`)
  assert.equal(layout.cells.length, 4)
  const [a, b, c, d] = layout.cells
  assert.deepEqual(layout.cells.map(cell => cell.text), ['体感 16°', '湿度 66%', '风速 128.4 km/h', cached ? '最低 —' : '最低 12°'])
  assert.deepEqual([a.x, b.x, a.y, c.y], [c.x, d.x, b.y, d.y])
  assert.ok(c.y > a.y && b.x > a.x)
  assert.ok(a.right <= b.left && c.right <= d.left, JSON.stringify(layout))
  assert.ok(layout.cells.every(cell => cell.right <= layout.right + 1 && cell.left >= layout.left - 1), JSON.stringify(layout))
  return layout.height
}

try {
  let port
  await until(async () => {
    port = await fs.readFile(path.join(directory, 'DevToolsActivePort'), 'utf8').catch(() => '')
    return port.includes('\n')
  })
  const pages = async () => (await fetch(`http://127.0.0.1:${Number.parseInt(port)}/json/list`)).json()
  let assistant
  await until(async () => (assistant = (await pages()).find(page => page.url.includes('desktopModule=todos'))))
  evaluate = await connect(assistant)
  await until(() => evaluate(`document.querySelector('#overview-weather .weather-details')?.textContent.includes('66%')`))
  for (const [width, fontSize] of [[300, 20], [420, 14]]) {
    await resize(width)
    let freshHeight
    for (const cached of [false, true]) {
      const order = cached ? [...cities].reverse() : cities
      await evaluate(`window.toolbox.suite.save(${JSON.stringify({ cities: order, fontSize })})`)
      await until(() => evaluate(`document.querySelector('#overview-weather .weather-details')?.textContent.includes('66%') && document.querySelector('#overview-weather').textContent.includes('缓存') === ${cached}`))
      await settle()
      const height = await measureWeather(cached)
      if (cached) assert.equal(height, freshHeight, 'Cached weather must keep the same height')
      else freshHeight = height
    }
  }
  console.log('Weather: two rows and two columns at 300/420 px, equal fresh and cached heights')

  await evaluate('document.querySelector(\'[data-tool="notes"]\').click()')
  await until(() => evaluate(`[...document.querySelectorAll('.note-entry textarea')].some(field => field.value.includes('旧标题') && field.value.includes('旧正文'))`))
  assert.equal(await evaluate(`document.querySelectorAll('[aria-label="新便签标题"],[aria-label="便签标题"]').length`), 0)
  assert.equal(await evaluate(`document.querySelector('.note-composer button').disabled`), true)
  await evaluate(`(() => {
    const field = document.querySelector('[aria-label="新便签内容"]');
    field.value = '从输入框添加';
    field.dispatchEvent(new Event('input', {bubbles:true}));
    field.form.requestSubmit();
  })()`)
  await until(() => evaluate(`[...document.querySelectorAll('.note-entry textarea')].some(field => field.value === '从输入框添加')`))
  await evaluate(`[...document.querySelectorAll('.note-entry textarea')].find(field => field.value === '从输入框添加').dataset.testEditor = 'true'`)
  assert.equal(await evaluate(`document.querySelector('[aria-label="新便签内容"]').value`), '')
  const editor = 'textarea[data-test-editor]'
  async function setText(value) {
    await evaluate(`(() => { const field = document.querySelector(${JSON.stringify(editor)}); field.value = ${JSON.stringify(value)}; field.dispatchEvent(new Event('input', {bubbles:true})) })()`)
    await settle()
    return evaluate(`document.querySelector(${JSON.stringify(editor)}).getBoundingClientRect().height`)
  }
  const one = await setText('第一行')
  const two = await setText('第一行\n第二行')
  const line = await evaluate(`parseFloat(getComputedStyle(document.querySelector('${editor}')).lineHeight)`)
  assert.ok(Math.abs(two - one - line) <= 2, JSON.stringify({ one, two, line }))
  const wide = await setText('便签软换行'.repeat(22))
  await resize(300)
  const narrow = await evaluate(`document.querySelector('${editor}').getBoundingClientRect().height`)
  assert.ok(narrow > wide && wide > two, JSON.stringify({ narrow, wide, two }))
  assert.equal(await setText('打开独立窗'), one)
  await evaluate(`[...document.querySelector('${editor}').closest('.note-entry').querySelectorAll('button')].find(button => button.textContent === '独立窗口').click()`)
  let floating
  await until(async () => (floating = (await pages()).find(page => new URL(page.url).searchParams.has('note'))))
  const floatingPage = await connect(floating)
  await until(() => floatingPage(`document.querySelector('textarea')?.value === '打开独立窗'`))
  assert.equal(await floatingPage(`!!document.querySelector('[aria-label="便签标题"]')`), false)
  assert.deepEqual(await floatingPage(`[...document.querySelectorAll('.floating-note button')].map(button=>button.getAttribute('aria-label'))`), ['关闭便签窗口'])
  assert.equal(await floatingPage(`Boolean(document.querySelector('.floating-note footer'))`), false)
  assert.ok(await floatingPage(`document.querySelector('textarea').clientHeight > ${two}`))
  await floatingPage(`(() => { const field = document.querySelector('textarea'); field.value = '从独立窗编辑'; field.dispatchEvent(new Event('input', {bubbles:true})) })()`)
  await until(() => evaluate(`document.querySelector('${editor}').value === '从独立窗编辑'`))
  await floatingPage(`(() => {
    const field = document.querySelector('textarea');
    field.value = '关闭前最后写下的一行';
    field.dispatchEvent(new Event('input', {bubbles:true}));
    document.querySelector('.note-close').click();
  })()`)
  await until(() => evaluate(`document.querySelector('${editor}').value === '关闭前最后写下的一行'`))
  await until(() => floatingPage(`document.visibilityState === 'hidden'`))
  console.log('Notes: legacy text retained, direct creation and inline auto-sizing work, and the one-button paper window saves on close')
} finally {
  closeAll()
  await fs.writeFile(path.join(directory, 'quit'), '')
  const deadline = setTimeout(() => child.kill(), 10_000)
  try { await exited } finally { clearTimeout(deadline) }
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
