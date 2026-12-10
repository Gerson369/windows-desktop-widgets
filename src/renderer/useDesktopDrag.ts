import { onBeforeUnmount } from 'vue'

export function useDesktopDrag(allowTrigger = false) {
  let active=false
  let pending: { x: number; y: number; detach: boolean } | undefined
  let suppressClick = false
  let frame=0
  let started:Promise<void>=Promise.resolve()
  const report=(error:unknown):void=>{ console.error('桌面组件拖动失败',error) }
  const finish=():void=>{
    pending = undefined
    if(!active) return
    active=false
    if(frame) cancelAnimationFrame(frame)
    frame=0
    void started.then(()=>window.toolbox.desktopModules.drag('end')).catch(report)
  }
  const begin = (detach = false) => {
    active = true
    started=window.toolbox.desktopModules.drag('start', detach)
    void started.catch(error=>{active=false;report(error)})
  }
  const move=(event?: PointerEvent):void=>{
    if (pending && event) {
      if (Math.hypot(event.screenX - pending.x, event.screenY - pending.y) < 4) return
      const detach = pending.detach || event.altKey
      pending = undefined
      suppressClick = true
      begin(detach)
    }
    if(!active || frame) return
    frame=requestAnimationFrame(()=>{
      frame=0
      void started.then(()=>window.toolbox.desktopModules.drag('move')).catch(report)
    })
  }
  const start=(event:PointerEvent):void=>{
    if(active || pending || event.button!==0) return
    suppressClick = false
    const trigger = allowTrigger && (event.target as Element).closest<HTMLButtonElement>('.widget-trigger')
    if (trigger && !trigger.disabled) {
      pending = { x: event.screenX, y: event.screenY, detach: event.altKey }
      trigger.setPointerCapture(event.pointerId)
      return
    }
    if ((event.target as Element).closest('button,input,select,textarea,a')) return
    event.preventDefault()
    const header=event.currentTarget as HTMLElement
    header.setPointerCapture(event.pointerId)
    begin(event.altKey)
  }
  const consumeClick = (event: MouseEvent) => {
    if (!event.detail || !suppressClick) return false
    suppressClick = false
    return true
  }
  onBeforeUnmount(finish)
  return { start,move,finish,consumeClick,get active() { return active || Boolean(pending) } }
}
