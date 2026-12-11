import Section from "@/components/Section";
import {useSiteContent} from "@/homeboot/useSiteContent";
import {safeContactUrl} from "@/homeboot/siteFrame";
import { profile as baseProfile, sectionTitles as headings, socials as baseSocials } from "@/data/content";

/** 联络星表：整行即链接，GPG 指纹压底。 */
export default function Contact() {
  const page=useSiteContent(),socials=page?.socials??baseSocials,profile=page?.profile??baseProfile,sectionTitles=page?.sectionTitles??headings;
  return (
    <Section id="contact" kana={sectionTitles.contact.kana} title={sectionTitles.contact.title}>
      <ul className="doc-list">
        {socials.map((s,i) => {
          const url=safeContactUrl(s.url);
          return (
          <li key={i} data-contact-index={i}>
            <a
              href={url}
              target={url && !url.startsWith("mailto:") ? "_blank" : undefined}
              rel={url ? "noreferrer" : undefined}
              className="doc-row group"
            >
              <span className="doc-key w-24 shrink-0">{s.label.toUpperCase()}</span>
              <span className="doc-name min-w-0 flex-1 font-mono text-[13px] font-bold group-hover:underline" style={{ color: "var(--t1)" }}>
                {s.handle}
              </span>
              {url&&<span aria-hidden="true" className="doc-arrow">↗</span>}
            </a>
          </li>
        )})}
      </ul>
      <p className="mt-6 font-mono text-[11.5px] leading-relaxed" style={{ color: "var(--t3)" }}>
        GPG&nbsp;&nbsp;{profile.gpg}
      </p>
    </Section>
  );
}
