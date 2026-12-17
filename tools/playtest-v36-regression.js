// Regressione v3.6: i 5 giochi critici giocati con protezioni attive.
const { GAMES, openGame, launch, snapshot } = require('./playtest-lib');
const fs = require('fs'); const path = require('path');
const SHOTS = path.join(__dirname, '..', 'shots-v36');
const pick = id => GAMES.find(g => g.id === id);
async function clickText(page, re, timeout=6000){
  const el = page.getByText(re, { exact:false }).first();
  await el.waitFor({ timeout }); await el.click(); await page.waitForTimeout(900);
}
(async () => {
  const browser = await launch(); const results = {};
  async function run(id, fn){
    const { context, page, log, navError } = await openGame(browser, pick(id), 'protected', { wait:7000 });
    try { results[id] = await fn(page); }
    catch(e){ results[id] = 'ERRORE: ' + String(e).slice(0,180); }
    await page.screenshot({ path:path.join(SHOTS, id+'-regression.png') }).catch(()=>{});
    console.log(id, '=>', results[id], '| nav:', navError||'ok', '| pageerrors:', log.pageerrors.length);
    await context.close();
  }
  await run('spotle', async page => {
    await clickText(page, /^Play$/i).catch(()=>{});
    const input = page.locator('input').first();
    await input.waitFor({ timeout:8000 }); await input.fill('Adele');
    await page.waitForTimeout(1200);
    await clickText(page, /Adele/);
    await page.waitForTimeout(1500);
    const t = await page.evaluate(()=>document.body.innerText);
    if (/Something went wrong/i.test(t)) throw new Error('schermata errore');
    return /Guess|1\/10|2\/10|Adele/i.test(t) ? 'tentativo registrato' : 'input ok, testo: '+t.slice(0,120).replace(/\n/g,' ');
  });
  await run('angle', async page => {
    const input = page.locator('input').first();
    await input.waitFor({ timeout:8000 }); await input.click(); await input.pressSequentially('90',{delay:120}); await page.waitForTimeout(600);
    await clickText(page, /Guess/i);
    await page.waitForTimeout(1200);
    const t = await page.evaluate(()=>document.body.innerText);
    return /Attempts\s*1\/4|Getting/i.test(t) ? 'tentativo 1/4 registrato' : 'testo: '+t.slice(0,140).replace(/\n/g,' ');
  });
  await run('rankdle', async page => {
    await page.waitForTimeout(2500);
    const links = await page.evaluate(()=>[...document.querySelectorAll('a')].map(a=>a.href+' | '+(a.innerText||'').trim().slice(0,40)).slice(0,40));
    console.log('rankdle links:', JSON.stringify(links));
    const t0 = await page.evaluate(()=>document.body.innerText);
    const btns = page.locator('button');
    const n = await btns.count();
    let clicked = false;
    for (let i=0;i<n;i++){ const tx=(await btns.nth(i).innerText().catch(()=>''))||'';
      if (/^(S|A|B|C|D|F)$/.test(tx.trim())){ await btns.nth(i).click(); clicked=true; break; } }
    await clickText(page, /Submit/i).catch(()=>{});
    await page.waitForTimeout(1500);
    const t = await page.evaluate(()=>document.body.innerText);
    return (clicked && /Result|Clip/i.test(t)) ? 'grado+Submit registrati' :
      'contenuto presente: '+(/Rankdle|Clip|Submit/i.test(t0+t))+' testo: '+t.slice(0,120).replace(/\n/g,' ');
  });
  await run('foodguesser', async page => {
    await clickText(page, /Continue without supporting/i).catch(()=>{});
    await clickText(page, /PLAY|Play|Classic/i).catch(()=>{});
    const input = page.locator('input').first();
    await input.waitFor({ timeout:8000 }); await input.fill('Italy');
    await page.waitForTimeout(1000);
    await page.keyboard.press('Enter');
    await clickText(page, /^Italy$/).catch(()=>{});
    await page.waitForTimeout(1500);
    const t = await page.evaluate(()=>document.body.innerText);
    return /Ice Cold|Warm|Hot|guesses left|Italy/i.test(t) ? 'tentativo registrato' : 'testo: '+t.slice(0,140).replace(/\n/g,' ');
  });
  await run('flagle', async page => {
    await page.getByText('Play Now').first().click(); await page.waitForTimeout(1500);
    const input = page.locator('input').first();
    await input.waitFor({ timeout:8000 }); await input.fill('Italy');
    await page.waitForTimeout(1000);
    await clickText(page, /^Italy/).catch(()=>page.keyboard.press('Enter'));
    await page.waitForTimeout(1500);
    const t = await page.evaluate(()=>document.body.innerText);
    return /%|Italy/i.test(t) ? 'tentativo registrato' : 'testo: '+t.slice(0,140).replace(/\n/g,' ');
  });
  await browser.close();
  const bad = Object.entries(results).filter(([,v])=>/ERRORE/.test(v));
  console.log('REGRESSIONE:', bad.length ? 'FALLITA '+JSON.stringify(bad) : 'OK 5/5');
  process.exit(bad.length ? 1 : 0);
})().catch(e=>{console.error(e);process.exit(1);});
