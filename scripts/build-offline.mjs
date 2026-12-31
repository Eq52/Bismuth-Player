#!/usr/bin/env node
// 把 dist-offline 的构建产物内联成一个可直接双击打开的 HTML。
//
// 背景：Chrome 会把 file:// 页面里的 <script type="module"> 与带 crossorigin 的
// <link rel="stylesheet"> 当作跨源请求（origin 为 null）拦截，双击 index.html 只会白屏。
// 把 JS/CSS/图标全部内联、去掉 modulepreload 后，页面不再发起任何子资源请求，file:// 即可正常渲染。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'dist-offline');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const read = (rel) => fs.readFileSync(path.join(dir, rel.replace(/^\.\//, '')), 'utf8');

/** 内联进 script/style 时避免内容里的 </script> 提前闭合标签 */
const escapeForInlineScript = (code) => code.replace(/<\/script/gi, '<\\/script');

let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');

// 1) CSS → <style>
let inlinedCss = 0;
html = html.replace(/<link[^>]*rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/g, (_m, href) => {
  inlinedCss++;
  return `<style>\n${read(href)}\n</style>`;
});

// 2) 主脚本 → 内联 module
let inlinedJs = 0;
html = html.replace(/<script[^>]*type="module"[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g, (_m, href) => {
  inlinedJs++;
  return `<script type="module">\n${escapeForInlineScript(read(href))}\n</script>`;
});

// 3) 去掉 modulepreload（已无独立文件可取）
html = html.replace(/\s*<link[^>]*rel="modulepreload"[^>]*>\n?/g, '\n');

// 4) 图标内联为 data URI，保证单文件便携
const dataUri = (rel, mime) => {
  const file = path.join(dir, rel.replace(/^\.\//, ''));
  if (!fs.existsSync(file)) return null;
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
};
html = html.replace(/href="\.\/(icon-[^"]+\.svg)"/g, (m, rel) => {
  const uri = dataUri(rel, 'image/svg+xml');
  return uri ? `href="${uri}"` : m;
});
html = html.replace(/href="\.\/(icon-[^"]+\.png)"/g, (m, rel) => {
  const uri = dataUri(rel, 'image/png');
  return uri ? `href="${uri}"` : m;
});

// 5) 标题补上版本号，方便区分线下分发的文件
html = html.replace(/<title>[^<]*<\/title>/, `<title>Bismuth ${pkg.version}（离线单文件版）</title>`);

const outName = `Bismuth-${pkg.version}-standalone.html`;
const outPath = path.join(dir, outName);
fs.writeFileSync(outPath, html, 'utf8');

// 残留的外部引用会重新触发 file:// 拦截，检测到就报错退出
const leftover = html.match(/(?:src|href)="\.\/[^"]+"/g);
if (leftover) {
  console.error(`✗ 仍有未内联的外部引用：${leftover.join(', ')}`);
  process.exit(1);
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`✓ 已生成 ${outName}`);
console.log(`  样式 ${inlinedCss} 个、脚本 ${inlinedJs} 个，体积 ${kb(fs.statSync(outPath).size)}`);
