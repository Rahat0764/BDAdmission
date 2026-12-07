import fs from 'fs';
import path from 'path';

const TMP_FILE = path.join('/tmp', 'bd_admission_daily_stats.json');

export function getBdDateInfo(now = new Date()) {
  const bdTimeStr = now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka' });
  const bdDate = new Date(bdTimeStr);
  const yyyy = bdDate.getFullYear();
  const mm = String(bdDate.getMonth() + 1).padStart(2, '0');
  const dd = String(bdDate.getDate()).padStart(2, '0');
  const dateKey = `${yyyy}-${mm}-${dd}`;
  const formattedTime = now.toLocaleString('bn-BD', {
    timeZone: 'Asia/Dhaka',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
  return { dateKey, formattedTime, bdDate };
}

function firstEnv(names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export function getTelegramConfig() {
  const botToken = firstEnv([
    'TELEGRAM_BOT_TOKEN',
    'BOT_TOKEN',
    'TG_BOT_TOKEN',
    'TELEGRAM_TOKEN',
    'VITE_TG_TOKEN'
  ]);
  const rawUsers = firstEnv([
    'TELEGRAM_CHAT_ID',
    'TELEGRAM_CHAT_IDS',
    'AUTHORIZED_USER_ID',
    'AUTHORIZED_USER_IDS',
    'TG_CHAT_ID',
    'TG_CHAT_IDS',
    'CHAT_ID',
    'CHAT_IDS',
    'VITE_TG_CHAT_ID'
  ]);
  const chatIds = rawUsers
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { botToken, chatIds };
}

export async function sendTelegramAlert(text) {
  const { botToken, chatIds } = getTelegramConfig();
  if (!botToken && chatIds.length === 0) {
    return { ok: false, sentCount: 0, failedCount: 0, reason: 'Missing Telegram bot token and chat id env vars' };
  }
  if (!botToken) {
    return { ok: false, sentCount: 0, failedCount: 0, reason: 'Missing Telegram bot token env var' };
  }
  if (chatIds.length === 0) {
    return { ok: false, sentCount: 0, failedCount: 0, reason: 'Missing Telegram chat id env var' };
  }

  const cleanToken = botToken.startsWith('bot') ? botToken.slice(3) : botToken;
  const url = `https://api.telegram.org/bot${cleanToken}/sendMessage`;

  let sentCount = 0;
  let failedCount = 0;
  let firstError = '';

  for (const chatId of chatIds) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true
        })
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.ok !== false) {
        sentCount += 1;
      } else {
        failedCount += 1;
        if (!firstError) firstError = data.description || `Telegram HTTP ${resp.status}`;
      }
    } catch (err) {
      failedCount += 1;
      if (!firstError) firstError = String(err);
    }
  }

  return {
    ok: sentCount > 0,
    sentCount,
    failedCount,
    reason: sentCount > 0 ? '' : firstError
  };
}

