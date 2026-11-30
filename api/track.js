import { getBdDateInfo, recordVisit, sendTelegramAlert } from './_statsStore.js';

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

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const ip = extractClientIp(req);
    const source = body.source || 'Web Browser';
    const uni = body.uni || 'DU';
    const pathUrl = body.path || '/';
    const ua = body.ua || req.headers['user-agent'] || 'Unknown';
    const screen = body.screen || '';
    const tz = body.tz || '';
    const referrer = body.referrer || '';
    const city = req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : '';
    const country = req.headers['x-vercel-ip-country'] || '';
    const locationText = [city, country].filter(Boolean).join(', ');

    const { dateKey, formattedTime } = getBdDateInfo();
    const stats = recordVisit({ dateKey, ip, source, uni, ua });

    const isWebView = String(source).toLowerCase().includes('webview') || String(source).toLowerCase().includes('android');
    const platformIcon = isWebView ? '📱' : '🌐';

    const message = [
      `🔔 <b>নতুন ভিজিটর এলার্ট (BD Admission)</b>`,
      ``,
      `🌍 <b>আইপি এড্রেস:</b> <code>${escapeHtml(ip)}</code>${locationText ? ` (${escapeHtml(locationText)})` : ''}`,
      `${platformIcon} <b>প্ল্যাটফর্ম:</b> ${escapeHtml(source)}`,
      `🎓 <b>ইউনিভার্সিটি:</b> ${escapeHtml(uni)} (<code>${escapeHtml(pathUrl)}</code>)`,
      `🕒 <b>সময়:</b> ${escapeHtml(formattedTime)}`,
      `📊 <b>আজকের ভিজিট:</b> মোট ${stats.totalVisits} বার (ইউনিক আইপি: ${stats.uniqueIpCount} টি)`,
      screen ? `📐 <b>স্ক্রিন:</b> ${escapeHtml(screen)}${tz ? ` (${escapeHtml(tz)})` : ''}` : '',
      referrer ? `↩️ <b>রেফারার:</b> ${escapeHtml(shortText(referrer, 160))}` : '',
      `🧭 <b>ডিভাইস:</b> ${escapeHtml(shortText(ua, 180))}`
    ].filter(Boolean).join('\n');

    const tgResult = await sendTelegramAlert(message);

    return res.status(200).json({
      ok: true,
      ip,
      dateKey,
      stats,
      telegramSent: tgResult.ok,
      telegramReason: tgResult.reason || ''
    });
  } catch (err) {
    return res.status(200).json({
      ok: false,
      error: String(err)
    });
  }
}
