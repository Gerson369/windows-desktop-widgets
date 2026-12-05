import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import {connect,until,closeAll} from './cdp-check-client.mjs'
const layoutOnly = process.argv.includes('--layout')
if(layoutOnly) await fs.mkdir('output',{recursive:true})
const evidence = layoutOnly ? await fs.mkdtemp(path.resolve('output/assistant-layout-')) : path.resolve('docs/evidence/overview-2.4.0')
const directory = layoutOnly ? path.join(evidence,'test-data') : path.resolve('.overview-2.4.0-verified-e2e-data')
const port = layoutOnly ? 9571 : 9505
await fs.mkdir(directory,{recursive:true});await fs.mkdir(evidence,{recursive:true})
for(const name of ['quit','snapshot'])await fs.rm(path.join(directory,name),{force:true})
const env={...process.env,GERSON_E2E_DEBUG:'1',GERSON_E2E_DEBUG_PORT:String(port),GERSON_E2E_DATA_DIRECTORY:directory,GERSON_E2E_SKIP_DESKTOP:'1'};delete env.ELECTRON_RUN_AS_NODE
const child=spawn(path.resolve('node_modules/electron/dist/electron.exe'),[path.resolve('scripts/compact-assistant-host.cjs')],{env,windowsHide:true,stdio:['ignore','pipe','pipe']}),exited=once(child,'close')
let logs='';child.stdout.on('data',bytes=>{logs+=bytes});child.stderr.on('data',bytes=>{logs+=bytes})
const report={checks:[],ok:false},pages=async()=>(await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const check=name=>{report.checks.push(name);console.log(name)}
const protocolSessions=new Map()
async function protocol(page,method,params){
 let session=protocolSessions.get(page.id)
 if(!session){
  const ws=new WebSocket(page.webSocketDebuggerUrl),pending=new Map()
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
  session={ws,pending,nextId:0};protocolSessions.set(page.id,session)
  ws.onmessage=({data})=>{const message=JSON.parse(String(data)),request=pending.get(message.id);if(!request)return;clearTimeout(request.timer);pending.delete(message.id);message.error?request.reject(Error(message.error.message)):request.resolve(message.result)}
 }
 return new Promise((resolve,reject)=>{const id=++session.nextId,timer=setTimeout(()=>{session.pending.delete(id);reject(Error('Protocol timeout'))},10000);session.pending.set(id,{resolve,reject,timer});session.ws.send(JSON.stringify({id,method,params}))})
}
async function screenshot(page,name,clip){const result=await protocol(page,'Page.captureScreenshot',{format:'png',clip});await fs.writeFile(path.join(evidence,name),Buffer.from(result.data,'base64'))}

async function verifyLayout(targets, main, page, assistant, previewCity) {
 const collection = targets.find(target => target.url.includes('desktopModule=quick'))
 const collectionWindow = await connect(collection)
 const resize = async (evaluate, id, width) => {
  await fs.writeFile(path.join(directory,'resize'),JSON.stringify({id,width,height:720}))
  await until(() => evaluate(`innerWidth===${width}`))
 }
 const findHeader = `(()=>{
  const header=document.querySelector('.module-header'), button=header.lastElementChild, box=button.getBoundingClientRect()
  const pixels=value=>Math.round(value*100)/100
  const trigger=header.querySelector('.widget-trigger').getBoundingClientRect()
  return {rightGap:pixels(header.getBoundingClientRect().right-box.right),top:pixels(box.top),width:pixels(box.width),height:pixels(box.height),triggerCenter:pixels(trigger.top+trigger.height/2),center:pixels(box.top+box.height/2),hasArrow:Boolean(header.querySelector('.collapse-button'))}
 })()`
 const selectAppearance = async () => {
  await assistant(`document.querySelector('[aria-label="设置"]').click()`)
  await until(() => assistant(`Boolean(document.querySelector('.settings-tabs button'))`))
  await assistant(`[...document.querySelectorAll('.settings-tabs button')].find(button=>button.textContent==='外观').click()`)
  await until(() => assistant(`document.querySelector('.settings-panel').classList.contains('is-appearance') && Boolean(document.querySelector('#widget-transparency'))`))
 }
 const collapseAndExpand = async evaluate => {
  const controls = {
   expanded: "document.querySelector('.module-header .widget-trigger[aria-expanded=true]')",
   compact: "document.querySelector('.module-header .compact-widget-button')"
  }
  await evaluate(`${controls.expanded}.click()`)
  await until(() => evaluate(`${controls.compact}?.getAttribute('aria-expanded') === 'false'`))
  await evaluate(`${controls.compact}.click()`)
  await until(() => evaluate(`${controls.expanded}?.getAttribute('aria-expanded') === 'true'`))
 }
 const panelPaint = (evaluate, selector) => evaluate(`(()=>{
  const style=getComputedStyle(document.querySelector(${JSON.stringify(selector)}))
  const context=new OffscreenCanvas(1,1).getContext('2d',{willReadFrequently:true})
  const alpha=color=>{context.clearRect(0,0,1,1);context.fillStyle=color;context.fillRect(0,0,1,1);return context.getImageData(0,0,1,1).data[3]}
  const borders=['Top','Right','Bottom','Left'].map(side=>parseFloat(style['border'+side+'Width'])===0?0:alpha(style['border'+side+'Color']))
  return [alpha(style.backgroundColor),Math.max(...borders)]
 })()`)
 report.layouts=[]
 for(const width of [300,420]) {
  await resize(assistant,'todos',width)
  await resize(collectionWindow,'quick',width)
  const assistantHeader=await assistant(findHeader), collectionHeader=await collectionWindow(findHeader)
  assert.equal(assistantHeader.top, collectionHeader.top)
  for (const header of [assistantHeader, collectionHeader]) {
    assert.deepEqual([header.width,header.height,header.hasArrow],[28,28,false])
    assert.equal(header.center,header.triggerCenter)
    assert.ok(Math.abs(header.center-24)<1)
  }
  assert.equal(assistantHeader.rightGap,38)
  assert.equal(collectionHeader.rightGap,12)
  await until(() => assistant(`document.querySelectorAll('.almanac-summary-item').length===2 && Boolean(document.querySelector('.weather-details'))`))
  const overview = await assistant(`(()=>{
   const panel=document.querySelector('.assistant-overview'), weather=panel.querySelector('.overview-weather'), clock=panel.querySelector('.overview-clock'), almanac=panel.querySelector('.almanac-summary')
   const bounds=element=>element.getBoundingClientRect(), stats=[...weather.querySelectorAll('.weather-details > span')].map(bounds)
   const date=clock.querySelector('.overview-date'), day=bounds(date), headings=[bounds(clock.querySelector('strong')),bounds(weather.querySelector('.weather-main'))]
   const center=row=>row.y+row.height/2
   const dateText=date.textContent
   const dateFits=()=>date.scrollWidth<=date.clientWidth+1 && bounds(date).height<=parseFloat(getComputedStyle(date).lineHeight)+1 && bounds(date).right<=bounds(clock).right
   const actualDateFits=dateFits()
   date.textContent='2026年12月31日周四'
   const longestDateFits=dateFits()
   date.textContent=dateText
   return {width:innerWidth, weatherLines:stats.map(row=>row.y), weatherLastRow:center(stats.at(-1)), clockLastRow:center(bounds(almanac)),
    dayLead:day.y, headingY:headings.map(row=>row.y), overflow:[panel,weather,clock,almanac].some(element=>element.scrollWidth>element.clientWidth+1),
    dateText, actualDateFits, longestDateFits,
    almanac:[...almanac.querySelectorAll('.almanac-summary-item')].map(element=>element.textContent)}
  })()`)
  assert.equal(overview.overflow,false)
  assert.match(overview.dateText,/^\d{4}年\d{1,2}月\d{1,2}日/)
  assert.equal(overview.actualDateFits,true,JSON.stringify(overview))
  assert.equal(overview.longestDateFits,true,JSON.stringify(overview))
  assert.equal(new Set(overview.weatherLines).size,2)
  assert.ok(Math.abs(overview.weatherLastRow-overview.clockLastRow)<1, JSON.stringify(overview))
  assert.match(overview.almanac[0],/^宜/)
  assert.match(overview.almanac[1],/^忌/)
  await screenshot(page,`overview-${width}.png`)
  await assistant(`document.querySelector('#overview-clock').click()`)
  await until(() => assistant(`Boolean(document.querySelector('.almanac-detail'))`))
  if(width===300) await screenshot(page,'clock-almanac-300.png')
  await assistant(`document.querySelector('[data-tool="todos"]').click()`)
  await selectAppearance()
  assert.deepEqual(await assistant(findHeader),assistantHeader)
  await collapseAndExpand(assistant)
  await collapseAndExpand(collectionWindow)
  await selectAppearance()
  const updateSlider=async value=>assistant(`(()=>{const slider=document.querySelector('#widget-transparency');slider.value=${value};slider.dispatchEvent(new Event('input',{bubbles:true}));return [slider.min,slider.max,slider.value]})()`)
  const saveSlider=async opacity=>{
   await assistant(`document.querySelector('#widget-transparency').dispatchEvent(new Event('change',{bubbles:true}))`)
   await until(() => main(`window.toolbox.data.get().then(data=>data.settings.desktopModuleOpacity===${opacity})`))
   await until(() => assistant(`document.documentElement.style.getPropertyValue('--widget-preview-alpha')===''`))
  }
  assert.deepEqual(await updateSlider(0),['0','100','0'])
  await saveSlider(100)
  const opaquePaint = await panelPaint(assistant,'.assistant-panel')
  assert.equal(opaquePaint[0],255)
  await screenshot(page,`settings-opaque-${width}.png`)
  assert.deepEqual(await updateSlider(100),['0','100','100'])
  await until(async () => (await panelPaint(collectionWindow,'.desktop-collection')).every(alpha=>alpha===0))
  assert.equal(await main('window.toolbox.data.get().then(data=>data.settings.desktopModuleOpacity)'),100)
  for(const selector of ['.assistant-panel','.settings-panel','.settings-tabs','.appearance-controls','.transparency-setting']) {
   const [background,border] = await panelPaint(assistant,selector)
   assert.equal(border,0,`${selector} border alpha`)
   if(selector==='.assistant-panel' || selector==='.settings-panel') assert.equal(background,0,`${selector} background alpha`)
  }
  await saveSlider(0)
  await screenshot(page,`settings-transparent-${width}.png`)
  report.layouts.push({overview,assistantHeader,collectionHeader,opaquePaint,transparentPaint:await panelPaint(assistant,'.assistant-panel')})
  await updateSlider(30)
  await saveSlider(70)
  await assistant(`document.querySelector('[aria-label="返回助手"]').click()`)
  await until(() => assistant(`Boolean(document.querySelector('#overview-clock').offsetWidth)`))
 }
 await resize(assistant,'todos',300)
 await main(`window.toolbox.suite.save({cities:[${JSON.stringify(previewCity)}]})`)
 await until(() => assistant(`document.querySelector('.weather-main b').textContent==='上海' && document.querySelector('.weather-details')?.textContent.includes('62%')`))
 await screenshot(page,'overview-preview-300.png',{x:0,y:0,width:300,height:245,scale:1})
 check('300px and 420px: matching collapse positions; balanced clock, almanac and weather; transparent slider live preview, persistence and paint')
 report.ok=true
}
try{
 let targets;await until(async()=>{try{targets=await pages();return targets.some(page=>page.url.includes('desktopModule=todos')) && (!layoutOnly || targets.some(page=>page.url.includes('desktopModule=quick')))}catch{return false}})
 const main=await connect(targets.find(page=>!page.url.includes('?'))),page=targets.find(page=>page.url.includes('desktopModule=todos')),assistant=await connect(page)
 const city1={id:'fixture-gz',name:layoutOnly?'广州长名称天气测试城区 · 广东 · 中国':'广州 · 广东 · 中国',latitude:23.13,longitude:113.26},city2={id:'fixture-sh',name:'上海 · 中国',latitude:31.23,longitude:121.47}
 const reading=city=>({city,updatedAt:new Date().toISOString(),temperature:26,apparent:28,humidity:62,wind:layoutOnly?123.4:9,code:2,days:[],stale:layoutOnly})
 await fs.writeFile(path.join(directory,'service-fixtures.json'),JSON.stringify({weather:{[city1.id]:reading(city1),[city2.id]:reading(city2)},metrics:{at:Date.now(),cpu:12.3,memoryUsed:8*1073741824,memoryTotal:16*1073741824,gpu:23.4,down:102400,up:20480,batteries:[],warnings:[]}}))
 await main(`window.toolbox.suite.save({cities:${JSON.stringify([city1,city2])},timeZones:['Asia/Shanghai','Europe/London'],countdowns:Array.from({length:12},(_,i)=>({id:'count-'+i,title:'日期 '+i,date:'2026-12-20'}))})`)
 await until(()=>assistant(`document.querySelector('.weather-details')?.textContent.includes('62%') && document.querySelector('.overview-devices')?.textContent.includes('12.3%')`))
 if(layoutOnly) await verifyLayout(targets,main,page,assistant,city2)
 else {
 assert.deepEqual(await assistant(`[...document.querySelectorAll('[data-tool]')].map(button=>button.dataset.tool)`),['todos','calendar','notes','countdown','focus'])
 assert.match(await assistant(`document.querySelector('.overview-clock strong').textContent`),/^\d{2}:\d{2}:\d{2}$/)
 assert.ok(await assistant(`document.querySelector('.weather-details').textContent.includes('体感') && document.querySelector('.weather-details').textContent.includes('风速')`))
 check('five tool menus remain; header shows seconds, feels-like temperature, humidity, wind and compact device readings')
 const click=async selector=>{const point=await assistant(`(()=>{const box=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2}})()`);await protocol(page,'Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...point});await protocol(page,'Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...point})}
 await click('#overview-weather')
 await until(()=>assistant(`Boolean(document.querySelector('[aria-label="首页天气 上海 · 中国"]'))`))
 await assistant(`document.querySelector('[aria-label="首页天气 上海 · 中国"]').click()`)
 await until(()=>assistant(`document.querySelector('.weather-main b').textContent==='上海'`))
 await click('#overview-clock');await until(()=>assistant(`Boolean(document.querySelector('[aria-label="顶部时区 Europe/London"]'))`))
 await assistant(`document.querySelector('[aria-label="顶部时区 Europe/London"]').click()`)
 await until(()=>main(`window.toolbox.data.get().then(data=>data.suite.timeZones[0]==='Europe/London')`))
 await click('#overview-devices');await until(()=>assistant(`document.querySelector('.assistant-content').textContent.includes('CPU')`))
 await click('[data-tool="calendar"]');assert.equal(await assistant(`document.querySelectorAll('.assistant-section-title').length`),0)
 await click('[data-tool="countdown"]')
 await until(()=>assistant(`document.querySelectorAll('.countdown-item').length===12`))
 assert.ok(await assistant(`getComputedStyle(document.querySelector('.countdown-list')).gridTemplateColumns.split(' ').length>=2 && Math.max(...[...document.querySelectorAll('.countdown-item')].map(item=>item.getBoundingClientRect().height))<=110`))
 assert.equal(await assistant(`document.querySelector('[data-tool="countdown"]').getAttribute('aria-label')`),'倒数日')
 await screenshot(page,'countdown.png')
 check('header modules open their existing settings/details directly; city and timezone selections update the header; countdown cards use compact multiple columns and calendar has no repeated heading')
 const now=Date.now(),key=offset=>{const date=new Date(now);date.setDate(date.getDate()+offset);return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`},today=key(0),future=key(1)
 const base={categoryId:'personal',createdAt:new Date(now).toISOString(),completed:false,order:0}
 const todos=[{...base,id:'today',title:'安排今天',dueAt:new Date(today+'T23:59:00').toISOString()},{...base,id:'future',title:'安排明天',dueAt:new Date(future+'T23:59:00').toISOString()},{...base,id:'unscheduled',title:'未安排'},{...base,id:'done',title:'已完成',completed:true}]
 await main(`(async()=>{for(const todo of ${JSON.stringify(todos)})await window.toolbox.entity.upsert('todos',todo)})()`)
 await click('[data-tool="todos"]')
 await until(()=>assistant(`document.querySelectorAll('.todo-filter [role="tab"]').length===4`))
 for(const [tab,count] of [['pending',3],['today',1],['planned',1],['completed',1]]){
  await click(`[data-todo-filter="${tab}"]`)
  await until(()=>assistant(`document.querySelectorAll('.desktop-todo').length===${count}`))
  assert.equal(await assistant(`document.querySelector('[data-todo-filter="${tab}"] small').textContent`),String(count))
 }
 assert.equal(await assistant(`document.querySelectorAll('.todo-scope').length`),0)
 await click('[data-todo-filter="pending"]')
 const title='仅记录添加日期-'+Date.now()
 await assistant(`(()=>{const input=document.querySelector('[aria-label="新增待办"]');input.value=${JSON.stringify(title)};input.dispatchEvent(new Event('input',{bubbles:true}));input.form.requestSubmit()})()`)
 await until(()=>main(`window.toolbox.data.get().then(data=>data.todos.some(todo=>todo.title===${JSON.stringify(title)}))`))
 const added=await main(`window.toolbox.data.get().then(data=>data.todos.find(todo=>todo.title===${JSON.stringify(title)}))`)
 assert.equal(added.dueAt,undefined);assert.ok(Date.parse(added.createdAt)>=now)
 assert.ok(await assistant(`document.querySelector('[data-todo-id="${added.id}"] .todo-created').textContent.includes('添加于')`))
 check('four todo tabs show separate counts; creating without a schedule stores and displays creation time without assigning a due date')
 await assistant(`(()=>{const input=document.querySelector('[data-todo-id="${added.id}"] .date-text');input.focus()})()`)
 await assistant(`(()=>{const input=document.querySelector('[data-todo-id="${added.id}"] .date-text');input.value=${JSON.stringify(future.replaceAll('-','/'))};input.dispatchEvent(new Event('input',{bubbles:true}));input.blur()})()`)
 await until(()=>main(`window.toolbox.data.get().then(data=>data.todos.find(todo=>todo.id===${JSON.stringify(added.id)}).dueAt?.startsWith(${JSON.stringify(new Date(future+'T23:59:00').toISOString().slice(0,10))}))`))
 await click(`[data-todo-id="${added.id}"] .date-calendar`)
 await until(()=>assistant(`document.querySelectorAll('.due-date-popover:popover-open .month-grid button').length===42`))
 await screenshot(page,'todo-month-picker.png')
 await assistant(`document.querySelector('.due-date-popover:popover-open [aria-label="${today}"]').click()`)
 await until(()=>main(`window.toolbox.data.get().then(data=>data.todos.find(todo=>todo.id===${JSON.stringify(added.id)}).dueAt===${JSON.stringify(new Date(today+'T23:59:00').toISOString())})`))
 assert.equal((await main(`window.toolbox.data.get().then(data=>data.todos.find(todo=>todo.id===${JSON.stringify(added.id)}))`)).createdAt,added.createdAt)
 check('date text accepts typed dates; the icon opens a full 42-cell month; rescheduling never changes creation time')
 report.layouts=[]
 for(const width of [300,420,540]){
  await fs.writeFile(path.join(directory,'resize'),JSON.stringify({width,height:720}));await until(()=>assistant(`innerWidth===${width}`))
  await click('[data-tool="todos"]')
  const layout=await assistant(`(()=>{const overview=document.querySelector('.assistant-overview'),content=document.querySelector('.todo-content');return {width:innerWidth,overviewOverflow:overview.scrollWidth>overview.clientWidth+1,todoOverflow:content.scrollWidth>content.clientWidth+1,counts:[...document.querySelectorAll('.todo-filter small')].length}})()`)
  await assistant(`document.querySelector('.desktop-todo-list').scrollTop=0`)
  assert.equal(layout.overviewOverflow,false);assert.equal(layout.todoOverflow,false);assert.equal(layout.counts,4);report.layouts.push(layout);await screenshot(page,`overview-${width}.png`)
 }
 await click('[aria-label="设置"]')
 await main(`(async()=>{const data=await window.toolbox.data.get();await window.toolbox.settings.update({hydrationPlan:{...data.settings.hydrationPlan,enabled:true,goalMl:2000,cupMl:250,start:'00:00',end:'01:00',times:undefined},hydrationReminderEnabled:true})})()`)
 await until(()=>assistant(`Boolean(document.querySelector('.time-range input'))`))
 const range=await assistant(`(()=>{const inputs=[...document.querySelectorAll('.time-range input')].map(input=>input.getBoundingClientRect());return {sameRow:Math.abs(inputs[0].y-inputs[1].y)<1,arrow:document.querySelector('.time-arrow')?.textContent}})()`)
 assert.equal(range.sameRow,true);assert.equal(range.arrow,'→')
 await screenshot(page,'time-range.png')
 await click('[aria-label="返回助手"]')
 await until(()=>assistant(`document.querySelector('.water-icon').disabled && document.querySelector('.water-icon small').textContent==='已结束'`))
 const before=await main(`window.toolbox.wellness.get()`)
 assert.ok(before.hydrationPlan.nextCupMl>0)
 assert.equal(await main(`window.toolbox.wellness.respond('hydration','done').then(()=>false,()=>true)`),true)
 const after=await main(`window.toolbox.wellness.get()`)
 assert.equal(after.hydrationPlan.consumedMl,before.hydrationPlan.consumedMl)
 await screenshot(page,'hydration-ended.png')
 check('start and end share one row with an arrow; ended hydration is disabled and rejected by IPC while remaining water stays recorded')
 report.ok=true
 }
}catch(error){report.error=String(error);console.error(error);process.exitCode=1}
finally{closeAll();for(const session of protocolSessions.values())session.ws.close();await fs.writeFile(path.join(directory,'quit'),'quit');const timer=setTimeout(()=>child.kill(),15000);await exited;clearTimeout(timer);await fs.writeFile(path.join(evidence,'runtime-report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(evidence,'electron.log'),logs);console.log(JSON.stringify(report))}