// Live GitHub download totals for the BDAdmissionApp releases, cached 60s
// so repeated downloads do not hammer the GitHub API. An optional
// GITHUB_TOKEN env var (read-only) raises the API rate limit; without it,
// unauthenticated calls from shared IPs can hit the 60/hour limit.
const GITHUB_RELEASES_URL = 'https://api.github.com/repos/Rahat0764/BDAdmissionApp/releases';
let githubStatsCache = { stats: null, at: 0 };
export async function getGithubDownloadStats() {
  const now = Date.now();
  if (githubStatsCache.stats !== null && now - githubStatsCache.at < 60000) {
    return githubStatsCache.stats;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'BDAdmission-download-tracker' };
    const token = (process.env.GITHUB_TOKEN || '').trim();
    if (token) headers.Authorization = `Bearer ${token}`;
    const resp = await fetch(GITHUB_RELEASES_URL, { headers, signal: controller.signal });
    if (!resp.ok) return null;
    const releases = await resp.json();
    let total = 0;
    const byVersion = [];
    for (const rel of releases || []) {
      let count = 0;
      for (const asset of rel.assets || []) count += asset.download_count || 0;
      total += count;
      const version = String(rel.tag_name || '').replace(/^app-/, '');
      if (version) byVersion.push({ version, count });
    }
    const stats = { total, byVersion };
    githubStatsCache = { stats, at: now };
    return stats;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getDownloadStats() {
  const store = readLocalStore();
  const dl = store.downloads || { total: 0, byApp: {}, byVersion: {}, ips: {}, days: {} };
  return {
    total: dl.total || 0,
    byApp: { ...(dl.byApp || {}) },
    byVersion: { ...(dl.byVersion || {}) },
    uniqueIpCount: Object.keys(dl.ips || {}).length
  };
}

function readLocalStore() {
  if (!globalThis.__bdAdmissionStats) {
    globalThis.__bdAdmissionStats = {};
  }
  try {
    if (fs.existsSync(TMP_FILE)) {
      const raw = fs.readFileSync(TMP_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      globalThis.__bdAdmissionStats = { ...parsed, ...globalThis.__bdAdmissionStats };
    }
  } catch (e) {}
  return globalThis.__bdAdmissionStats;
}

function writeLocalStore(store) {
  globalThis.__bdAdmissionStats = store;
  try {
    fs.writeFileSync(TMP_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (e) {}
}

export function recordVisit({ dateKey, ip, source, uni, ua }) {
  const store = readLocalStore();
  if (!store[dateKey]) {
    store[dateKey] = {
      totalVisits: 0,
      webVisits: 0,
      webviewVisits: 0,
      ips: {},
      unis: {}
    };
  }
  const dayData = store[dateKey];
  dayData.totalVisits += 1;
  if (String(source).toLowerCase().includes('webview') || String(source).toLowerCase().includes('android')) {
    dayData.webviewVisits += 1;
  } else {
    dayData.webVisits += 1;
  }
  const safeIp = ip || 'Unknown';
  dayData.ips[safeIp] = (dayData.ips[safeIp] || 0) + 1;
  if (uni) {
    dayData.unis[uni] = (dayData.unis[uni] || 0) + 1;
  }
  writeLocalStore(store);

  const uniqueIpCount = Object.keys(dayData.ips).length;
  return {
    totalVisits: dayData.totalVisits,
    uniqueIpCount,
    webVisits: dayData.webVisits,
    webviewVisits: dayData.webviewVisits,
    ipVisitsToday: dayData.ips[safeIp]
  };
}

export function recordDownload({ dateKey, ip, app, version }) {
  const store = readLocalStore();
  if (!store.downloads) {
    store.downloads = { total: 0, byApp: {}, byVersion: {}, ips: {}, days: {} };
  }
  const dl = store.downloads;
  dl.total += 1;
  const safeApp = app || 'unknown';
  dl.byApp[safeApp] = (dl.byApp[safeApp] || 0) + 1;
  if (version) dl.byVersion[version] = (dl.byVersion[version] || 0) + 1;
  const safeIp = ip || 'Unknown';
  dl.ips[safeIp] = (dl.ips[safeIp] || 0) + 1;
  if (dateKey) dl.days[dateKey] = (dl.days[dateKey] || 0) + 1;
  writeLocalStore(store);
  return {
    totalDownloads: dl.total,
    appDownloads: dl.byApp[safeApp],
    byApp: { ...dl.byApp },
    byVersion: { ...dl.byVersion },
    uniqueIpCount: Object.keys(dl.ips).length,
    ipDownloads: dl.ips[safeIp]
  };
}

export function getStatsForDate(dateKey) {
  const store = readLocalStore();
  const dayData = store[dateKey] || {
    totalVisits: 0,
    webVisits: 0,
    webviewVisits: 0,
    ips: {},
    unis: {}
  };
  const ipEntries = Object.entries(dayData.ips).sort((a, b) => b[1] - a[1]);
  return {
    dateKey,
    totalVisits: dayData.totalVisits,
    uniqueIpCount: ipEntries.length,
    webVisits: dayData.webVisits,
    webviewVisits: dayData.webviewVisits,
    topIps: ipEntries.slice(0, 15),
    unis: dayData.unis
  };
}
