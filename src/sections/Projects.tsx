import { lazy, Suspense } from "react";
import {hasPaint,useSitePaint} from "@/homeboot/useSiteContent";
import {safeProjectUrl,type SiteFrame} from "@/homeboot/siteFrame";
import { PATH } from "@/remix/defaults";
import { useRemix } from "@/remix/useRemix";
import Section from "@/components/Section";
import { projects, sectionTitles as headings, sideProjects, sideQuestsTitle as sideTitle } from "@/data/content";

const RemixCard = lazy(() => import("@/remix/RemixCard"));

/**
 * 项目星表：整行即链接，发丝线分隔。
 * hover 给月色底 + 名字辉光，↗ 染色移位；focus-visible 同权。
 */
export default function Projects({site}:{site?:SiteFrame|null}) {
  const { view, open, hasEdits, launch } = useRemix();
  const sectionTitles=site?.sectionTitles??headings,sideQuestsTitle=site?.sideQuestsTitle??sideTitle;
  const sideFirst = view.order === "side-first";
  const entries=site?.projects??[...projects,...sideProjects]
  const paint=useSitePaint();
  const groups=sideFirst?['side','main']:['main','side']
  return (
    <Section id="projects" kana={sectionTitles.projects.kana} title={sectionTitles.projects.title}>
      {groups.map((group,groupNumber)=>{
        const start=group==='main'?0:6
        const rows=entries.slice(start,start+6).map((p,i)=>({p,index:start+i})).filter(({index})=>hasPaint(paint,'project'+index));
        if(!rows.length)return null;
        return <div key={group}>
          {hasPaint(paint,"navigation")&&(groupNumber>0||sideFirst)&&<h3 className={'doc-key mb-3 tracking-[0.18em] '+(groupNumber>0?'mt-9':'')}>{group==='side'?sideQuestsTitle:'MAIN PROJECTS'}</h3>}
          <ul className="doc-list" data-project-group={group}>
            {rows.map(({p,index})=>{
              const url=safeProjectUrl(p.url)
              return <li key={index} data-project-index={index}>
                <a href={url} target={url?'_blank':undefined} rel={url?'noreferrer':undefined} className="doc-row group"
                  aria-label={p.name+' — '+p.desc+(url?' (opens in a new tab)':'')}>
                  <span className="order-1 flex items-baseline gap-2 font-mono text-[13px] font-bold sm:order-none" style={{color:"var(--t1)"}}>
                    <span className="doc-name group-hover:underline">{p.name}</span>
                    {p.stars!=null&&<span className="text-[11.5px] font-normal" style={{color:"var(--star-y)"}}>★{p.stars}</span>}
                  </span>
                  <span data-project-desc className="order-4 basis-full font-mono text-[12.5px] sm:order-none sm:min-w-40 sm:basis-0 sm:grow" style={{color:"var(--t2)"}}>{p.desc}</span>
                  <span className="doc-key order-2 ml-auto sm:order-none sm:ml-0">{p.lang} · {p.tag}</span>
                  {url&&<span aria-hidden="true" className="doc-arrow order-3 sm:order-none">↗</span>}
                </a>
              </li>
            })}
          </ul>
        </div>
      })}
      {!paint && (open || hasEdits) && <div id="remix-card" className="remix-project-card">
        <div><span>YOUR SLOT</span><button type="button" onClick={()=>launch("files", PATH.html)}>Edit my card ↗</button></div>
        <Suspense fallback={null}><RemixCard html={view.html} css={view.css} /></Suspense>
      </div>}
    </Section>
  );
}
