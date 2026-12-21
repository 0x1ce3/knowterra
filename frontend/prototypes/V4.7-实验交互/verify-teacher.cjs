// Only runs against its own ephemeral, model-off classroom. Never accept a
// server URL, roster or database from the caller: this test publishes a lesson.
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {createInterface}=require('node:readline')
const {chromium}=require('playwright')
const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')
const path=require('node:path')

async function verify(){
  const root=path.resolve(__dirname,'../../..')
  const pwd=randomUUID()
  const server=spawn(process.env.KT_TEST_PYTHON || path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python'),['-u','-c',String.raw`
import os, socket, tempfile, sys, json, threading
from pathlib import Path
import uvicorn
from knowterra.classroom import hash_password
with tempfile.TemporaryDirectory() as d:
    root=Path(d)
    users=root/'roster.json'
    token=hash_password(sys.stdin.readline().strip())
    users.write_text(json.dumps({'users':[dict(username=name,learner_id='id-'+name,role=role,
        projects=['binary-tree-traversal'],password_hash=token)
        for name,role in [('teacher','teacher'),('alpha','student'),('beta','student')]]}),encoding='utf8')
    os.environ.update(KNOWTERRA_CLASSROOM_FILE=str(users),KNOWTERRA_DB_PATH=str(root/'class.sqlite'),
                      KNOWTERRA_DATABASE_URL='',KNOWTERRA_MODEL_URL='',KNOWTERRA_API_KEY='',
                      KNOWTERRA_OBS_ENDPOINT='',KNOWTERRA_OBS_ACCESS_KEY='',KNOWTERRA_OBS_SECRET_KEY='')
    from knowterra.main import app
    sock=socket.socket()
    sock.bind(('127.0.0.1',0))
    print(sock.getsockname()[1])
    server=uvicorn.Server(uvicorn.Config(app,log_level='error'))
    def done():
        sys.stdin.readline()
        server.should_exit=True
    threading.Thread(target=done,daemon=True).start()
    server.run(sockets=[sock])
`],{cwd:root,env:{...process.env,PYTHONPATH:path.join(root,'backend'),PYTHONUTF8:'1'},windowsHide:true,stdio:['pipe','pipe','inherit']})
  let browser
  try {
    const stream=createInterface({input:server.stdout})
    server.stdin.write(pwd+'\n')
    const [port]=await Promise.race([once(stream,'line'),once(server,'exit').then(()=>{throw Error('Classroom unavailable')})])
    assert.match(port,/^\d+$/)
    const base='http://127.0.0.1:'+port
    browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge'})
    const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
    page.setDefaultTimeout(22000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const button=name=>page.getByRole('button',{name})
    const login=async name=>{
      await page.getByLabel('账号',{exact:true}).fill(name)
      await page.getByLabel('密码',{exact:true}).fill(pwd)
      await button(/^登录$/).click()
      await button('退出登录').waitFor()
    }
    const shot=async name=>{
      if(process.env.KT_LAB_SHOTS)await page.screenshot({path:path.join(process.env.KT_LAB_SHOTS,'class-'+name+'.png')})
    }
    await page.goto(base)
    await login('alpha')
    const marker = async expected=>{
      await page.goto(base+'/?atlas=landscape&project=binary-tree-traversal')
      await page.getByLabel('搜索知识点').fill('先序遍历')
      await button(/^定位先序遍历$/).click()
      const pin = page.locator('[data-kind=lesson]:has([data-lesson-id="traversal-pre"])')
      await pin.waitFor()
      assert.equal(await pin.getAttribute('data-status'),expected)
      await page.waitForTimeout(350)
      await shot('pin-'+expected)
    }
    await page.emulateMedia({reducedMotion:'reduce'})
    await marker('unseen')
    const project='/api/projects/binary-tree-traversal', node=project+'/nodes/traversal-pre'
    const get=async path=>{
      const res=await page.request.get(base+path)
      assert.equal(res.status(),200,path)
      return res.json()
    }
    assert.equal((await get('/api/status')).model_configured,false)
    assert.equal(await button('教师工作台').count(),0)
    const group=await get(node+'/practice/0')
    const res=await page.request.post(base+node+'/practice/0',{headers:{Origin:base,'X-Knowterra-Account':'id-alpha'},
      data:{submission_id:'attempt1',draft_key:group.draft_key,options:group.questions.map(()=>0)}})
    assert.equal(res.status(),200)
    await button('退出登录').click()
    await login('teacher')
    await button('深色').click()
    await button('教师工作台').click()
    await page.getByLabel('班级节点热力图').waitFor()
    await page.waitForTimeout(600)
    await shot('night')
    await page.getByRole('row').filter({hasText:'先序遍历'}).filter({hasText:'知识点'}).first().getByRole('button',{name:'质检',exact:true}).click()
    const publish=button(/^发布正文与/)
    await publish.waitFor()
    await page.setViewportSize({width:390,height:844})
    await publish.scrollIntoViewIfNeeded()
    await page.waitForFunction(() => {
      const bar = document.querySelector('[aria-label="教师工作台视图"]')
      return bar && !bar.hasAttribute('data-glass-moving') &&
        bar.querySelector('[aria-selected=true] [data-glass-highlight]')
    })
    await page.waitForTimeout(300)
    assert.ok(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await shot('review')
    const receipt=page.waitForResponse(r=>r.url().includes(node+'/lesson/publish'))
    await publish.click()
    assert.equal((await receipt).status(),200)
    await page.getByText('微课已审核发布。').waitFor()
    await page.keyboard.press('Escape')
    await button('退出登录').click()
    await login('beta')
    await page.setViewportSize({width:1440,height:900})
    await marker('unseen')
    assert.equal((await get(node+'/submission-history')).submissions.length,0)
    assert.equal((await page.request.get(base+project+'/analytics')).status(),403)
    await button('退出登录').click()
    await login('alpha')
    assert.equal((await get(node+'/submission-history')).submissions.length,1)
    const course=await get(project)
    assert.equal(course.progress['traversal-pre'].attempts,1)
    assert.equal(course.regions.flatMap(r=>r.nodes).find(n=>n.id==='traversal-pre').lesson.reviewed_by_teacher,true)
    const results=(await res.json()).result
    assert.ok(results.some(r=>!r.correct))
    const revised=await get(node+'/practice/0')
    const fixed=await page.request.post(base+node+'/practice/0',{headers:{Origin:base,'X-Knowterra-Account':'id-alpha'},
      data:{submission_id:'correction',draft_key:revised.draft_key,options:results.map(r=>r.answer_index)}})
    assert.equal(fixed.status(),200)
    const state=(await fixed.json()).progress
    assert.ok(state.explored && state.assessment.corrected)
    await marker(state.mastered?'complete':'explored')
    assert.equal((await get(node+'/submission-history')).submissions.length,2)
    console.log('After correction',state.explored,state.mastered,state.assessment.corrected)
    assert.deepEqual(errors,[])
    console.log('Isolated classroom: student submission → teacher publication → other student 403/0 receipts → original student 1 receipt and reviewed lesson OK')
  }finally{
    server.stdin.end('\n')
    if(browser)await browser.close()
  }
}
verify().catch(e=>{console.error(e);process.exitCode=1})
