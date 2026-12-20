import {createPortal} from 'react-dom'
import React,{useLayoutEffect,useRef,useState} from 'react'

// Static normal map for a rounded, bevelled sheet. Only regenerate on resize.
// Positive RG bends a sample toward the right / bottom in feDisplacementMap.
export function Lens(){
  const ref=useRef(null),[map,setMap]=useState(null)
  useLayoutEffect(()=>{
    const panel=document.querySelector('.index')
    if(!CSS.supports('backdrop-filter','url(#index-lens)'))return
    const canvas=document.createElement('canvas')
    const ctx=canvas.getContext('2d')
    const update=()=>{
      const w=panel.offsetWidth,h=panel.offsetHeight
      if(!w||!h||canvas.width===w&&canvas.height===h)return
      canvas.width=w;canvas.height=h
      const pixels=ctx.createImageData(w,h)
      const r=Math.min(26,w/2,h/2)
      for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++,k+=4){
        const a=x+.5-w/2,b=y+.5-h/2
        const dx=Math.max(0,Math.abs(a)-w/2+r),dy=Math.max(0,Math.abs(b)-h/2+r)
        const len=Math.sqrt(dx*dx+dy*dy)
        const t=Math.max(0,1-(r-len)/16)
        const m=106*t*t/(len||1)
        pixels.data[k]=128-Math.sign(a)*dx*m
        pixels.data[k+1]=128-Math.sign(b)*dy*m
        pixels.data[k+3]=255
      }
      ctx.putImageData(pixels,0,0)
      setMap({w,h,url:canvas.toDataURL()})
    }
    const resize=new ResizeObserver(update)
    resize.observe(panel);update()
    return ()=>resize.disconnect()
  },[])
  return createPortal(<svg ref={ref} aria-hidden="true" style={{position:'fixed',top:0,left:0,width:map?.w,height:map?.h,pointerEvents:'none'}}>
    {map&&<defs key={map.url.length}><filter id="index-lens" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
      <feImage href={map.url} xlinkHref={map.url} x="0" y="0" width={map.w} height={map.h} preserveAspectRatio="none" result="curve"/>
      <feDisplacementMap in="SourceGraphic" in2="curve" scale="48" xChannelSelector="R" yChannelSelector="G"/>
    </filter></defs>}
  </svg>,document.body)
}

