// TRIAL (#102): times a production build in Chromium, CPU slowed 4 times. Build with VITE_DATA_LAYER=db|query
// VITE_DEMO=1 VITE_DATA_BENCH=1 pnpm exec vite build --outDir <dir>, then: node <this file> <dir>
import { createRequire } from 'node:module'; import http from 'node:http'; import { readFileSync, existsSync } from 'node:fs'; import { join, extname } from 'node:path'
const { chromium } = createRequire(new URL('../../../../e2e/', import.meta.url))('@playwright/test')
const [dir] = process.argv.slice(2)
const types={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.json':'application/json','.woff2':'font/woff2'}
const srv=http.createServer((q,r)=>{let p=join(dir,decodeURIComponent(q.url.split('?')[0])); if(p.endsWith('/'))p+='index.html'; if(!existsSync(p)){r.statusCode=404;return r.end()} r.setHeader('content-type',types[extname(p)]||'application/octet-stream'); r.end(readFileSync(p))}).listen(0,'127.0.0.1')
await new Promise(r=>srv.once('listening',r)); const base='http://127.0.0.1:'+srv.address().port+'/'
const b=await chromium.launch(process.env.CHROME?{executablePath:process.env.CHROME}:{}); const ctx=await b.newContext({viewport:{width:412,height:839},serviceWorkers:'block'}); const page=await ctx.newPage()
await page.goto(base); await page.waitForFunction(()=>window.__store?.getState().S.workouts.length>0,null,{timeout:30000}); await page.waitForTimeout(800)
// 600 workouts made from the demo's own, one a day.
const n=await page.evaluate(()=>{const st=window.__store.getState(); const src=st.S.workouts; const day=864e5, end=Date.now()-day; const ws=Array.from({length:600},(_,i)=>{const w=structuredClone(src[i%src.length]); const at=end-(599-i)*day; const d=new Date(at).toLocaleDateString('en-CA'); return {...w,id:'w'+i,d,start:at,end:at+36e5}}); st.update(s=>{s.workouts=ws;s.active=null}); return window.__store.getState().S.workouts.length})
const cdp=await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})
// Cold start with the history saved.
const med=a=>a.sort((x,y)=>x-y)[a.length>>1], p95=a=>a.sort((x,y)=>x-y)[Math.floor(a.length*.95)]
const res={workouts:n}; const boots=[]
for(let i=0;i<9;i++){ await page.goto('about:blank'); await page.goto(base+'#/home'); boots.push(await page.evaluate(()=>new Promise(r=>{const f=()=>document.querySelector('nav, .tabs, .tabbar')&&window.__store?r(performance.now()):requestAnimationFrame(f);f()})))}
res['cold start to Home']=[med(boots),p95(boots)]
await page.waitForTimeout(1500)
for(const [name,path] of [['History','/history'],['Stats','/stats'],['Plan','/plan']]){
  const open=[],edit=[],sync=[]
  for(let i=0;i<24;i++){
    await page.evaluate(()=>{location.hash='#/tools'}); await page.waitForTimeout(120)
    const t=await page.evaluate(p=>new Promise(r=>{const a=performance.now(); location.hash='#'+p; const main=document.querySelector('[data-path]'); const f=()=>document.querySelector('[data-path="'+p+'"]')?requestAnimationFrame(()=>setTimeout(()=>r(performance.now()-a))):requestAnimationFrame(f); f()}),path); if(i>3)open.push(t)
  }
  await page.waitForTimeout(400)
  for(let i=0;i<34;i++){
    const t=await page.evaluate(i=>new Promise(r=>{const a=performance.now(); window.__store.getState().update(s=>{s.workouts.at(-1).name='Edit '+i}); const s=performance.now()-a; requestAnimationFrame(()=>setTimeout(()=>r([performance.now()-a,s])))}),i); if(i>3){edit.push(t[0]);sync.push(t[1])}
    await page.waitForTimeout(30)
  }
  if(name==='History') res.drawn=await page.evaluate(()=>document.body.innerText.includes('Edit 33'))
  res[name+': open']=[med(open),p95(open)]; res[name+': edit until painted']=[med(edit),p95(edit)]; res[name+': the edit itself']=[med(sync),p95(sync)]
}
for(const k in res) if(Array.isArray(res[k])) res[k]=res[k].map(x=>Math.round(x*10)/10)
res.parts=await page.evaluate(()=>{const S=window.__store.getState().S; const m=f=>{const a=[];for(let i=0;i<15;i++){const t=performance.now();f();a.push(performance.now()-t)}return Math.round(a.sort((x,y)=>x-y)[7]*10)/10}; return {copyWorkouts:m(()=>JSON.parse(JSON.stringify(S.workouts))),stringifyAll:m(()=>JSON.stringify(S)),save:m(()=>localStorage.setItem('x',JSON.stringify(S)))}});console.log(JSON.stringify(res)); await b.close(); srv.close()
