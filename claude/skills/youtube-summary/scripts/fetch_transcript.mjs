#!/usr/bin/env node
// YouTube 자막·메타데이터 수집기 (Claude Code 플러그인용, Node.js 18+ / 외부 패키지 없음)
//
// 사용법:
//   node fetch_transcript.mjs <유튜브 URL> [옵션]
//
// 옵션:
//   --out <파일>                  결과 저장 위치 (기본: OS 임시 폴더/claude-yt-transcripts/<ID>.txt)
//   --lang <코드>                 원어 자막이 없을 때 선호할 언어 (기본: ko)
//   --cookies-from-browser <이름>  yt-dlp에 브라우저 쿠키 사용 (chrome, edge, firefox …) — 차단(429) 시 재시도용
//   --method <auto|api|ytdlp>     수집 방법 강제 (기본: auto = 내부 API → 실패 시 yt-dlp)
//   --stdout                      자막 전체를 표준 출력에도 출력
//   --json                        결과를 JSON으로 출력 (자막 포함)
//
// 종료 코드:
//   0 성공 / 2 자막 없음 / 3 비공개·연령 제한·회원 전용·삭제 / 4 요청 차단(429, 봇 확인) / 1 기타 오류

import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

// ───────────────────────── 인자 ─────────────────────────
function parseArgs(argv) {
  const opts = { lang: 'ko', method: 'auto', stdout: false, json: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opts.out = argv[++i];
    else if (a === '--lang') opts.lang = argv[++i];
    else if (a === '--cookies-from-browser') opts.cookies = argv[++i];
    else if (a === '--method') opts.method = argv[++i];
    else if (a === '--stdout') opts.stdout = true;
    else if (a === '--json') opts.json = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else rest.push(a);
  }
  opts.url = rest[0];
  return opts;
}

// ───────────────────────── 오류 분류 ─────────────────────────
class FetchError extends Error {
  constructor(kind, message, detail = '') {
    super(message);
    this.kind = kind; // NO_SUBS | PRIVATE | AGE | MEMBERS | UNAVAILABLE | BLOCKED | NEED_FALLBACK | OTHER
    this.detail = detail;
  }
}

const EXIT = { NO_SUBS: 2, PRIVATE: 3, AGE: 3, MEMBERS: 3, UNAVAILABLE: 3, BLOCKED: 4 };
const RANK = { BLOCKED: 6, AGE: 5, PRIVATE: 5, MEMBERS: 5, UNAVAILABLE: 4, NO_SUBS: 3, OTHER: 1, NEED_FALLBACK: 0 };

function classify(text = '') {
  const t = String(text);
  if (/HTTP Error 429|Too Many Requests|not a bot|confirm you.?re not a bot|unusual traffic|recaptcha|rate.?limit/i.test(t)) return 'BLOCKED';
  if (/confirm your age|age.?restrict|inappropriate for some users|연령/i.test(t)) return 'AGE';
  if (/members.?only|join this channel|회원 전용/i.test(t)) return 'MEMBERS';
  if (/private video|video is private|비공개/i.test(t)) return 'PRIVATE';
  if (/unavailable|not available|has been removed|does not exist|terminated|삭제/i.test(t)) return 'UNAVAILABLE';
  return 'OTHER';
}

// ───────────────────────── URL ─────────────────────────
export function videoIdFrom(input) {
  if (!input) throw new FetchError('OTHER', '유튜브 URL을 입력하세요.');
  const raw = input.trim();
  if (/^[\w-]{11}$/.test(raw)) return raw;
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); }
  catch { throw new FetchError('OTHER', '올바른 URL이 아닙니다: ' + raw); }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = /^\/(?:shorts|live|embed|v|e)\/([^/?#]+)/.exec(url.pathname)?.[1] ?? null;
  }
  if (!/^[\w-]{11}$/.test(id ?? '')) throw new FetchError('OTHER', '영상 한 편의 유튜브 주소가 필요합니다: ' + raw);
  return id;
}

