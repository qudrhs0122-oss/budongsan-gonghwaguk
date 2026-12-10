// 토스 미니앱 번들: '올림픽파크포레온에서 탈출하기' 단독
import fs from 'node:fs'; import path from 'node:path';
const src = path.resolve('../public/foreon'), out = path.resolve('stage');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(src, 'img'), path.join(out, 'img'), { recursive: true });
let h = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
const rep = (a, b) => { if (!h.includes(a)) console.warn('찾지 못함:', a); h = h.split(a).join(b); };
rep("sendBeacon('/api/stat'", "sendBeacon('https://aptgame.kr/api/stat'");   // 통계는 aptgame.kr 서버로
rep('href="/"', 'href="#"');
rep("const url = 'https://aptgame.kr/foreon/', all = text + '\\n' + url;", "const all = text + ' 토스에서 \\'포레온 탈출\\' 검색!';");
rep("navigator.share({ title: '올림픽파크포레온에서 탈출하기', text, url })", "navigator.share({ title: '올림픽파크포레온에서 탈출하기', text: all })");
h = h.replace(/<script async src="https:\/\/pagead2[^>]*><\/script>/g, '');
h = h.replace(/<button class="chip" data-m="don"[^>]*>[^<]*<\/button>/, '');   // 외부 송금 링크(응원하기)는 토스 안에서 쓰지 않음
h = h.replace('</body>', '<script>window.__TOSS=true;window.ADS_ON=true;</script><script src="toss-bridge.js"></script>\n</body>');
fs.writeFileSync(path.join(out, 'index.html'), h);
const left = (h.match(/pagead2|\/auth\/kakao|qr\.kakaopay|aptgame\.kr\/(?!api\/stat|assets\/)/g) || []);
console.log('prep done: 포레온 단독', (h.length / 1024).toFixed(0) + 'KB', left.length ? '남은 외부 참조: ' + [...new Set(left)].join(',') : '');
