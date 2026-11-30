/** Vertical refresh coexists with the calendar's horizontal swipe and sheet gestures. */
export function bindPullRefresh(element:HTMLElement,options:{disabled:()=>boolean;refresh:()=>Promise<unknown>;progress:(distance:number,active:boolean)=>void}){
 let drag:{id:number;x:number;y:number;distance:number;active:boolean}|null=null,busy=false,ignoreClickUntil=0;
 function reset(){drag=null;options.progress(0,false);}
 function start(event:TouchEvent){
  if(event.touches.length!==1){reset();return;}
  if(busy||options.disabled()||window.scrollY>1||document.querySelector('[role="dialog"][aria-modal="true"]'))return;
  const target=event.target;
  if(!(target instanceof Element)||target.closest('input,textarea,select,[contenteditable="true"],.week-toolbar,.days-strip,.header-actions,.group-button,[role="switch"]'))return;
  if(target.closest('button,a')&&!target.closest('.lesson-card'))return;
  for(let node=target;node;node=node.parentElement!){if(node instanceof HTMLElement&&node.scrollTop>1)return;if(node===element)break;}
  const point=event.touches[0];drag={id:point.identifier,x:point.clientX,y:point.clientY,distance:0,active:false};
 }
 function move(event:TouchEvent){
  if(!drag)return;
  if(event.touches.length!==1||options.disabled()){reset();return;}
  const point=Array.from(event.touches).find(point=>point.identifier===drag?.id);if(!point)return;
  const dy=point.clientY-drag.y,dx=point.clientX-drag.x;
  if(!drag.active){
   if(Math.max(Math.abs(dx),Math.abs(dy))<10)return;
   if(dy<=0||Math.abs(dx)>=dy||!event.cancelable){drag=null;return;}
   drag.active=true;
  }
  if(event.cancelable)event.preventDefault();
  drag.distance=Math.min(96,Math.max(0,dy*.45));options.progress(drag.distance,true);
 }
 function end(event:TouchEvent){
  if(!drag||!Array.from(event.changedTouches).some(point=>point.identifier===drag?.id))return;
  const current=drag;drag=null;
  if(!current.active)return;
  ignoreClickUntil=Date.now()+350;
  if(current.distance<64||event.touches.length||options.disabled()){options.progress(0,false);return;}
  busy=true;options.progress(48,false);
  void Promise.resolve().then(options.refresh).catch(()=>undefined).finally(()=>{busy=false;options.progress(0,false);});
 }
 function cancel(){reset();}
 function click(event:Event){if(Date.now()<ignoreClickUntil){event.preventDefault();event.stopPropagation();}}
 element.addEventListener('touchstart',start,{passive:true});element.addEventListener('touchmove',move,{passive:false});
 element.addEventListener('touchend',end);element.addEventListener('touchcancel',cancel);element.addEventListener('click',click,true);
 return()=>{element.removeEventListener('touchstart',start);element.removeEventListener('touchmove',move);element.removeEventListener('touchend',end);element.removeEventListener('touchcancel',cancel);element.removeEventListener('click',click,true);};
}
