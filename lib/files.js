// Council: attachments. Uploads, downloads from the web, PDF rendering, video contact sheets.
// Author: Vugar Safarzada
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { renderMarkdown, escapeHtml } from '../public/shared/markdown.js';
import { LANGS } from '../public/shared/catalog.js';
import { MAX_UPLOAD, BOSS, CodedError } from './config.js';

const TYPES = {
  png: ['image/png', 'image'], jpg: ['image/jpeg', 'image'], jpeg: ['image/jpeg', 'image'], gif: ['image/gif', 'image'],
  webp: ['image/webp', 'image'], avif: ['image/avif', 'image'], svg: ['image/svg+xml', 'image'],
  pdf: ['application/pdf', 'pdf'],
  mp3: ['audio/mpeg', 'audio'], m4a: ['audio/mp4', 'audio'], wav: ['audio/wav', 'audio'], ogg: ['audio/ogg', 'audio'], flac: ['audio/flac', 'audio'],
  mp4: ['video/mp4', 'video'], mov: ['video/quicktime', 'video'], webm: ['video/webm', 'video'], m4v: ['video/mp4', 'video'],
  txt: ['text/plain; charset=utf-8', 'text'], md: ['text/plain; charset=utf-8', 'text'], csv: ['text/plain; charset=utf-8', 'text'],
  json: ['text/plain; charset=utf-8', 'text'],
};

export const extOf = (name) => path.extname(name).slice(1).toLowerCase();
export const typeOf = (name) => {
  const [mime, kind] = TYPES[extOf(name)] ?? ['application/octet-stream', 'file'];
  return { mime, kind };
};

export function cleanName(name, fallback = 'file') {
  const base = path.basename(String(name || '').replaceAll('\\', '/')).normalize('NFC');
  const safe = base.replace(/\s*:\s+/g, ' - ').replace(/[^\p{L}\p{N}._ ()-]/gu, '_').replace(/^\.+/, '').slice(-120).trim();
  return safe || fallback;
}

/** Stored names are random, so a file name sent by anyone never touches the disk path. */
const newPath = (dir, name) => {
  const ext = /^[a-z0-9]{1,8}$/.test(extOf(name)) ? `.${extOf(name)}` : '';
  const file = `${randomUUID().slice(0, 13)}${ext}`;
  return { file, full: path.join(dir, file) };
};

const describe = (name, file, full) => ({ file, name, ...typeOf(name), size: fs.statSync(full).size });

const limiter = (max) => {
  let total = 0;
  return new Transform({
    transform(chunk, _, done) {
      total += chunk.length;
      done(total > max ? new CodedError('too_large', { status: 413 }) : null, chunk);
    },
  });
};

export async function saveStream(dir, rawName, stream, max = MAX_UPLOAD) {
  // Breaking off an upload also breaks the connection, so a known size is refused while an answer is still possible.
  if (Number(stream.headers?.['content-length']) > max) throw new CodedError('too_large', { status: 413 });
  const name = cleanName(rawName);
  const { file, full } = newPath(dir, name);
  try {
    await pipeline(stream, limiter(max), fs.createWriteStream(full));
  } catch (error) {
    fs.rmSync(full, { force: true });
    throw error;
  }
  const attachment = describe(name, file, full);
  if (attachment.kind === 'video') attachment.frames = await contactSheet(full, dir).catch(() => null);
  return attachment;
}

export function saveText(dir, rawName, content) {
  const name = cleanName(rawName);
  const { file, full } = newPath(dir, name);
  fs.writeFileSync(full, content);
  return describe(name, file, full);
}

const run = (bin, args, timeout = 60_000) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

/** Agents cannot play video, so they get a sheet of nine frames to look at (needs ffmpeg). */
async function contactSheet(video, dir) {
  const seconds = parseFloat(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]));
  if (!(seconds > 0)) return null;
  const file = `${randomUUID().slice(0, 13)}.jpg`;
  await run('ffmpeg', ['-v', 'error', '-i', video, '-vf', `fps=${9 / seconds},scale=480:-2,tile=3x3`, '-frames:v', '1', path.join(dir, file)]);
  return file;
}

/** Poppler gives exact pages. Without it macOS can still draw the first page. */
export async function pdfText(file) {
  return run('pdftotext', ['-layout', file, '-']).catch(() => '');
}

