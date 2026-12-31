import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// node 环境无 DOM：装最小 localStorage 桩（参考 watchStats.test.ts）
function installLocalStorage() {
  const map = new Map<string, string>();
  const stub = {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; },
  };
  (globalThis as unknown as { localStorage: typeof stub }).localStorage = stub;
  return map;
}

const DEFAULT_PROXY = 'https://api.codetabs.com/v1/proxy?quest=';

// 每个用例重置模块：desktop.ts 的探测结果是模块级状态，桌面/网页两种场景互不干扰
async function loadMediaProxy(opts: { desktop?: boolean } = {}) {
  vi.resetModules();
  (globalThis as unknown as { fetch: typeof fetch }).fetch = (async () => ({
    ok: true,
    json: async () => ({ desktop: !!opts.desktop, app: 'Bismuth Desktop', version: '1.0', player: 'mpv' }),
  })) as unknown as typeof fetch;
  const desktop = await import('./desktop');
  await desktop.detectDesktopMode();
  const mediaProxy = await import('./mediaProxy');
  const storage = await import('./storage');
  return { mediaProxy, storage, desktop };
}

describe('媒体代理（视频流 / 图片）', () => {
  let origWindow: unknown;
  let origFetch: unknown;

  beforeEach(() => {
    installLocalStorage();
    origWindow = (globalThis as Record<string, unknown>).window;
    origFetch = (globalThis as Record<string, unknown>).fetch;
    (globalThis as Record<string, unknown>).window = {
      location: { origin: 'http://localhost:5173' },
      // store.ts 模块加载时会挂跨标签页 storage 监听
      addEventListener: () => {},
    };
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).fetch = origFetch;
  });

  it('默认关闭：视频流与图片都直连，不改写地址', async () => {
    const { mediaProxy } = await loadMediaProxy();
    const video = 'https://cdn.example.com/show/index.m3u8';
    const pic = 'https://cdn.example.com/cover.jpg';
    expect(mediaProxy.proxiedVideoUrl(video)).toBe(video);
    expect(mediaProxy.proxiedImageUrl(pic)).toBe(pic);
    expect(mediaProxy.rewriteStreamRequestUrl(video)).toBeNull();
  });

  it('网页端：开启后走 CORS 代理列表第一个（查询式），两个开关互相独立', async () => {
    const { mediaProxy, storage } = await loadMediaProxy();
    const video = 'https://cdn.example.com/show/index.m3u8';
    const pic = 'https://cdn.example.com/cover.jpg';

    storage.setVideoProxyEnabled(true);
    expect(mediaProxy.proxiedVideoUrl(video)).toBe(`${DEFAULT_PROXY}${encodeURIComponent(video)}`);
    expect(mediaProxy.proxiedImageUrl(pic)).toBe(pic);

    storage.setVideoProxyEnabled(false);
    storage.setImageProxyEnabled(true);
    expect(mediaProxy.proxiedVideoUrl(video)).toBe(video);
    expect(mediaProxy.proxiedImageUrl(pic)).toBe(`${DEFAULT_PROXY}${encodeURIComponent(pic)}`);
  });

  it('网页端：关闭「启用 CORS 代理」时媒体代理不生效', async () => {
    const { mediaProxy, storage } = await loadMediaProxy();
    storage.setVideoProxyEnabled(true);
    storage.setImageProxyEnabled(true);
    storage.setCorsProxyEnabled(false);
    const video = 'https://cdn.example.com/a.mp4';
    const pic = 'https://cdn.example.com/a.jpg';
    expect(mediaProxy.proxiedVideoUrl(video)).toBe(video);
    expect(mediaProxy.proxiedImageUrl(pic)).toBe(pic);
  });

  it('网页端：本机/内网地址与非 http 地址始终直连', async () => {
    const { mediaProxy, storage } = await loadMediaProxy();
    storage.setVideoProxyEnabled(true);
    storage.setImageProxyEnabled(true);
    const local = 'http://192.168.1.10:8080/a.m3u8';
    expect(mediaProxy.proxiedVideoUrl(local)).toBe(local);
    expect(mediaProxy.proxiedImageUrl('http://127.0.0.1:9000/a.jpg')).toBe('http://127.0.0.1:9000/a.jpg');
    expect(mediaProxy.proxiedImageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('桌面端：本机/内网地址同样可以走内置本地代理（代理就在本机）', async () => {
    const { mediaProxy, storage } = await loadMediaProxy({ desktop: true });
    storage.setVideoProxyEnabled(true);
    storage.setImageProxyEnabled(true);
    const local = 'http://192.168.1.10:8080/a.m3u8';
    expect(mediaProxy.proxiedVideoUrl(local)).toBe(`/${local}`);
    expect(mediaProxy.proxiedImageUrl('http://127.0.0.1:9000/a.jpg')).toBe('/http://127.0.0.1:9000/a.jpg');
  });

  it('桌面端：默认直连；开启后走内置本地代理（路径式）', async () => {
    const { mediaProxy, storage } = await loadMediaProxy({ desktop: true });
    const video = 'https://cdn.example.com/show/index.m3u8';
    const pic = 'https://cdn.example.com/cover.jpg';

    expect(mediaProxy.proxiedVideoUrl(video)).toBe(video);
    expect(mediaProxy.proxiedImageUrl(pic)).toBe(pic);

    storage.setVideoProxyEnabled(true);
    expect(mediaProxy.proxiedVideoUrl(video)).toBe(`/${video}`);

    storage.setImageProxyEnabled(true);
    expect(mediaProxy.proxiedImageUrl(pic)).toBe(`/${pic}`);
    // 桌面端不受网页端「启用 CORS 代理」开关影响
    storage.setCorsProxyEnabled(false);
    expect(mediaProxy.proxiedVideoUrl(video)).toBe(`/${video}`);
  });

  it('HLS 请求改写：开启时把跨源绝对地址改写到代理，同源/相对/关闭一律不改写', async () => {
    const { mediaProxy, storage } = await loadMediaProxy();
    const seg = 'https://cdn.example.com/show/seg0.ts';

    storage.setVideoProxyEnabled(true);
    expect(mediaProxy.rewriteStreamRequestUrl(seg)).toBe(`${DEFAULT_PROXY}${encodeURIComponent(seg)}`);
    expect(mediaProxy.rewriteStreamRequestUrl('/https://cdn.example.com/show/seg0.ts')).toBeNull();
    expect(mediaProxy.rewriteStreamRequestUrl('seg0.ts')).toBeNull();
    expect(mediaProxy.rewriteStreamRequestUrl('http://localhost:5173/local.ts')).toBeNull();

    storage.setVideoProxyEnabled(false);
    expect(mediaProxy.rewriteStreamRequestUrl(seg)).toBeNull();
  });

  it('桌面端 HLS 请求改写：跨源绝对地址改写为路径式代理地址', async () => {
    const { mediaProxy, storage } = await loadMediaProxy({ desktop: true });
    storage.setVideoProxyEnabled(true);
    const seg = 'https://cdn.example.com/show/seg0.ts';
    expect(mediaProxy.rewriteStreamRequestUrl(seg)).toBe(`/${seg}`);
  });
});
