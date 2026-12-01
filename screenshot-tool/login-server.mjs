// A real browser on the GitHub runner that you control from your phone.
// You sign in by hand, press "Save session", and the session is stored locked with LOGIN_KEY.
import { chromium } from 'playwright';
import { WebSocketServer } from 'ws';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash, timingSafeEqual, pbkdf2Sync, createCipheriv } from 'node:crypto';

const { SITE_URL = '', LOGIN_KEY = '' } = process.env;
const OUT_DIR = path.resolve(process.env.OUT_DIR || '../out/sessions');
const READY = path.resolve(process.env.READY_FILE || '../ready.txt');
const W = 400, H = 760;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
if (!LOGIN_KEY) { console.error('The LOGIN_KEY repository secret is missing.'); process.exit(1); }

const start = new URL(/^https?:\/\//i.test(SITE_URL) ? SITE_URL : 'https://' + SITE_URL);
const first = start.pathname.split('/').filter(Boolean)[0];
const host = start.hostname.toLowerCase();
const sessionKey = host + (host.endsWith('.github.io') && first ? '/' + first : '');
const file = path.join(OUT_DIR, sessionKey.replace(/\//g, '__') + '.enc');
const TOKEN = randomBytes(12).toString('hex');
const hash = (s) => createHash('sha256').update(s).digest();
const keyOk = (k) => timingSafeEqual(hash(String(k)), hash(LOGIN_KEY));

const PAGE = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Sign in</title>
<style>body{margin:0;font:15px system-ui;background:#111;color:#eee}#v{width:100%;display:block;touch-action:none;background:#fff}#m{padding:8px;font-size:13px;word-break:break-all}
.bar{display:flex;gap:6px;padding:6px;flex-wrap:wrap;position:sticky;bottom:0;background:#111}.bar input{flex:1 1 100%;padding:10px;font-size:16px}.bar button{padding:10px 12px;font-size:15px}</style>
<img id=v alt=""><div id=m>Connecting...</div>
<div class=bar><input id=tx placeholder="Tap a field above, then tap here and type" autocapitalize=off autocomplete=off autocorrect=off spellcheck=false>
<button data-k=Tab>Tab</button><button data-k=Enter>Enter</button><button id=save>Save session</button></div>
<script>
var W=${W},H=${H},q=new URLSearchParams(location.search),k=prompt('Login key')||'',ws,saved=false,ok=false,tries=0,info='',prev='';
var v=document.getElementById('v'),m=document.getElementById('m'),tx=document.getElementById('tx');
function say(s){m.textContent=s}
function S(o){if(ws&&ws.readyState==1)ws.send(JSON.stringify(o))}
function connect(){
  ws=new WebSocket((location.protocol=='https:'?'wss://':'ws://')+location.host+'/ws?t='+q.get('t')+'&k='+encodeURIComponent(k));
  ws.onopen=function(){ok=true;tries=0;say('Connected. '+info)};
  ws.onclose=function(){if(saved)return;if(!ok&&tries>=3){say('Could not connect. Wrong Login key? Reload the page and try again.');return}tries++;say('Reconnecting...');setTimeout(connect,1500)};
  ws.onmessage=function(e){var d=e.data;if(d[0]=='{'){var o=JSON.parse(d);if(o.t=='saved'){saved=true;say('Session saved. You can close this page.')}else if(o.t=='err')say(o.v);else if(o.t=='info'){info=o.v;say('Connected. '+info)}}else v.src='data:image/jpeg;base64,'+d}
}
connect();
var sx=null,sy,ly,mv;
v.onpointerdown=function(e){sx=e.clientX;sy=ly=e.clientY;mv=false;v.setPointerCapture(e.pointerId)};
v.onpointermove=function(e){if(sx==null)return;if(Math.abs(e.clientX-sx)+Math.abs(e.clientY-sy)>12)mv=true;if(mv){S({t:'wheel',dy:(ly-e.clientY)*W/v.getBoundingClientRect().width});ly=e.clientY}};
v.onpointerup=function(e){if(sx==null)return;if(!mv){var r=v.getBoundingClientRect();tx.value='';prev='';S({t:'tap',x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height})}sx=null};
tx.oninput=function(){var a=prev,b=tx.value,i=0;while(i<a.length&&i<b.length&&a[i]==b[i])i++;for(var j=a.length-i;j>0;j--)S({t:'key',k:'Backspace'});if(b.length>i)S({t:'text',v:b.slice(i)});prev=b};
tx.onkeydown=function(e){if(e.key=='Enter'){e.preventDefault();S({t:'key',k:'Enter'})}};
document.querySelectorAll('[data-k]').forEach(function(b){b.onclick=function(){S({t:'key',k:b.dataset.k})}});
document.getElementById('save').onclick=function(){S({t:'save'})};
</script>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/' && u.searchParams.get('t') === TOKEN) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  } else {
    res.writeHead(404);
    res.end();
  }
});
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, sock, head) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== '/ws' || u.searchParams.get('t') !== TOKEN || !keyOk(u.searchParams.get('k') || '')) {
    sock.destroy();
    return;
  }
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws));
});

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: W, height: H }, userAgent: UA });
const page = await context.newPage();
page.goto(start.href).catch(() => {});
const cdp = await context.newCDPSession(page);
cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
  cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});
const cast = () => cdp.send('Page.startScreencast', { format: 'jpeg', quality: 55, maxWidth: W, maxHeight: H });
await cast();

async function save(ws) {
  const state = JSON.stringify(await context.storageState({ indexedDB: true }));
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', pbkdf2Sync(LOGIN_KEY, salt, 100000, 32, 'sha256'), iv);
  const data = Buffer.concat([c.update(state, 'utf8'), c.final(), c.getAuthTag()]);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(file, [salt, iv, data].map((b) => b.toString('base64')).join('.'));
  console.log(`Saved the session for ${sessionKey}`);
  ws.send(JSON.stringify({ t: 'saved' }));
  setTimeout(() => process.exit(0), 1500);
}

const say = (o) => {
  const s = JSON.stringify(o);
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
};
const shortUrl = () => {
  try { const u = new URL(page.url()); return u.host + u.pathname + u.hash; } catch { return ''; }
};
page.on('framenavigated', (f) => { if (f === page.mainFrame()) say({ t: 'info', v: shortUrl() }); });
setInterval(() => say({ t: 'p' }), 15000); // keeps the tunnel connection from going idle

wss.on('connection', (ws) => {
  cdp.send('Page.stopScreencast').catch(() => {}).then(cast).catch(() => {}); // a fresh first frame
  ws.send(JSON.stringify({ t: 'info', v: shortUrl() }));
  let chain = Promise.resolve(); // taps and keys are done one after another, in order
  ws.on('message', (raw) => {
    chain = chain.then(async () => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      try {
        if (m.t === 'tap') await page.mouse.click(Number(m.x) || 0, Number(m.y) || 0);
        else if (m.t === 'wheel') await page.mouse.wheel(0, Number(m.dy) || 0);
        else if (m.t === 'text') await page.keyboard.insertText(String(m.v).slice(0, 500));
        else if (m.t === 'key' && ['Tab', 'Enter', 'Backspace'].includes(m.k)) await page.keyboard.press(m.k);
        else if (m.t === 'save') await save(ws);
      } catch (e) {
        ws.send(JSON.stringify({ t: 'err', v: String(e.message).slice(0, 120) }));
      }
    });
  });
});

server.listen(8080, () => fs.writeFileSync(READY, TOKEN));
setTimeout(() => process.exit(0), 20 * 60 * 1000); // the window closes by itself after 20 minutes
