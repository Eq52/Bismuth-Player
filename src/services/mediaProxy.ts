// 媒体（视频流 / 图片）代理
// =====================================
// 接口类请求（影视源 API、外链主题 CSS）由 api.ts / theme.ts 决定是否走代理；
// 视频流与图片默认直连源站（与网页端原有行为一致），由设置里两个默认关闭的开关单独控制：
//   · 视频流走代理（VIDEO_PROXY_ENABLED_KEY）：播放地址与 HLS 分片经代理转发
//   · 图片走代理（IMAGE_PROXY_ENABLED_KEY）：封面、海报、播放器封面、远程 Logo 经代理加载
// 壁纸是 CSS 背景图，不受 CORS 限制，且可能在桌面壳探测完成前就已应用样式，故不走代理
// 开启后按运行环境选用代理：
//   · 桌面端（Bismuth Desktop）→ 内置本地代理，路径式 /<url>（与 desktopMediaUrl 约定一致）
//   · 网页端 → 「CORS 代理设置」里的第一个代理，查询式 ?url=<encoded>；关闭 CORS 代理总开关时不生效
// 网页端走公网 CORS 代理，访问不到本机/内网地址，所以网页端跳过本机/内网地址直接直连；
// 桌面端的内置代理就在本机，本机/内网地址同样经它转发。

import { isDesktopMode, desktopMediaUrl } from './desktop';
import { getCorsProxy, isCorsProxyEnabled, isVideoProxyEnabled, isImageProxyEnabled } from './storage';
import { isLocalOrPrivateUrl } from './net';

/** 把原始媒体地址包装为代理地址；不适用（非 http(s) 外链、本机/内网、未配置代理）时返回 null，调用方保持原地址 */
function toProxyUrl(rawUrl: string): string | null {
  if (!rawUrl) return null;
  // 只处理 http(s) 与协议相对地址；data:/blob:/相对路径原样使用
  if (!/^(https?:)?\/\//i.test(rawUrl)) return null;
  const target = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl;
  if (isDesktopMode()) return desktopMediaUrl(target);
  // 网页端走公网 CORS 代理：访问不到本机/内网地址，直接放行由调用方直连
  if (isLocalOrPrivateUrl(target)) return null;
  if (!isCorsProxyEnabled()) return null;
  const proxy = getCorsProxy();
  if (!proxy) return null;
  return `${proxy}${encodeURIComponent(target)}`;
}

/** 视频流地址：开关关闭或无需代理时原样返回 */
export function proxiedVideoUrl(rawUrl: string): string {
  if (!rawUrl || !isVideoProxyEnabled()) return rawUrl;
  return toProxyUrl(rawUrl) ?? rawUrl;
}

/** 图片地址：开关关闭或无需代理时原样返回 */
export function proxiedImageUrl(rawUrl: string): string {
  if (!rawUrl || !isImageProxyEnabled()) return rawUrl;
  return toProxyUrl(rawUrl) ?? rawUrl;
}

/**
 * hls.js 请求级改写（SimPlayer 的 xhrSetup 调用）：
 * 视频流代理开启时，把清单/分片里的跨源绝对地址也改写到代理上；
 * 无需改写（开关关闭、相对地址已按代理基地址解析、同源地址）时返回 null。
 */
export function rewriteStreamRequestUrl(url: string | undefined): string | null {
  if (!url || !isVideoProxyEnabled()) return null;
  if (!/^https?:\/\//i.test(url)) return null;
  if (typeof window !== 'undefined' && window.location?.origin && url.startsWith(`${window.location.origin}/`)) {
    return null;
  }
  const proxied = toProxyUrl(url);
  return proxied && proxied !== url ? proxied : null;
}
