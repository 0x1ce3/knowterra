import { useGlassPending } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-layer'
import { useState, type CSSProperties } from 'react'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from '../../prototypes/V4.7-实验交互/src/components/liquid-glass/glass-popup'

type Props = {
  value: string
  label: string
  placeholder?: string
  disabled?: boolean
  groups: { id?: string; title?: string; items: { value: string; label: string }[] }[]
  onChange: (value: string) => void
  className?: string
}

// Radix controls focus, typeahead, item selection and positioning. GlassPopup
// owns both canvases. A bounded exit keeps Radix Presence alive until its
// spring finishes, including when the renderer is interrupted during close.
export default function GlassPicker({ value, label, placeholder, groups, onChange, className, disabled }: Props) {
  const pending = useGlassPending()
  const popup = useGlassPopup({ matchWidth: true })
  const [open, setOpen] = useState(false)
  let index = 0
  return <Select disabled={disabled} value={value} onValueChange={onChange} open={open} onOpenChange={setOpen}>
    <SelectTrigger data-glass-host="" data-study-picker="" aria-label={label} className={className}>
      {!pending && <GlassPopupAnchor popup={popup} />}
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent data-glass-popup={pending ? undefined : ""} data-glass-skip="" data-study-options=""
      data-open={open ? '' : undefined} data-ending-style={open ? undefined : ''}
      position="popper" sideOffset={12} collisionPadding={10}
      surface={!pending && <GlassPopupSurface popup={popup} />}
      onAnimationEnd={event => {
        if (open || event.animationName !== 'glass-hold') return
        for (const a of event.currentTarget.getAnimations()) {
          if (a instanceof CSSAnimation && a.animationName === 'study-picker-close') a.finish()
        }
      }}>
      {groups.filter(g => g.items.length).map(group => <SelectGroup key={group.id ?? group.title ?? label}>
        {group.title && <SelectLabel>{group.title}</SelectLabel>}
        {group.items.map(item => <SelectItem key={item.value} value={item.value}
          style={{ '--glass-i': index++ } as CSSProperties}>{item.label}</SelectItem>)}
      </SelectGroup>)}
    </SelectContent>
  </Select>
}