// ───────────────────────── 시간 포맷 ─────────────────────────
function clock(sec, forceHours = false) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad = n => String(n).padStart(2, '0');
  return (h || forceHours) ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function parseClock(str) {
  const parts = str.split(':').map(Number);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function chaptersFromDescription(desc = '') {
  const out = [];
  for (const line of desc.split(/\r?\n/)) {
    const m = /^\s*[\-•*▶►]?\s*\(?\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\)?\s*[-–—:|.)]?\s*(.+?)\s*$/.exec(line)
      || /^\s*(.+?)\s*[-–—:|]?\s*\(?((?:\d{1,2}:)?\d{1,2}:\d{2})\)?\s*$/.exec(line);
    if (!m) continue;
    const [time, title] = /\d:\d{2}/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    if (title && title.length < 200) out.push({ start: parseClock(time), title });
  }
  // 유튜브 챕터 규칙: 0:00 부터 시작, 오름차순, 3개 이상
  if (out.length >= 2 && out[0].start === 0 && out.every((c, i) => i === 0 || c.start > out[i - 1].start)) return out;
  return [];
}

// ───────────────────────── 언어 이름 ─────────────────────────
function langName(code) {
  try { return new Intl.DisplayNames(['ko'], { type: 'language' }).of(code) || code; }
  catch { return code; }
}
const base = code => String(code || '').toLowerCase().replace(/-orig$/, '').split(/[-_]/)[0];

// ───────────────────────── 자막 선택 ─────────────────────────
// tracks: [{ lang, kind: 'manual'|'auto', name, ref }]
// translations: 자동 번역 가능한 언어 코드 목록 (마지막 수단)
function chooseTrack(tracks, originalLang, preferLang, translations = []) {
  const manual = tracks.filter(t => t.kind === 'manual');
  const auto = tracks.filter(t => t.kind === 'auto');
  const orig = originalLang ? base(originalLang) : (auto.length === 1 ? base(auto[0].lang) : null);
  const pick = (list, reason, extra = {}) => list.length ? { ...list[0], reason, ...extra } : null;

  if (orig) {
    const r = pick(manual.filter(t => base(t.lang) === orig), '사람이 올린 원어 자막', { original: true })
      || pick(auto.filter(t => base(t.lang) === orig), '자동 생성 원어 자막', { original: true });
    if (r) return r;
  } else if (manual.length === 1) {
    return pick(manual, '사람이 올린 자막 (원어 여부 확인 불가)', { original: null });
  }
  // 그 외 언어: 선호 언어 → 영어 → 아무거나 (수동 우선)
  const order = [base(preferLang), 'en'];
  for (const kind of [manual, auto]) {
    for (const l of order) {
      const r = pick(kind.filter(t => base(t.lang) === l), (kind === manual ? '사람이 올린' : '자동 생성') + ' 다른 언어 자막', { original: false });
      if (r) return r;
    }
    const r = pick(kind, (kind === manual ? '사람이 올린' : '자동 생성') + ' 다른 언어 자막', { original: false });
    if (r) return r;
  }
  // 최후 수단: 자동 번역
  if (translations.length) {
    const target = translations.find(l => base(l) === base(preferLang)) || translations.find(l => base(l) === 'en') || translations[0];
    return { lang: target, kind: 'translated', name: langName(target), reason: '자동 번역 자막 (오역 가능, 최후 수단)', translated: true, original: false };
  }
  return null;
}

