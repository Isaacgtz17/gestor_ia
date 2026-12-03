import { lazy, Suspense, useCallback, useState, type ReactNode } from "react";
import { docTitle } from "../../lib/docs";
import { elementsToFlowchart, type FlowchartResult } from "../../lib/excalidrawToMermaid";
import { buttonPrimary } from "../../lib/ui";
import type { BoardApi } from "./Board";
import SendToClaudeDialog from "./SendToClaudeDialog";

// Excalidraw pesa varios MB: se descarga solo cuando se abre un pizarrón.
const Board = lazy(() => import("./Board"));

interface Props {
  projectPath: string;
  name: string;
  /** Botones extra para la barra (borrar…). */
  actions?: ReactNode;
}

/**
 * Un pizarrón completo: barra con "Enviar a Claude" y el lienzo de Excalidraw.
 * Se usa en la pestaña Pizarrón y como panel del escritorio.
 */
export default function BoardPanel({ projectPath, name, actions }: Props) {
  const [api, setApi] = useState<BoardApi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<{ flow: FlowchartResult; usedWholeBoard: boolean } | null>(null);

  // Funciones estables: si cambiaran en cada render, el lienzo se recargaría.
  const handleApi = useCallback((next: BoardApi | null) => setApi(next), []);
  const handleError = useCallback((message: string) => setError(message), []);

  function startSending() {
    if (!api) return;
    const all = api.getSceneElements();
    const selectedIds = Object.entries(api.getAppState().selectedElementIds)
      .filter(([, isSelected]) => isSelected)
      .map(([id]) => id);
    const usedWholeBoard = selectedIds.length === 0;
    // Con selección: los elementos elegidos más el texto que llevan dentro.
    const chosen = usedWholeBoard
      ? all
      : all.filter((e) => selectedIds.includes(e.id) || (e.containerId && selectedIds.includes(e.containerId)));
    const flow = elementsToFlowchart(chosen);
    if (flow.nodeCount === 0 && flow.notes.length === 0) {
      setError("No hay cajas ni texto que enviar. Dibuja algo primero.");
      return;
    }
    setError(null);
    setSending({ flow, usedWholeBoard });
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <div className="flex shrink-0 items-center gap-2 border-b border-stone-300 px-2 py-1 dark:border-stone-700">
        <button
          className={buttonPrimary}
          disabled={!api}
          title="Convierte las cajas y flechas seleccionadas (o todo el pizarrón) en una idea para Claude"
          onClick={startSending}
        >
          ✳ Enviar a Claude
        </button>
        <span className="min-w-0 flex-1 truncate text-[11px] text-stone-500">
          .planner/pizarron/{name} · se guarda solo
        </span>
        {actions}
      </div>
      {error && <p className="shrink-0 px-2 py-1 text-xs text-red-600 dark:text-red-400">{error}</p>}

      <div className="min-h-0 flex-1">
        <Suspense fallback={<p className="p-3 text-xs text-stone-500">Cargando Excalidraw…</p>}>
          <Board projectPath={projectPath} name={name} onApi={handleApi} onError={handleError} />
        </Suspense>
      </div>

      {sending && (
        <SendToClaudeDialog
          projectPath={projectPath}
          defaultTitle={docTitle(name)}
          flow={sending.flow}
          usedWholeBoard={sending.usedWholeBoard}
          onClose={() => setSending(null)}
        />
      )}
    </div>
  );
}
