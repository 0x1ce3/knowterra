import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { api, errorText, type Citation, type KnowledgeAudit, type Project, type SourceRef } from '@/lib/api'
import { groupAuditHints, pageRoutes } from '@/lib/audit-groups'

const labels: Record<string, string> = {
  uncovered: '未匹配', translation: '译名待核', conflict: '目录冲突', duplicate: '疑似重复', mention_only: '仅提及',
  review: '待核对', decision: '重组记录', matched: '已关联', taught: '正文补充',
  route: '逐页去向', archive: '归档项',
}
const bodyLabels: Record<string, string> = {
  unassigned: '缺具体归属', ambiguous: '归属冲突', missing: '正文未检出', mention: '仅见词项',
  evidence: '有解释线索', pending: '待生成',
}
const kinds: Record<string, string> = {
  concept:'概念', code:'代码', formula:'公式', heading:'目录', table:'表格', figure:'图形',
  page:'原页', visual_only:'纯图', unknown:'媒体', retain:'保留', merge:'合并', group:'归组', review:'保留待核',
}
type Row = { status: string; reason: string; title: string; refs: (SourceRef & { line?: number | null })[]; targets: string; kind: string
  body?: string; excerpt?: string; page?: string }

function rowsOf(data: KnowledgeAudit, project: Project): Row[] {
  const names = new Map(project.regions.flatMap(r=>r.nodes.map(n=>[n.id,n.title] as const)))
  const titles = (ids: string[]) => ids.map(id=>names.get(id) ?? id).join('、')
  return [
    ...(data.page_ledger ?? []).flatMap(page => (page.corrections ?? []).map(edit => ({
      status: 'review', kind: 'page', title: '勘误待核 · ' + edit.quote,
      reason: '请对照原页确认修正范围', refs: [edit], targets: titles(page.node_ids),
    }))),
    ...pageRoutes(data).map(row=>({...row, targets:titles(row.refs[0].node_ids)})),
    ...data.conflicts.map(c=>({ status:'conflict', kind:'heading', title:c.text, reason:c.reason,
      refs:[c], targets:'目录原文 · '+c.expected.join('、') })),
    ...data.duplicate_candidates.map(c=>({status:'duplicate', kind:'concept', title:c.title, reason:c.reason,
      refs:project.regions.flatMap(r=>r.nodes.filter(n=>c.node_ids.includes(n.id)).flatMap(n=>n.source_refs??[])),
      targets:titles(c.node_ids)})),
    ...data.decisions.filter(d=>d.action!=='mention_only').map(d=>({
      status: d.action==='review'?'review':'decision', kind:d.action,
      title: d.sources.map(n=>n.title).join('、') || '未确认的重组建议',
      refs:d.sources.flatMap(n=>n.refs), targets:d.target_id ? titles([d.target_id]) : '', reason:d.reason,
    })),
    ...groupAuditHints(data.items).map(refs=>{
      const t=refs[0]
      const reason=t.lesson_status==='missing' || t.lesson_status==='mention'
        ? t.reason+'。补讲本目标并复核出处' : t.reason
      return { status:t.status, kind:t.kind, reason, title:t.alias ? t.text + '（' + t.alias + '）' : t.text,
        refs, targets:titles(t.node_ids), body:t.lesson_status, excerpt:t.excerpt,
        page:t.lesson_node && t.lesson_page ? titles([t.lesson_node]) + ' · ' + t.lesson_page : undefined }
    }),
  ]
}

function SourceExcerpt({ projectId, source }: { projectId:string; source:SourceRef }) {
  const [page,setPage] = useState<Citation>()
  const [failure,setFailure] = useState('')
  useEffect(()=>{
    const controller = new AbortController()
    void api.materialPage(projectId,source.material_id,source.page,controller.signal)
      .then(next=>{ if (!controller.signal.aborted) setPage(next) })
      .catch(e=>{ if (!controller.signal.aborted) setFailure(errorText(e)) })
    return ()=>controller.abort()
  },[projectId,source])
  if (!page) return <p role="status">{failure || '正在读取原页…'}</p>
  return <div className="max-h-96 overflow-y-auto rounded-lg border bg-slate-50 p-3 text-sm">
    {!page.image_url && <p className="mb-1 text-xs text-muted-foreground">仅有提取文字，图表请对照本地原课件。</p>}
    {page.image_url && <img src={page.image_url} alt={page.filename+' 第 '+page.number+' 页'} className="mb-2 w-full"/>}
    <p className="whitespace-pre-wrap wrap-anywhere">{page.text}</p>
  </div>
}

const batchSize=12

