"""Portable anonymous reading sheet. No model calls, server, or grading key."""

import base64
import json
from pathlib import Path
import re


def _math_assets() -> str:
    """Inline the installed KaTeX bundle and its WOFF2s. Plain TeX survives without npm."""
    dist = Path(__file__).resolve().parents[1] / "frontend/node_modules/katex/dist"
    if not dist.is_dir():
        return ""

    def font(match):
        raw = (dist / "fonts" / match[1]).read_bytes()
        return 'src:url(data:font/woff2;base64,' + base64.b64encode(raw).decode() + ') format("woff2")'

    css = re.sub(r"src:url\(fonts/([\w-]+\.woff2)\)[^}]*", font, (dist / "katex.min.css").read_text("utf8"))
    if "url(fonts/" in css:
        raise ValueError("KaTeX font references must be embedded")
    license_text = (dist.parent / "LICENSE").read_text("utf8")
    scripts = [dist / "katex.min.js", dist / "contrib/auto-render.min.js"]
    return f"<!-- {license_text} -->\n<style>{css}</style>\n" + "".join(
        f"<script>{path.read_text('utf8')}</script>\n" for path in scripts
    )


def render_reader(data: dict) -> str:
    """Keep only public lesson text, rubrics, anonymous labels and shared course images."""
    topics = []
    for topic in data["topics"]:
        samples = [
            {"label": str(sample["label"]),
             "pages": [{"title": p["title"], "body": p["body"]} for p in sample["pages"]]}
            for sample in topic["samples"]
        ]
        if not samples or len(set(s["label"] for s in samples)) != len(samples):
            raise ValueError("Each topic requires samples with unique anonymous labels")
        sources = []
        for source in topic.get("sources", []):
            image = source["image"]
            if not re.fullmatch(r"data:image/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*", image):
                raise ValueError("Only embedded course images are allowed")
            sources.append({"image": image, "page": source["page"]})
        topics.append(dict(id=topic["id"], title=topic["title"], challenge=topic["challenge"],
                           samples=samples, sources=sources))
    if not topics or len(set(t["id"] for t in topics)) != len(topics):
        raise ValueError("At least one topic is required, and topic IDs must be unique")
    public = {"batch": data["batch"], "topics": topics, "rubric": data["rubric"]}
    payload = json.dumps(public, ensure_ascii=False, allow_nan=False).replace("<", r"\u003c")
    return _HTML.replace("<!-- assets -->", _math_assets()).replace("/* data */", payload)


