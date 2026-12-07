import {
  getBdDateInfo,
  getDownloadStats,
  getGithubDownloadStats,
  getStatsForDate,
  getTelegramConfig
} from './_statsStore.js';

// Telegram webhook for the BDAdmission Alert bot.
// Commands (only for chats listed in the Telegram env vars):
//   /downloads - GitHub live total + per-version counts + endpoint split
//   /visits    - today's visit stats
// GET ?action=setup registers the webhook + commands using the env token,
// so no token ever needs to be pasted in chat. Setup only works on the
// production host.

const COMMANDS = [
  { command: 'downloads', description: 'অ্যাপ ডাউনলোড সংখ্যা দেখুন' },
  { command: 'visits', description: 'আজকের ভিজিট সংখ্যা দেখুন' }
];

const KEYBOARD = {
  keyboard: [[{ text: '/downloads' }, { text: '/visits' }]],
  resize_keyboard: true,
  is_persistent: true
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function botApiUrl() {
  const { botToken } = getTelegramConfig();
  if (!botToken) return null;
  const cleanToken = botToken.startsWith('bot') ? botToken.slice(3) : botToken;
  return `https://api.telegram.org/bot${cleanToken}`;
}

async function sendReply(chatId, text) {
  const base = botApiUrl();
  if (!base) return { ok: false };
  try {
    const resp = await fetch(`${base}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: KEYBOARD
      })
    });
    return await resp.json().catch(() => ({}));
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

function helpText() {
  return [
    `🤖 <b>BD Admission বট</b>`,
    ``,
    `নিচের বাটন চাপুন বা লিখুন:`,
    `/downloads - অ্যাপ ডাউনলোড সংখ্যা (GitHub live)`,
    `/visits - আজকের ভিজিট সংখ্যা`
  ].join('\n');
}

async function downloadsText() {
  const stats = await getGithubDownloadStats();
  const endpoint = getDownloadStats();
  if (!stats) {
    return [
      `⚠️ <b>GitHub থেকে লাইভ সংখ্যা আনা যায়নি</b> (API limit হতে পারে)।`,
      `একটু পরে আবার /downloads লিখুন।`,
      ``,
      `📲 <b>এই লিংক দিয়ে (এই deploy এর পর থেকে):</b> নতুন ${endpoint.byApp.new || 0} • পুরনো ${endpoint.byApp.old || 0} • ওয়েব ${endpoint.byApp.web || 0}`
    ].join('\n');
  }
  const lines = [
    `📥 <b>অ্যাপ ডাউনলোড (BD Admission)</b>`,
    ``,
    `📊 <b>মোট ডাউনলোড:</b> ${stats.total}টি (GitHub live)`,
    ...stats.byVersion.map((v) => `• ${escapeHtml(v.version)}: ${v.count}টি`),
    ``,
    `📲 <b>এই লিংক দিয়ে (এই deploy এর পর থেকে):</b> নতুন ${endpoint.byApp.new || 0} • পুরনো ${endpoint.byApp.old || 0} • ওয়েব ${endpoint.byApp.web || 0}`
  ];
  return lines.join('\n');
}

function visitsText() {
  const { dateKey, formattedTime } = getBdDateInfo();
  const s = getStatsForDate(dateKey);
  const top = (s.topIps || []).slice(0, 5);
  const lines = [
    `👀 <b>আজকের ভিজিট (BD Admission)</b>`,
    ``,
    `📅 <b>তারিখ:</b> ${escapeHtml(dateKey)}`,
    `🕒 <b>সময়:</b> ${escapeHtml(formattedTime)}`,
    `👥 <b>মোট ভিজিট:</b> ${s.totalVisits}টি`,
    `🌐 <b>আলাদা আইপি:</b> ${s.uniqueIpCount}টি`,
    `💻 <b>ওয়েব:</b> ${s.webVisits}টি • 📱 <b>অ্যাপ:</b> ${s.webviewVisits}টি`
  ];
  if (top.length > 0) {
    lines.push(``, `🔝 <b>সবচেয়ে বেশি ভিজিট করা আইপি:</b>`);
    for (const [ip, count] of top) {
      lines.push(`• <code>${escapeHtml(ip)}</code>: ${count} বার`);
    }
  }
  lines.push(``, `ℹ️ ভিজিট সংখ্যা সার্ভারের হিসেব, redeploy হলে reset হয়।`);
  return lines.join('\n');
}

async function setupWebhook(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (host !== 'bd-admission.vercel.app') {
    return { ok: false, error: 'setup only on bd-admission.vercel.app' };
  }
  const base = botApiUrl();
  if (!base) return { ok: false, error: 'Missing Telegram bot token env var' };
  const call = async (method, body) => {
    try {
      const resp = await fetch(`${base}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return await resp.json().catch(() => ({}));
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  };
  const webhook = await call('setWebhook', { url: `https://${host}/api/telegram` });
  const commands = await call('setMyCommands', { commands: COMMANDS });
  return { ok: !!(webhook && webhook.ok), webhook, commands };
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const q = req.query || {};
    if (q.action === 'setup') {
      const result = await setupWebhook(req);
      return res.status(result.ok ? 200 : 400).json(result);
    }
    return res.status(200).json({
      ok: true,
      usage: 'Telegram webhook: POST bot updates here. GET ?action=setup registers the webhook and commands.'
    });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  }
  try {
    const update = req.body || {};
    const msg = update.message || {};
    const chatId = msg.chat ? String(msg.chat.id) : '';
    const { chatIds } = getTelegramConfig();
    if (!chatId || !chatIds.includes(chatId)) {
      return res.status(200).json({ ok: true, ignored: true });
    }
    const text = String(msg.text || '').trim();
    if (text.startsWith('/downloads')) {
      await sendReply(chatId, await downloadsText());
    } else if (text.startsWith('/visits')) {
      await sendReply(chatId, visitsText());
    } else {
      await sendReply(chatId, helpText());
    }
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(200).json({ ok: true, error: String(e) });
  }
}