export function KnowledgeAuditPanel({project}:{project:Project}) {
  const top=useRef<HTMLHeadingElement>(null)
  function move(delta:number) {
    setOffset(current=>current+delta)
    setSelected(undefined)
    top.current?.scrollIntoView({block:'start'})
    top.current?.focus({preventScroll:true})
  }
  const [data,setData]=useState<KnowledgeAudit>()
  const [error,setError]=useState('')
  const [revision,setRevision]=useState(0)
  const [body,setBody]=useState(false)
  const [filter,setFilter]=useState('')
  const [file,setFile]=useState('all')
  const [query,setQuery]=useState('')
  const [offset,setOffset]=useState(0)
  const [selected,setSelected]=useState<SourceRef>()
  useEffect(()=>{
    const controller=new AbortController()
    void api.knowledgeAudit(project.id,controller.signal).then(result=>{
      if (!controller.signal.aborted) setData(result)
    }).catch(e=>{ if(!controller.signal.aborted) setError(errorText(e)) })
    return ()=>controller.abort()
  },[project.id,revision])
  const rows=useMemo(()=>data ? rowsOf(data,project):[],[data,project])
  const files=new Map(project.materials.map(m=>[m.id,m.filename]))
  function reset(){ setOffset(0);setSelected(undefined) }
  if(error) return <p role="alert">{error} <Button variant="outline" size="sm"
    onClick={()=>{setError('');setRevision(revision+1)}}>重试</Button></p>
  if(!data) return <p role="status">正在核对原页与地图…</p>
  const q=query.trim().toLowerCase()
  const candidates=rows.filter(r=>(file==='all'||r.refs.some(ref=>ref.material_id===file))
    && (!q || [r.title,r.reason,r.targets,r.excerpt,kinds[r.kind]].join(' ').toLowerCase().includes(q)))
  const options=body ? bodyLabels : labels
  const group=(row:Row)=>body ? row.body : row.status
  const totals:Record<string,number>={}
  for(const r of candidates){
    const key=group(r)
    if(key) totals[key]=(totals[key]??0)+1
  }
  const active=filter || Object.keys(options).find(key=>totals[key]) || Object.keys(options)[0]
  const hits=candidates.filter(r=>group(r)===active)
  return <Card className="min-w-0 gap-0 py-0">
    <CardContent className="space-y-3 p-4">
      <h3 ref={top} tabIndex={-1} className="font-semibold">
        {data.page_counts
          ? [`共 ${data.pages} 页`, `目标关联 ${data.page_counts.mapped ?? 0} 页`,
            data.page_counts.overview && `仅导览 ${data.page_counts.overview} 页`,
            data.page_counts.archive && `归档 ${data.page_counts.archive} 页`,
            data.page_counts.correction_pending && `勘误单列 ${data.page_counts.correction_pending} 页`,
            data.page_counts.unassigned && `缺归属 ${data.page_counts.unassigned} 页`].filter(Boolean).join(' · ')
          : `地图已引用 ${data.referenced_pages} / ${data.pages} 页`}
      </h3>
      <div className="flex flex-wrap gap-2">
        {[false,true].map(mode=><Button key={String(mode)} variant={body===mode?'default':'outline'}
          size="sm" aria-pressed={body===mode} onClick={()=>{setBody(mode);setFilter('');reset()}}>
          {mode?'讲解正文':'地图归属'}
        </Button>)}
      </div>
      <p className="text-xs text-muted-foreground">{body
        ? '仅已确认归属的目标计入待生成。解释线索仍需核对原意。'
        : active === 'route' ? '逐页核对出处。已关联的内容仍需检查讲解和图示。'
        : '同一课件和节点范围内的重复提示按组计数，可逐页核对。'}</p>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <Select value={file} onValueChange={v=>{setFile(v);setFilter('');reset()}}>
          <SelectTrigger aria-label="筛选课件" className="w-full min-w-0"><SelectValue/></SelectTrigger>
          <SelectContent><SelectItem value="all">全部课件</SelectItem>
            {project.materials.map((m,i)=><SelectItem key={m.id} value={m.id}>{i+1}. {m.filename}</SelectItem>)}
          </SelectContent>
        </Select>
        <Input aria-label="查找核对项" placeholder="搜索概念、代码、公式或图形" value={query}
          onChange={e=>{setQuery(e.target.value);setFilter('');reset()}}/>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(options).map(([key,label])=><Button key={key} size="sm" variant={key===active?'default':'outline'}
          className="h-7 px-2 text-xs tabular-nums" aria-pressed={key===active}
          onClick={()=>{setFilter(key);reset()}}>{label} {totals[key]??0}</Button>)}
      </div>
      {hits.length===0 && <p className="text-sm text-muted-foreground">没有符合条件的记录。</p>}
      {hits.slice(offset,offset+batchSize).map((row,i)=><article key={offset+i}
        className="min-w-0 space-y-1.5 border-t pt-3 text-sm wrap-anywhere">
        <h4 className="font-medium"><Badge variant="outline" className="mr-2">{kinds[row.kind]??row.kind}</Badge>{row.title}</h4>
        <p className="text-xs text-muted-foreground">{row.reason}{row.kind==='concept' && row.refs.length>1 ? ' · '+row.refs.length+' 处原文' : ''}</p>
        {row.body && <Badge variant="outline">{bodyLabels[row.body]}</Badge>}
        {row.excerpt && <blockquote className="border-l-2 pl-3 text-sm">
          <p className="text-xs text-muted-foreground">{row.page}</p>{row.excerpt}
        </blockquote>}
        {row.targets && <p className="text-xs text-indigo-800">{row.targets}</p>}
        <div className="flex flex-wrap gap-1">
          {row.refs.map((r,j)=><Button key={j} variant="secondary" size="sm" aria-expanded={selected===r}
            className="h-auto max-w-full whitespace-normal py-1 text-xs wrap-anywhere"
            onClick={()=>setSelected(selected===r?undefined:r)}>{files.get(r.material_id)} · 第 {r.page} 页{r.line ? ' · 第 '+r.line+' 行' : ''}</Button>)}
        </div>
        {selected && row.refs.includes(selected) && <SourceExcerpt key={selected.material_id+'/'+selected.page}
          projectId={project.id} source={selected}/>}
      </article>)}
      {hits.length>batchSize && <div className="flex items-center justify-between gap-2 border-t pt-3 text-xs">
        <Button variant="outline" size="sm" disabled={!offset} onClick={()=>move(-batchSize)}>上一页</Button>
        {offset+1}–{Math.min(offset+batchSize,hits.length)} / {hits.length}
        <Button variant="outline" size="sm" disabled={offset+batchSize>=hits.length}
          onClick={()=>move(batchSize)}>下一页</Button>
      </div>}
    </CardContent>
  </Card>
}
