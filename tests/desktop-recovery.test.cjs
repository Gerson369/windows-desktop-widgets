const test=require('node:test')
const assert=require('node:assert/strict')
const {loadTypeScript}=require('./load-typescript.cjs')
test('widget shape cuts all four corners and keeps the full middle after collapse or resize',()=>{
  const {roundedWidgetShape}=loadTypeScript('src/main/widget-window-shape.ts')
  for(const [width,height] of [[300,42],[300,80],[420,650]]){
    const shape=roundedWidgetShape(width,height)
    const includes=(x,y)=>shape.some(row=>x>=row.x && x<row.x+row.width && y>=row.y && y<row.y+row.height)
    for(const x of [0,width-1])for(const y of [0,height-1])assert.equal(includes(x,y),false)
    for(const [x,y] of [[0,20],[width-1,20],[width/2,0],[width/2,height-1]])assert.equal(includes(x,y),true)
  }
})
test('compact desktop windows give their invisible hit region square corners and restore rounded corners on expansion',{skip:process.platform!=='win32'},()=>{
  const { EventEmitter } = require('node:events')
  const { bindRoundedWidgetShape, roundedWidgetShape } = loadTypeScript('src/main/widget-window-shape.ts')
  const { compactPanelSize, isCompactPanelBounds } = loadTypeScript('src/main/desktop-panels.ts')
  const window = new EventEmitter()
  const shapes = []
  let contentSize = [compactPanelSize, compactPanelSize]
  window.getContentSize = () => contentSize
  window.setShape = shape => shapes.push(shape)
  bindRoundedWidgetShape(window, isCompactPanelBounds)
  assert.deepEqual(shapes[0], [{ x: 0, y: 0, width: compactPanelSize, height: compactPanelSize }])
  contentSize = [300, 450]
  window.emit('resize')
  assert.deepEqual(shapes[1], roundedWidgetShape(...contentSize))
})
function recovery(failure){
  const calls=[]
  const host=loadTypeScript('src/main/desktop-host.ts',{
    electron:{app:{isPackaged:false,getAppPath:()=>process.cwd()}},
    'node:child_process':{execFile:(file,args,options,callback)=>{calls.push({file,args,options});callback(failure || null,{stdout:'{"ok":true}'})}}
  })
  return {host,calls}
}
test('release explicitly shows icons even when there is no remaining guardian',async()=>{
  const {host,calls}=recovery()
  await host.releaseDesktop()
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].args,['restore','1'])
  assert.equal(calls[0].options.timeout,5000)
})
test('failed explicit restoration rejects instead of reporting a successful exit',async()=>{
  const {host}=recovery(new Error('Explorer is restarting'))
  await assert.rejects(host.releaseDesktop(),/Explorer is restarting/)
})


const fs=require('node:fs'),ts=require('typescript'),vm=require('node:vm')
const mainSource=fs.readFileSync('src/main/index.ts','utf8'),mainAst=ts.createSourceFile('index.ts',mainSource,ts.ScriptTarget.Latest,true)
function findNode(node,predicate){if(predicate(node))return node;return ts.forEachChild(node,child=>findNode(child,predicate))}
function collectionStarter(collectDesktopOnce){
  const declaration=findNode(mainAst,node=>ts.isVariableDeclaration(node) && node.name.getText(mainAst)==='startDesktopCollection')
  const source='let collectionTask=null;'+declaration.parent.getText(mainAst)+';module.exports=startDesktopCollection'
  const context={collectDesktopOnce,module:{exports:null}}
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context)
  return context.module.exports
}
test('repeated collection requests share one pending operation and can run again after completion',async()=>{
  let calls=0,finish
  const start=collectionStarter(()=>{calls++;return new Promise(resolve=>finish=resolve)})
  const first=start(),second=start();assert.equal(first,second);assert.equal(calls,1)
  finish('done');assert.equal(await first,'done')
  const next=start();assert.equal(calls,2);finish('again');assert.equal(await next,'again')
})
test('failed collection releases the shared task so retry is possible',async()=>{
  let calls=0
  const start=collectionStarter(()=>++calls===1?Promise.reject(Error('unavailable')):Promise.resolve('ready'))
  await assert.rejects(start(),/unavailable/);assert.equal(await start(),'ready')
})
test('each desktop toggle uses the current shared collection state', async () => {
  const declaration = findNode(mainAst, node => ts.isVariableDeclaration(node) && node.name.getText(mainAst) === 'toggleDesktopCollection')
  const settings = { desktopCollected: true }
  const context = {
    store: { data: { settings } },
    startDesktopCollection: async () => { settings.desktopCollected = true },
    stopDesktopCollection: async () => { settings.desktopCollected = false },
    module: { exports: null }
  }
  const source = declaration.parent.getText(mainAst) + ';module.exports=toggleDesktopCollection'
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  await context.module.exports()
  assert.equal(settings.desktopCollected, false)
  await context.module.exports()
  assert.equal(settings.desktopCollected, true)
})
test('a temporarily empty Explorer view cannot replace the saved collection', async () => {
  const declaration = findNode(mainAst, node => ts.isVariableDeclaration(node) && node.name.getText(mainAst) === 'refreshDesktopGroups')
  const item = { path: 'C:/Desktop/Note.txt', name: 'Note.txt', category: 'document' }
  const data = { desktopItems: [item] }
  const { selectVisibleDesktopItems } = loadTypeScript('src/main/desktop-widgets.ts')
  let reads = 0
  let recover = false
  let writes = 0
  let shellItems = [item]
  const context = {
    testDesktop: undefined, process: { platform: 'win32', env: {} }, desktopRoot: () => 'C:/Desktop',
    readShellDesktopItems: async () => shellItems,
    readDesktopLayout: async () => ({ entries: ++reads >= 2 && recover ? [{ name: item.name }] : [] }),
    selectVisibleDesktopItems, setTimeout: callback => callback(),
    store: { data, update: async change => { writes++; change(data); return data } },
    screen: { getPrimaryDisplay: () => ({ workArea: {} }) },
    synchronizeDesktopGroups: (draft, items) => { draft.desktopItems = items },
    broadcastData() {}, refreshDesktopZones: async () => {}, shellDesktopItems: [], module: { exports: null }
  }
  const source = declaration.parent.getText(mainAst) + ';module.exports=refreshDesktopGroups'
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)

  await assert.rejects(context.module.exports(), /暂时无法读取桌面图标/)
  assert.equal(writes, 0)
  assert.deepEqual(data.desktopItems, [item])
  reads = 0
  recover = true
  await context.module.exports()
  assert.equal(reads, 2)
  assert.deepEqual(data.desktopItems, [item])
  recover = false
  shellItems = []
  await context.module.exports()
  assert.equal(data.desktopItems.length, 0)
})
test('collection readiness accepts an explicit fallback but rejects missing inventory or missing visuals',()=>{
  const call=findNode(mainAst,node=>ts.isCallExpression(node) && node.expression.getText(mainAst).endsWith('executeJavaScript') && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text.includes('data-inventory-ready'))
  const ready=(header,items)=>Boolean(vm.runInNewContext(call.arguments[0].text,{document:{querySelector:()=>header,querySelectorAll:()=>items}}))
  const item=(image,fallback)=>({dataset:{path:'file.txt'},querySelector:selector=>selector==='img'?image:fallback})
  assert.equal(ready(true,[item(null,{})]),true)
  assert.equal(ready(true,[item({complete:true,naturalWidth:32},null)]),true)
  assert.equal(ready(true,[item({complete:true,naturalWidth:0},null)]),false)
  assert.equal(ready(false,[]),false)
  for(const surface of ['.assistant-panel .assistant-header','.health-panel .wellness-controls']) {
    assert.equal(Boolean(vm.runInNewContext(call.arguments[0].text,{document:{querySelector:selector=>selector.includes(surface)?{}:null,querySelectorAll:()=>[]}})),true)
  }
})


