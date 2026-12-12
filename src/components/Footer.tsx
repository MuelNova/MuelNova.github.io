import {useSiteContent} from "@/homeboot/useSiteContent";
import {safeProjectUrl} from "@/homeboot/siteFrame";
import { chrome, profile as baseProfile } from "@/data/content";
import { heroStar } from "@/data/stars";

/** 页脚：夜空收尾——像素签名行 + 版权行 + 一颗明灭的小星。 */
export default function Footer() {
  const page=useSiteContent(), profile=page?.profile??baseProfile;
  const blog=safeProjectUrl(profile.blog);
  const address=blog?new URL(blog):null;
  return (
    <footer className="relative z-10 border-t" style={{ borderColor: "var(--line)" }}>
      <div className="py-10 text-center">
        <p className="font-pixel text-sm tracking-[0.3em]" style={{ color: "var(--pink)" }}>
          {page?.footerLine??chrome.footerLine}
        </p>
        {(!page || page.tagline === heroStar.line) &&
          <p className="mt-3 px-4 text-sm" style={{ color: "var(--t2)" }}>{heroStar.line}</p>}
        <p className="mt-3 font-mono text-xs" style={{ color: "var(--t3)" }}>
          © {new Date().getFullYear()} {profile.name} ·{" "}
          <a
            href={blog} data-profile-link="blog"
            className="underline decoration-from-font underline-offset-4 transition hover:opacity-80"
            style={{ color: "var(--accent)" }}
          >
            {address?address.host+address.pathname.replace(/\/$/,""):"Blog"}
          </a>{" "}
          · <span style={{ color: "var(--sig)" }}>zm.md</span>
        </p>
        <a href="#sky" className="mt-4 inline-flex min-h-11 items-center gap-2 font-mono text-xs" style={{color:"var(--ink)"}}>
          <span aria-hidden="true" className="sparkle h-3 w-3" style={{ background: "var(--pink)" }} />
          Back to sky ↑
        </a>
      </div>
    </footer>
  );
}
