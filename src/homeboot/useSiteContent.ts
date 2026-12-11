import {createContext,useContext} from 'react'
import type {SiteFrame} from './siteFrame'

export type VisiblePaint={readonly stages:readonly string[]}|null
export const hasPaint=(paint:VisiblePaint|undefined,stage:string)=>paint==null||paint.stages.includes(stage)
export const SiteContentContext=createContext<SiteFrame|null>(null)
export const SitePaintContext=createContext<VisiblePaint>(null)
export function useSiteContent(){return useContext(SiteContentContext)}
export function useSitePaint(){return useContext(SitePaintContext)}
