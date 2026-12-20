import { canCreate, identity } from '@/lib/identity'
import {
  CheckCircle2, ChevronRight, ChevronsUpDown, Circle,
  CircleHelp, FileText, FolderKanban, FolderPlus, Trash2,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { isTeachingTarget } from '@/lib/study-route'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent,
  SidebarHeader, SidebarMenu, SidebarMenuButton,
  SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem,
} from '@/components/ui/sidebar'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { KnowledgeNode, MaterialSummary, Project, ProjectSummary, Region } from '@/lib/api'
import { regionTone } from '@/lib/region-colors'
import { cn } from '@/lib/utils'

interface AppSidebarProps {
  project: Project
  projects: ProjectSummary[]
  activeRegionId: string | null
  activeNodeId: string | null
  onSelectProject: (id: string) => void
  onDeleteProject: (id: string) => void
  onSelectNode: (node: KnowledgeNode, region: Region) => void
  onSelectMaterial: (material: MaterialSummary) => void
  onOpenSource: (materialId: string, page: number) => void
  onOpenCreateProject: () => void
}

export function UnmappedSources({ project, onOpenSource }: Pick<AppSidebarProps, 'project' | 'onOpenSource'>) {
  const missing = project.source_coverage?.unmapped
  if (!missing?.length) return null
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="w-full justify-start text-xs">
          <FileText />未关联的原页 · {missing.length}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-1">
        {missing.map(ref => (
          <Button key={ref.material_id + ':' + ref.page} data-unmapped-page={ref.page}
            onClick={() => onOpenSource(ref.material_id, ref.page)} variant="ghost" size="sm"
            className="h-auto w-full justify-start text-xs">
            <span className="truncate">{project.materials.find(m => m.id === ref.material_id)?.filename ?? '课件'}</span>
            <span className="shrink-0">第 {ref.page} 页</span>
          </Button>
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

export function AppSidebar({
  project,
  projects,
  activeRegionId,
  activeNodeId,
  onSelectProject,
  onDeleteProject,
  onSelectNode,
  onSelectMaterial,
  onOpenSource,
  onOpenCreateProject,
}: AppSidebarProps) {
  return (
    <Sidebar collapsible="none" className="w-full min-w-0 bg-transparent" aria-label="工程导航">
      <SidebarHeader className="gap-2 border-b px-3 py-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="default"
                  variant="outline"
                  className="justify-between bg-background"
                  tooltip={project.title}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FolderKanban className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{project.title}</span>
                  </span>
                  <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-68" align="start">
                {projects.map(item => (
                  <DropdownMenuItem
                    key={item.id}
                    onClick={() => { if (item.id !== project.id) onSelectProject(item.id) }}
                    className="flex items-center justify-between gap-2"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className={cn('truncate', item.id === project.id && 'font-semibold')}>
                        {item.title}
                      </span>
                      {item.format === 'example' && (
                        <Badge variant="secondary" className="shrink-0 text-[10px]">演示</Badge>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.id === project.id && (
                        <CheckCircle2 className="size-3.5 text-primary" />
                      )}
                      {item.format !== 'example' && (!identity().role || identity().role === 'owner') && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`删除 ${item.title}`}
                          className="size-5 text-muted-foreground hover:text-destructive"
                          onClick={event => {
                            event.stopPropagation()
                            onDeleteProject(item.id)
                          }}
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      )}
                    </div>
                  </DropdownMenuItem>
                ))}
                {canCreate() && <><DropdownMenuSeparator />
                <DropdownMenuItem onClick={onOpenCreateProject} className="gap-2">
                  <FolderPlus className="size-4" />
                  <span>新建工程</span>
                </DropdownMenuItem></>}
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>

        {canCreate() && <Button
          variant="outline"
          size="sm"
          className="w-full justify-start"
          onClick={onOpenCreateProject}
        >
          <FolderPlus className="size-3.5" />
          <span>新建工程</span>
        </Button>}
      </SidebarHeader>

      <SidebarContent>
        <Tabs defaultValue="outline" className="flex min-h-0 flex-1 flex-col gap-0">
          <div className="border-b px-3 py-2">
            <TabsList className="grid h-8 w-full grid-cols-2">
              <TabsTrigger value="outline" className="text-xs">
                目录
              </TabsTrigger>
              <TabsTrigger value="materials" className="gap-1.5 text-xs">
                <span>资料</span>
                <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                  {project.materials.length}
                </Badge>
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="outline" className="mt-0 min-h-0 flex-1 overflow-y-auto">
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {project.regions.map((region, regionIndex) => {
                    const tone = regionTone(regionIndex)
                    const targets = region.nodes.filter(isTeachingTarget)
                    if (!targets.length) return null
                    const done = targets.filter(node => project.progress[node.id]?.explored || project.progress[node.id]?.mastered).length
                    const isOpen = activeRegionId ? activeRegionId === region.id : regionIndex === 0

                    return (
                      <Collapsible
                        key={region.id}
                        defaultOpen={isOpen}
                        open={activeRegionId === region.id ? true : undefined}
                        className="group/collapsible"
                      >
                        <SidebarMenuItem>
                          <CollapsibleTrigger asChild>
                            <SidebarMenuButton tooltip={region.title}>
                              <Badge className={cn('size-2 shrink-0 rounded-full p-0', tone.dot)} />
                              <span className="truncate font-medium">{region.title}</span>
                              <span className="ml-auto flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                                {done}/{targets.length}
                                <ChevronRight className="size-3.5 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                              </span>
                            </SidebarMenuButton>
                          </CollapsibleTrigger>
                          <CollapsibleContent>
                            <SidebarMenuSub>
                              {targets.map(node => {
                                const progress = project.progress[node.id]
                                const isSelected = activeNodeId === node.id
                                return (
                                  <SidebarMenuSubItem key={node.id}>
                                    <SidebarMenuSubButton asChild isActive={isSelected}>
                                      <button
                                        type="button"
                                        onClick={() => onSelectNode(node, region)}
                                        className="w-full text-left"
                                      >
                                        {progress?.explored || progress?.mastered ? (
                                          <CheckCircle2 className="size-3.5 shrink-0 text-primary" />
                                        ) : (node.lesson ? node.lesson.practice_count > 0 : node.quiz !== null) ? (
                                          <CircleHelp className="size-3.5 shrink-0 text-muted-foreground" />
                                        ) : (
                                          <Circle className="size-3 shrink-0 text-muted-foreground/70" />
                                        )}
                                        <span className="truncate">{node.title}</span>
                                      </button>
                                    </SidebarMenuSubButton>
                                  </SidebarMenuSubItem>
                                )
                              })}
                            </SidebarMenuSub>
                          </CollapsibleContent>
                        </SidebarMenuItem>
                      </Collapsible>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </TabsContent>

          <TabsContent value="materials" className="mt-0 min-h-0 flex-1 overflow-y-auto">
            {project.source_coverage && (
              <div className="space-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
                <p>已记录去向 {project.source_coverage.total - project.source_coverage.unmapped.length}/{project.source_coverage.total} 页</p>
                {!!project.source_corrections?.length && (
                  <Collapsible defaultOpen>
                    <CollapsibleTrigger asChild>
                      <Button variant="ghost" size="sm" className="group px-0">
                        <ChevronRight className="size-4 group-data-[state=open]:rotate-90" />
                        课件勘误 · {project.source_corrections.length} 条待核
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="space-y-2 pb-2">
                      {project.source_corrections.map(edit => (
                        <Button key={`${edit.material_id}:${edit.page}:${edit.line}`}
                          onClick={() => onOpenSource(edit.material_id, edit.page)}
                          variant="outline" className="h-auto w-full min-w-0 flex-col items-start gap-1 p-2 text-left text-xs">
                          <span className="w-full truncate text-muted-foreground">
                            {project.materials.find(m => m.id === edit.material_id)?.filename} · 第 {edit.page} 页
                          </span>
                          <span className="w-full wrap-anywhere whitespace-normal">{edit.quote}</span>
                          <span className="text-muted-foreground">查看原页</span>
                        </Button>
                      ))}
                    </CollapsibleContent>
                  </Collapsible>
                )}
                {project.regions.flatMap(region => region.nodes).filter(n => n.teaching_role === 'review').map(n =>
                  <p key={n.id}>待核 · {n.title} · {n.teaching_reason}</p>
                )}
                <UnmappedSources project={project} onOpenSource={onOpenSource} />
              </div>
            )}
            <SidebarGroup>
              <SidebarGroupContent>
                <SidebarMenu>
                  {project.materials.map(material => (
                    <SidebarMenuItem key={material.id}>
                      <SidebarMenuButton
                        onClick={() => onSelectMaterial(material)}
                        tooltip={material.filename}
                        className="h-auto py-2"
                      >
                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-xs font-medium">{material.filename}</span>
                          <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                            <span>{material.format === 'example' ? '示例' : material.format.toUpperCase()}</span>
                            <span>·</span>
                            <span>{material.page_count} 页</span>
                          </div>
                        </div>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </TabsContent>
        </Tabs>
      </SidebarContent>

    </Sidebar>
  )
}
