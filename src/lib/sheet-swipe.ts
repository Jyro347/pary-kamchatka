/** A sheet owns a downward gesture only at the top of its scrollable content. */
export function bindSheetSwipe(sheet:HTMLElement,options:{canClose:()=>boolean;onClose:()=>void;now?:()=>number}){
 const now=options.now??(()=>performance.now());
 type Drag={kind:'touch'|'pointer';id:number;x:number;y:number;lastY:number;lastAt:number;velocity:number;offset:number;active:boolean};
 let drag:Drag|null=null,spring:Animation|null=null,suppressUntil=0;
 const interactive='button,a,input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="button"],[role="slider"]';
 function reset(){
   drag=null;
   const from=sheet.style.transform;sheet.style.transform='';sheet.classList.remove('sheet-dragging');
   if(!from||window.matchMedia('(prefers-reduced-motion: reduce)').matches||typeof sheet.animate!=='function')return;
   spring?.cancel();
   const animation=sheet.animate([{transform:from},{transform:'none'}],{duration:280,easing:'cubic-bezier(.22,1,.36,1)'});
   spring=animation;void animation.finished.then(()=>{if(spring===animation)spring=null;},()=>{});
 }
 function eligible(target:EventTarget|null,headerOnly=false){
   if(!(target instanceof Element)||target.closest(interactive)||!options.canClose()||spring)return false;
   if(target.closest('.sheet-handle,.dialog-header'))return true;
   if(headerOnly||sheet.scrollTop>1)return false;
   for(let node=target;node&&node!==sheet;node=node.parentElement!){
     if(node instanceof HTMLElement&&node.scrollTop>1)return false;
   }
   return true;
 }
 function start(kind:Drag['kind'],id:number,x:number,y:number){drag={kind,id,x,y,lastY:y,lastAt:now(),velocity:0,offset:0,active:false};}
 function move(x:number,y:number,event:Event){
   if(!drag)return;
   if(!options.canClose()){reset();return;}
   const dy=y-drag.y,dx=x-drag.x;
   if(!drag.active){
     if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
     if(dy<=0||Math.abs(dx)>=dy||!event.cancelable){drag=null;return;}
     drag.active=true;sheet.classList.add('sheet-dragging');
   }
   if(event.cancelable)event.preventDefault();
   const time=now(),elapsed=time-drag.lastAt;
   if(elapsed>0)drag.velocity=(y-drag.lastY)/elapsed;
   drag.lastY=y;drag.lastAt=time;drag.offset=Math.max(0,dy);
   sheet.style.transform=`translate3d(0,${drag.offset}px,0)`;
 }
 function finish(cancelled=false){
   if(!drag)return;
   const current=drag;drag=null;
   if(!current.active)return;
   suppressUntil=now()+350;
   const velocity=now()-current.lastAt<100?current.velocity:0;
   const threshold=Math.min(140,Math.max(80,sheet.clientHeight*.14));
   if(!cancelled&&options.canClose()&&(current.offset>=threshold||(current.offset>=40&&velocity>.65))){
     // Keep the dragged transform: the existing exit animation continues from it.
     sheet.classList.remove('sheet-dragging');options.onClose();
   }else reset();
 }
 function touchStart(event:TouchEvent){
   if(event.touches.length!==1){finish(true);return;}
   if(!eligible(event.target))return;
   const point=event.touches[0];start('touch',point.identifier,point.clientX,point.clientY);
 }
 function touchMove(event:TouchEvent){
   if(drag?.kind!=='touch')return;
   if(event.touches.length!==1){finish(true);return;}
   const point=Array.from(event.touches).find(point=>point.identifier===drag?.id);
   if(point)move(point.clientX,point.clientY,event);
 }
 function touchEnd(event:TouchEvent){if(drag?.kind==='touch'&&Array.from(event.changedTouches).some(point=>point.identifier===drag?.id))finish(event.touches.length>0);}
 function touchCancel(){finish(true);}
 function pointerDown(event:PointerEvent){
   // Touch uses a non-passive listener so content can retain native scrolling.
   if(event.pointerType==='touch'||event.button!==0||!eligible(event.target,true))return;
   event.preventDefault();start('pointer',event.pointerId,event.clientX,event.clientY);
   sheet.setPointerCapture?.(event.pointerId);
 }
 function pointerMove(event:PointerEvent){if(drag?.kind==='pointer'&&drag.id===event.pointerId)move(event.clientX,event.clientY,event);}
 function pointerEnd(event:PointerEvent){if(drag?.kind==='pointer'&&drag.id===event.pointerId)finish(event.type==='pointercancel');}
 function lostCapture(){if(drag?.kind==='pointer')finish(true);}
 function click(event:Event){if(now()<suppressUntil){event.preventDefault();event.stopPropagation();}}
 sheet.addEventListener('touchstart',touchStart,{passive:true});
 sheet.addEventListener('touchmove',touchMove,{passive:false});
 sheet.addEventListener('touchend',touchEnd);sheet.addEventListener('touchcancel',touchCancel);
 sheet.addEventListener('pointerdown',pointerDown);sheet.addEventListener('pointermove',pointerMove);
 sheet.addEventListener('pointerup',pointerEnd);sheet.addEventListener('pointercancel',pointerEnd);
 sheet.addEventListener('lostpointercapture',lostCapture);
 sheet.addEventListener('click',click,true);
 return()=>{
   spring?.cancel();sheet.style.transform='';sheet.classList.remove('sheet-dragging');
   sheet.removeEventListener('touchstart',touchStart);sheet.removeEventListener('touchmove',touchMove);
   sheet.removeEventListener('touchend',touchEnd);sheet.removeEventListener('touchcancel',touchCancel);
   sheet.removeEventListener('pointerdown',pointerDown);sheet.removeEventListener('pointermove',pointerMove);
   sheet.removeEventListener('pointerup',pointerEnd);sheet.removeEventListener('pointercancel',pointerEnd);
   sheet.removeEventListener('lostpointercapture',lostCapture);
   sheet.removeEventListener('click',click,true);
 };
}
