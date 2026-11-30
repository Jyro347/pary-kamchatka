import type { NextConfig } from 'next';
import { withWorkflow } from 'workflow/next';
const config: NextConfig = {
  poweredByHeader: false,
  experimental: {
    agentUpgrade: 'security',
  },
  serverExternalPackages: ['@libsql/client', 'unpdf'],
  async headers() { return [{ source: '/:path*', headers: [{key:'X-Content-Type-Options',value:'nosniff'}, {key:'Referrer-Policy',value:'same-origin'}, {key:'X-Frame-Options',value:'DENY'}]}, {source:'/sw.js',headers:[{key:'Cache-Control',value:'no-cache, no-store, must-revalidate'},{key:'Service-Worker-Allowed',value:'/'}]}]; }
};
export default withWorkflow(config);
