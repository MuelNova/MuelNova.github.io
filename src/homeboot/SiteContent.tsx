import {useLayoutEffect,useMemo,type ReactNode} from 'react'
import type {SiteFrame} from './siteFrame'
import {safeSiteCss} from './siteCss'
import {hasPaint,SiteContentContext,SitePaintContext,type VisiblePaint} from './useSiteContent'

export function SiteContentProvider({page,paint=null,children}:{page:SiteFrame|null;paint?:VisiblePaint;children:ReactNode}){
  const title=hasPaint(paint,"title")?page?.title:""
  useLayoutEffect(()=>{
    if(title===undefined)return
    const before=document.title
    document.title=title?title+" · zm.md":"zm.md"
    return ()=>{document.title=before}
  },[title])
  const source=hasPaint(paint,"css")?page?.css:undefined
  const css=useMemo(()=>source?safeSiteCss(source):'',[source])
  return <SitePaintContext.Provider value={paint}><SiteContentContext.Provider value={page}>
    {css&&<style data-site-styles>{css}</style>}
    {children}
  </SiteContentContext.Provider></SitePaintContext.Provider>
}
