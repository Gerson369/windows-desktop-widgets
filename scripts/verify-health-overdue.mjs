import {spawn} from 'node:child_process'
import {once} from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import {connect,until,closeAll} from './cdp-check-client.mjs'
const directory=await fs.mkdtemp(path.resolve('output/health-gravity-')),evidence=directory,port=9503
const desktop=path.join(directory,'desktop');await fs.mkdir(desktop)
for(const name of ['quit','snapshot','clock'])await fs.rm(path.join(directory,name),{force:true})
await fs.writeFile(path.join(directory,'clock'),String(new Date().setHours(8,0,0,0)))
const env={...process.env,GERSON_E2E_DEBUG:'1',GERSON_E2E_DEBUG_PORT:String(port),GERSON_E2E_DATA_DIRECTORY:directory,GERSON_E2E_SKIP_DESKTOP:'1',GERSON_E2E_DESKTOP_DIRECTORY:desktop};delete env.ELECTRON_RUN_AS_NODE
const child=spawn(path.resolve('node_modules/electron/dist/electron.exe'),[path.resolve('scripts/compact-assistant-host.cjs'),'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']}),exited=once(child,'close')
let logs='';child.stdout.on('data',bytes=>{logs+=bytes});child.stderr.on('data',bytes=>{logs+=bytes})
const report={checks:[],ok:false},pages=async()=>(await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const check=name=>{report.checks.push(name);console.log(name)}
const protocolSessions=new Map()
async function protocol(healthPage,method,params){
 let session=protocolSessions.get(healthPage.id)
 if(!session){
  const ws=new WebSocket(healthPage.webSocketDebuggerUrl),pending=new Map()
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject})
  session={ws,pending,nextId:0};protocolSessions.set(healthPage.id,session)
  ws.onmessage=({data})=>{const message=JSON.parse(String(data)),request=pending.get(message.id);if(!request)return;clearTimeout(request.timer);pending.delete(message.id);message.error?request.reject(Error(message.error.message)):request.resolve(message.result)}
 }
 return new Promise((resolve,reject)=>{const id=++session.nextId,timer=setTimeout(()=>{session.pending.delete(id);reject(Error('Protocol timeout'))},10000);session.pending.set(id,{resolve,reject,timer});session.ws.send(JSON.stringify({id,method,params}))})
}
async function screenshot(healthPage,name){const result=await protocol(healthPage,'Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(evidence,name),Buffer.from(result.data,'base64'))}
try{
 let targets;await until(async()=>{try{targets=await pages();return targets.some(page=>page.url.includes('desktopModule=health'))}catch{return false}})
 const main=await connect(targets.find(page=>!page.url.includes('?'))),healthPage=targets.find(page=>page.url.includes('desktopModule=health')),health=await connect(healthPage)
 async function advanceClock(now){
  await fs.writeFile(path.join(directory,'clock'),String(now))
  await health(`Date.now=()=>${now}`)
 }
 await main(`(async()=>{const data=await window.toolbox.data.get();await window.toolbox.settings.update({hydrationPlan:{...data.settings.hydrationPlan,enabled:true,goalMl:2000,cupMl:250,times:undefined,start:'00:00',end:'23:59'},hydrationReminderEnabled:true,sedentaryReminderEnabled:true})})()`)
 await until(()=>health(`Boolean(document.querySelector('.water-icon'))`))
 await protocol(healthPage,'Page.bringToFront',{})
 await protocol(healthPage,'Emulation.setDeviceMetricsOverride',{width:300,height:80,deviceScaleFactor:2,mobile:false})
 await protocol(healthPage,'Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
 // Explicit visual fixtures provide overdue states without waiting hours or changing user data.
 await advanceClock(Date.now())
 const layout=await main(`window.toolbox.wellness.get()`);report.visuals=[]
 const cycleStart=layout.state.sedentary.startedAt
 const interval=30*60000
 await health(`(()=>{
  const seen=new Map(),returnPositions=new Set()
  window.toolbox.wellness.onChanged(state=>{window.fixtureWaterStart=state.state.hydration?.startedAt})
  const sample=()=>{
   for(const animation of document.getAnimations()){
    if(animation.id!=='spine-stretch' && animation.id!=='spine-wake')continue
    seen.set(animation,animation.id)
   }
   const returning=document.querySelector('.bone-flight[data-motion="return"] .vertebra-shape')
   if(returning)returnPositions.add(Math.round(returning.getBoundingClientRect().y*10))
   requestAnimationFrame(sample)
  }
  window.motionSample=()=>({stretches:[...seen.values()].filter(id=>id==='spine-stretch').length,wakes:[...seen.values()].filter(id=>id==='spine-wake').length,returnPositions:returnPositions.size})
  requestAnimationFrame(sample)
 })()`)
 async function setVisual(percent,start=cycleStart,waterPercent=(percent===76?0:percent)){
  const at=start+(percent+.05)/100*interval
  await health('Date.now=()=>'+at);const state=structuredClone(layout);state.undo=undefined;state.paused=false;state.now=at
  state.hydrationPlan.status='active';state.hydrationPlan.consumedMl=250;state.hydrationPlan.restingClock=undefined
  for(const kind of ['hydration','sedentary']){
   const startedAt=kind==='hydration'?at-interval*waterPercent/100:start
   state.state[kind]={intervalMinutes:30,startedAt,dueAt:startedAt+interval}
  }
  await fs.writeFile(path.join(directory,'snapshot.next'),JSON.stringify(state));await fs.rename(path.join(directory,'snapshot.next'),path.join(directory,'snapshot'))
  await until(()=>health('window.fixtureWaterStart==='+state.state.hydration.startedAt))
  await until(()=>health(`document.querySelector('.spine-icon small').textContent.trim()===${JSON.stringify(percent+'%')}`))
 }
 const restingGeometry=()=>health(`[...document.querySelectorAll('.spine-visual path.vertebra-shape')].map(piece=>{const b=piece.getBoundingClientRect();return [piece.getAttribute('d'),b.x,b.y,b.width,b.height]})`)
 await setVisual(76)
 assert.ok(await health(`parseInt(document.querySelector('.water-icon small').textContent)===0 && !document.querySelector('.water-cup .water-fill')`))
 const normal=await restingGeometry()
 assert.equal(normal.length,10)
 await screenshot(healthPage,'overdue-76.png')
 async function cupState(){
  return health(`(()=>{
   const cup=document.querySelector('.water-cup')
   const rim=cup.querySelector('.cup-rim').getBoundingClientRect()
   const surface=cup.querySelector('.cup-full-surface')
   const top=surface?.getBoundingClientRect()
   const wave=cup.querySelector('.water-wave')?.getBoundingClientRect()
   return {ml:parseInt(document.querySelector('.water-icon small').textContent),filled:!!cup.querySelector('.water-fill'),surface:surface?getComputedStyle(surface).fill:null,
    rimDifference:top?Math.max(...['x','y','width','height'].map(axis=>Math.abs(top[axis]-rim[axis]))):null,
    waveHeight:wave?wave.top-rim.y:null,overflow:!!cup.querySelector('.overflow'),drops:Number(document.querySelector('.health-physics').dataset.waterParticles),
    flood:Number(document.querySelector('.health-flood')?.dataset.waterLevel||0)}
  })()`)
 }
 report.cupLevels=[]
 for(const [waterPercent,amount] of [[0,0],[50,125],[99,247],[100,250],[101,250]]){
  await setVisual(76,cycleStart,waterPercent)
  await until(async()=>(await cupState()).ml===amount)
  if(waterPercent===101)await until(async()=>(await cupState()).drops>0)
  // Let the water-level transition settle and allow time for an unintended drip to appear.
  await new Promise(resolve=>setTimeout(resolve,1150))
  const level=await cupState()
  assert.equal(level.overflow,waterPercent>100,JSON.stringify(level))
  if(waterPercent<=100){assert.equal(level.drops,0);assert.equal(level.flood,0)}
  if(waterPercent<100){
   assert.equal(level.surface,null)
   assert.equal(level.filled,waterPercent>0)
  }else{
   assert.ok(level.surface && level.surface!=='none')
   assert.ok(level.rimDifference<.1,'full liquid must cover the opening: '+JSON.stringify(level))
  }
  if(waterPercent===101)assert.ok(level.drops>0 && level.flood>0,JSON.stringify(level))
  report.cupLevels.push({waterPercent,...level})
  await screenshot(healthPage,'cup-'+waterPercent+'.png')
 }
 const half=report.cupLevels.find(level=>level.waterPercent===50),almostFull=report.cupLevels.find(level=>level.waterPercent===99)
 assert.ok(half.waveHeight>almostFull.waveHeight+8)
 check('empty, half-full and nearly full cups stay contained; exactly full water covers the entire rim before any drip, and only the overdue full cup overflows')
 await setVisual(94)
 assert.deepEqual(await restingGeometry(),normal)
 assert.equal((await health('motionSample()')).stretches,0)
 await setVisual(95)
 await until(()=>health("motionSample().stretches>0"))
 await until(()=>health("document.getAnimations().every(item=>item.id!=='spine-stretch')"))
 const stretches=(await health('motionSample()')).stretches
 for(const percent of [96,97,98,99])await setVisual(percent)
 assert.equal((await health('motionSample()')).stretches,stretches)
 assert.deepEqual(await restingGeometry(),normal)
 check('resting bones keep the same silhouette and stretch just once on entering the 95–99% window')
 for(const percent of [100,101,105,109,110,119,120,130,140,150,160,170,180,190,200,300,400]){
  await setVisual(percent)
  if(percent>100)await until(()=>health(`Number(document.querySelector('.health-physics').dataset.waterParticles)>0`))
  const expectedBones=Math.min(10,Math.max(0,Math.floor((percent-100)/10)))
  await until(()=>health(`Number(document.querySelector('.health-physics').dataset.fallenBones)===${expectedBones}`))
  const visual=await health(`(()=>{const flood=document.querySelector('.health-flood');return {color:getComputedStyle(document.querySelector('.water-icon')).color,drops:Number(document.querySelector('.health-physics').dataset.waterParticles),fallen:Number(document.querySelector('.health-physics').dataset.fallenBones),segments:document.querySelectorAll('.spine-visual .vertebra-shape.separated').length,attached:document.querySelectorAll('.vertebra-shape:not(.falling)').length,level:flood?Number(flood.style.getPropertyValue('--water-level')):0,pointer:flood?getComputedStyle(flood).pointerEvents:'none'}})()`)
  assert.equal(visual.fallen,expectedBones);assert.equal(visual.segments,expectedBones)
  if([101,105,109,119].includes(percent)){
   const wobble=await health(`(()=>{const bones=[...document.querySelectorAll('.vertebra')],loose=document.querySelectorAll('.vertebra.loose');return {count:loose.length,index:bones.indexOf(loose[0]),name:getComputedStyle(loose[0]).animationName,distance:parseFloat(loose[0].style.getPropertyValue('--shake-distance')),duration:parseFloat(loose[0].style.getPropertyValue('--shake-duration'))}})()`)
   assert.equal(wobble.count,1);assert.equal(wobble.index,expectedBones);assert.equal(wobble.name.startsWith('bone-loosen'),true)
   visual.wobble=wobble
  }
  if(percent>100){
   const surface=await health(`(()=>{const flood=document.querySelector('.health-flood');return {border:getComputedStyle(flood).borderTopWidth,background:getComputedStyle(flood).backgroundColor,path:flood.querySelector('path').getAttribute('d')}})()`)
   assert.equal(surface.border,'0px');assert.equal(surface.background,'rgba(0, 0, 0, 0)');assert.ok(surface.path.endsWith('V12H0Z'))
  }

  assert.equal(visual.pointer,'none');if(percent>=300){assert.equal(visual.segments,10);assert.equal(visual.attached,0)}
  if(report.visuals.length){const prior=report.visuals.at(-1);assert.ok(visual.level>=prior.level && visual.segments>=prior.segments)}
  report.visuals.push({percent,...visual});await screenshot(healthPage,`overdue-${percent}.png`)
 }
 assert.equal(report.visuals.at(-1).level,1)
 await protocol(healthPage,'Emulation.setDeviceMetricsOverride',{width:216,height:48,deviceScaleFactor:2,mobile:false})
 await until(()=>health(`innerHeight===48 && getComputedStyle(document.querySelector('.health-flood')).display==='none' && Number(document.querySelector('.health-physics').dataset.waterParticles)>0`))
 await screenshot(healthPage,'compact-full-cup.png')
 await protocol(healthPage,'Emulation.setDeviceMetricsOverride',{width:300,height:80,deviceScaleFactor:2,mobile:false})
 await until(()=>health(`innerHeight===80 && getComputedStyle(document.querySelector('.health-flood')).display!=='none'`))
 check('compact mode keeps cup droplets but hides the full-width flood until expanded')
 const shakes=report.visuals.filter(item=>[101,105,109].includes(item.percent)).map(item=>item.wobble)
 assert.ok(shakes[0].distance<shakes[1].distance && shakes[1].distance<shakes[2].distance && shakes[0].duration>shakes[1].duration && shakes[1].duration>shakes[2].duration)
 check('the next attached bone shakes more strongly and faster before dropping; the flood has one continuous wave edge without a flat border')
 assert.ok(report.visuals.filter(item=>item.percent>100).every(item=>item.color===report.visuals.find(item=>item.percent>100).color))
 await setVisual(100)
 await until(()=>health(`document.querySelectorAll('.spine-visual .vertebra-shape.falling').length===0`))
 await health(`(()=>{window.__boneCounts=[0];window.__boneObserver=new MutationObserver(()=>{const count=document.querySelectorAll('.spine-visual .vertebra-shape.falling').length;if(count!==window.__boneCounts.at(-1))window.__boneCounts.push(count)});window.__boneObserver.observe(document.querySelector('.spine-visual'),{subtree:true,attributes:true,attributeFilter:['class']})})()`)
 await setVisual(200)
 await until(()=>health(`document.querySelectorAll('.spine-visual .vertebra-shape.falling').length===10`))
 const sequence=await health(`window.__boneObserver.disconnect();window.__boneCounts`)
 assert.deepEqual(sequence,[0,1,2,3,4,5,6,7,8,9,10]);report.catchupSequence=sequence
 check('jumping across overdue stages still releases one bone at a time, keeping waiting pieces visible')
 await setVisual(400)
 await screenshot(healthPage,'gravity-flight.png')
 await new Promise(resolve=>setTimeout(resolve,2200))
 await screenshot(healthPage,'gravity-ground.png')
 assert.equal(await health(`document.querySelector('.health-physics').style.pointerEvents || getComputedStyle(document.querySelector('.health-physics')).pointerEvents`),'none')
 check('spine drops one additional bone at each ten-percent step from 110 through 200')
 check('overdue water remains blue, particles fall and splash, all ten detached bones are rendered by the gravity layer')
 await protocol(healthPage,'Emulation.clearDeviceMetricsOverride',{})
 await protocol(healthPage,'Page.bringToFront',{})
 await protocol(healthPage,'Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
 const reducedState=()=>health(`({reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,hidden:document.hidden,physics:{...document.querySelector('.health-physics').dataset},pieces:[...document.querySelectorAll('.bone-flight[data-motion]')].map(el=>({state:el.dataset.motion,transform:el.getAttribute('transform')}))})`)
 await until(()=>health(`document.querySelector('.spine-icon small')?.textContent.trim()==='400%' && !document.querySelector('.wellness-controls').classList.contains('physics-active')`))
 await screenshot(healthPage,'reduced-motion.png')
 report.reducedStages={entered:await reducedState()}
 assert.equal(await health(`getComputedStyle(document.querySelector('.spine-visual .vertebra-shape.separated')).visibility`),'visible')
 const priorReduced=await health('motionSample()')
 const reducedStart=cycleStart+interval*5
 await setVisual(94,reducedStart)
 report.reducedStages.normal=await reducedState()
 await setVisual(95,reducedStart)
 await new Promise(resolve=>setTimeout(resolve,1150))
 assert.deepEqual(await health('motionSample()'),priorReduced)
 await setVisual(400)
 report.reducedStages.final=await reducedState()
 await protocol(healthPage,'Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
 await until(()=>health(`document.querySelector('.spine-icon small')?.textContent.trim()==='400%' && document.querySelector('.wellness-controls')?.classList.contains('physics-active')`))
 check('changing reduced motion in place disables gravity and retains static pieces; restoring motion resumes physics')
 const overdueAt=cycleStart+layout.state.sedentary.intervalMinutes*60000*1.305
 await advanceClock(overdueAt)
 const overdue=await main('window.toolbox.wellness.get()')
 await fs.writeFile(path.join(directory,'snapshot.next'),JSON.stringify(overdue));await fs.rename(path.join(directory,'snapshot.next'),path.join(directory,'snapshot'))
 await until(()=>health("document.querySelector('.spine-icon small').textContent.trim()==='130%' && document.querySelectorAll('.vertebra-shape.falling').length===3"))
 await fs.rm(path.join(directory,'snapshot'),{force:true})
 const beforeReset=await health('motionSample()')
 const target=await health(`(()=>{const button=document.querySelector('.spine-icon'),box=button.getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;return {x,y,passes:button.contains(document.elementFromPoint(x,y))}})()`)
 assert.ok(target.passes)
 await protocol(healthPage,'Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:target.x,y:target.y})
 await protocol(healthPage,'Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:target.x,y:target.y})
 await until(()=>health(`Boolean(document.querySelector('.activity-undo')) && document.querySelectorAll('.vertebra-shape:not(.falling):not(.separated)').length===10`))
 await until(()=>health(`motionSample().wakes>${beforeReset.wakes} && motionSample().returnPositions>${beforeReset.returnPositions}+1`))
 await until(()=>health(`!document.querySelector('.bone-flight[data-motion="return"]') && document.getAnimations().every(item=>item.id!=='spine-wake')`))
 await screenshot(healthPage,'activity-restored.png')
 await health("document.querySelector('.activity-undo').click()")
 await until(()=>health("!document.querySelector('.activity-undo') && document.querySelector('.spine-icon small').textContent.trim()==='130%' && document.querySelectorAll('.vertebra-shape.falling').length===3"))
 assert.equal((await main('window.toolbox.wellness.get()')).state.sedentary.startedAt,overdue.state.sedentary.startedAt)
 check('clicking activity returns fallen pieces along a visible path and wakes the spine; undo restores the original overdue timer and three detached vertebrae')
 for(const stage of Object.values(report.reducedStages)){
  assert.equal(stage.reduced,true)
  assert.deepEqual(stage.pieces,[], 'reducing motion clears every detached transform')
 }
 const lateStart = new Date(layout.now).setHours(19,30,0,0)
 await advanceClock(lateStart)
 await main(`(async()=>{
   const data = await window.toolbox.data.get()
   await window.toolbox.settings.update({hydrationReminderEnabled:true,hydrationIntervalMinutes:30,
     hydrationPlan:{...data.settings.hydrationPlan,enabled:false,goalMl:2000,cupMl:250,start:'09:00',end:'20:00'}})
   await window.toolbox.wellness.resetHydration()
 })()`)
 const consumed = () => main('window.toolbox.wellness.get().then(state=>state.hydrationPlan.consumedMl)')
 const waitCup = ml => until(async()=>(await cupState()).ml===ml)
 await advanceClock(lateStart + interval * .398)
 await waitCup(99)
 await health("document.querySelector('.water-icon').click()")
 await until(async()=>await consumed()===99)
 await main("window.toolbox.settings.update({sedentaryIntervalMinutes:45})")
 await main("window.toolbox.wellness.respond('sedentary','done')")
 const fixed = await main('window.toolbox.wellness.get()')
 const fixedStart = fixed.state.hydration.startedAt
 assert.equal(fixed.hydrationPlan.nextCupMl,250)
 await advanceClock(fixedStart + interval * .99)
 await waitCup(247)
 assert.equal((await cupState()).overflow,false)
 assert.match(await health("document.querySelector('.daily-copy').textContent"),/已喝\s*99\s*ml\s*剩余\s*1901\s*ml/)
 await until(()=>health("document.querySelector('.spine-icon small').textContent.trim()==='66%'"))
 await protocol(healthPage,'Emulation.setDeviceMetricsOverride',{width:360,height:96,deviceScaleFactor:1.25,mobile:false})
 await protocol(healthPage,'Input.dispatchMouseEvent',{type:'mouseMoved',x:200,y:2})
 await screenshot(healthPage,'fixed-cup-247-of-250.png')
 await advanceClock(fixedStart + interval)
 await waitCup(250)
 const fullCup = await cupState()
 assert.ok(fullCup.surface && !fullCup.overflow)
 await assert.rejects(main("window.toolbox.wellness.respond('hydration','done',{amountMl:1880,recordId:'outdated-1880'})"),/当前杯量已变化/)
 assert.equal(await consumed(),99)
 await health("document.querySelector('.water-icon').click()")
 await until(async()=>await consumed()===349)
 await waitCup(0)
 await health("document.querySelector('.water-undo').click()")
 await until(async()=>await consumed()===99)
 await waitCup(250)
 check('last fixed interval with 1901 ml remaining shows 247 ml at 99%, records at most 250 ml, and undo restores the original 99 ml total')
 report.ok=true
}catch(error){
 report.error=String(error);console.error(error);process.exitCode=1
 const page=(await pages()).find(target=>target.url.includes('desktopModule=health'))
 if(page){
  const inspect=await connect(page)
  report.failedState=await inspect(`({percent:document.querySelector('.spine-icon small')?.textContent,physics:document.querySelector('.wellness-controls')?.className,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,hidden:document.hidden})`)
 }
}
finally{closeAll();for(const session of protocolSessions.values())session.ws.close();await fs.rm(path.join(directory,'snapshot'),{force:true});await fs.writeFile(path.join(directory,'quit'),'quit');const timer=setTimeout(()=>child.kill(),15000);await exited;clearTimeout(timer);await fs.rm(path.join(directory,'clock'),{force:true});await fs.writeFile(path.join(evidence,'runtime-report.json'),JSON.stringify(report,null,2));await fs.writeFile(path.join(evidence,'electron.log'),logs);console.log(JSON.stringify(report))}
