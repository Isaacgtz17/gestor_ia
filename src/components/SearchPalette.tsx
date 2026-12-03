import Fuse from "fuse.js";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ProjectEntry } from "../lib/config";
import { searchIndex, type SearchItem, type SearchKind } from "../lib/extras";

interface Props {
  projects: ProjectEntry[];
  onPick: (item: SearchItem) => void;
  onClose: () => void;
}

const KIND_LABEL: Record<SearchKind, string> = {
  proyecto: "Proyecto",
  tarea: "Tarea",
  notas: "Nota",
  ideas: "Idea",
  diagramas: "Diagrama",
  pizarron: "Pizarrón",
  conversacion: "Conversación",
};

const MAX_RESULTS = 40;

/** Búsqueda global (Ctrl+K): proyectos, tareas, notas, ideas, diagramas, pizarrones y conversaciones. */
export default function SearchPalette({ projects, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const projectItems = useMemo<SearchItem[]>(
    () => projects.map((p) => ({ kind: "proyecto", projectPath: p.path, title: p.name, detail: p.path, id: p.path })),
    [projects],
  );
  const nameOf = (path: string) => projects.find((p) => p.path === path)?.name ?? "";

  // El índice se arma al abrir, así siempre refleja lo que hay en disco.
  useEffect(() => {
    let cancelled = false;
    searchIndex(projects.map((p) => p.path))
      .then((found) => !cancelled && setItems(found))
      .catch((e) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [projects]);

  const fuse = useMemo(() => {
    const all = [...projectItems, ...(items ?? [])].map((item) => ({ ...item, project: nameOf(item.projectPath) }));
    return new Fuse(all, {
      keys: [
        { name: "title", weight: 3 },
        { name: "detail", weight: 1 },
        { name: "project", weight: 1 },
      ],
      threshold: 0.35,
      ignoreLocation: true,
    });
    // `nameOf` depende solo de `projects`, que ya está cubierto por `projectItems`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectItems, items]);

  const results: SearchItem[] = query.trim()
    ? fuse.search(query.trim(), { limit: MAX_RESULTS }).map((r) => r.item)
    : projectItems.slice(0, MAX_RESULTS);

  useEffect(() => setHighlighted(0), [query]);

  // Mantener a la vista el resultado resaltado al moverse con las flechas.
  useEffect(() => {
    listRef.current?.children[highlighted]?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") onClose();
    else if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlighted((i) => Math.min(i + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
    } else if (event.key === "Enter" && results[highlighted]) {
      onPick(results[highlighted]);
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center bg-black/50 p-6 pt-24"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        onKeyDown={handleKeyDown}
        className="flex max-h-[70vh] w-full max-w-2xl flex-col border border-orange-700 bg-stone-50 text-stone-900 dark:bg-stone-900 dark:text-stone-100"
      >
        <input
          autoFocus
          className="border-b border-stone-300 bg-transparent px-4 py-3 text-base outline-none dark:border-stone-700"
          placeholder="Buscar tareas, notas, ideas, conversaciones, proyectos…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
          {results.map((item, index) => (
            <button
              key={`${item.kind}:${item.projectPath}:${item.id}`}
              onMouseEnter={() => setHighlighted(index)}
              onClick={() => onPick(item)}
              className={`flex w-full items-baseline gap-3 px-4 py-1.5 text-left ${
                index === highlighted ? "bg-orange-700 text-white" : ""
              }`}
            >
              <span
                className={`w-24 shrink-0 text-[11px] uppercase tracking-wider ${
                  index === highlighted ? "text-orange-100" : "text-stone-500"
                }`}
              >
                {KIND_LABEL[item.kind]}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{item.title || "(sin título)"}</span>
              {item.kind !== "proyecto" && (
                <span
                  className={`shrink-0 text-[11px] ${index === highlighted ? "text-orange-100" : "text-stone-500"}`}
                >
                  {nameOf(item.projectPath)}
                </span>
              )}
            </button>
          ))}
          {results.length === 0 && (
            <p className="px-4 py-3 text-xs text-stone-500">{items ? "Sin resultados." : "Buscando…"}</p>
          )}
        </div>
        <p className="border-t border-stone-300 px-4 py-1.5 text-[11px] text-stone-500 dark:border-stone-700">
          {error ? (
            <span className="text-red-600 dark:text-red-400">{error}</span>
          ) : items === null ? (
            "Leyendo proyectos… (la primera vez tarda unos segundos)"
          ) : (
            `${items.length + projectItems.length} elementos · ↑↓ para moverse · Enter abre · Esc cierra`
          )}
        </p>
      </div>
    </div>
  );
}
