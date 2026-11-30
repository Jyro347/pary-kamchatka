'use client';
import {useEffect,useRef,useState,type ReactNode,type CSSProperties} from 'react';
import {ArrowDown,RefreshCw} from 'lucide-react';
import {bindPullRefresh} from '@/lib/pull-refresh';
import './pull-to-refresh.css';

export function PullToRefresh({children,disabled,busy,onRefresh}:{children:ReactNode;disabled:boolean;busy:boolean;onRefresh:()=>Promise<unknown>}){
 const element=useRef<HTMLDivElement>(null),current=useRef({disabled,busy,onRefresh});
 const [pull,setPull]=useState({distance:0,active:false});
 useEffect(()=>{current.current={disabled,busy,onRefresh};},[disabled,busy,onRefresh]);
 useEffect(()=>{
  if(!element.current)return;
  let mounted=true;
  const unbind=bindPullRefresh(element.current,{disabled:()=>current.current.disabled||current.current.busy,refresh:()=>current.current.onRefresh(),progress:(distance,active)=>{if(mounted)setPull({distance,active});}});
  return()=>{mounted=false;unbind();};
 },[]);
 return <div ref={element} className={`pull-refresh ${pull.active?'pull-refresh-dragging':''}`} style={{'--pull-distance':`${pull.distance}px`} as CSSProperties}>
  <div className={`pull-refresh-indicator ${pull.distance>0?'is-visible':''}`} aria-hidden="true">{busy?<RefreshCw size={18} className="is-spinning"/>:<ArrowDown size={18} style={{transform:pull.distance>=64?'rotate(180deg)':undefined}}/>}<span>{busy?'Обновляем расписание…':pull.distance>=64?'Отпустите для обновления':'Потяните для обновления'}</span></div>
  <div className="pull-refresh-content">{children}</div>
 </div>;
}
