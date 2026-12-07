import { getBdDateInfo, recordDownload, sendTelegramAlert } from './_statsStore.js';

// Fallback only, used when the live GitHub count cannot be read.
// GitHub release download counts counted before this endpoint went live
// (v2.0.3: 20, v2.0.2: 3, v2.0.1: 3, v2.0.0: 4, checked 2026-12-07).
const GITHUB_DOWNLOAD_BASELINE = 30;

// Live GitHub total across all BDAdmissionApp releases, cached 60s so
// repeated downloads do not hammer the GitHub API. Returns null when
// the API cannot be reached (then the baseline fallback is used).
let githubTotalCache = { total: null, at: 0 };
async function getGithubDownloadTotal() {
  const now = Date.now();
  if (githubTotalCache.total !== null && now - githubTotalCache.at < 60000) {
    return githubTotalCache.total;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await fetch('https://api.github.com/repos/Rahat0764/BDAdmissionApp/releases', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BDAdmission-download-tracker' },
      signal: controller.signal
    });
    if (!resp.ok) return null;
    const releases = await resp.json();
    let total = 0;
    for (const rel of releases || []) {
      for (const asset of rel.assets || []) total += asset.download_count || 0;
    }
    githubTotalCache = { total, at: now };
    return total;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) {
    const first = Array.isArray(xff) ? xff[0] : String(xff).split(',')[0];
    if (first && first.trim()) return first.trim();
  }
  const realIp = req.headers['x-real-ip'] || req.headers['cf-connecting-ip'];
  if (realIp) return String(realIp).trim();
  return req.socket?.remoteAddress || 'Unknown';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function shortText(value, max = 180) {
  const text = String(value || '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// new = new app (v2, in-app DownloadManager), old = old app (v1, opens in
// browser), web = website Install App button. Without an explicit ?app=
// the download client is classified by user agent / referer; a plain
// browser open with no referer is treated as the old app (best effort).
function classifyApp(req) {
  const q = req.query || {};
  const explicit = String(q.app || '').toLowerCase();
  if (explicit === 'new' || explicit === 'old' || explicit === 'web') return explicit;
  const ua = String(req.headers['user-agent'] || '');
  const referer = String(req.headers['referer'] || req.headers['referrer'] || '');
  if (/androiddownloadmanager/i.test(ua)) return 'new';
  if (referer.includes('bd-admission.vercel.app')) return 'web';
  if (/chrome|firefox|safari|edg|opera/i.test(ua)) return 'old';
  return 'unknown';
}

const APP_LABELS = {
  new: 'নতুন অ্যাপ (v2)',
  old: 'পুরনো অ্যাপ (v1)',
  web: 'ওয়েবসাইট',
  unknown: 'অজানা'
};

export default async function handler(req, res) {
  const target = (process.env.APK_URL || '').trim();
  const version = process.env.APK_VERSION_NAME || '';
  const versionCode = process.env.APK_VERSION_CODE || '';
  if (!target) {
    return res.status(404).json({ ok: false, error: 'APK URL not configured' });
  }

  const redirect = () => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.writeHead(302, { Location: target });
    return res.end();
  };

  try {
    const app = classifyApp(req);
    const ip = extractClientIp(req);
    const ua = req.headers['user-agent'] || 'Unknown';
    const city = req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : '';
    const country = req.headers['x-vercel-ip-country'] || '';
    const locationText = [city, country].filter(Boolean).join(', ');
    const { dateKey, formattedTime } = getBdDateInfo();
    const stats = recordDownload({ dateKey, ip, app, version });
    const githubTotal = await getGithubDownloadTotal();
    // GitHub counts this download only after the redirect completes, so
    // the alert shows the live GitHub total including this download.
    const total = githubTotal !== null ? githubTotal + 1 : GITHUB_DOWNLOAD_BASELINE + stats.totalDownloads;
    const totalNote = githubTotal !== null
      ? 'GitHub live, এই ডাউনলোড সহ'
      : `GitHub ${GITHUB_DOWNLOAD_BASELINE} + এই লিংক দিয়ে ${stats.totalDownloads}`;
    const byApp = stats.byApp || {};

    const message = [
      `📥 <b>অ্যাপ ডাউনলোড এলার্ট (BD Admission)</b>`,
      ``,
      `📱 <b>অ্যাপ:</b> ${escapeHtml(APP_LABELS[app] || app)}`,
      version ? `🆕 <b>ভার্সন:</b> ${escapeHtml(version)}${versionCode ? ` (${escapeHtml(versionCode)})` : ''}` : '',
      `🌍 <b>আইপি এড্রেস:</b> <code>${escapeHtml(ip)}</code>${locationText ? ` (${escapeHtml(locationText)})` : ''}`,
      `🕒 <b>সময়:</b> ${escapeHtml(formattedTime)}`,
      `📊 <b>মোট ডাউনলোড:</b> ${total}টি (${escapeHtml(totalNote)})`,
      `📲 <b>এই লিংক দিয়ে:</b> নতুন ${byApp.new || 0} • পুরনো ${byApp.old || 0} • ওয়েব ${byApp.web || 0}`,
      `🧭 <b>ডিভাইস:</b> ${escapeHtml(shortText(ua, 180))}`
    ].filter(Boolean).join('\n');

    await sendTelegramAlert(message);
    return redirect();
  } catch (err) {
    // If logging or alerting fails, still let the download go through.
    return redirect();
  }
}