export async function pdfPages(file, first, count) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'council-page-'));
  try {
    await run('pdftoppm', ['-png', '-r', '90', '-f', String(first), '-l', String(first + count - 1), file, path.join(work, 'p')])
      .catch(() => run('sips', ['-s', 'format', 'png', file, '--out', path.join(work, 'p.png')]));
    const pages = fs.readdirSync(work).sort().map((name) => fs.readFileSync(path.join(work, name)));
    if (!pages.length) throw new Error('There is no such page.');
    return pages;
  } catch (error) {
    throw new Error(error.code === 'ENOENT' ? 'This computer has no tool to open PDF files (install poppler).' : 'The PDF page could not be opened.');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

const CHROMES = [
  process.env.COUNCIL_CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const PDF_CSS = `
@page{size:A4;margin:22mm 20mm}
*{box-sizing:border-box}
body{font:11pt/1.55 "Helvetica Neue",Arial,sans-serif;color:#080708;margin:0}
header{border-bottom:2px solid #fdc600;padding-bottom:10pt;margin-bottom:18pt}
header h1{font-size:22pt;line-height:1.2;margin:0 0 6pt}header p{margin:0;color:#4b494a;font-size:9.5pt}
h1{font-size:17pt}h2{font-size:14pt;margin-top:18pt}h3{font-size:12pt}h1,h2,h3,h4{break-after:avoid;line-height:1.3}
pre,blockquote,tr{break-inside:avoid}pre{background:#f7f4f3;padding:10pt;border-radius:4pt;white-space:pre-wrap;font-size:9pt}
code{font-family:Menlo,Consolas,monospace;font-size:.9em}blockquote{margin:0;padding-left:12pt;border-left:3pt solid #fdc600;color:#080708}
table{border-collapse:collapse;width:100%;font-size:9.5pt}th,td{border:1px solid #b2b6bd;padding:5pt 7pt;text-align:left;vertical-align:top}th{background:#e2e1e3}
p,ul,ol,pre,blockquote,.table-scroll{margin:0 0 10pt}a{color:#765d04}hr{border:0;border-top:1px solid #b2b6bd}`;

const CREDITS = { az: ['Müəllif', 'Hazırladı'], en: ['Author', 'Prepared by'], ru: ['Автор', 'Подготовил агент'] };

/** Renders escaped Markdown to PDF with a local Chromium browser. Throws if none is installed. */
export async function savePdf(dir, title, markdown, preparedBy, lang = 'az') {
  const chrome = CHROMES.find((p) => fs.existsSync(p));
  if (!chrome) throw new Error('no-browser');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'council-pdf-'));
  try {
    const { id, locale } = LANGS.find((l) => l.id === lang) ?? LANGS[1];
    const [author, prepared] = CREDITS[id];
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(new Date());
    const html = `<!doctype html><html lang="${id}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="author" content="${escapeHtml(BOSS.fullName)}"><title>${escapeHtml(title)}</title><style>${PDF_CSS}</style></head>
<body><header><h1>${escapeHtml(title)}</h1><p>${author}: ${escapeHtml(BOSS.fullName)}. ${prepared}: ${escapeHtml(preparedBy)}. ${date}</p></header>${renderMarkdown(markdown)}</body></html>`;
    const page = path.join(work, 'page.html');
    const out = path.join(work, 'out.pdf');
    fs.writeFileSync(page, html);
    await printPdf(chrome, work, page, out);
    const name = cleanName(`${title.slice(0, 80)}.pdf`);
    const { file, full } = newPath(dir, name);
    fs.copyFileSync(out, full);
    return describe(name, file, full);
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** Chrome sometimes stays alive after printing, so a finished file counts as success. */
function printPdf(chrome, work, page, out) {
  return new Promise((resolve, reject) => {
    const child = spawn(chrome, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      `--user-data-dir=${path.join(work, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, `file://${page}`,
    ], { stdio: 'ignore' });
    const done = () => {
      clearInterval(poll);
      clearTimeout(timer);
      if (fs.existsSync(out) && fs.statSync(out).size > 0) resolve();
      else reject(new Error('The PDF could not be rendered.'));
    };
    let last = -1;
    const poll = setInterval(() => {
      const size = fs.existsSync(out) ? fs.statSync(out).size : 0;
      if (size > 0 && size === last) child.kill();
      last = size;
    }, 500);
    const timer = setTimeout(() => child.kill('SIGKILL'), 45_000);
    child.on('error', (error) => { clearInterval(poll); clearTimeout(timer); reject(error); });
    child.on('exit', done);
  });
}

const blocked = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(ip, bits);
for (const [ip, bits] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) blocked.addSubnet(ip, bits, 'ipv6');

/** BlockList matches IPv4-mapped IPv6 addresses against the IPv4 rules on its own. */
export const isPrivateAddress = (ip) => !net.isIP(ip) || blocked.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

/** The address check happens inside `lookup`, so the address we check is the one we connect to. */
const safeLookup = (host, options, callback) => {
  dns.lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (addresses.some((a) => isPrivateAddress(a.address))) return callback(new Error('Local network addresses are not allowed.'));
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

const MIME_EXT = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'application/pdf': 'pdf', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/flac': 'flac',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
};

/** Opens a public web address and follows redirects. Addresses inside the local network are refused at every step. */
async function openUrl(address, accept, hops = 4) {
  const url = new URL(address);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https addresses work.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && isPrivateAddress(host)) throw new Error('Local network addresses are not allowed.');
  const client = url.protocol === 'https:' ? https : http;
  const response = await new Promise((resolve, reject) => {
    const request = client.get(url, { lookup: safeLookup, timeout: 20_000, headers: { 'user-agent': 'Mozilla/5.0 (compatible; Council/1.0)', accept } }, resolve);
    request.on('timeout', () => request.destroy(new Error('The site did not answer.')));
    request.on('error', reject);
  });
  if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
    response.resume();
    if (!hops) throw new Error('Too many redirects.');
    return openUrl(new URL(response.headers.location, url).href, accept, hops - 1);
  }
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error(`The site returned ${response.statusCode}.`);
  }
  return { url, response };
}

