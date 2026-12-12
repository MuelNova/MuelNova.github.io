import { lazy, Suspense, useState } from "react";
import { hasPaint, useSitePaint } from "@/homeboot/useSiteContent";
import { safeProjectUrl, type SiteFrame } from "@/homeboot/siteFrame";
import { PATH } from "@/remix/defaults";
import { useRemix } from "@/remix/useRemix";
import Section from "@/components/Section";
import { projects, sectionTitles as headings, sideProjects, sideQuestsTitle as sideTitle } from "@/data/content";
import { ProjectMark, ProjectPrint } from "./ProjectPrint";
import "./projects.css";

const RemixCard = lazy(() => import("@/remix/RemixCard"));
const baseEntries = [...projects, ...sideProjects];

export default function Projects({ site }: { site?: SiteFrame | null }) {
  const { view, open, hasEdits, launch } = useRemix();
  const section = (site?.sectionTitles ?? headings).projects;
  const paint = useSitePaint();
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const sideFirst = view.order === "side-first";
  const rows = (site?.projects ?? baseEntries)
    .map((project, index) => ({ project, index }))
    .filter(({ index }) => hasPaint(paint, `project${index}`));
  const groups = [
    { id: "main", title: sideFirst ? "MAIN PROJECTS" : null, rows: rows.filter(row => row.index < projects.length) },
    { id: "side", title: site?.sideQuestsTitle ?? sideTitle, rows: rows.filter(row => row.index >= projects.length) },
  ];
  if (sideFirst) groups.reverse();

  // Resolve through this frame's painted rows; never cache a stale guest record.
  const order = groups.flatMap(group => group.rows);
  const preview = order.find(row => row.index === (hovered ?? focused)) ?? order[0];
  const folio = (row: typeof preview) => String(order.indexOf(row) + 1).padStart(2, "0");

  return (
    <Section id="projects" kana={section.kana} title={section.title}>
      <div className="project-catalogue" onMouseLeave={() => setHovered(null)}>
        {preview && (
          <figure className="project-preview" aria-hidden="true" data-preview-index={preview.index}>
            <ProjectPrint index={preview.index} />
            <figcaption>
              <span className="project-folio">{folio(preview)}</span>
              <span className="project-caption">{preview.project.name}</span>
              <p>{preview.project.desc}</p>
            </figcaption>
          </figure>
        )}
        <div>
          {groups.map(group => group.rows.length > 0 && (
            <div className="project-group" key={group.id}>
              {hasPaint(paint, "navigation") && group.title && <h3 className="project-group-title">{group.title}</h3>}
              <ul className="project-index" data-project-group={group.id}>
                {group.rows.map(row => {
                  const { project: p, index } = row;
                  const url = safeProjectUrl(p.url);
                  const lead = row === order[0];
                  return (
                    <li key={index} data-project-index={index} data-previewed={row === preview || undefined}>
                      <a
                        href={url}
                        target={url ? "_blank" : undefined}
                        rel={url ? "noreferrer" : undefined}
                        className={lead ? "project-link project-lead" : "project-link"}
                        aria-label={p.name + " — " + p.desc + (url ? " (opens in a new tab)" : "")}
                        aria-describedby={`project-meta-${index}`}
                        onMouseEnter={() => setHovered(index)}
                        onFocus={() => { setHovered(null); setFocused(index); }}
                        onBlur={() => setFocused(null)}
                      >
                        {lead && <ProjectPrint index={index} />}
                        {!lead && <ProjectMark index={index} />}
                        <span aria-hidden="true" className="project-folio">{folio(row)}</span>
                        <span className="doc-name project-name">{p.name}</span>
                        <span data-project-desc className="project-summary">{p.desc}</span>
                        <span id={`project-meta-${index}`} className="project-meta">
                          {[p.lang, p.tag].filter(Boolean).join(" · ")}
                          {p.stars != null && <span className="project-stars">★ {p.stars}</span>}
                        </span>
                        {url && <span aria-hidden="true" className="project-arrow">↗</span>}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
      {!paint && (open || hasEdits) && (
        <div id="remix-card" className="remix-project-card">
          <div>
            <span>YOUR SLOT</span>
            <button type="button" onClick={() => launch("files", PATH.html)}>Edit my card ↗</button>
          </div>
          <Suspense fallback={null}><RemixCard html={view.html} css={view.css} /></Suspense>
        </div>
      )}
    </Section>
  );
}
