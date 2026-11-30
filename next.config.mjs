// Сборка: Next.js (Framework Preset = Next.js в настройках Vercel).
/** @type {import('next').NextConfig} */
const nextConfig = {
  // драйверы базы подключаются как есть, без сборки в бандл
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  poweredByHeader: false,
  async headers() {
    return [
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }, { key: 'Service-Worker-Allowed', value: '/' }] },
      { source: '/download/:file*.apk', headers: [{ key: 'Content-Type', value: 'application/vnd.android.package-archive' }, { key: 'Content-Disposition', value: 'attachment; filename="OrderFlow.apk"' }] },
    ];
  },
};
export default nextConfig;
