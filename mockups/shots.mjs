import { chromium } from '@playwright/test'
import fs from 'node:fs'
const [,,out,src]=process.argv
fs.mkdirSync(out,{recursive:true})
const U='http://127.0.0.1:20920'
const st=JSON.parse(fs.readFileSync(src))
// sample data in the shape of a four-day loop
const [push,pull,leg]=st.routines
const mk=(id,name,from)=>({...structuredClone(from),id,name,emoji:leg.emoji})
const R=[mk('sa','Squat A',leg),mk('ba','Bench A',push),mk('sb','Squat B',leg),mk('bb','Bench B',push)]
st.routines=R; st.week={}; st.dayPlan={}; st.programme=null; st.active=null
const days=['2026-11-02','2026-11-04','2026-11-06','2026-11-09','2026-11-11','2026-11-13','2026-11-16','2026-11-18','2026-11-21','2026-11-23','2026-11-26','2026-11-28','2026-12-01','2026-12-02','2026-12-04','2026-12-06','2026-12-08','2026-12-10','2026-12-12','2026-12-13','2026-12-15']
const base=st.workouts.at(-1)
st.workouts=days.map((d,i)=>{const r=R[i%4];const s=new Date(d+'T17:30:00').getTime();return {...structuredClone(base),id:'w'+i,d,start:s,end:s+3.6e6,routineId:r.id,routineIds:[r.id],name:r.name}})
const seq=R.map(r=>r.id)
st.rotation={id:'r1',sequence:seq,label:''}
st.queue={ids:seq,since:new Date('2026-12-14T00:00:00').getTime(),startsOn:'2026-12-14',label:'',rotationId:'r1'}
st.scheduleMode='rotation'; st.checkIn=false
const b=await chromium.launch()
const ctx=await b.newContext({viewport:{width:360,height:780},deviceScaleFactor:2,hasTouch:true,isMobile:true,colorScheme:'dark'})
const p=await ctx.newPage()
p.on('pageerror',e=>console.log('PAGEERR',e.message))
await p.goto(U+'/#/home'); await p.waitForTimeout(6000)
const go=async(path,mock,active)=>{
  await p.evaluate(([s,m])=>{localStorage.setItem('gym_state_v1',s);localStorage.setItem('mock',m);localStorage.setItem('gym_plan_view','schedule')},[JSON.stringify(active?{...st,active}:st),mock])
  await p.goto('about:blank'); await p.goto(U+'/#'+path); await p.waitForTimeout(3500)
}
const shot=n=>p.screenshot({path:`${out}/${n}.png`})
await go('/plan','');await shot('lift-before')
await go('/plan','cal-month');await shot('lift-month')
await go('/plan','cal-weeks');await shot('lift-weeks')
await p.getByRole('button',{name:'Show the month'}).click();await p.waitForTimeout(300);await shot('lift-weeks-open')
await go('/home','');await shot('home-before')
await go('/home','fab');await shot('home-fab')
await p.getByRole('button',{name:'Start or add'}).click();await p.waitForTimeout(700);await shot('home-fab-open')
await go('/plan','cal-weeks fab');await shot('lift-fab')
await p.getByRole('button',{name:'Start or add'}).click();await p.waitForTimeout(700);await shot('lift-fab-open')
await p.locator('.dial-way.lead').click();await p.waitForTimeout(1500)
await p.getByText('Just today’s plan').click();await p.waitForTimeout(2500);console.log(p.url());await shot('dbg')
await p.goto(U+'/#/plan');await p.waitForTimeout(1200);await shot('lift-running')
await b.close()
