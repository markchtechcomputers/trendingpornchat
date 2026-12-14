import { useEffect, useMemo, useState } from "react";

type PreviewData = { title?: string; description?: string; image?: string; publisher?: string; url: string };
const URL_PATTERN = /https?:\/\/[^\s<>"']+/i;

function cleanUrl(value: string) {
  return value.replace(/[),.!?;:]+$/, "");
}

export default function SharedLink({ text, className = "" }: { text: string; className?: string }) {
  const match = useMemo(() => text.match(URL_PATTERN), [text]);
  const url = match ? cleanUrl(match[0]) : "";
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!url) { setPreview(null); setFailed(false); return; }
    let active = true;
    const controller = new AbortController();
    setPreview(null);
    setFailed(false);
    fetch(`https://api.microlink.io/?url=${encodeURIComponent(url)}&palette=false`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error("Preview unavailable"); return response.json(); })
      .then(result => {
        if (!active || result.status !== "success" || !result.data) throw new Error("Preview unavailable");
        const data = result.data;
        setPreview({
          title: typeof data.title === "string" ? data.title : "",
          description: typeof data.description === "string" ? data.description : "",
          image: typeof data.image?.url === "string" ? data.image.url : "",
          publisher: typeof data.publisher === "string" ? data.publisher : new URL(url).hostname,
          url,
        });
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; controller.abort(); };
  }, [url]);

  const renderText = () => {
    if (!url || !match) return text;
    const index = match.index ?? 0;
    const raw = match[0];
    const linked = cleanUrl(raw);
    return <>{text.slice(0, index)}<a href={linked} target="_blank" rel="noopener noreferrer">{linked}</a>{raw.slice(linked.length)}{text.slice(index + raw.length)}</>;
  };

  if (!url) return <p className={className}>{text}</p>;
  return <div className={`shared-link-message ${className}`}>
    <p>{renderText()}</p>
    {preview && <a className="shared-link-preview" href={url} target="_blank" rel="noopener noreferrer">
      {preview.image && <img src={preview.image} alt="" loading="lazy" />}
      <span className="shared-link-preview-copy">
        <strong>{preview.title || preview.publisher || new URL(url).hostname}</strong>
        {preview.description && <small>{preview.description}</small>}
        <em>{preview.publisher || new URL(url).hostname} · Open link</em>
      </span>
    </a>}
    {!preview && failed && <a className="shared-link-fallback" href={url} target="_blank" rel="noopener noreferrer">Open link ↗</a>}
  </div>;
}
