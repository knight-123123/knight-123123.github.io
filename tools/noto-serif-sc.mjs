// 下载 Noto Serif SC（Google Fonts 分片版）到本地并生成 @font-face 样式表
// 用法：node tools/noto-serif-sc.mjs
// 产物：
//   assets/fonts/noto-serif-sc/*.woff2   （unicode-range 分片，每个字重一套）
//   assets/fonts/noto-serif-sc/OFL.txt
//   assets/css/fonts.css
//
// 说明：
//  - 这些分片就是 Google Fonts 发给浏览器的同一批文件（OFL 1.1，允许自托管）。
//  - 每个 @font-face 带 unicode-range，浏览器只下载页面实际字符命中的那几片，
//    所以既有完整字形覆盖（不会缺字），单页开销又很小。
//  - 体积上「按字重取静态分片」比「取可变字体分片」小一半左右（实测首页 290KB -> 145KB），
//    本站衬线标题全部是 font-weight: 700（已全站审计），因此只下载 700 这一套。
//    以后若要加别的字重，把它写进 WEIGHTS 再跑一次即可。

import { mkdirSync, writeFileSync, existsSync, statSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const WEIGHTS = [700];

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const FONT_DIR = join(ROOT, "assets", "fonts", "noto-serif-sc");
const CSS_OUT = join(ROOT, "assets", "css", "fonts.css");
const OFL_OUT = join(FONT_DIR, "OFL.txt");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const css2 = (w) => `https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@${w}&display=swap`;

mkdirSync(FONT_DIR, { recursive: true });

const kb = (n) => (n / 1024).toFixed(1) + " KB";
const field = (body, name) => {
  const m = body.match(new RegExp(`\\b${name}:\\s*([^;]+);`));
  return m ? m[1].trim() : null;
};

const faces = [];
for (const weight of WEIGHTS) {
  const css = await fetch(css2(weight), { headers: { "User-Agent": UA } }).then((r) => {
    if (!r.ok) throw new Error(`css2 wght@${weight}: ${r.status}`);
    return r.text();
  });
  const blocks = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  if (!blocks.length) throw new Error(`wght@${weight}: 响应里没有 @font-face`);
  const urlToName = new Map();
  for (const body of blocks) {
    const url = (field(body, "src").match(/url\((https:[^)]+)\)/) || [])[1];
    if (!url) throw new Error("块里没有 url");
    if (!urlToName.has(url)) {
      const n = String(urlToName.size + 1).padStart(3, "0");
      urlToName.set(url, `noto-serif-sc-${weight}-${n}.woff2`);
    }
    faces.push({ name: urlToName.get(url), url, weight, range: field(body, "unicode-range") });
  }
  console.log(`wght ${weight}: ${urlToName.size} 个分片`);
}

// 下载（已存在则跳过，可断点续跑；并发 6）
const byName = new Map(faces.map((f) => [f.name, f]));
let bytes = 0, downloaded = 0;
const pending = [...byName.entries()].filter(([, f]) => {
  const out = join(FONT_DIR, f.name);
  if (existsSync(out) && statSync(out).size > 512) { bytes += statSync(out).size; return false; }
  return true;
});
const fetchOne = async ([name, face]) => {
  const out = join(FONT_DIR, name);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(face.url, { headers: { "User-Agent": UA } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      writeFileSync(out, buf);
      bytes += buf.length; downloaded++;
      return;
    } catch (e) {
      if (attempt === 3) throw new Error(`${name} 下载失败: ${e.message}`);
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
};
for (let i = 0; i < pending.length; i += 6) await Promise.all(pending.slice(i, i + 6).map(fetchOne));
console.log(`woff2: ${byName.size} 个文件, 本次下载 ${downloaded} 个, 合计 ${(bytes / 1024 / 1024).toFixed(2)} MB`);

// 清掉不再被引用的旧分片（例如换成静态字重后遗留的可变字体分片）
for (const f of readdirSync(FONT_DIR)) {
  if (f.endsWith(".woff2") && !byName.has(f)) { unlinkSync(join(FONT_DIR, f)); console.log(`删除过期分片 ${f}`); }
}

// 许可证（OFL 1.1 要求随字体分发保留许可文本）
if (!existsSync(OFL_OUT)) {
  for (const u of [
    "https://raw.githubusercontent.com/google/fonts/main/ofl/notoserifsc/OFL.txt",
    "https://raw.githubusercontent.com/notofonts/noto-cjk/main/Serif/LICENSE",
  ]) {
    try {
      const r = await fetch(u);
      if (r.ok) { writeFileSync(OFL_OUT, await r.text()); console.log(`OFL: ${u}`); break; }
    } catch {}
  }
  if (!existsSync(OFL_OUT)) console.warn("!! 未取到许可证文本，请手动补 assets/fonts/noto-serif-sc/OFL.txt");
}

// 生成 @font-face 样式表（相对路径：输出在 /assets/css/ 下，故用 ../fonts/）
const head = `---
---
/* 由 tools/noto-serif-sc.mjs 生成，请勿手改。
 * Noto Serif SC（SIL Open Font License 1.1），Google Fonts 分片版自托管。
 * 每个 @font-face 带 unicode-range，浏览器只下载页面实际字符命中的分片；
 * 本站衬线标题全部是 700 字重，故只包含 wght ${WEIGHTS.join("/")}。
 * 全部分片合计 ${(bytes / 1024 / 1024).toFixed(2)} MB；OFL.txt 是许可要求，勿删。
 */
`;
const rules = faces.map((f) => `@font-face { font-family: 'Noto Serif SC'; font-style: normal; font-weight: ${f.weight}; font-display: swap; src: url(../fonts/noto-serif-sc/${f.name}) format('woff2'); unicode-range: ${f.range}; }`);
writeFileSync(CSS_OUT, head + rules.join("\n") + "\n");
console.log(`样式表: ${CSS_OUT} (${kb(statSync(CSS_OUT).size)})`);
