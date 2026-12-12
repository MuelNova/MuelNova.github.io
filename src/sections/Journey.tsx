import type { CSSProperties } from "react";
import Section from "@/components/Section";
import { ACCENTS, type Accent } from "@/components/CardFace";
import { useSiteContent } from "@/homeboot/useSiteContent";
import { interests as baseInterests, milestones as baseMilestones, sectionTitles as headings } from "@/data/content";
import "./journey.css";

function accent(name: string) {
  return Object.hasOwn(ACCENTS, name) ? ACCENTS[name as Accent] : ACCENTS.cyan;
}

export default function Journey() {
  const page = useSiteContent();
  const milestones = page?.milestones ?? baseMilestones;
  const interests = page?.interests ?? baseInterests;
  const section = (page?.sectionTitles ?? headings).journey;

  return (
    <Section id="journey" kana={section.kana} title={section.title}>
      <ol className="journey-timeline">
        {milestones.map((entry, index) => (
          <li key={index} style={{ "--step": index, "--point": accent(entry.color) } as CSSProperties}>
            <p className="journey-date">
              <span className="journey-point sparkle" aria-hidden="true" />
              {entry.year}
            </p>
            <h3 className="journey-role">{entry.title}</h3>
            <p className="journey-place">{entry.desc}</p>
          </li>
        ))}
      </ol>
      <div className="journey-interests">
        {interests.map((interest, index) => (
          <article key={index}>
            <h3>
              <span aria-hidden="true" style={{ color: accent(interest.accent) }}>{interest.icon}</span>
              {interest.title}
            </h3>
            <p>{interest.desc}</p>
          </article>
        ))}
      </div>
    </Section>
  );
}
