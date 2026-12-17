// Harness giocabilita' FiliQuiz: replica le regole dell'app Windows
// (Protection.cs + protection.js + argomenti WebView2) in Chromium headless.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');

const GAMES = [
  ['dailyfeud','Daily Feud','https://www.ed0.it/quiz/dailyfeud/'],
  ['frase','La Frase Fortunata','https://www.ed0.it/quiz/it/lafrasefortunata'],
  ['parolachiave','Parola Chiave','https://www.ed0.it/quiz/parolachiave/'],
  ['quordle','Quordle','https://quordlegame.org/it/'],
  ['wordle','Wordle','https://pietroppeter.github.io/wordle-it/'],
  ['angle','Angle','https://angle.wtf/'],
  ['nerdle','Nerdle','https://nerdlegame.com/'],
  ['sizeitup','Size It Up','https://magnitudle.com/size-it-up'],
  ['dialedcolor','Dialed Color','https://dialed.gg/color'],
  ['dialedtoon','Dialed Color-Toon','https://dialed.gg/color2'],
  ['dialedsound','Dialed Sound','https://dialed.gg/sound'],
  ['dialedtime','Dialed Time','https://dialed.gg/time'],
  ['flagle','Flagle','https://flagle-game.com/'],
  ['highguessr','Highguessr','https://highguessr-449b5.web.app/'],
  ['jetlagged','JetLagged','https://www.ed0.it/quiz/jetlagged/'],
  ['timeguessr','TimeGuessr','https://timeguessr.com/it/play?mode=daily'],
  ['crononews','CronoNews','https://www.ed0.it/quiz/crononews'],
  ['timdle','Timdle','https://www.timdle.com/'],
  ['spotle','Spotle','https://spotle.io/'],
  ['totoquiz','TotoQuiz','https://www.ed0.it/quiz/totoquiz'],
  ['rankdle','Rankdle','https://rankdle.com/'],
  ['foodguesser','Food Guesser','https://www.foodguessr.com/'],
  ['guessthehouse','Guess the House','https://guessthe.house/'],
].map(([id,name,url])=>({id,name,url}));

function parseProtection() {
  const cs = fs.readFileSync(path.join(ROOT,'windows','Protection.cs'),'utf8');
  const grab = (name) => {
    const m = cs.match(new RegExp(name+'\\s*=\\s*\\{([\\s\\S]*?)\\};'));
    if(!m) throw new Error('lista non trovata '+name);
    return [...m[1].matchAll(/"([^"]+)"/g)].map(x=>x[1]);
  };
  const gameHosts = grab('GameHosts');
  const essential = grab('EssentialHosts');
  const blockedM = cs.match(/Blocked\s*=\s*\{([\s\S]*?)\n        \};/);
  const blocked = [...blockedM[1].matchAll(/\("([^"]+)",\s*"([^"]+)"\)/g)].map(x=>({domain:x[1],reason:x[2]}));
  return { gameHosts, essential, allowed:[...gameHosts,...essential], blocked };
}
const PROT = parseProtection();
const matchDomain = (host,d)=> host===d || host.endsWith('.'+d);
function isBlockedUrl(u){
  let url; try{ url=new URL(u);}catch{return null;}
  if(!['http:','https:','ws:','wss:'].includes(url.protocol)) return null;
  const host=url.hostname.toLowerCase();
  if(PROT.allowed.some(d=>matchDomain(host,d))) return null;
  if((host==='www.google.com'||host==='google.com') && /^\/(pagead|aclk|ads\/|adservice)/.test(url.pathname)) return 'pubblicita';
  for(const b of PROT.blocked) if(matchDomain(host,b.domain)) return b.reason;
  return null;
}
function isAllowedNavigation(u){
  if(u==='about:blank') return true;
  let url; try{ url=new URL(u);}catch{return false;}
  if(!['http:','https:'].includes(url.protocol)) return false;
  const host=url.hostname.toLowerCase();
  if(host==='filiquiz.local') return true;
  return PROT.gameHosts.some(d=>matchDomain(host,d));
}