function trayFixture() {
  const handlers = {}, opened = [], notifications = [], changes = []
  const store = {
    data: { appIcon: 'organizer', settings: { desktopCollected: false } },
    update: async change => change(store.data)
  }
  class Tray {
    setToolTip() {}
    setContextMenu(menu) { this.menu = menu }
    setImage(image) { changes.push(['tray', image.style]) }
    on(event, callback) { handlers[event] = callback }
  }
  class Notification {
    constructor(value) { notifications.push(value) }
    show() {}
  }
  const context = {
    store, Tray, Notification, tray: null, console,
    appIconPath: (style = store.data.appIcon) => style,
    nativeImage: { createFromPath: style => ({ style, isEmpty: () => false, resize() { return this } }) },
    Menu: { buildFromTemplate: items => items },
    BrowserWindow: { getAllWindows: () => [{setIcon: image => changes.push(['window', image.style])}] },
    broadcastData: () => changes.push(['broadcast', store.data.appIcon]),
    showMainWindow: async section => opened.push(section),
    setInterval: () => ({ unref() {} })
  }
  const names = ['loadAppIcon', 'applyNativeAppIcon', 'changeAppIcon', 'trayIconChoice', 'openAssistantFromTray', 'updateTrayMenu', 'createTray']
  const declarations = names.map(name => findNode(mainAst, node =>
    ts.isVariableDeclaration(node) && node.name.getText(mainAst) === name).parent.getText(mainAst))
  const source = declarations.join(';\n') + ';createTray()'
  vm.runInNewContext(ts.transpileModule(source, {compilerOptions: { target: ts.ScriptTarget.ES2022 }}).outputText, context)
  return { context, handlers, opened, notifications, changes }
}

test('tray click, double-click and menu reopen the assistant rather than only the collection panel', async () => {
  const {context, handlers, opened, notifications} = trayFixture()
  handlers.click()
  handlers['double-click']()
  context.tray.menu[0].click()
  await Promise.resolve()
  assert.deepEqual(opened, ['todos', 'todos', 'todos'])
  assert.equal(context.tray.menu[0].label, '打开桌面搭子')
  context.showMainWindow = async () => { throw Error('save unavailable') }
  handlers.click()
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].title, '桌面搭子未能打开')
})

test('tray icon choice updates live surfaces only after saving and rebuilds the radio menu on failure', async () => {
  const {context, handlers, notifications, changes} = trayFixture()
  const choices = () => context.tray.menu.find(item => item.label === '更换图标').submenu
  const selected = () => Array.from(choices().filter(item => item.checked), item => item.label)
  handlers['right-click']()
  assert.deepEqual(selected(), ['收纳托'])
  assert.deepEqual(Array.from(choices(), item => item.type), ['radio', 'radio'])
  await choices().find(item => item.label === '桌面小窗').click()
  assert.equal(context.store.data.appIcon, 'window')
  assert.deepEqual(selected(), ['桌面小窗'])
  assert.deepEqual(changes, [['tray','window'], ['window','window'], ['broadcast','window']])

  context.store.update = async () => { throw Error('disk full') }
  await choices().find(item => item.label === '收纳托').click()
  assert.deepEqual(selected(), ['桌面小窗'])
  assert.equal(changes.length, 3)
  assert.equal(notifications[0].title, '图标更换失败')
})
