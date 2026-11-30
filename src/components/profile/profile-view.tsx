'use client';
import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Copy, Check, Bell, ChevronRight, LogOut, Shield, GraduationCap, Clock3, CalendarSync, Monitor, Cat } from 'lucide-react';
import type { Group, Profile, Preferences } from '@/domain/types';
import { api, errorMessage } from '@/lib/api/client';
import { clearScheduleSnapshots } from '@/lib/offline';
import { PushSettings } from '@/components/pwa/PushSettings';
import { AccountDeletion } from './account-deletion';
import { PwaSupport } from '@/components/pwa/PwaSupport';
import { AccountSettings } from './account-settings';
import { ErrorState } from '@/components/ui/states';
import { GroupPicker } from '@/components/ui/group-picker';
import './profile-view.css';
const settings:{key:keyof Preferences;title:string;detail:string;icon:typeof Bell}[]=[{key:'beforeLesson',title:'За 5 минут до пары',detail:'Время собраться',icon:Clock3},{key:'lessonStart',title:'Начало пары',detail:'Когда занятие начинается',icon:Bell},{key:'scheduleChanges',title:'Изменения расписания',detail:'Новая аудитория или время',icon:CalendarSync},{key:'cancellations',title:'Отмена и дистант',detail:'Чтобы быть в курсе',icon:Monitor}];
export function ProfileView({user,groups,preferences,appearanceSettings,catEnabled,onCatVisibilityChange,onUpdate,onLogout}:{user:Profile;groups:Group[];preferences:Preferences;appearanceSettings?:ReactNode;catEnabled:boolean;onCatVisibilityChange:(enabled:boolean)=>void;onUpdate:(user:Profile,prefs:Preferences)=>void;onLogout:()=>void}){
 const [group,setGroup]=useState(user.groupId),[pending,setPending]=useState<'group'|'preferences'|'logout'|'account'|null>(null),[error,setError]=useState(''),[copied,setCopied]=useState(false),[success,setSuccess]=useState('');
 const [draftPreferences,setDraftPreferences]=useState<Preferences|null>(null);
 const requestPending=useRef(false),busy=pending!==null,shownPreferences=draftPreferences??preferences;
 async function update(body:{groupId?:string;preferences?:Preferences}){
   if(requestPending.current)return;
   requestPending.current=true;setPending(body.preferences?'preferences':'group');setError('');
   if(body.preferences)setDraftPreferences(body.preferences);else setSuccess('');
   try{const result=await api.profile(body);onUpdate(result.user,result.preferences);setSuccess(body.preferences?'Настройки сохранены':'Группа изменена');}
   catch(err){setError(errorMessage(err));}
   finally{setDraftPreferences(null);setPending(null);requestPending.current=false;}
 }
 async function logout(){
   if(requestPending.current)return;
   requestPending.current=true;setPending('logout');setError('');
   try{await api.logout();clearScheduleSnapshots();onLogout();}
   catch(err){setError(errorMessage(err));}
   finally{setPending(null);requestPending.current=false;}
 }
 async function copy(){try{await navigator.clipboard.writeText(user.login);setCopied(true);}catch{setError('Не удалось скопировать. Выделите логин вручную.');}}
 return <section className="profile-view">
   <header className="screen-header"><div><span className="eyebrow">ВСЁ ПОД РУКОЙ</span><h1>Мой профиль</h1></div><span className="header-icon"><GraduationCap size={26}/></span></header>
   <div className="profile-card"><div className="profile-avatar">{groups.find(g=>g.id===user.groupId)?.name.split(' ').at(-1)}</div><div><span className="eyebrow">ЛИЧНЫЙ ЛОГИН</span><h2>{user.login}</h2><span className="muted">{user.role==='admin'?'Администратор':'Студент'} · {groups.find(g=>g.id===user.groupId)?.name}</span></div><button className="icon-button" aria-label="Скопировать логин" onClick={copy}>{copied?<Check size={19}/>:<Copy size={19}/>}</button></div>
   {copied&&<p className="success-text" role="status">Логин скопирован</p>}
   <div className="profile-grid">
    <div className="profile-column">
     <section className="profile-section profile-group"><div className="section-caption"><h2>Учебная группа</h2></div><label className="sr-only" htmlFor="profile-group">Выбрать группу</label><div className="group-form"><GroupPicker id="profile-group" groups={groups} value={group} disabled={busy} onChange={setGroup}/><button className="secondary" disabled={busy||group===user.groupId} onClick={()=>void update({groupId:group})}>Сменить</button></div><p className="helper">Логин и записи прежней группы сохранятся.</p></section>
     <section className="profile-section profile-notifications"><div className="section-caption"><h2>Уведомления</h2><span className="badge">PUSH</span></div><PushSettings disabled={busy} onBusyChange={value=>{requestPending.current=value;setPending(value?'account':null);}}/><div className="settings-list">{settings.map(({key,title,detail,icon:Icon})=><div className="setting-row" key={key}><span className="setting-icon"><Icon size={19}/></span><div><h3>{title}</h3><p>{detail}</p></div><button type="button" role="switch" aria-label={title} aria-checked={shownPreferences[key]} disabled={busy} className={`toggle ${shownPreferences[key]?'toggle-on':''}`} onClick={()=>void update({preferences:{...shownPreferences,[key]:!shownPreferences[key]}})}><span/></button></div>)}</div></section>
     {appearanceSettings}
     <section className="profile-section profile-cat"><div className="section-caption"><h2>Кот-помощник</h2></div><div className="settings-list"><div className="setting-row"><span className="setting-icon"><Cat size={19} aria-hidden="true"/></span><div><h3>Показывать кота</h3><p>Быстрые ответы по расписанию</p></div><button type="button" role="switch" aria-label="Показывать кота" aria-checked={catEnabled} className={`toggle ${catEnabled?'toggle-on':''}`} onClick={()=>onCatVisibilityChange(!catEnabled)}><span/></button></div></div></section>{error&&<ErrorState message={error}/>}<p className="success-text profile-status" role="status">{success}</p>
    </div>
    <div className="profile-column">
     <AccountSettings user={user} onUpdate={onUpdate} isBusy={busy} pendingLockRef={requestPending} onPendingChange={value=>setPending(value?'account':null)}/>
     <PwaSupport/>
     <button className="pwa-install" type="button" onClick={()=>window.dispatchEvent(new Event('pary-show-update'))}>Что нового в «Парах»</button><p className="helper"><Link href="/privacy">О данных и конфиденциальности</Link></p>
     <AccountDeletion user={user} onDeleted={onLogout}/>{user.role==='admin'&&<Link className="admin-link" href="/admin"><Shield size={20}/> Управление расписанием <ChevronRight size={18}/></Link>}
     <button className="logout-button" aria-busy={pending==='logout'} disabled={busy} onClick={logout}><LogOut size={19}/> {pending==='logout'?'Подождите…':'Выйти из профиля'}</button>
     <p className="profile-footer">пары. <span>Версия 1.0 · Время UTC+12</span></p>
    </div>
   </div>
 </section>;
}

