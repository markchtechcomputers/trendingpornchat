import { useEffect, useMemo, useState } from "react";

type PreviewData = {
  title: string;
  description: string;
  image: string;
  video: string;
  publisher: string;
  url: string;
  kind: "link" | "image" | "video";
};
const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;

function cleanUrl(value: string) {
  return value.replace(/\\&/g, "&").replace(/&amp;/gi, "&").replace(/[),.!?;:]+$/, "");
}
function extractUrls(text: string): string[] {
  const found = Array.from(text.matchAll(URL_PATTERN), match => cleanUrl(match[0]));
  return Array.from(new Set(found)).slice(0, 5);
}
function hostname(value: string) {
  try { return new URL(value).hostname.replace(/^www\./, ""); } catch { return value; }
}

export default function SharedLink({ text, className = "" }: { text: string; className?: string }) {
  const urls = useMemo(() => extractUrls(text), [text]);
  const [previews, setPreviews] = useState<PreviewData[]>([]);

  useEffect(() => {
    if (!urls.length) { setPreviews([]); return; }
    let active = true;
    const controller = new AbortController();
    setPreviews([]);
    Promise.all(urls.map(async url => {
      try {
        const response = await fetch(`/api/link-preview?url=${encodeURIComponent(url)}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Preview unavailable");
        const data = await response.json() as Partial<PreviewData>;
        return {
          title: typeof data.title === "string" && data.title ? data.title : hostname(url),
          description: typeof data.description === "string" ? data.description : "",
          image: typeof data.image === "string" ? data.image : "",
          video: typeof data.video === "string" ? data.video : "",
          publisher: typeof data.publisher === "string" && data.publisher ? data.publisher : hostname(url),
          url,
          kind: data.kind === "image" || data.kind === "video" ? data.kind : "link",
        } satisfies PreviewData;
      } catch {
        return { title: hostname(url), description: "", image: "", video: "", publisher: hostname(url), url, kind: "link" as const };
      }
    })).then(results => { if (active) setPreviews(results); });
    return () => { active = false; controller.abort(); };
  }, [urls.join("\n")]);

  const renderText = () => {
    if (!urls.length) return text;
    const matches = Array.from(text.matchAll(URL_PATTERN));
    const parts: React.ReactNode[] = [];
    let cursor = 0;
    matches.forEach((match, index) => {
      const raw = match[0];
      const linked = cleanUrl(raw);
      const start = match.index ?? 0;
      if (start < cursor) return;
      parts.push(text.slice(cursor, start));
      parts.push(<a key={`url-${index}`} href={linked} target="_blank" rel="noopener noreferrer">{linked}</a>);
      parts.push(raw.slice(linked.length));
      cursor = start + raw.length;
    });
    parts.push(text.slice(cursor));
    return parts;
  };

  if (!urls.length) return <p className={className}>{text}</p>;
  return <div className={`shared-link-message ${className}`}>
    <p>{renderText()}</p>
    <div className="shared-link-preview-list">
      {previews.map(preview => <a className="shared-link-preview" href={preview.url} target="_blank" rel="noopener noreferrer" key={preview.url}>
        {preview.kind === "video" && preview.video
          ? <video src={preview.video} controls playsInline preload="metadata" onClick={event => event.stopPropagation()} />
          : preview.image
            ? <img src={preview.image} alt={preview.title ? `${preview.title} preview` : "Link preview"} loading="lazy" referrerPolicy="no-referrer" onError={event => { event.currentTarget.style.display = "none"; }} />
            : null}
        <span className="shared-link-preview-copy">
          <strong>{preview.title}</strong>
          {preview.description && <small>{preview.description}</small>}
          <em>{preview.publisher} · Open link ↗</em>
        </span>
      </a>)}
    </div>
  </div>;
}
