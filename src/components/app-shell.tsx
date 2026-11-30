'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bootstrap, Profile, Preferences } from '@/domain/types';
import { api, errorMessage } from '@/lib/api/client';
import { realtimeClient } from '@/lib/ws/realtime';
import { readScheduleSnapshot, clearScheduleSnapshots } from '@/lib/offline';
import { Welcome } from '@/components/onboarding/welcome';
import { RequiredLoginChange } from '@/components/onboarding/required-login-change';
import { ScheduleView } from '@/components/schedule/schedule-view';
import { AttendanceView } from '@/components/attendance/attendance-view';
import { ProfileView } from '@/components/profile/profile-view';
import { Loading, ErrorState } from '@/components/ui/states';
import { transitionUI } from '@/lib/ui/transition';
import { MotionSwap } from '@/components/ui/motion-swap';
import type { CSSProperties } from 'react';
import { PwaSupport } from '@/components/pwa/PwaSupport';
import { UpdateAnnouncement } from '@/components/updates/UpdateAnnouncement';
import { DesktopHeading, DesktopRail, studentNavigation, type StudentTab } from '@/components/layout/desktop-frame';
import { AppearanceSettings } from '@/components/appearance/appearance-settings';
import { setAppearance, useAppearance } from '@/components/appearance/use-appearance';
import type { Appearance } from '@/domain/appearance';
import '@/components/appearance/appearance.css';
import { CatAssistant } from '@/components/cat/cat-assistant';
import { setCatVisibility, useCatVisibility } from '@/components/cat/use-cat-visibility';
import '@/components/layout/desktop-app.css';
import '@/components/layout/desktop-secondary.css';
export function AppShell(){
 const [data,setData]=useState<Bootstrap|null>(null),[error,setError]=useState(''),[tab,setTab]=useState<'schedule'|'attendance'|'profile'>('schedule'),[offlineOnly,setOfflineOnly]=useState(false);
 const [attendanceActivation,setAttendanceActivation]=useState(0);
 const catUserId=data?.user?.id;
 const catEnabled=useCatVisibility(catUserId);
 const appearance=useAppearance(catUserId);
 function changeAppearance(value:Appearance){if(catUserId)transitionUI(()=>setAppearance(catUserId,value));}
 function changeCatVisibility(enabled:boolean){if(catUserId)setCatVisibility(catUserId,enabled);}
 const welcomeActive=useRef(false);
 const bootstrapVersion=useRef(0);
 useEffect(()=>{welcomeActive.current=!!data&&!data.user&&!offlineOnly;},[data,offlineOnly]);
 // Registration sets a session cookie before the user saves the recovery code.
 // Returning from another app must keep that one-time screen open. Also ignore
 // a background refresh that was already in flight when onboarding opened.
 const load=useCallback(()=>{
   const version=++bootstrapVersion.current;
   return api.bootstrap().then(next=>{
     if(welcomeActive.current||version!==bootstrapVersion.current)return;
     if(next.user?.loginChangeRequired)clearScheduleSnapshots();
     setError('');
     setData(next);
     setOfflineOnly(false);
   }).catch(err=>{
     if(welcomeActive.current||version!==bootstrapVersion.current)return;
     const snapshot=readScheduleSnapshot();
     if(snapshot){
       setData(current=>current?.user?.loginChangeRequired?current:{user:null,groups:[snapshot.group],preferences:null});
       setOfflineOnly(true);
     }else setError(errorMessage(err));
   });
 },[]);
 useEffect(()=>{void load();const online=()=>{if(!welcomeActive.current)void load();};const openProfile=()=>setTab('profile');window.addEventListener('online',online);window.addEventListener('focus',online);window.addEventListener('pary-open-profile',openProfile);return()=>{window.removeEventListener('online',online);window.removeEventListener('focus',online);window.removeEventListener('pary-open-profile',openProfile);};},[load]);
 const expired=useCallback(()=>{bootstrapVersion.current++;welcomeActive.current=true;realtimeClient.disconnect();clearScheduleSnapshots();setData(old=>old?{...old,user:null,preferences:null}:old);setOfflineOnly(false);setTab('schedule');},[]);
 function complete(user:Profile,preferences:Preferences){bootstrapVersion.current++;welcomeActive.current=false;if(user.loginChangeRequired)clearScheduleSnapshots();transitionUI(()=>{setData(old=>({user,preferences,groups:old?.groups||[]}));setOfflineOnly(false);},{kind:data?.user?'local':'screen'});}
 function navigate(id:StudentTab){transitionUI(()=>{setTab(id);if(id==='attendance')setAttendanceActivation(value=>value+1);},{kind:'local'});}
 async function changeGroup(groupId:string){const updated=await api.profile({groupId});complete(updated.user,updated.preferences);}
 if(!data)return <main className="app-loading"><span className="brand-mark">п</span>{error?<ErrorState message={error} onRetry={()=>void load()}/>:<Loading text="Открываем Пары…"/>}</main>;
 if(data.user?.loginChangeRequired)return <RequiredLoginChange key={data.user.id} currentLogin={data.user.login} onComplete={complete} onLogout={expired}/>;
 if(!data.user&&!offlineOnly)return <Welcome groups={data.groups} onComplete={complete}/>;
 const group=data.groups.find(g=>g.id===data.user?.groupId)||data.groups[0];
 return <main className="student-shell dc-shell" data-theme={appearance.theme} data-corners={appearance.corners}><PwaSupport registerOnly reminderUserId={!offlineOnly?data.user?.id:undefined}/>{data.user&&!offlineOnly&&<UpdateAnnouncement userId={data.user.id} onSchedule={()=>navigate('schedule')}/>}<DesktopRail user={data.user} group={group} tab={tab} offline={offlineOnly} onTab={navigate}/><div className="desktop-main-frame"><DesktopHeading tab={tab} group={group}/><MotionSwap motionKey={tab} axis="y" className="page-stage" keepMounted>{tab!=='schedule'&&<div className="app-wordmark"><span className="brand-mark">п</span><strong>Пары</strong><small>IT-колледж</small></div>}<div className={`student-content screen-${tab}`}>{tab==='schedule'||offlineOnly?<ScheduleView catEnabled={catEnabled} key={group.id} group={group} userId={data.user?.id} groups={data.groups} onGroup={()=>navigate('profile')} onGroupChange={!offlineOnly?changeGroup:undefined} onExpired={expired} offlineOnly={offlineOnly}/>:tab==='attendance'?<AttendanceView key={group.id} group={group} activation={attendanceActivation}/>:data.user&&data.preferences?<ProfileView key={data.user.id+data.user.groupId} user={data.user} groups={data.groups} preferences={data.preferences} appearanceSettings={<AppearanceSettings appearance={appearance} onChange={changeAppearance}/>} catEnabled={catEnabled} onCatVisibilityChange={changeCatVisibility} onUpdate={complete} onLogout={expired}/>:null}</div></MotionSwap></div>{!offlineOnly&&catUserId&&catEnabled&&<CatAssistant key={catUserId+':'+group.id} groupId={group.id} onHide={()=>changeCatVisibility(false)}/>}<nav className="bottom-nav" aria-label="Основная навигация" style={{'--nav-index':tab==='schedule'?0:tab==='attendance'?1:2} as CSSProperties}><div className="nav-light-track" aria-hidden="true"><div className="nav-light"><i/><b/></div></div>{studentNavigation.map(({id,label,icon:Icon})=><button key={id} aria-current={tab===id?'page':undefined} disabled={offlineOnly&&id!=='schedule'} className={tab===id?'nav-active':''} onClick={()=>navigate(id)}><Icon size={22}/><span>{label}</span></button>)}</nav></main>;
}


