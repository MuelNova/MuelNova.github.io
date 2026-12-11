import { useMemo } from "react";
import { cardDocument } from "./toys";

export default function RemixCard({ html, css }: { html: string; css: string }) {
  const contents = useMemo(() => cardDocument(html, css), [html, css]);
  return <iframe
    title="访客项目卡预览"
    sandbox=""
    referrerPolicy="no-referrer"
    srcDoc={contents}
    loading="lazy"
    style={{display:"block", width:"100%", height:172, border:"1px solid rgba(148,178,183,.35)", borderRadius:8, background:"#191827"}}
  />;
}
