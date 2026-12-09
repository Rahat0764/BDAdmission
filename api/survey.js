import { getBdDateInfo, sendTelegramAlert } from './_statsStore.js';

// User survey (live through 10 Dec 2026): receives { stars, name, email, opinion }
// from the website floating card and delivers the evaluation to Telegram and,
// when RESEND_API_KEY is set, also by email so no submission is missed.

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

async function sendSurveyEmail({ stars, name, email, opinion, ip, locationText, formattedTime }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, skipped: true };
  const to = process.env.SURVEY_EMAIL_TO || 'rahat0764@gmail.com';
  const starText = '⭐'.repeat(stars) + '☆'.repeat(5 - stars);
  const html = [
    `<h2>নতুন সার্ভে মূল্যায়ন (BD Admission)</h2>`,
    `<p style="font-size:20px">${starText} <b>${stars}/5</b></p>`,
    `<p><b>নাম:</b> ${escapeHtml(name)}</p>`,
    `<p><b>ইমেইল:</b> ${email ? escapeHtml(email) : 'দেওয়া হয়নি'}</p>`,
    opinion ? `<p><b>মতামত:</b><br>${escapeHtml(opinion).replace(/\n/g, '<br>')}</p>` : '',
    `<p><b>আইপি এড্রেস:</b> ${escapeHtml(ip)}${locationText ? ` (${escapeHtml(locationText)})` : ''}</p>`,
    `<p><b>সময়:</b> ${escapeHtml(formattedTime)}</p>`
  ].filter(Boolean).join('\n');
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'BD Admission <onboarding@resend.dev>',
        to: [to],
        subject: `BD Admission মূল্যায়ন: ${stars}/5 - ${name}`,
        html
      })
    });
    return { ok: r.ok };
  } catch (err) {
    return { ok: false };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }
  try {
    const body = req.body || {};
    const stars = parseInt(body.stars, 10);
    const name = String(body.name || '').trim().slice(0, 60);
    const email = String(body.email || '').trim().slice(0, 120);
    const opinion = String(body.opinion || '').trim().slice(0, 2000);
    if (!(stars >= 1 && stars <= 5)) {
      return res.status(400).json({ ok: false, error: 'Invalid rating' });
    }
    if (!name) {
      return res.status(400).json({ ok: false, error: 'Name required' });
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ ok: false, error: 'Invalid email' });
    }

    const ip = extractClientIp(req);
    const city = req.headers['x-vercel-ip-city'] ? decodeURIComponent(req.headers['x-vercel-ip-city']) : '';
    const country = req.headers['x-vercel-ip-country'] || '';
    const locationText = [city, country].filter(Boolean).join(', ');
    const { formattedTime } = getBdDateInfo();
    const starText = '⭐'.repeat(stars) + '☆'.repeat(5 - stars);

    const message = [
      `📝 <b>নতুন সার্ভে মূল্যায়ন (BD Admission)</b>`,
      ``,
      `${starText} <b>${stars}/5</b>`,
      `👤 <b>নাম:</b> ${escapeHtml(name)}`,
      email ? `✉️ <b>ইমেইল:</b> ${escapeHtml(email)}` : `✉️ <b>ইমেইল:</b> দেওয়া হয়নি`,
      opinion ? `💬 <b>মতামত:</b> ${escapeHtml(opinion)}` : '',
      `🌍 <b>আইপি এড্রেস:</b> <code>${escapeHtml(ip)}</code>${locationText ? ` (${escapeHtml(locationText)})` : ''}`,
      `🕒 <b>সময়:</b> ${escapeHtml(formattedTime)}`
    ].filter(Boolean).join('\n');

    const [telegram, emailResult] = await Promise.all([
      sendTelegramAlert(message),
      sendSurveyEmail({ stars, name, email, opinion, ip, locationText, formattedTime })
    ]);
    const ok = telegram.ok || emailResult.ok;
    return res.status(ok ? 200 : 502).json({
      ok,
      telegram: telegram.ok,
      email: emailResult.ok,
      emailSkipped: !!emailResult.skipped
    });
  } catch (err) {
    return res.status(500).json({ ok: false, error: 'Survey failed' });
  }
}
