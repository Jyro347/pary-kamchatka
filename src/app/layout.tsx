import type { Metadata, Viewport } from 'next';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '@fontsource-variable/golos-text';
import '@fontsource-variable/unbounded';
import './globals.css';
import './light-theme.css';
export const metadata:Metadata={title:'Пары — твой учебный ритм',description:'Расписание IT-колледжа, изменения, личные заметки и посещаемость.',applicationName:'Пары',appleWebApp:{capable:true,statusBarStyle:'black-translucent',title:'Пары'},icons:{icon:'/icons/icon-192.png',apple:'/icons/apple-touch-icon.png'},manifest:'/manifest.webmanifest'};
export const viewport:Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:'#0b0d10'};
const appearanceBootstrap = readFileSync(join(process.cwd(), 'public', 'appearance-init.js'), 'utf8');
export default function RootLayout({children}:{children:React.ReactNode}){
  return <html lang="ru" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: appearanceBootstrap }}/></head>
    <body>{children}</body>
  </html>;
}
