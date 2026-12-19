const {chromium}=require(process.env.TEMP+'/knowterra-ui-check/node_modules/playwright')
const {spawn}=require('child_process'),fs=require('fs')
const ff=process.env.TEMP+'/tcg-video-ffmpeg/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v9.0.2.exe'
;(async()=>{
const b=await chromium.launch({channel:'msedge',args:['--enable-gpu']})
try{
 const p=await b.newPage({offline:true,viewport:{width:1344,height:840}})
 p.on('pageerror',m=>{console.error(m);process.exitCode=1})
 await p.goto(require('url').pathToFileURL(process.cwd()+'/知洲 · 山海行纪.html').href)
 await p.waitForFunction(()=>window.mapStats?.().frame>3)
 const c=await p.context().newCDPSession(p)
 const frames=[]
 c.on('Page.screencastFrame',({data,sessionId,metadata})=>{
   c.send('Page.screencastFrameAck',{sessionId}).catch(()=>{})
   frames.push([metadata.timestamp,Buffer.from(data,'base64')])
 })
 await c.send('Page.startScreencast',{format:'jpeg',quality:90,maxWidth:1344,maxHeight:840,everyNthFrame:1})
 const wait=async ms=>p.waitForTimeout(ms)
 const select=async label=>p.getByText(label,{exact:true}).first().click()
 await wait(1200);await select('算法分析');await wait(1390)
 await select('时间复杂度');await wait(1550)
 await select('空间复杂度');await wait(1320)
 await select('栈');await wait(2270)
 await p.locator('.index').getByText('归并排序',{exact:true}).click();await wait(1820)
 await p.locator('.index').getByText('二叉树遍历',{exact:true}).click();await wait(2150)
 for(let i=0;i<3;i++){await select('下一步');await wait(580)}
 await wait(580)
 await p.keyboard.press('ArrowRight');await wait(1510)
 await p.keyboard.press('ArrowRight');await wait(1960)
 await p.keyboard.press('ArrowRight');await wait(1440)
 await p.getByTitle('回到全景').click();await wait(1570);await p.keyboard.press('h');await wait(1270)
 await c.send('Page.stopScreencast')
 const start=frames[0][0],end=frames.at(-1)[0]
 console.log(frames.length,end-start)
 const encoder=spawn(ff,['-hide_banner','-loglevel','error','-y','-f','image2pipe','-framerate','30','-vcodec','mjpeg','-i','pipe:0','-pix_fmt','yuv420p','-vcodec','libx264','-preset','veryfast','-crf','17','-movflags','+faststart','screens/flight.mp4'],{windowsHide:true,stdio:['pipe','ignore','inherit']})
 const finish=new Promise(r=>encoder.on('exit',r))
 let idx=0
 for(let t=start;t<=end;t+=1/30){
   while(idx<frames.length-1&&frames[idx+1][0]<=t)idx++
   if(!encoder.stdin.write(frames[idx][1]))await new Promise(r=>encoder.stdin.once('drain',r))
 }
 encoder.stdin.end()
 console.log('ffmpeg exit',await finish,fs.statSync('screens/flight.mp4').size)
}finally{await b.close()}
})()

