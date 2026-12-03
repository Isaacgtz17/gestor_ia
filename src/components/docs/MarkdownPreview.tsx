import DOMPurify from "dompurify";
import { marked } from "marked";
import { useEffect, useRef } from "react";

/** Vista previa de Markdown. */
export default function MarkdownPreview({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    // El HTML generado se limpia antes de insertarlo: el Markdown puede venir de cualquier parte.
    const html = marked.parse(source, { async: false, gfm: true }) as string;
    container.innerHTML = DOMPurify.sanitize(html);
  }, [source]);

  return <div ref={ref} className="md-preview select-text" />;
}
