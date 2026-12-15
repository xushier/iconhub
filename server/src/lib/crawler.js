import * as cheerio from 'cheerio';
import sharp from 'sharp';
import { nameFromUrl } from './names.js';
import { renderSvgBuffer } from './svg.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
const MAX_BYTES = 20 * 1024 * 1024;

function guessKind(url) {
  const clean = url.split('?')[0].split('#')[0].toLowerCase();
  if (clean.endsWith('.svg')) return 'svg';
  if (/\.(png|jpe?g|webp|gif|avif)$/.test(clean)) return 'raster';
  return 'unknown';
}

/** 推断图标尺寸：优先使用页面里声明的宽高，其次从文件名中提取 512x512 之类的尺寸 */
function guessSize(url, hint = {}) {
  if (Number(hint.width) > 0 && Number(hint.height) > 0) {
    return { width: Number(hint.width), height: Number(hint.height) };
  }
  const m = /(?:^|[^\d])(\d{2,4})[x×](\d{2,4})(?:[^\d]|$)/i.exec(url);
  if (m) return { width: Number(m[1]), height: Number(m[2]) };
  return { width: 0, height: 0 };
}

function absolute(raw, base) {
  if (!raw) return '';
  let value = String(raw).trim().replace(/^["']|["']$/g, '');
  if (!value || value.startsWith('data:') || value.startsWith('blob:')) return '';
  if (value.startsWith('//')) value = 'https:' + value;
  try {
    const url = new URL(value, base);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.href;
  } catch {
    return '';
  }
}

function parseSrcset(value, base) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((part) => part.trim().split(/\s+/)[0])
    .map((u) => absolute(u, base))
    .filter(Boolean);
}

function extractCssUrls(css, base) {
  const out = [];
  const re = /url\(\s*(["']?)([^"')]+)\1\s*\)/gi;
  let m;
  while ((m = re.exec(String(css || '')))) {
    const url = absolute(m[2], base);
    if (url) out.push(url);
  }
  return out;
}

export async function scanPage(rawUrl) {
  let url = rawUrl;
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,image/*,*/*' },
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`页面返回 ${res.status}`);
  const contentType = res.headers.get('content-type') || '';
  if (!/html|xml|text/i.test(contentType)) throw new Error('该链接不是网页');
  const html = await res.text();
  const finalUrl = res.url;
  const $ = cheerio.load(html);
  const map = new Map();

  const add = (rawHref, hint = {}) => {
    const href = absolute(rawHref, finalUrl);
    if (!href) return;
    if (/(^|\/)(pixel|spacer|blank|1x1)\b/i.test(href)) return;
    if (map.has(href)) return;
    const kind = hint.kind || guessKind(href);
    const size = guessSize(href, hint);
    map.set(href, {
      url: href,
      name: nameFromUrl(href),
      kind,
      origin: hint.origin || 'img',
      width: size.width,
      height: size.height,
    });
  };

  $('link[rel]').each((_, el) => {
    const rel = String($(el).attr('rel') || '').toLowerCase();
    if (!/(^|\s)(icon|apple-touch-icon|apple-touch-icon-precomposed|mask-icon|image_src)(\s|$)/.test(rel)) return;
    const href = $(el).attr('href');
    if (!href) return;
    const size = /(\d+)\s*[x×]\s*(\d+)/i.exec(String($(el).attr('sizes') || ''));
    add(href, {
      origin: 'icon',
      width: size ? Number(size[1]) : 0,
      height: size ? Number(size[2]) : 0,
    });
  });
  $('meta[property="og:image"], meta[property="og:image:url"], meta[name="twitter:image"]').each((_, el) => {
    const href = $(el).attr('content');
    if (href) add(href, { origin: 'og' });
  });
  $('img').each((_, el) => {
    const $el = $(el);
    const width = Number(String($el.attr('width') || '').replace(/[^\d.]/g, '')) || 0;
    const height = Number(String($el.attr('height') || '').replace(/[^\d.]/g, '')) || 0;
    add($el.attr('src'), { origin: 'img', width, height });
    for (const u of parseSrcset($el.attr('srcset'), finalUrl)) add(u, { origin: 'img', width, height });
    add($el.attr('data-src'), { origin: 'img', width, height });
  });
  $('source').each((_, el) => {
    for (const u of parseSrcset($(el).attr('srcset'), finalUrl)) add(u, { origin: 'img' });
  });
  $('video[poster]').each((_, el) => add($(el).attr('poster'), { origin: 'img' }));
  $('[style]').each((_, el) => {
    for (const u of extractCssUrls($(el).attr('style'), finalUrl)) add(u, { origin: 'css' });
  });
  $('style').each((_, el) => {
    for (const u of extractCssUrls($(el).html(), finalUrl)) add(u, { origin: 'css' });
  });

  const inlines = [];
  $('svg').each((i, el) => {
    let svg = $.html(el);
    if (!svg || svg.length < 40) return;
    // 内联 SVG 作为独立图片预览时必须带 xmlns，否则浏览器不会渲染
    if (!/xmlns\s*=/.test(svg.slice(0, 400))) {
      svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    const $el = $(el);
    const label =
      $el.attr('id') ||
      $el.attr('class') ||
      $el.find('title').first().text() ||
      $el.attr('aria-label') ||
      '';
    const vb = /\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
    const wid = /\swidth\s*=\s*["'](\d{2,4})(?:px)?["']/i.exec(svg);
    const hei = /\sheight\s*=\s*["'](\d{2,4})(?:px)?["']/i.exec(svg);
    inlines.push({
      url: `inline:${i}`,
      name: label ? nameFromUrl(label) : `inline-svg-${i + 1}`,
      kind: 'svg',
      origin: 'inline',
      width: vb ? Math.round(Number(vb[1])) : wid ? Number(wid[1]) : 0,
      height: vb ? Math.round(Number(vb[2])) : hei ? Number(hei[1]) : 0,
      svg,
    });
  });

  const candidates = [...inlines, ...map.values()];
  const priority = { icon: 0, og: 1, inline: 2, img: 3, css: 4 };
  candidates.sort((a, b) => (priority[a.origin] ?? 9) - (priority[b.origin] ?? 9));
  return {
    pageUrl: finalUrl,
    title: $('title').first().text().trim(),
    candidates: candidates.slice(0, 200),
  };
}

export async function fetchImageBuffer(rawUrl, referer = '') {
  const headers = {
    'user-agent': UA,
    accept: 'image/*,*/*',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  if (referer) headers.referer = referer;
  const res = await fetch(rawUrl, {
    headers,
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`下载失败 ${res.status}`);
  const length = Number(res.headers.get('content-length') || 0);
  if (length && length > MAX_BYTES) throw new Error('文件超过 20MB');
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new Error('文件超过 20MB');
  return { buffer, contentType: res.headers.get('content-type') || '', finalUrl: res.url };
}

const thumbCache = new Map();

export async function remoteThumb(rawUrl, referer = '') {
  const cacheKey = referer ? `${rawUrl}::${referer}` : rawUrl;
  if (thumbCache.has(cacheKey)) return thumbCache.get(cacheKey);
  const job = (async () => {
    const { buffer } = await fetchImageBuffer(rawUrl, referer);
    const head = buffer.slice(0, 512).toString('utf8');
    if (/<svg[\s>]/i.test(head) || rawUrl.toLowerCase().includes('.svg')) {
      const png = await renderSvgBuffer(buffer, 160);
      return sharp(png)
        .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
    }
    return sharp(buffer)
      .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toBuffer();
  })();
  thumbCache.set(cacheKey, job);
  if (thumbCache.size > 300) thumbCache.delete(thumbCache.keys().next().value);
  try {
    const result = await job;
    thumbCache.set(cacheKey, result);
    return result;
  } catch (err) {
    thumbCache.delete(cacheKey);
    throw err;
  }
}
