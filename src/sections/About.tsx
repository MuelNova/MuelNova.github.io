import Section from "@/components/Section";
import { useSiteContent } from "@/homeboot/useSiteContent";
import { about as baseAbout, sectionTitles as headings } from "@/data/content";
import "./about.css";

export default function About() {
  const page = useSiteContent();
  const about = page?.about ?? baseAbout;
  const section = (page?.sectionTitles ?? headings).about;

  return (
    <Section id="about" kana={section.kana} title={section.title}>
      <div className="about-profile">
        <div className="about-prose">
          {about.paragraphs.map((p, i) => (
            <p key={i} data-about-paragraph={i}>{p}</p>
          ))}
        </div>
        <dl className="about-facts">
          {about.facts.map((f, i) => (
            <div key={i}>
              <dt>{f.k}{i === 0 && <span className="sparkle" aria-hidden="true" />}</dt>
              <dd>{f.v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Section>
  );
}
