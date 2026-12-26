import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { connect, until, closeAll } from '../scripts/cdp-check-client.mjs'

const { loadTypeScript } = createRequire(import.meta.url)('./load-typescript.cjs')
const { defaultData } = loadTypeScript('src/main/types.ts')
const directory = await fs.mkdtemp(path.resolve('output/desktop-group-drag-'))
const ids = ['todos','quick','health']
const data = defaultData()
Object.assign(data.settings, {desktopWidgetVersion:6, desktopCollected:false, autoStart:false, shortcuts:[],
  desktopHoverExpandEnabled:true, snapMode:'edge', desktopSnapDistance:8, healthSoundEnabled:false})
Object.assign(data.desktopModules.find(m=>m.id==='todos'), {x:236,y:125,width:320,height:360,collapsed:false})
Object.assign(data.desktopModules.find(m=>m.id==='quick'), {x:556,y:125,width:320,height:360,collapsed:false})
data.desktopModules.push({id:'health',kind:'health',title:'喝水与活动',visible:true,collapsed:false,
  x:20,y:125,width:216,height:80,dock:{parentId:'todos',edge:'left',offset:0}})
await fs.mkdir(path.join(directory,'data'))
await fs.mkdir(path.join(directory,'desktop'))
await fs.writeFile(path.join(directory,'data/toolbox-data.json'), JSON.stringify(data))
await fs.writeFile(path.join(directory,'capture-bounds'),'1')
const cursorFile = path.join(directory,'cursor.json')
const launcher = path.join(directory,'host.cjs')
await fs.writeFile(launcher, `
const { app,screen }=require('electron')
const fs=require('node:fs')
app.on('ready',()=>{
 const original=screen.getCursorScreenPoint.bind(screen)
 screen.getCursorScreenPoint=()=>fs.existsSync(${JSON.stringify(cursorFile)})?JSON.parse(fs.readFileSync(${JSON.stringify(cursorFile)},'utf8')):original()
})
require(${JSON.stringify(path.resolve('scripts/compact-assistant-host.cjs'))})
`)
const env = {...process.env, GERSON_E2E_DEBUG:'1', GERSON_E2E_DEBUG_PORT:'0', GERSON_E2E_SKIP_DESKTOP:'1',
  GERSON_E2E_DATA_DIRECTORY:directory, GERSON_E2E_DESKTOP_DIRECTORY:path.join(directory,'desktop')}
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(path.resolve('node_modules/electron/dist/electron.exe'),[launcher,'--force-device-scale-factor=1.5'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']})
const exited = once(child,'close')
let logs = ''
child.stdout.on('data',bytes=>{logs+=bytes})
child.stderr.on('data',bytes=>{logs+=bytes})

const moveCursor = async (x,y) => {
  await fs.writeFile(cursorFile+'.tmp',JSON.stringify({x,y}))
  await fs.rename(cursorFile+'.tmp',cursorFile)
}
const closeTo = (actual,expected) => Math.abs(actual-expected)<=2
const positions = async () => {
  const all = JSON.parse(await fs.readFile(path.join(directory,'window-bounds.json'),'utf8'))
  return Object.fromEntries(ids.map(id=>[id,all.find(window=>window.url.includes('desktopModule='+id))?.bounds]))
}
const stayedTogether = (before, after, dx,dy, members = ids) =>
  ids.every(id=>closeTo(after[id].x-before[id].x,members.includes(id)?dx:0) && closeTo(after[id].y-before[id].y,members.includes(id)?dy:0))

try {
  let pages
  await until(async()=>{
    try {
      const port = parseInt(await fs.readFile(path.join(directory,'DevToolsActivePort'),'utf8'),10)
      pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      return ids.every(id=>pages.some(page=>page.url.includes('desktopModule='+id)))
    } catch { return false }
  })
  const evaluate = Object.fromEntries(await Promise.all(ids.map(async id=>[id,await connect(pages.find(page=>page.url.includes('desktopModule='+id)))])))
  await until(async()=>{
    try {
      const windows = JSON.parse(await fs.readFile(path.join(directory,'window-bounds.json'),'utf8'))
      return ids.every(id=>windows.some(window=>window.visible && window.url.includes('desktopModule='+id)))
    } catch { return false }
  })
  const savedDock = () => evaluate.health(`window.toolbox.data.get().then(data=>data.desktopModules.find(m=>m.kind==='health').dock ?? null)`)
  const drag = async (id,deltas,{detach=false,members=ids}={}) => {
    const before = await positions()
    await moveCursor(450,240)
    await evaluate[id](`window.toolbox.desktopModules.drag('start',${detach})`)
    for (const [dx,dy] of deltas) {
      await moveCursor(450+dx,240+dy)
      await evaluate[id](`window.toolbox.desktopModules.drag('move')`)
      await until(async()=>stayedTogether(before,await positions(),dx,dy,members))
    }
    await evaluate[id](`window.toolbox.desktopModules.drag('end')`)
    const [dx,dy] = deltas.at(-1)
    await until(async()=>stayedTogether(before,await positions(),dx,dy,members))
  }
  const setCollapsed = async (id, collapsed) => {
    await evaluate[id](`(() => {const panel=document.querySelector('main');panel.dispatchEvent(new MouseEvent('mouseleave'));const trigger=panel.querySelector('.widget-trigger');if((trigger.getAttribute('aria-pressed')==='true')===${collapsed})trigger.click()})()`)
    await until(()=>evaluate[id](`Boolean(document.querySelector('.compact-widget-button'))===${collapsed}`))
    await until(async()=>((await positions())[id].width<60)===collapsed)
  }
  const checkSideDock = async () => {
    const p=await positions()
    return closeTo(p.health.x+p.health.width,p.todos.x) && closeTo(p.health.y,p.todos.y) && closeTo(p.todos.x+p.todos.width,p.quick.x)
  }

  const assistant = evaluate.todos
  const headerCountdown = () => assistant(`document.querySelector('.shutdown-trigger-countdown')?.textContent ?? ''`)
  await until(() => assistant(`Boolean(document.querySelector('.shutdown-trigger'))`))
  assert.equal(await assistant(`document.querySelector('.shutdown-trigger').nextElementSibling.title`), '设置')
  assert.equal(await headerCountdown(), '')
  await assistant(`document.querySelector('.shutdown-trigger').click()`)
  await until(() => assistant(`Boolean(document.querySelector('#shutdown-panel input'))`))
  assert.equal(await assistant(`document.querySelector('#shutdown-panel input').value`), '30')
  await assistant(`document.querySelector('#shutdown-panel button[type=submit]').click()`)
  await until(() => assistant(`Boolean(document.querySelector('#shutdown-panel [role=timer]'))`))
  assert.equal(await assistant(`document.querySelector('.shutdown-trigger').title`), '定时关机已开启')
  assert.ok(await assistant(`document.querySelector('.shutdown-trigger-countdown').textContent === document.querySelector('#shutdown-panel [role=timer]').textContent`))
  await assistant(`document.querySelector('.shutdown-countdown').click()`)
  assert.ok(await assistant(`Boolean(document.querySelector('#shutdown-panel'))`))
  await assistant(`document.querySelector('.assistant-panel').click()`)
  await until(() => assistant(`!document.querySelector('#shutdown-panel') && document.querySelector('.assistant-tools').offsetHeight > 0`))
  await assistant(`document.querySelector('.shutdown-trigger').click()`)
  await until(() => assistant(`Boolean(document.querySelector('#shutdown-panel'))`))
  await assistant(`window.dispatchEvent(new Event('blur'))`)
  await until(() => assistant(`!document.querySelector('#shutdown-panel')`))
  const firstCountdown = await headerCountdown()
  assert.match(firstCountdown, /^00:[23][0-9]:[0-5][0-9]$/)
  await until(async () => (await headerCountdown()) < firstCountdown)
  await setCollapsed('todos', true)
  assert.equal(await assistant(`Boolean(document.querySelector('.shutdown-trigger'))`), false)
  assert.equal(await assistant(`window.toolbox.shutdownTimer.get().then(state => state.status)`), 'scheduled')
  await setCollapsed('todos', false)
  await until(async () => Boolean(await headerCountdown()))
  await assistant(`document.querySelector('.shutdown-trigger').click()`)
  await assistant(`document.querySelector('#shutdown-panel button[type=submit]').click()`)
  await until(() => assistant(`window.toolbox.shutdownTimer.get().then(state => state.status === 'idle')`))
  await until(async () => (await headerCountdown()) === '')
  await assistant(`document.querySelector('.shutdown-close').click()`)
  await setCollapsed('todos', true)
  assert.equal(await assistant(`Boolean(document.querySelector('.shutdown-trigger'))`), false)
  await setCollapsed('todos', false)
  console.log('The assistant header countdown stays in sync, ticks with the timer panel closed and clears on cancellation')

  assert.deepEqual(await savedDock(),{parentId:'todos',edge:'left',offset:0})
  await drag('health',[[16,13],[34,28],[42,31]])
  assert.ok(await checkSideDock())
  const overdue = { now: 600000, paused: false, state: { hydration: { startedAt: 0, dueAt: 60000, intervalMinutes: 1 } }, floodOrder: ['health', 'quick', 'todos'] }
  await fs.writeFile(path.join(directory, 'snapshot'), JSON.stringify(overdue))
  const floodDisplay = id => evaluate[id](`(() => {
    const flood = document.querySelector('.health-flood[data-water-level="1"]');
    return flood ? getComputedStyle(flood).display : null;
  })()`)
  for (const id of ['quick', 'todos']) await until(async () => await floodDisplay(id) === 'block')
  await setCollapsed('todos',true); await setCollapsed('quick',true)
  await until(checkSideDock)
  for (const id of ['quick', 'todos']) assert.equal(await floodDisplay(id), 'none', `${id} shows a flood layer behind the collapsed icon`)
  await drag('quick',[[20,12],[31,36],[-10,43],[52,30]])
  await drag('todos',[[8,13],[28,20]])
  await drag('health',[[22,14],[33,22]])
  assert.ok(await checkSideDock(), 'three compact windows stay in the same order and remain attached')

  await drag('health',[[-120,180]],{detach:true,members:['health']})
  assert.equal(await savedDock(),null)
  await setCollapsed('todos',false); await setCollapsed('quick',false)
  for (const id of ['quick', 'todos']) assert.equal(await floodDisplay(id), 'block', `${id} lost the expanded water animation`)
  const before=await positions()
  const target=[before.todos.x+20-before.health.x,before.todos.y+before.todos.height-before.health.y]
  await drag('health',[target],{members:['health']})
  assert.equal((await savedDock()).parentId,'todos')
  assert.equal((await savedDock()).edge,'bottom')
  await drag('todos',[[-26,-38],[-35,-50]])
  await setCollapsed('todos',true); await setCollapsed('quick',true)
  const compact=await positions()
  assert.ok(closeTo(compact.health.y,compact.todos.y+compact.todos.height))
  assert.ok(compact.health.x<=compact.todos.x+2 && compact.health.x+compact.health.width>=compact.todos.x+compact.todos.width-2)
  await drag('health',[[-18,13],[-31,25]])
  await drag('quick',[[12,12],[20,24]])
  assert.equal((await savedDock()).edge,'bottom')

  const beforeEdge = await positions()
  await moveCursor(450,240)
  await evaluate.quick(`window.toolbox.desktopModules.drag('start')`)
  await moveCursor(30,5)
  await evaluate.quick(`window.toolbox.desktopModules.drag('move')`)
  await until(async()=>!closeTo((await positions()).quick.y,beforeEdge.quick.y))
  const atEdge = await positions()
  assert.ok(stayedTogether(beforeEdge,atEdge,atEdge.quick.x-beforeEdge.quick.x,atEdge.quick.y-beforeEdge.quick.y))
  await evaluate.quick(`window.toolbox.desktopModules.drag('end')`)
  await delay(450)
  const settled = await positions()
  assert.ok(stayedTogether(atEdge,settled,0,0), 'releasing at the work area edge must not jump or spread the group')
  assert.ok(closeTo(settled.todos.x+settled.todos.width,settled.quick.x))

  await drag('quick',[[25,30],[105,80]],{detach:true,members:['quick']})
  assert.equal((await savedDock()).parentId,'todos', 'detaching collection preserves the remaining pair')
  await drag('quick',[[-105,-80]],{detach:true,members:['quick']})
  const beforeDetach = await positions()
  await moveCursor(450,240)
  await evaluate.todos(`(() => {
    const trigger = document.querySelector('.compact-widget-button');
    trigger.setPointerCapture = () => {};
    trigger.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,altKey:true,screenX:450,screenY:240}));
    trigger.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,screenX:455,screenY:240}));
  })()`)
  await delay(200)
  await moveCursor(560,320)
  await evaluate.todos(`document.querySelector('.compact-widget-button').dispatchEvent(new PointerEvent('pointermove',{bubbles:true,screenX:560,screenY:320}))`)
  await until(async()=>stayedTogether(beforeDetach,await positions(),110,80,['todos']))
  await evaluate.todos(`document.querySelector('.compact-widget-button').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))`)
  await until(async()=>await savedDock()===null)
  assert.ok(stayedTogether(beforeDetach,await positions(),110,80,['todos']), 'the other modules stay in place after releasing Alt drag')
  console.log('Three native windows moved as a group and individually, including Alt-drag on a collapsed icon and re-docking health')
} finally {
  closeAll()
  await fs.writeFile(path.join(directory,'quit'),'quit')
  const timer = setTimeout(()=>child.kill(),15000)
  await exited
  clearTimeout(timer)
  await fs.writeFile(path.join(directory,'runtime.log'),logs)
}
