import DOMPurify from "dompurify";
import { marked } from "marked";
import { useEffect, useRef } from "react";

let mermaidCounter = 0;

/** Dibuja los bloques ```mermaid del contenedor. La librería se carga solo cuando hace falta. */
async function renderMermaidBlocks(container: HTMLElement, isCurrent: () => boolean) {
  const blocks = Array.from(container.querySelectorAll<HTMLElement>("pre > code.language-mermaid"));
  if (blocks.length === 0) return;

  const { default: mermaid } = await import("mermaid");
  const dark = document.documentElement.classList.contains("dark");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "neutral",
    fontFamily: "inherit",
  });

  for (const block of blocks) {
    const code = block.textContent ?? "";
    const holder = document.createElement("div");
    try {
      // `parse` falla con un error legible; así `render` no deja restos en la página.
      await mermaid.parse(code);
      const { svg } = await mermaid.render(`planner-mermaid-${mermaidCounter++}`, code);
      holder.className = "md-mermaid";
      holder.innerHTML = svg;
    } catch (e) {
      holder.className = "md-mermaid-error";
      holder.textContent = `Diagrama con error: ${e instanceof Error ? e.message : String(e)}`;
    }
    // Si el texto cambió mientras se dibujaba, este resultado ya no sirve.
    if (!isCurrent()) return;
    block.parentElement?.replaceWith(holder);
  }
}

/** Vista previa de Markdown, con los bloques ```mermaid dibujados como diagramas. */
export default function MarkdownPreview({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container) return;
    let current = true;
    // El HTML generado se limpia antes de insertarlo: el Markdown puede venir de cualquier parte.
    const html = marked.parse(source, { async: false, gfm: true }) as string;
    container.innerHTML = DOMPurify.sanitize(html);
    renderMermaidBlocks(container, () => current);
    return () => {
      current = false;
    };
  }, [source]);

  return <div ref={ref} className="md-preview select-text" />;
}
