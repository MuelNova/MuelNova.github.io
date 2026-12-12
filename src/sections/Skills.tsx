import Section from "@/components/Section";
import { useSiteContent } from "@/homeboot/useSiteContent";
import { sectionTitles as headings, skills as baseSkills } from "@/data/content";
import "./skills.css";

export default function Skills() {
  const page = useSiteContent();
  const skills = page?.skills ?? baseSkills;
  const section = (page?.sectionTitles ?? headings).skills;

  return (
    <Section id="skills" kana={section.kana} title={section.title}>
      <div className="skill-index">
        {skills.map(({ group, items }, i) => (
          <div key={i} data-skill-group={i} className="skill-row card-astra">
            <h3>
              <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              {group}
            </h3>
            <ul>
              {items.filter(Boolean).map((item, j) => (
                <li key={j} className="chip-star">{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
