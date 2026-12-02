import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import { closeAll, connect, until } from './cdp-check-client.mjs'

const directory = await fs.mkdtemp(path.resolve('output/health-layout-'))
const desktop = path.join(directory, 'desktop')
await fs.mkdir(desktop)
const baseTime = new Date().setHours(9, 0, 0, 0)
await fs.writeFile(path.join(directory, 'clock'), String(baseTime))
const port = 9502
const env = { ...process.env, GERSON_E2E_DEBUG:'1', GERSON_E2E_DATA_DIRECTORY:directory, GERSON_E2E_DESKTOP_DIRECTORY:desktop, GERSON_E2E_DEBUG_PORT:String(port), GERSON_E2E_SKIP_DESKTOP:'1' }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(path.resolve('node_modules/electron/dist/electron.exe'), [path.resolve('scripts/compact-assistant-host.cjs')], { env, windowsHide:true, stdio:'ignore' })
const exited = once(child, 'close')
const layouts = []
let ws
async function command(method, params) {
  return new Promise((resolve,reject) => {
    ws.onmessage = ({data}) => {
      const message = JSON.parse(data)
      if (message.id === 1) message.error ? reject(Error(message.error.message)) : resolve(message.result)
    }
    ws.send(JSON.stringify({id:1, method, params}))
  })
}

function measure() {
  function lineBaseline(node) {
    const marker = document.createElement('i')
    marker.style.cssText = 'width:0;height:0;display:inline-block;position:static;padding:0;margin:0;border:0;vertical-align:baseline'
    if (node.nodeType === Node.TEXT_NODE) {
      const wrapper = document.createElement('span')
      node.replaceWith(wrapper)
      wrapper.append(node, marker)
      const top = marker.getBoundingClientRect().top
      wrapper.replaceWith(node)
      return top
    }
    node.append(marker)
    const top = marker.getBoundingClientRect().top
    marker.remove()
    return top
  }
  const groups = ['.spine-icon', '.daily-reservoir', '.water-icon'].map(selector => {
    const button = document.querySelector(selector)
    const svg = button.querySelector('svg')
    const icon = svg.getBoundingClientRect()
    const outline = [...svg.querySelectorAll('.bone-flight path,.bottle-outline > *,.cup-outline > *')]
    const inkBottom = Math.max(...outline.map(piece=>{
      const style = getComputedStyle(piece)
      const scaleY = Math.hypot(piece.getScreenCTM().b,piece.getScreenCTM().d)
      const strokeRadius = style.stroke==='none' ? 0 : parseFloat(style.strokeWidth)*scaleY/2
      return piece.getBoundingClientRect().bottom + strokeRadius
    }))
    const copy = button.querySelector(':scope > span')
    const nodes = [...copy.childNodes].filter(node => node.textContent.trim())
    const textLines = nodes.map(node => {
      const range = document.createRange()
      range.selectNodeContents(node)
      return range.getBoundingClientRect()
    })
    return { iconStart:icon.left, iconEnd:icon.right, inkBottom, left:textLines.map(box=>box.left), baselines:nodes.map(lineBaseline), right:Math.max(...textLines.map(box=>box.right)), bottom:Math.max(icon.bottom,...textLines.map(box=>box.bottom)) }
  })
  const bones = [...document.querySelectorAll('path.vertebra-shape')].map(el=> el.getBoundingClientRect())
  return { width:innerWidth, height:innerHeight, groups, scrollWidth:document.documentElement.scrollWidth, bones:bones.length,
    ordered:bones.every((b,i)=>i===0 || b.y>bones[i-1].y), inBounds:bones.every(b=>b.y>=0 && b.bottom<=innerHeight && b.left>=0 && b.right<=innerWidth) }
}

async function measureBottleGaps(encodedScreenshot, textGroup, viewportWidth) {
  const bytes = Uint8Array.from(atob(encodedScreenshot), char => char.charCodeAt(0))
  const image = await createImageBitmap(new Blob([bytes], {type:'image/png'}))
  const scale = image.width / viewportWidth
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
  context.drawImage(image, 0, 0)
  image.close()
  const left = Math.ceil(Math.min(...textGroup.left) * scale)
  const width = Math.floor(textGroup.right * scale) - left
  const pixels = context.getImageData(left, Math.floor(5 * scale), width, Math.floor(70 * scale))
  const lines = []
  for (let y = 0; y < pixels.height; y++) {
    const row = pixels.data.subarray(y * width * 4, (y + 1) * width * 4)
    if (!row.some((value, i) => i % 4 === 0 && value > 115 && row[i+3] > 128)) continue
    if (lines.at(-1)?.end === y - 1) lines.at(-1).end = y
    else lines.push({start:y, end:y})
  }
  return lines.slice(1).map((line, i) => (line.start - lines[i].end - 1) / scale)
}

