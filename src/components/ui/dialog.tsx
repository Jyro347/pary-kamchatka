'use client';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { bindSheetSwipe } from '@/lib/sheet-swipe';
const DialogCloseContext=createContext<(()=>void)|null>(null);
export function DialogCloseButton({children,...props}:Omit<ButtonHTMLAttributes<HTMLButtonElement>,'onClick'>){
 const requestClose=useContext(DialogCloseContext);
 return <button {...props} onClick={()=>requestClose?.()}>{children}</button>;
}
export function Dialog({title,onClose,children,wide=false,closeDisabled=false,fullScreen=false}:{title:string;onClose:()=>void;children:ReactNode;wide?:boolean;closeDisabled?:boolean;fullScreen?:boolean}) {
 const panel=useRef<HTMLDivElement>(null),backdrop=useRef<HTMLDivElement>(null),close=useRef(onClose),disabled=useRef(closeDisabled);
 const mounted=useRef(false),closing=useRef<'idle'|'animating'|'finished'>('idle'),animations=useRef<Animation[]>([]);
 const entry=useRef<Animation|null>(null);
 useLayoutEffect(()=>{
   const sheet=panel.current;
   if(!fullScreen||!sheet||typeof sheet.animate!=='function'||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
   // A fixed viewport distance stays steady while asynchronous content changes.
   const animation=sheet.animate([{transform:`translateY(${window.innerHeight}px)`},{transform:'none'}],{duration:480,easing:'cubic-bezier(.32,.08,.24,1)',fill:'backwards'});
   entry.current=animation;
   void animation.finished.then(()=>{if(entry.current===animation)entry.current=null;},()=>{});
   return()=>{if(entry.current===animation)entry.current=null;animation.cancel();};
 },[fullScreen]);
 const cancelAnimations=useCallback(()=>{const current=animations.current;animations.current=[];closing.current='idle';current.forEach(animation=>animation.cancel());if(panel.current)panel.current.style.transform='';},[]);
 useEffect(()=>{
   close.current=onClose;disabled.current=closeDisabled;
   // A mutation that starts during exit keeps its dialog visible. If cancelling
   // an import fails after exit, re-enable the panel so its error remains readable.
   if((closeDisabled&&closing.current==='animating')||(!closeDisabled&&closing.current==='finished'))cancelAnimations();
 },[onClose,closeDisabled,cancelAnimations]);
 const requestClose=useCallback(()=>{
   if(disabled.current||closing.current!=='idle')return;
   const sheet=panel.current,veil=backdrop.current;
   if(window.matchMedia('(prefers-reduced-motion: reduce)').matches||!sheet||!veil||typeof sheet.animate!=='function'||typeof veil.animate!=='function'){
     closing.current='finished';close.current();return;
   }
   closing.current='animating';
   const panelStyle=getComputedStyle(sheet),backdropStyle=getComputedStyle(veil);
   const panelTransform=panelStyle.transform,panelOpacity=panelStyle.opacity;
   entry.current?.cancel();entry.current=null;
   const options:KeyframeAnimationOptions={easing:'cubic-bezier(.32,.08,.24,1)',fill:'forwards'};
   const desktop=!fullScreen&&window.matchMedia('(min-width: 640px)').matches;
   const exitTransform=desktop?'translateY(32px)':'translateY(100%)';
   const exit=[
     veil.animate([{backgroundColor:backdropStyle.backgroundColor,backdropFilter:backdropStyle.backdropFilter},{backgroundColor:'transparent',backdropFilter:'blur(0px)'}],{...options,duration:340}),
     sheet.animate([{opacity:desktop?panelOpacity:1,transform:panelTransform},{opacity:desktop?0:1,transform:exitTransform}],{...options,duration:380}),
   ];
   animations.current=exit;
   void Promise.all(exit.map(animation=>animation.finished)).then(()=>{
     if(mounted.current&&animations.current===exit&&!disabled.current){closing.current='finished';close.current();}
   }).catch(()=>{if(animations.current===exit)cancelAnimations();});
 },[cancelAnimations,fullScreen]);
 useEffect(()=>{
   if(!fullScreen||!panel.current)return;
   return bindSheetSwipe(panel.current,{canClose:()=>!disabled.current&&closing.current==='idle'&&!entry.current,onClose:requestClose});
 },[fullScreen,requestClose]);
 useEffect(()=>{mounted.current=true;const previous=document.activeElement as HTMLElement|null;const old=document.body.style.overflow;document.body.style.overflow='hidden';panel.current?.focus({preventScroll:true});
 const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();requestClose();}if(e.key==='Tab'){const items=panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]');if(!items?.length){e.preventDefault();return;}const first=items[0],last=items[items.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){e.preventDefault();last.focus();}else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===panel.current)){e.preventDefault();first.focus();}}};document.addEventListener('keydown',key);return()=>{mounted.current=false;cancelAnimations();document.body.style.overflow=old;document.removeEventListener('keydown',key);previous?.focus({preventScroll:true});};},[requestClose,cancelAnimations]);
 // A portal keeps the sheet above navigation even while its screen is animated.
 return typeof document==='undefined'?null:createPortal(<DialogCloseContext.Provider value={requestClose}><div className={`dialog-backdrop ${fullScreen?'dialog-fullscreen':''}`} ref={backdrop} onMouseDown={e=>{if(e.target===e.currentTarget)requestClose();}}><div className={`dialog-panel ${wide?'dialog-wide':''} ${fullScreen?'dialog-screen':''}`} ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="dialog-title"><div className="sheet-handle"/><header className="dialog-header"><h2 id="dialog-title">{title}</h2><button className="icon-button" aria-label="Закрыть" disabled={closeDisabled} onClick={requestClose}><X size={21}/></button></header>{children}</div></div></DialogCloseContext.Provider>,document.body);
}
