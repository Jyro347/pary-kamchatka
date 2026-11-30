import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'Пары — расписание колледжа', short_name: 'Пары', description: 'Расписание, изменения и личная посещаемость студентов IT-колледжа.', lang: 'ru', start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait-primary', background_color: '#0b0d10', theme_color: '#0b0d10',
    icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
  };
}