_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>微课盲评 · 知洲</title>
<!-- assets -->
<style>
*{box-sizing:border-box}
:root{color-scheme:light;--ink:#192e36;--muted:#586c73;--sea:#14675f;--pale:#e6f3ed;--line:#dce3df;
font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;color:var(--ink);background:#f3f5f1}
body,h1,h2,h3,p,figure,fieldset{margin:0}
button,textarea,select{font:inherit;color:inherit;border:1px solid var(--line);background:#fff;border-radius:9px}
button,select,summary{cursor:pointer}
button,select{padding:6px 12px;font-size:14px;font-weight:550}
button:hover,select:hover{border-color:var(--sea)}
:focus-visible{outline:3px solid #c78937;outline-offset:3px}
.primary,button[aria-pressed=true]{background:var(--sea);border-color:var(--sea);color:white}
.primary:hover{background:#10544e}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.between{justify-content:space-between}
.wrap{width:min(1190px,94%);margin:auto}
header{background:#132f38;color:#fff;padding:14px 0}
header b{font:600 21px Georgia,serif;letter-spacing:.2px}
header span{font-size:14px;color:#b8d1d0}
header button{color:#183c43;background:#ecf6f0}
#topics{margin:22px 0 12px}
#topics button:not([aria-pressed=true]){background:transparent;color:#52676a}
h1{font-size:clamp(22px,3.3vw,31px);letter-spacing:.4px;line-height:1.45}
#samples{gap:6px}
#samples button{font-variant-numeric:tabular-nums;min-width:49px}
.hint,small{color:var(--muted);font-size:13px;line-height:1.6}
#intro{margin:7px 0 19px}
main{display:grid;grid-template-columns:minmax(0,1fr) 362px;gap:22px;align-items:start;padding-bottom:65px}
.paper,aside,.card,dialog{border:1px solid var(--line);background:#fff;border-radius:17px;
box-shadow:0 4px 12px #173e3605;min-width:0}
.paper{padding:0 clamp(19px,3.6vw,46px) 28px;overflow-wrap:anywhere}
#sources{border-bottom:1px solid var(--line);padding:17px 0;font-size:14px}
summary{color:var(--sea);font-weight:600}
figure{padding-top:15px}
figure img{display:block;cursor:zoom-in;width:100%;height:auto}
figure button{display:block;padding:0;overflow:hidden;width:100%}
figcaption{font-size:13px;color:var(--muted);margin:5px 0}
.chapter{padding:27px 0 8px}
.chapter+.chapter{border-top:1px solid var(--line);margin-top:18px}
h2{font-size:22px;line-height:1.5;font-weight:680;margin:0 0 16px;display:flex;align-items:baseline;gap:12px}
h2 span{color:var(--sea);font:italic 24px Georgia,serif}
.body{font-size:17px;line-height:1.94;white-space:pre-wrap;color:#23383e;overflow-wrap:anywhere;tab-size:4}
.body pre{margin:14px 0;padding:18px;background:#153742;color:#e0f2ed;border-radius:10px;overflow:auto;
white-space:pre;font-size:14px;line-height:1.65}
.body code{font: .92em/1.5 Consolas,monospace;background:#eef3f1;padding:2px 5px;border-radius:4px}
.body .katex{font-size:1.1em;white-space:normal}
.katex-display{overflow-x:auto;overflow-y:hidden;padding:6px 0}
aside{position:sticky;top:15px;max-height:calc(100dvh - 30px);overflow:auto;padding:21px 22px}
h3{font-size:18px;font-weight:680}
#meter{color:var(--sea);font-size:13px}
#rubric{margin:12px 0;border-bottom:1px solid var(--line)}
.rating{padding:10px 0;border-top:1px solid var(--line)}
.rating .row{gap:5px}
.rating button{padding:3px 0;min-width:31px;font-size:14px}
.rating button:last-child{font-size:12px;min-width:43px}
.rating details{font-size:13px;padding-top:5px}
.rating summary{color:var(--muted);font-weight:400}
.rating p{margin:4px 0}
label{display:block;font-weight:600;margin:12px 0 6px;font-size:14px}
textarea{display:block;width:100%;resize:vertical;font-size:15px;padding:8px 10px;min-height:62px;line-height:1.5}
#preference{max-width:100%}
#storage{margin-top:13px}
.card{margin:18px 0;padding:22px}
#question{background:#f0f7f4;border-color:#cadfd8;scroll-margin:12px}
#question h3{color:var(--sea);margin-bottom:6px}
#question .row{margin-top:12px}
#problem{font-size:16px}
#question:target{outline:2px solid #78afa3}
#end{margin-top:17px}
dialog{padding:13px;width:min(96vw,1350px);max-width:96vw;max-height:95dvh;color:var(--ink)}
dialog::backdrop{background:#102b32c9}
dialog img{width:100%;display:block;margin-top:8px}
dialog .row{position:sticky;top:0;background:white;padding:5px}
#jump,#back{display:none}
[hidden]{display:none!important}
@media(max-width:900px){
main{display:block}aside{position:static;margin-top:20px;max-height:none}
#jump,#back{display:inline-block;color:var(--sea)}
#jump{margin-left:auto}
}
@media(max-width:540px){
.wrap{width:94%}header b{font-size:19px}header span{display:none}
#topics{margin:14px 0;gap:6px}#topics button{padding:6px 9px;font-size:13px;white-space:normal}
main{padding-bottom:28px}.paper{padding:0 16px 18px}.body{font-size:16px}h2{font-size:19px}
aside,.card{padding:15px}.rating .row{gap:4px}.rating button{min-width:32px;min-height:36px}
#samples button{min-height:38px}#sources{padding:13px 0}
}
</style>
</head>
<body>
<header><div class="wrap row between">
<div class="row"><svg width="29" height="29" viewBox="0 0 32 32" fill="none" aria-hidden="true">
<circle cx="16" cy="16" r="13" stroke="#9bd4c9"/><path fill="#dfefe3" d="M24 7 18 18 8 25 14 14Z"/>
<path fill="#5cb1aa" d="M14 14 18 18 8 25Z"/></svg><b>KnowTerra</b><span>知洲　/　微课盲评</span></div>
<button id="download">导出评分 ↓</button></div></header>
<div class="wrap" id="top">
<nav class="row" id="topics" aria-label="主题"></nav>
<div class="row between"><h1 id="title"></h1><nav class="row" id="samples" aria-label="匿名稿"></nav>
<a href="#notes" id="jump">去评分 ↓</a></div>
<p id="intro" class="hint">先读一稿，试做一道新题，再比较其他讲解。重复阅读会影响理解，个人偏好不能证明学习增益。</p>
<main>
<div>
<div class="paper"><details id="sources"><summary id="sourceTitle"></summary><div id="figures"></div></details>
<article id="pages"></article></div>
<section class="card" id="question" hidden>
<h3>换一道题试试</h3><div id="problem" class="body"></div>
<label for="answer" id="answerLabel">第一次读完这份讲解，你会怎么做？</label>
<textarea id="answer" rows="3" placeholder="写出判断和理由，也可以跳过。"></textarea>
<div class="row" id="answerButtons"><button class="primary" id="confirm">记录首答</button>
<button id="skip">跳过此题</button><small>确认或跳过后锁定，避免混入后续阅读。</small></div>
<p id="answerInfo" role="status" class="hint"></p>
</section>
<div class="row between" id="end"><small id="position"></small><button id="next" class="primary"></button></div>
</div>
<aside id="notes" aria-label="讲解评价">
<div class="row between"><h3 id="noteTitle"></h3><span id="meter"></span></div>
<p class="hint">按实际体验给分。2、4 分介于相邻标准之间，未验证请留空。</p>
<div id="rubric"></div>
<label for="stuck">卡在哪一句？</label><textarea id="stuck" rows="2" placeholder="摘录原句，写下你的疑问"></textarea>
<label for="feedback">其他反馈</label><textarea id="feedback" rows="2" placeholder="哪一步帮到了你？哪里可能讲错了？"></textarea>
<label for="preference">本主题更喜欢哪一稿？</label><select id="preference"></select>
<p id="storage" class="hint" role="status"></p><a id="back" href="#top">回到讲解 ↑</a>
</aside>
</main>
</div>
<dialog id="zoom"><div class="row between"><b id="caption"></b>
<div class="row"><button id="magnify">放大</button><button id="close">关闭</button></div></div>
<img alt="课件原图" id="big"></dialog>
<script type="application/json" id="input">/* data */</script>
<script>
"use strict";
const $=id=>document.getElementById(id);
const data=JSON.parse($('input').textContent);
const key="kt.review.1."+data.batch;
const fresh=()=>({topic:0,indices:data.topics.map(()=>0),drafts:data.topics.map(()=>""),
    report:{batch:data.batch,topics:data.topics.map(t=>({id:t.id,first_label:t.samples[0].label,
        first_answer:null,answer_state:"pending",preference:null,
        samples:t.samples.map(s=>({label:s.label,
            scores:Object.fromEntries(data.rubric.map(r=>[r[0],null])),stuck:"",feedback:""}))}))}});
let state=fresh();
try {
    const prev=JSON.parse(localStorage.getItem(key));
    if (prev && prev.report.topics.length===data.topics.length &&
        prev.report.topics.every((t,i)=>t.id===data.topics[i].id && t.samples.length===data.topics[i].samples.length &&
        t.samples.every((s,j)=>s.label===data.topics[i].samples[j].label))) state=prev;
} catch {}
const topic=()=>data.topics[state.topic], index=()=>state.indices[state.topic];
const record=()=>state.report.topics[state.topic], sample=()=>record().samples[index()];
const write=()=>{
    try {
        localStorage.setItem(key,JSON.stringify(state));
        $('storage').textContent="已保存在此浏览器。交卷请导出评分文件。";
    } catch { $('storage').textContent="此浏览器无法保存进度，请在关闭前导出。"; }
};
function element(type,text) {
    const node=document.createElement(type);
    if (text!=null) node.textContent=text;
    return node;
}
function button(text,action,pressed){
    const b=element("button",text); b.onclick=action;
    if (pressed!==undefined) b.setAttribute("aria-pressed",String(pressed));
    return b;
}
function prose(container,text) {
    container.replaceChildren();
    // Build only text and known elements. Model output must never become HTML.
    const back=String.fromCharCode(96);
    const token=new RegExp("("+back+"{3}[\\s\\S]*?"+back+"{3}|"+back+"[^\\n"+back+"]+"+back+"|\\*\\*[^\\n]+?\\*\\*)","g");
    for (const part of String(text).split(token)) {
        if (part.startsWith(back.repeat(3))) {
            container.append(element("pre",part.slice(3,-3).replace(/^[a-zA-Z0-9+#_-]*[ \t]*\r?\n/,"")));
        } else if (part.startsWith(back) && part.endsWith(back)) {
            container.append(element("code",part.slice(1,-1)));
        } else if(part.startsWith("**") && part.endsWith("**")){
            container.append(element("strong",part.slice(2,-2)));
        } else container.append(document.createTextNode(part));
    }
    if(window.renderMathInElement) renderMathInElement(container,{trust:false,maxExpand:300,maxSize:10,strict:"ignore",
        delimiters:[{left:"$$",right:"$$",display:true},{left:"\\[",right:"\\]",display:true},
            {left:"\\(",right:"\\)",display:false},{left:"$",right:"$",display:false}],
        errorCallback:()=>{}});
}
function renderSources(t) {
    $('figures').replaceChildren();
    $('sources').hidden=!t.sources.length;
    $('sourceTitle').textContent="对照原课件　·　"+t.sources.map(s=>"第 "+s.page+" 页").join(" / ");
    for(const source of t.sources) {
        const fig=element("figure"), caption="课件第 "+source.page+" 页";
        const img=element("img");img.src=source.image;img.alt=caption+"，点击放大";
        const open=button(null,()=>{
            $('big').src=source.image;
            $('caption').textContent=caption;
            $('big').style.width='100%';$('magnify').textContent='放大';
            $('zoom').showModal();
            $('zoom').scrollTo(0,0);
        });
        open.append(img); fig.append(open,element("figcaption",caption+" · 点击放大"));
        $('figures').append(fig);
    }
}
$('magnify').onclick=()=>{
    const normal=$('big').style.width==='100%';
    $('big').style.width=normal?'max(135%, 1080px)':'100%';
    $('magnify').textContent=normal?'还原':'放大';
};
$('close').onclick=()=>$('zoom').close();
$('zoom').onclick=e=>{if(e.target===$('zoom')) $('zoom').close()};
function renderScores() {
    $('noteTitle').textContent="评阅 "+sample().label+" 稿";
    const count=()=>{$('meter').textContent=Object.values(sample().scores).filter(Number.isInteger).length+" / "+data.rubric.length+" 项";};
    $('rubric').replaceChildren();
    for(const [name,a,b,c] of data.rubric){
        const row=element("section");row.className="rating";
        const bar=element("div");bar.className="row between";
        const btns=element("div");btns.className="row";
        const anchors=[a,"",b,"",c];
        for (const score of [1,2,3,4,5,null]){
            const btn=button(score??"留空",()=>{
                sample().scores[name]=score;
                for(const sibling of btns.children) sibling.setAttribute("aria-pressed",String(sibling===btn));
                count(); write();
            },sample().scores[name]===score);
            btn.setAttribute("aria-label",name+" "+(score?score+" 分":"留空"));
            btn.title=score?anchors[score-1]:"暂不评价";
            btns.append(btn);
        }
        bar.append(element("b",name),btns);
        const details=element("details");
        details.append(element("summary","评分参考"));
        for (const n of [1,3,5]) details.append(element("p",n+" 分　"+anchors[n-1]));
        row.append(bar,details); $('rubric').append(row);
    }
    count();
    for(const id of ["stuck","feedback"]) {
        $(id).value=sample()[id];
        $(id).oninput=()=>{sample()[id]=$(id).value;write()};
    }
    $('preference').replaceChildren(new Option("暂不选择",""));
    for(const s of record().samples) $('preference').add(new Option(s.label+" 稿",s.label));
    $('preference').value=record().preference??"";
    $('preference').onchange=()=>{record().preference=$('preference').value||null;write()};
}
let target=null;
function switchSample(next) {
    if(next!==index() && record().answer_state==="pending" && topic().challenge) {
        target=next;
        $('question').scrollIntoView({block:"center"});
        $('answerInfo').textContent="比较其他讲解前，请记录第一次作答或跳过此题。";
        $('answer').focus({preventScroll:true});return;
    }
    state.indices[state.topic]=next;render();window.scrollTo(0,0);
}
function render(){
    const t=topic(),i=index(),s=t.samples[i];
    target=null;
    $('title').textContent=t.title;
    $('topics').replaceChildren(...data.topics.map((v,n)=>button(v.title,()=>{
        state.topic=n; $('sources').open=false; render();window.scrollTo(0,0);
    },n===state.topic)));
    $('samples').replaceChildren(...t.samples.map((v,n)=>button(v.label+" 稿",()=>switchSample(n),n===i)));
    renderSources(t);
    $('pages').replaceChildren();
    s.pages.forEach((p,n)=>{
        const chap=element("section");chap.className="chapter";
        const title=element("h2");title.append(element("span",String(n+1).padStart(2,"0")),document.createTextNode(p.title));
        const body=element("div");body.className="body";prose(body,p.body);
        chap.append(title,body);$('pages').append(chap);
    });
    $('question').hidden=i!==0||!t.challenge;
    if(!$('question').hidden) {
        const status=record().answer_state;
        prose($('problem'),t.challenge);
        $('answer').value=record().first_answer??state.drafts[state.topic];
        $('answer').readOnly=status!=="pending";
        $('answer').hidden=$('answerLabel').hidden=status==="skipped";
        $('answerButtons').hidden=status!=="pending";
        $('answerInfo').textContent=status==="skipped"?"已跳过，未计为错误。":status==="submitted"?"已锁定首答。":"";
    }
    $('position').textContent="第 "+(i+1)+" / "+t.samples.length+" 稿";
    const more=i+1<t.samples.length;
    $('next').textContent=more?"阅读下一稿 →":state.topic+1<data.topics.length?"下一个主题 →":"导出评分 ↓";
    $('next').onclick=()=>{
        if(more) switchSample(i+1);
        else if(state.topic+1<data.topics.length) $('topics').children[state.topic+1].click();
        else $('download').click();
    };
    renderScores();write();
}
$('answer').oninput=()=>{state.drafts[state.topic]=$('answer').value;write()};
function lockAnswer(skip) {
    if(record().answer_state!=="pending") return;
    const text=$('answer').value.trim();
    if(!skip&&!text){$('answerInfo').textContent="请填写答案，或选择跳过。";$('answer').focus();return}
    record().first_answer=skip?null:text;
    record().answer_state=skip?"skipped":"submitted";
    state.drafts[state.topic]="";
    if(target!==null) switchSample(target);
    else render();
}
$('skip').onclick=()=>lockAnswer(true);
$('confirm').onclick=()=>lockAnswer(false);
$('download').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(state.report,null,2)],{type:"application/json"}));
    const link=element("a");link.href=url;link.download="知洲-盲评-"+data.batch+".json";
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
};
render();
</script>
</body>
</html>
"""