/** Reads a small text file from the public web. */
export async function fetchText(address, max = 1_000_000) {
  const { response } = await openUrl(address, 'text/plain, text/markdown, */*;q=0.5');
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      size += chunk.length;
      if (size > max) throw new Error('The file is too large.');
      chunks.push(chunk);
    }
  } finally {
    response.destroy();
  }
  return Buffer.concat(chunks).toString('utf8');
}

const MEDIA = new Set(['image', 'pdf', 'audio', 'video']);

const within = (file, root) => { try { return file.startsWith(fs.realpathSync(root) + path.sep); } catch { return false; } };

/**
 * Copies an image, PDF, audio or video file from disk into the chat, for example a screenshot an agent saved.
 * Only files inside `roots` are taken, and nothing from `hidden` (the data of the council) except what is inside `allowed`.
 * Relative paths start from `roots[0]`.
 */
export async function saveFromDisk(dir, { roots, hidden = null, allowed = null }, rawPath) {
  let real = null;
  try { real = fs.realpathSync(path.resolve(roots[0], String(rawPath ?? ''))); } catch { /* handled below */ }
  const inside = real && roots.some((root) => within(real, root)) && !(hidden && within(real, hidden) && !(allowed && within(real, allowed)));
  if (!inside || !fs.statSync(real).isFile()) throw new Error(`There is no such file. Save it inside ${roots.join(' or ')} first.`);
  if (!MEDIA.has(typeOf(real).kind)) throw new Error('Only images (png, jpg, gif, webp, avif, svg), PDF, audio and video files can be shared this way.');
  if (fs.statSync(real).size > MAX_UPLOAD) throw new CodedError('too_large', { status: 413 });
  return saveStream(dir, path.basename(real), fs.createReadStream(real));
}

/** Downloads an image, PDF, audio or video file from the public web. */
export async function saveFromUrl(dir, address) {
  const { url, response } = await openUrl(address, 'image/*,video/*,audio/*,application/pdf');
  const ext = MIME_EXT[(response.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()];
  if (!ext) {
    response.destroy();
    throw new Error('This address is not an image, PDF, audio or video file.');
  }
  let base = 'file';
  try { base = decodeURIComponent(url.pathname.split('/').pop() || base); } catch { /* keep the default */ }
  try {
    return await saveStream(dir, `${base.replace(/\.[a-z0-9]{1,5}$/i, '').slice(0, 80) || 'file'}.${ext}`, response);
  } finally {
    response.destroy();
  }
}
