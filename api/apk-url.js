export default function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate');
  const host = req.headers.host || 'bd-admission.vercel.app';
  res.status(200).json({
    url: `https://${host}/api/download`,
    versionCode: process.env.APK_VERSION_CODE ? parseInt(process.env.APK_VERSION_CODE, 10) : null,
    versionName: process.env.APK_VERSION_NAME || null,
    changelog: process.env.APK_CHANGELOG || ''
  });
}