try {
  let targets
  await until(async()=>{try { targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json(); return targets.some(p=>p.url.includes('desktopModule=health')) } catch { return false }})
  const main = await connect(targets.find(p=>!p.url.includes('?')))
  const healthPage = targets.find(p=>p.url.includes('desktopModule=health'))
  const health = await connect(healthPage)
  ws = new WebSocket(healthPage.webSocketDebuggerUrl)
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
  await health('Date.now=()=>'+baseTime)
  await main(`(async()=>{const data=await window.toolbox.data.get();await window.toolbox.settings.update({hydrationPlan:{...data.settings.hydrationPlan,goalMl:2000,cupMl:250,enabled:true,start:'00:00',end:'23:59',times:undefined},hydrationReminderEnabled:true,sedentaryReminderEnabled:true})})()`)
  await until(()=>health("!!document.querySelector('.vertebra-shape') && !!document.querySelector('.daily-reservoir')"))
  for (const width of [300,360,420]) {
    await command('Emulation.setDeviceMetricsOverride',{width,height:80,deviceScaleFactor:2,mobile:false})
    await until(()=>health('innerWidth==='+width))
    const layout = await health('('+measure.toString()+')()')
    assert.equal(layout.scrollWidth,width)
    assert.equal(layout.bones,10)
    assert.ok(layout.ordered && layout.inBounds)
    for (const [i,group] of layout.groups.entries()) {
      assert.ok(group.iconStart>=0 && group.iconEnd<=Math.min(...group.left)+1 && group.right<=width && group.bottom<=layout.height,JSON.stringify(layout))
      assert.ok(Math.max(...group.left)-Math.min(...group.left)<1,JSON.stringify(layout))
      if (i) assert.ok(layout.groups[i-1].right<=group.iconStart+1,JSON.stringify(layout))
    }
    assert.deepEqual(layout.groups.map(group => group.baselines.length), [2,3,2])
    for (const line of [-2,-1]) {
      const baselines = layout.groups.map(group => group.baselines.at(line))
      assert.ok(Math.max(...baselines)-Math.min(...baselines)<1, JSON.stringify(layout))
    }
    const inkBottoms = layout.groups.map(group=>group.inkBottom)
    assert.ok(inkBottoms.every(Number.isFinite) && Math.max(...inkBottoms)-Math.min(...inkBottoms)<=1, JSON.stringify(layout))
    assert.ok(layout.groups[1].baselines[0] < layout.groups[0].baselines[0])
    const shot = await command('Page.captureScreenshot',{format:'png'})
    layout.bottleInkGaps = await health(`(${measureBottleGaps.toString()})(${JSON.stringify(shot.data)},${JSON.stringify(layout.groups[1])},${width})`)
    const [upper, lower] = layout.bottleInkGaps
    assert.equal(layout.bottleInkGaps.length, 2, JSON.stringify(layout))
    assert.ok(upper > 0 && lower > 0 && Math.abs(upper - lower) <= 1, JSON.stringify(layout))
    layouts.push(layout)
    await fs.writeFile(path.join(directory,'footer-'+width+'.png'),Buffer.from(shot.data,'base64'))
  }
  await command('Emulation.setDeviceMetricsOverride',{width:300,height:80,deviceScaleFactor:2,mobile:false})
  const before = await main('window.toolbox.wellness.get()')
  const now = before.state.hydration.dueAt+before.state.hydration.intervalMinutes*6000
  await fs.writeFile(path.join(directory,'clock'),String(now))
  await health('Date.now=()=>'+now)
  await until(()=>health("!!document.querySelector('.water-icon .overflow') && Number(document.querySelector('.health-physics').dataset.waterParticles)>0"))
  await health("document.querySelector('.water-icon').click()")
  await until(()=>health("!!document.querySelector('.water-undo:not(:disabled)')"))
  await until(()=>health("parseInt(document.querySelector('.water-icon small').textContent)===0 && !document.querySelector('.water-cup .water-fill,.cup-full-surface,.water-icon .overflow,.health-flood') && Number(document.querySelector('.health-physics').dataset.waterParticles)===0"))
  await health("document.querySelector('.spine-icon').click()")
  await until(()=>health("!!document.querySelector('.activity-undo:not(:disabled)')"))
  assert.ok(await health(`['.activity-undo','.water-undo'].every(s=>{const el=document.querySelector(s),b=el.getBoundingClientRect();return b.x>=0 && b.right<=innerWidth && b.y>=0 && b.bottom<=innerHeight && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})`))
  const undoShot = await command('Page.captureScreenshot',{format:'png'})
  await fs.writeFile(path.join(directory,'footer-undo.png'),Buffer.from(undoShot.data,'base64'))
  for (const kind of ['activity','water']) {
    await health("document.querySelector('."+kind+"-undo').click()")
    await until(()=>health("!document.querySelector('."+kind+"-undo')"))
  }
  const restored = await main('window.toolbox.wellness.get()')
  assert.equal(restored.state.sedentary.startedAt,before.state.sedentary.startedAt)
  assert.equal(restored.hydrationPlan.consumedMl,before.hydrationPlan.consumedMl)
  await fs.writeFile(path.join(directory,'menu-action'),'10 分钟后提醒')
  await health("document.querySelector('.water-icon').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))")
  await until(()=>main('window.toolbox.wellness.get().then(state=>Boolean(state.state.hydration?.snoozedUntil))'))
  async function changeDailyCup(cupMl) {
    await main(`(async()=>{const data=await window.toolbox.data.get();await window.toolbox.settings.update({hydrationPlan:{...data.settings.hydrationPlan,goalMl:500,cupMl:${cupMl}}})})()`)
  }
  async function passHydrationDeadline() {
    const clock=(await main('window.toolbox.wellness.get()')).state.hydration
    const at=Math.ceil(clock.dueAt+clock.intervalMinutes*6000)
    await fs.writeFile(path.join(directory,'clock'),String(at))
    await health('Date.now=()=>'+at)
  }
  await changeDailyCup(450)
  await passHydrationDeadline()
  await until(()=>health("parseInt(document.querySelector('.water-icon small').textContent)===450"))
  await health("document.querySelector('.water-icon').click()")
  await until(()=>main('window.toolbox.wellness.get().then(state=>state.hydrationPlan.consumedMl===450)'))
  await changeDailyCup(250)
  await passHydrationDeadline()
  await until(()=>health("parseInt(document.querySelector('.water-icon small').textContent)===50"))
  await new Promise(resolve=>setTimeout(resolve,1150))
  const finalCup=await health(`(()=>{
    const cup=document.querySelector('.water-cup')
    const wave=cup.querySelector('.water-wave')?.getBoundingClientRect()
    const rim=cup.querySelector('.cup-rim').getBoundingClientRect()
    const glass=cup.querySelector('.cup-outline').getBoundingClientRect()
    return {level:wave?(glass.bottom-wave.y)/(glass.bottom-(rim.y+rim.height/2)):null,
      spills:!!document.querySelector('.cup-full-surface,.water-icon .overflow,.health-flood'),
      particles:Number(document.querySelector('.health-physics').dataset.waterParticles)}
  })()`)
  assert.ok(finalCup.level!==null && Math.abs(finalCup.level-.2)<.09,JSON.stringify(finalCup))
  assert.equal(finalCup.spills,false)
  assert.equal(finalCup.particles,0)
  const lastCupShot=await command('Page.captureScreenshot',{format:'png'})
  await fs.writeFile(path.join(directory,'last-50-of-250.png'),Buffer.from(lastCupShot.data,'base64'))
  await health("document.querySelector('.water-icon').click()")
  await until(()=>main("window.toolbox.wellness.get().then(state=>state.hydrationPlan.consumedMl===500 && state.hydrationPlan.status==='complete')"))
  await until(()=>health("parseInt(document.querySelector('.water-icon small').textContent)===0"))
  await main(`(async()=>{const data=await window.toolbox.data.get();await window.toolbox.settings.update({hydrationIntervalMinutes:15,hydrationPlan:{...data.settings.hydrationPlan,enabled:false,goalMl:2000}})})()`)
  const fixedState=await main('window.toolbox.wellness.get()')
  const fixedClock=fixedState.state.hydration
  const dayEnd=new Date(fixedClock.startedAt).setHours(23,59,0,0)
  const rounds=Math.ceil((dayEnd-fixedClock.startedAt)/(fixedClock.intervalMinutes*60000))
  const allocatedMl=Math.round((fixedState.hydrationPlan.goalMl-fixedState.hydrationPlan.consumedMl)/rounds)
  assert.ok(allocatedMl>0 && allocatedMl<250)
  await passHydrationDeadline()
  await until(()=>health(`parseInt(document.querySelector('.water-icon small').textContent)===${allocatedMl} && !document.querySelector('.cup-full-surface,.water-icon .overflow,.health-flood') && Number(document.querySelector('.health-physics').dataset.waterParticles)===0`))
  console.log(JSON.stringify({ok:true,layouts,directory}))
} finally {
  ws?.close(); closeAll()
  await fs.writeFile(path.join(directory,'quit'),'quit')
  const timer=setTimeout(()=>child.kill(),10000)
  await exited
  clearTimeout(timer)
}
