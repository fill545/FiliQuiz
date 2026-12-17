// Uso: node explore.js <gameId> <mode> [shotPrefix]
const fs=require('fs'); const path=require('path');
const {GAMES,launch,openGame,snapshot}=require('./playtest-lib');
(async()=>{
  const id=process.argv[2], mode=process.argv[3]||'protected';
  const game=GAMES.find(g=>g.id===id); if(!game){console.error('gioco ignoto',id);process.exit(2);}
  const browser=await launch();
  const {context,page,log,navError}=await openGame(browser,game,mode);
  const snap=await snapshot(page);
  const dir=path.join(__dirname,'..','shots-v351'); fs.mkdirSync(dir,{recursive:true});
  const shot=path.join(dir,`${id}-${mode}.png`);
  await page.screenshot({path:shot}).catch(e=>console.error('shot',e.message));
  console.log(JSON.stringify({game:id,mode,navError,shot,...snap,log},null,1));
  await context.close(); await browser.close(); process.exit(0);
})();
