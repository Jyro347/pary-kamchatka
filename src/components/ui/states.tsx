import { AlertCircle, CalendarOff, LoaderCircle } from 'lucide-react';
export function Loading({text='Загружаем…'}:{text?:string}){return <div className="state-card" role="status"><LoaderCircle className="spin" size={26}/><p>{text}</p></div>;}
export function ErrorState({message,onRetry}:{message:string;onRetry?:()=>void}){return <div className="error-state" role="alert"><AlertCircle size={20}/><div><p>{message}</p>{onRetry&&<button className="text-button" onClick={onRetry}>Попробовать снова</button>}</div></div>;}
export function Empty({title,detail,children}:{title:string;detail?:string;children?:React.ReactNode}){return <div className="state-card empty"><span className="empty-icon"><CalendarOff size={28}/></span><h3>{title}</h3>{detail&&<p>{detail}</p>}{children}</div>;}