// ───────────────────────── 자막 본문 파싱 ─────────────────────────
function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function parseCaptionBody(body) {
  const text = body.trim();
  const segs = [];
  if (text.startsWith('{')) {
    const data = JSON.parse(text);
    for (const ev of data.events || []) {
      if (!ev.segs) continue;
      const t = ev.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim();
      if (t) segs.push({ start: (ev.tStartMs || 0) / 1000, dur: (ev.dDurationMs || 0) / 1000, text: t });
    }
  } else {
    for (const m of text.matchAll(/<text\b[^>]*\bstart="([\d.]+)"(?:[^>]*\bdur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g))
      segs.push({ start: +m[1], dur: +(m[2] || 0), text: decodeEntities(m[3].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() });
    if (!segs.length)
      for (const m of text.matchAll(/<p\b[^>]*\bt="(\d+)"(?:[^>]*\bd="(\d+)")?[^>]*>([\s\S]*?)<\/p>/g))
        segs.push({ start: +m[1] / 1000, dur: +(m[2] || 0) / 1000, text: decodeEntities(m[3].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() });
  }
  return segs.filter(s => s.text && !/^\[(음악|Music|박수|Applause)\]$/i.test(s.text));
}

// 짧은 조각을 읽기 좋은 줄로 묶음 (각 줄 = 실제 첫 조각의 시작 시각)
function groupLines(segs, maxSpan = 15, minSpan = 5) {
  const lines = [];
  let cur = null;
  for (const s of segs) {
    if (cur && cur.text.endsWith(s.text)) continue; // 자동 자막 중복 제거
    const span = cur ? s.start - cur.start : 0;
    const sentenceEnd = cur && /[.?!。？！…]["')\]]?$/.test(cur.text);
    if (!cur || span >= maxSpan || (sentenceEnd && span >= minSpan)) {
      cur = { start: s.start, text: s.text };
      lines.push(cur);
    } else cur.text += ' ' + s.text;
  }
  return lines;
}

// ───────────────────────── 방법 A: 유튜브 내부 API (youtube-transcript-api 와 같은 방식) ─────────────────────────
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function http(url, init = {}) {
  let res;
  try {
    res = await fetch(url, { ...init, headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1; SOCS=CAI', ...(init.headers || {}) }, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new FetchError('NEED_FALLBACK', '네트워크 오류: ' + e.message);
  }
  if (res.status === 429) throw new FetchError('BLOCKED', '유튜브가 요청을 막았습니다 (HTTP 429).');
  return res;
}

async function viaApi(id) {
  const page = await http(`https://www.youtube.com/watch?v=${id}&hl=en&bpctr=9999999999&has_verified=1`);
  const html = await page.text();
  if (/g-recaptcha|www\.google\.com\/sorry/.test(html)) throw new FetchError('BLOCKED', '유튜브가 봇 확인(reCAPTCHA)을 요구합니다.');
  const key = /"INNERTUBE_API_KEY":\s*"([\w-]+)"/.exec(html)?.[1];
  if (!key) throw new FetchError('NEED_FALLBACK', '영상 페이지에서 API 키를 찾지 못했습니다.');

  // 영상 페이지의 메타데이터 (업로드일·설명란)
  let pageData = {};
  const m = /ytInitialPlayerResponse\s*=\s*(\{.+?\})\s*;\s*(?:var\s|<\/script>)/s.exec(html);
  if (m) { try { pageData = JSON.parse(m[1]); } catch { /* 무시 */ } }

  const res = await http(`https://www.youtube.com/youtubei/v1/player?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38' } }, videoId: id })
  });
  const data = await res.json().catch(() => ({}));
  const ps = data.playabilityStatus || pageData.playabilityStatus || {};
  if (ps.status && ps.status !== 'OK') {
    const reason = [ps.reason, ps.messages?.join(' '), ps.errorScreen?.playerErrorMessageRenderer?.subreason?.simpleText].filter(Boolean).join(' ');
    const kind = classify(reason + ' ' + ps.status);
    throw new FetchError(kind === 'OTHER' ? 'UNAVAILABLE' : kind, '재생할 수 없는 영상입니다: ' + (reason || ps.status));
  }

  const vd = { ...(pageData.videoDetails || {}), ...(data.videoDetails || {}) };
  const mf = pageData.microformat?.playerMicroformatRenderer || {};
  const description = vd.shortDescription || mf.description?.simpleText || '';
  const meta = {
    id, url: `https://www.youtube.com/watch?v=${id}`,
    title: vd.title || mf.title?.simpleText || '',
    channel: vd.author || mf.ownerChannelName || '',
    duration: Number(vd.lengthSeconds || mf.lengthSeconds || 0),
    uploadDate: (mf.publishDate || mf.uploadDate || '').slice(0, 10),
    description,
    chapters: chaptersFromDescription(description),
    chaptersSource: 'description'
  };

  const tl = data.captions?.playerCaptionsTracklistRenderer || pageData.captions?.playerCaptionsTracklistRenderer;
  const tracks = (tl?.captionTracks || []).map(t => ({
    lang: t.languageCode, kind: t.kind === 'asr' ? 'auto' : 'manual',
    name: t.name?.simpleText || t.name?.runs?.map(r => r.text).join('') || t.languageCode,
    ref: t.baseUrl, translatable: !!t.isTranslatable
  }));
  const translatable = tracks.find(t => t.translatable);
  const translations = translatable ? (tl?.translationLanguages || []).map(l => l.languageCode) : [];
  // 원어 판별: 다국어 더빙 영상은 음성 트랙마다 자동 자막이 생기므로 원본 음성 트랙(ID 끝 ".4")을 기준으로 삼음
  const audioIds = (tl?.audioTracks || []).map(a => a.audioTrackId).filter(Boolean);
  const origAudio = audioIds.find(a => /\.4$/.test(a));
  const autos = tracks.filter(t => t.kind === 'auto');
  const originalLang = vd.defaultAudioLanguage || (origAudio ? origAudio.split('.')[0] : null)
    || (autos.length === 1 ? autos[0].lang : null);
  return { meta, tracks, translations, translatable, originalLang, method: 'YouTube 내부 API (youtube-transcript-api 방식)' };
}

async function downloadApiTrack(choice, ctx) {
  let url = choice.translated ? ctx.translatable.ref : choice.ref;
  if (/[?&]exp=xpe/.test(url)) throw new FetchError('NEED_FALLBACK', '이 영상의 자막 주소는 PO 토큰이 필요합니다.');
  url = url.replace(/&fmt=[^&]*/g, '') + '&fmt=json3' + (choice.translated ? `&tlang=${encodeURIComponent(choice.lang)}` : '');
  const res = await http(url);
  const body = await res.text();
  if (!body.trim()) throw new FetchError('NEED_FALLBACK', '자막 응답이 비어 있습니다.');
  return parseCaptionBody(body);
}

// ───────────────────────── 방법 B: yt-dlp ─────────────────────────
function findYtDlp() {
  const exe = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const candidates = [];
  if (process.env.YT_DLP) candidates.push(process.env.YT_DLP);
  for (const d of (process.env.PATH || '').split(delimiter)) if (d) candidates.push(join(d, exe));
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const links = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links');
    candidates.push(join(links, exe));
    const pk = join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    try { for (const n of readdirSync(pk)) if (/^yt-dlp\.yt-dlp/i.test(n)) candidates.push(join(pk, n, exe)); } catch { /* 없음 */ }
  }
  candidates.push(join(homedir(), '.codex', 'skills', 'clipgrab-video-subtitles', 'scripts', 'tools', exe));
  for (const c of candidates) { try { if (existsSync(c) && statSync(c).isFile()) return c; } catch { /* 다음 */ } }
  return null;
}

async function ytdlp(args, opts) {
  const bin = findYtDlp();
  if (!bin) throw new FetchError('OTHER', 'yt-dlp를 찾지 못했습니다. 설치: winget install yt-dlp.yt-dlp (또는 pip install yt-dlp)');
  const common = ['--ignore-config', '--no-playlist', '--no-warnings', '--socket-timeout', '20', '--js-runtimes', 'node:' + process.execPath];
  if (opts.cookies) common.push('--cookies-from-browser', opts.cookies);
  try {
    const { stdout } = await exec(bin, [...common, ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 180000, windowsHide: true, encoding: 'utf8' });
    return stdout;
  } catch (e) {
    const msg = (e.stderr || e.message || '').trim();
    // --js-runtimes 를 모르는 옛 버전이면 옵션 없이 재시도
    if (/no such option.*js-runtimes/i.test(msg)) {
      const i = common.indexOf('--js-runtimes'); common.splice(i, 2);
      const { stdout } = await exec(bin, [...common, ...args], { maxBuffer: 64 * 1024 * 1024, timeout: 180000, windowsHide: true, encoding: 'utf8' });
      return stdout;
    }
    const kind = classify(msg);
    throw new FetchError(kind, 'yt-dlp 실패: ' + msg.split('\n').filter(l => /ERROR/.test(l)).join(' ').slice(0, 600) || msg.slice(-600));
  }
}

async function viaYtDlp(id, opts) {
  const info = JSON.parse(await ytdlp(['--skip-download', '--dump-single-json', '--', `https://www.youtube.com/watch?v=${id}`], opts));
  const description = info.description || '';
  const ytChapters = (info.chapters || []).map(c => ({ start: Math.floor(c.start_time || 0), title: c.title }));
  const meta = {
    id, url: `https://www.youtube.com/watch?v=${id}`,
    title: info.title || '', channel: info.channel || info.uploader || '',
    duration: Number(info.duration || 0),
    uploadDate: info.upload_date ? `${info.upload_date.slice(0, 4)}-${info.upload_date.slice(4, 6)}-${info.upload_date.slice(6, 8)}` : '',
    description,
    chapters: ytChapters.length ? ytChapters : chaptersFromDescription(description),
    chaptersSource: ytChapters.length ? 'youtube' : 'description'
  };
  const skip = k => /^live_chat$|^rechat$/i.test(k);
  const tracks = [];
  for (const [lang, list] of Object.entries(info.subtitles || {})) if (!skip(lang)) tracks.push({ lang, kind: 'manual', name: list?.[0]?.name || lang, ref: lang });
  const autoKeys = Object.keys(info.automatic_captions || {}).filter(k => !skip(k));
  // 자동 자막 중 원어(ASR)는 "-orig" 접미사 또는 info.language 로 식별, 나머지는 자동 번역
  // 다국어 더빙 영상은 "-orig" 가 여러 개일 수 있으므로 info.language(원본 음성 언어)를 우선 기준으로 삼음
  const origs = autoKeys.filter(k => k.endsWith('-orig'));
  const L = info.language ? base(info.language) : null;
  const origKey = (L && (origs.find(k => base(k) === L) || autoKeys.find(k => k.toLowerCase() === L) || autoKeys.find(k => base(k) === L)))
    || (!L && origs.length === 1 ? origs[0] : null);
  if (origKey) tracks.push({ lang: origKey, kind: 'auto', name: langName(base(origKey)), ref: origKey });
  const translations = autoKeys.filter(k => k !== origKey && !k.endsWith('-orig'));
  return { meta, tracks, translations, originalLang: info.language || (origKey ? base(origKey) : null), method: 'yt-dlp' };
}

async function downloadYtDlpTrack(choice, id, opts) {
  const dir = await mkdtemp(join(tmpdir(), 'claude-ytsub-'));
  try {
    const lang = '^' + choice.lang.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&') + '$';
    await ytdlp(['--skip-download', choice.kind === 'manual' ? '--write-subs' : '--write-auto-subs', '--sub-langs', lang,
      '--sub-format', 'json3/srv1/best', '-o', join(dir, 'sub.%(ext)s'), '--', `https://www.youtube.com/watch?v=${id}`], opts);
    const file = (await readdir(dir)).find(f => f.startsWith('sub.'));
    if (!file) throw new FetchError('NO_SUBS', '선택한 자막 파일을 받지 못했습니다.');
    const body = await readFile(join(dir, file), 'utf8');
    if (file.endsWith('.vtt') || file.endsWith('.srt')) return parseVttSrt(body);
    return parseCaptionBody(body);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function parseVttSrt(body) {
  const segs = [];
  for (const block of body.split(/\r?\n\r?\n/)) {
    const m = /(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->/.exec(block);
    if (!m) continue;
    const start = (+(m[1] || '0:').slice(0, -1)) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
    const text = block.split(/\r?\n/).filter(l => !/-->/.test(l) && !/^\d+$/.test(l.trim()) && !/^WEBVTT/.test(l))
      .join(' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (text) segs.push({ start, dur: 0, text: decodeEntities(text) });
  }
  return segs;
}

// ───────────────────────── 실행 ─────────────────────────
async function collect(opts) {
  const id = videoIdFrom(opts.url);
  const errors = [];
  let meta = null;
  const attempts = opts.method === 'api' ? ['api'] : opts.method === 'ytdlp' ? ['ytdlp'] : opts.cookies ? ['ytdlp', 'api'] : ['api', 'ytdlp'];

  for (const how of attempts) {
    try {
      const ctx = how === 'api' ? await viaApi(id) : await viaYtDlp(id, opts);
      meta = meta || ctx.meta;
      if (how === 'ytdlp' && ctx.meta.chaptersSource === 'youtube') meta = { ...meta, chapters: ctx.meta.chapters, chaptersSource: 'youtube', uploadDate: meta.uploadDate || ctx.meta.uploadDate };
      const choice = chooseTrack(ctx.tracks, ctx.originalLang, opts.lang, ctx.translations);
      if (!choice) { errors.push(new FetchError('NO_SUBS', `${ctx.method}: 이 영상에는 자막이 없습니다.`)); continue; }
      const segs = how === 'api' ? await downloadApiTrack(choice, ctx) : await downloadYtDlpTrack(choice, id, opts);
      if (!segs.length) { errors.push(new FetchError('NO_SUBS', `${ctx.method}: 자막 내용이 비어 있습니다.`)); continue; }
      return { meta, choice, segs, method: ctx.method, available: ctx.tracks.map(t => `${t.lang}(${t.kind === 'manual' ? '수동' : '자동'})`), errors };
    } catch (e) {
      errors.push(e instanceof FetchError ? e : new FetchError('OTHER', e.message));
    }
  }
  const worst = errors.reduce((a, b) => (RANK[b.kind] ?? 0) > (RANK[a?.kind] ?? -1) ? b : a, null);
  const err = worst || new FetchError('OTHER', '알 수 없는 오류');
  err.all = errors; err.meta = meta;
  throw err;
}

function header(meta) {
  const lines = [
    '# 영상 정보',
    `- 제목: ${meta.title}`,
    `- 채널: ${meta.channel}`,
    `- 길이: ${meta.duration ? clock(meta.duration) : '확인 불가'}`,
    `- 업로드일: ${meta.uploadDate || '확인 불가'}`,
    `- URL: ${meta.url}`,
    `- 영상 ID: ${meta.id}`
  ];
  return lines.join('\n');
}

function chaptersBlock(meta) {
  if (!meta.chapters?.length) return '# 챕터\n(없음)';
  const hours = meta.duration >= 3600;
  return `# 챕터 (${meta.chaptersSource === 'youtube' ? '유튜브 챕터' : '설명란 타임스탬프'})\n` +
    meta.chapters.map(c => `- [${clock(c.start, hours)}] ${c.title} (${Math.floor(c.start)}초)`).join('\n');
}

const GUIDE = {
  BLOCKED: '유튜브가 자동 요청을 막았습니다 (429/봇 확인). 잠시 후 다시 시도하거나, 브라우저 로그인 쿠키로 재시도하세요:\n  node fetch_transcript.mjs <URL> --cookies-from-browser chrome   (edge, firefox 등도 가능, 해당 브라우저를 완전히 닫고 실행하면 더 안정적)',
  AGE: '연령 제한 영상입니다. 유튜브에 로그인된 브라우저 쿠키로 재시도하세요: --cookies-from-browser chrome',
  PRIVATE: '비공개 영상이라 자막을 가져올 수 없습니다.',
  MEMBERS: '채널 회원 전용 영상입니다. 회원 계정으로 로그인된 브라우저 쿠키(--cookies-from-browser)가 있어야 합니다.',
  UNAVAILABLE: '영상이 삭제되었거나 볼 수 없는 상태입니다.',
  NO_SUBS: '이 영상에는 자막(수동·자동 모두)이 없습니다. 설명란과 챕터만으로 개요를 만들 수 있지만, 실제 내용 분석은 불가능합니다.',
  OTHER: '알 수 없는 오류입니다. 아래 상세 내용을 확인하세요.'
};

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.url) {
    console.log('사용법: node fetch_transcript.mjs <유튜브 URL> [--out 파일] [--lang ko] [--cookies-from-browser chrome] [--method auto|api|ytdlp] [--stdout] [--json]');
    process.exit(opts.help ? 0 : 1);
  }
  let id;
  try { id = videoIdFrom(opts.url); } catch (e) { console.error('ERROR_TYPE=OTHER\n' + e.message); process.exit(1); }
  const outFile = opts.out || join(tmpdir(), 'claude-yt-transcripts', `${id}.txt`);
  await mkdir(dirname(outFile), { recursive: true });

  try {
    const r = await collect(opts);
    const hours = r.meta.duration >= 3600;
    const lines = groupLines(r.segs);
    const subInfo = `${langName(base(r.choice.lang))}(${r.choice.lang}) · ${r.choice.reason}`;
    const doc = [
      header(r.meta),
      `- 사용한 자막: ${subInfo}`,
      r.choice.translated ? '- ⚠️ 자동 번역 자막입니다. 오역이 많을 수 있으니 결과에 반드시 표시하세요.' : null,
      `- 사용 가능한 자막: ${r.available.join(', ') || '없음'}`,
      `- 수집 방법: ${r.method}`,
      '', chaptersBlock(r.meta), '',
      '# 설명란', r.meta.description || '(비어 있음)', '',
      `# 자막 (${lines.length}줄, [시각] 텍스트)`,
      ...lines.map(l => `[${clock(l.start, hours)}] ${l.text}`)
    ].filter(x => x !== null).join('\n');
    await writeFile(outFile, doc, 'utf8');

    if (opts.json) {
      console.log(JSON.stringify({ ok: true, file: outFile, meta: r.meta, subtitle: { ...r.choice, ref: undefined }, method: r.method, available: r.available, lines }, null, 2));
    } else {
      console.log([header(r.meta), `- 사용한 자막: ${subInfo}`, r.choice.translated ? '- ⚠️ 자동 번역 자막 (오역 주의)' : null,
        `- 수집 방법: ${r.method}`, `- 챕터: ${r.meta.chapters.length}개`, `- 자막 줄 수: ${lines.length}`,
        `- 결과 파일: ${outFile}`].filter(Boolean).join('\n'));
      if (opts.stdout) console.log('\n' + doc);
    }
    process.exit(0);
  } catch (e) {
    const kind = e.kind === 'NEED_FALLBACK' ? 'OTHER' : e.kind || 'OTHER';
    // 자막이 없어도 메타데이터는 파일로 남김
    if (e.meta) {
      await writeFile(outFile, [header(e.meta), '- 사용한 자막: 없음', '', chaptersBlock(e.meta), '', '# 설명란', e.meta.description || '(비어 있음)', '',
        '# 자막', '(자막 없음 — 설명란·챕터 기반 개요만 가능, 내용 분석 불가)'].join('\n'), 'utf8');
    }
    const detail = (e.all || [e]).map(x => `  - [${x.kind}] ${x.message}`).join('\n');
    const msg = `ERROR_TYPE=${kind}\n${GUIDE[kind] || GUIDE.OTHER}\n상세:\n${detail}` + (e.meta ? `\n메타데이터 파일: ${outFile}` : '');
    if (opts.json) console.log(JSON.stringify({ ok: false, error: kind, guide: GUIDE[kind], details: (e.all || [e]).map(x => ({ kind: x.kind, message: x.message })), file: e.meta ? outFile : null, meta: e.meta || null }, null, 2));
    else console.error(msg);
    process.exit(EXIT[kind] || 1);
  }
}

main();