// mode: protected (tutto) | raw (niente) | netonly (solo rete) | scriptonly (solo protection.js)
async function openGame(browser, game, mode='protected', opts={}) {
  const context = await browser.newContext({
    locale:'it-IT', timezoneId:'Europe/Rome',
    viewport:{width:1280,height:800},
    userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    permissions:[], ignoreHTTPSErrors:true, // CA del proxy VM non in Chromium; solo harness
  });
  const page = await context.newPage();
  const log = { console:[], pageerrors:[], blocked:[], failed:[], badstatus:[], navblocked:[], popups:[] };
  page.on('console', m=>{ if(['error','warning'].includes(m.type())) log.console.push(m.type()+': '+m.text().slice(0,300)); });
  page.on('pageerror', e=>log.pageerrors.push(String(e).slice(0,300)));
  page.on('requestfailed', r=>log.failed.push(r.url().slice(0,160)+' :: '+(r.failure()||{}).errorText));
  page.on('response', r=>{ if(r.status()>=400) log.badstatus.push(r.status()+' '+r.url().slice(0,160)); });
  page.on('popup', p=>{ log.popups.push(p.url()); p.close().catch(()=>{}); });
  page.on('dialog', d=>d.dismiss().catch(()=>{}));

  const useNet = mode==='protected'||mode==='netonly';
  const useScript = mode==='protected'||mode==='scriptonly';
  if(useNet){
    await page.route('**/*', async route=>{
      const req = route.request(); const u = req.url();
      if(req.isNavigationRequest() && req.frame()===page.mainFrame() && !isAllowedNavigation(u)){
        log.navblocked.push(u.slice(0,160));
        return route.abort('blockedbyclient').catch(()=>{});
      }
      const reason = isBlockedUrl(u);
      if(reason){ log.blocked.push(reason+' '+u.slice(0,160));
        return route.fulfill({status:204,contentType:'text/plain',body:''}).catch(()=>{}); }
      return route.continue().catch(()=>{});
    });
  }
  if(useScript){
    const script = fs.readFileSync(path.join(ROOT,'windows','protection.js'),'utf8');
    await page.addInitScript(script);
  }
  let navError=null;
  try{ await page.goto(game.url,{waitUntil:'domcontentloaded',timeout:45000}); }
  catch(e){ navError=String(e).slice(0,200); }
  await page.waitForTimeout(opts.wait??6000);
  return { context, page, log, navError };
}

async function launch(){
  const {startChainProxy}=require('./chain-proxy');
  const chain=await startChainProxy();
  const proxy=chain?{server:chain.url}:undefined;
  return chromium.launch({ headless:true, proxy, args:[
    '--lang=it-IT','--autoplay-policy=no-user-gesture-required','--block-third-party-cookies',
    '--mute-audio','--no-sandbox']});
}

async function snapshot(page){
  return page.evaluate(()=>{
    const vis = el=>{ const r=el.getBoundingClientRect(); const s=getComputedStyle(el);
      return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'; };
    const inputs=[...document.querySelectorAll('input,textarea,select')].filter(vis).map(el=>({
      tag:el.tagName,type:el.type||'',ph:el.placeholder||'',id:el.id||'',cls:(el.className||'').toString().slice(0,60),
      aria:el.getAttribute('aria-label')||'',disabled:!!el.disabled}));
    const buttons=[...document.querySelectorAll('button,[role=button],a')].filter(vis).slice(0,60).map(el=>({
      tag:el.tagName,text:(el.innerText||el.getAttribute('aria-label')||'').trim().slice(0,50),
      cls:(el.className||'').toString().slice(0,50),disabled:!!el.disabled}));
    return { url:location.href, title:document.title,
      text:(document.body?document.body.innerText:'').replace(/\n{2,}/g,'\n').slice(0,2500),
      inputs, buttons,
      iframes:[...document.querySelectorAll('iframe')].map(f=>f.src.slice(0,120)),
      canvases:document.querySelectorAll('canvas').length };
  }).catch(e=>({error:String(e).slice(0,200)}));
}

module.exports={GAMES,PROT,isBlockedUrl,isAllowedNavigation,openGame,launch,snapshot,ROOT};
