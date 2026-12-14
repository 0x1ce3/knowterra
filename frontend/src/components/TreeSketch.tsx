import { Card } from '@/components/ui/card'
import { treeSketch } from '@/lib/reading-layout'

export function TreeSketch({ title, tree, path }: { title: string; tree: NonNullable<ReturnType<typeof treeSketch>>; path?: string[] }) {
  const { origin, nodes, edges, height } = tree
  const radius = nodes.length <= 3 ? 30 : nodes.length > 9 ? 15 : 18
  const description = edges.map(({ from, to }) =>
    `${nodes[from].label} 的${to < from ? '左' : '右'}孩子是 ${nodes[to].label}`).join('，')
  return <Card className="gap-2 rounded-xl border-primary/15 bg-linear-to-b from-card to-indigo-50/70 px-5 py-5 shadow-none">
    <figure className="space-y-3">
      <figcaption className="text-sm font-semibold text-primary">{title}</figcaption>
      <svg viewBox={`0 0 360 ${height}`} role="img" aria-label={description} className="mx-auto w-full max-w-sm">
        {edges.map(({ from, to }) => <line key={to} x1={nodes[from].x} y1={nodes[from].y}
          x2={nodes[to].x} y2={nodes[to].y} stroke={path?.includes(nodes[to].label) ? 'var(--primary)' : 'currentColor'}
          strokeOpacity={path?.includes(nodes[to].label) ? 1 : .35} strokeWidth={path?.includes(nodes[to].label) ? 3 : 2} />)}
        {nodes.map(({ label, x, y }, i) => <g key={i} transform={`translate(${x},${y})`}>
          <circle r={radius} fill={(path ? label === path.at(-1) : i === origin) ? 'var(--primary)' : 'var(--card)'} stroke="var(--primary)" strokeWidth="1.5" />
          <text dominantBaseline="central" textAnchor="middle" fontSize={Math.min(21, radius * 1.6 / Array.from(label).length)}
            fontWeight="600" fill={(path ? label === path.at(-1) : i === origin) ? 'var(--primary-foreground)' : 'var(--primary)'}>{label}</text>
        </g>)}
      </svg>
    </figure>
  </Card>
}
