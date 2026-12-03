import { useState } from "react";
import { emptyMeta, listConversations, saveConversation } from "../../lib/claude";
import { listDocs, uniqueDocName, writeDoc } from "../../lib/docs";
import { ideaDocument, type FlowchartResult } from "../../lib/excalidrawToMermaid";
import { sendToTerminal, useTerminals } from "../../lib/terminals";
import { button, buttonPrimary, input, label } from "../../lib/ui";
import MarkdownPreview from "../docs/MarkdownPreview";

interface Props {
  projectPath: string;
  defaultTitle: string;
  flow: FlowchartResult;
  /** Si no había nada seleccionado, se usó todo el pizarrón. */
  usedWholeBoard: boolean;
  onClose: () => void;
}

const NEW_SESSION = "nueva";

/**
 * "Enviar a Claude": guarda la idea como nota en `.planner/notas/<slug>.md` y se la pasa a una
 * sesión nueva o a una ya abierta. El pedido se puede editar antes de enviar.
 */
export default function SendToClaudeDialog({ projectPath, defaultTitle, flow, usedWholeBoard, onClose }: Props) {
  const { terminals, openTerminal, setActiveId, setMaximized } = useTerminals();
  const openSessions = terminals.filter((t) => t.kind === "claude" && t.projectPath === projectPath);

  const [title, setTitle] = useState(defaultTitle);
  const [request, setRequest] = useState("Revisa esta idea y propón un plan de implementación paso a paso.");
  const [target, setTarget] = useState(NEW_SESSION);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleanTitle = title.trim() || "Idea";
  const document = ideaDocument(cleanTitle, flow, request);

  async function handleSend() {
    setBusy(true);
    setError(null);
    try {
      const existing = await listDocs(projectPath, "notas");
      const name = uniqueDocName(cleanTitle, "md", existing.map((d) => d.name));
      await writeDoc(projectPath, "notas", name, document);

      const prompt = `Lee .planner/notas/${name} y atiende lo que pide la sección Pedido para Claude.`;
      let sessionId: string | undefined;
      if (target === NEW_SESSION) {
        sessionId = crypto.randomUUID();
        openTerminal({
          kind: "claude",
          title: cleanTitle,
          projectPath,
          sessionId,
          args: ["--session-id", sessionId, prompt],
          maximize: true,
        });
      } else {
        const terminal = openSessions.find((t) => t.id === target);
        if (!terminal || !sendToTerminal(terminal.id, prompt)) {
          throw new Error("Esa sesión ya no está abierta. La idea quedó guardada; elige otra sesión.");
        }
        sessionId = terminal.sessionId;
        setActiveId(terminal.id);
        setMaximized(true);
      }

      // Vínculo nota ↔ sesión, en conversaciones.json.
      if (sessionId) {
        const metas = await listConversations(projectPath);
        const meta = metas.find((m) => m.sessionId === sessionId) ?? {
          ...emptyMeta(sessionId),
          nombre: cleanTitle,
          ultimaActividad: new Date().toISOString(),
        };
        const notas = Array.isArray(meta.notasVinculadas) ? (meta.notasVinculadas as string[]) : [];
        await saveConversation(projectPath, { ...meta, notasVinculadas: [...new Set([...notas, name])] });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-20 flex items-center justify-center bg-black/50 p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="flex max-h-full w-full max-w-4xl flex-col border border-stone-400 bg-stone-50 dark:border-stone-600 dark:bg-stone-900"
      >
        <div className="border-b border-stone-300 px-4 py-2 text-xs uppercase tracking-wider text-stone-600 dark:border-stone-700 dark:text-stone-400">
          Enviar idea a Claude
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-2 gap-4 overflow-y-auto p-4">
          <div className="space-y-3">
            <p className="text-xs text-stone-500">
              {usedWholeBoard ? "Sin selección: se usa todo el pizarrón. " : "Se usa lo seleccionado. "}
              {flow.nodeCount} cajas, {flow.edgeCount} conexiones, {flow.notes.length} notas.
              {flow.skippedArrows > 0 &&
                ` ${flow.skippedArrows} flecha(s) omitidas por no estar pegadas a dos cajas.`}
            </p>
            <div>
              <label className={label}>Título de la idea</label>
              <input autoFocus className={input} value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <label className={label}>Pedido para Claude</label>
              <textarea
                rows={7}
                className={`${input} resize-y`}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
              />
            </div>
            <div>
              <label className={label}>Enviar a</label>
              <select className={input} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value={NEW_SESSION}>Sesión nueva de Claude</option>
                {openSessions.map((t) => (
                  <option key={t.id} value={t.id}>
                    Sesión abierta: {t.title}
                  </option>
                ))}
              </select>
            </div>
            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          </div>

          <div className="min-h-64 overflow-auto border border-stone-300 p-3 dark:border-stone-700">
            <MarkdownPreview source={document} />
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-stone-300 px-4 py-2 dark:border-stone-700">
          <span className="min-w-0 flex-1 truncate text-[11px] text-stone-500">
            Se guarda como nota antes de enviar.
          </span>
          <button className={button} onClick={onClose}>
            Cancelar
          </button>
          <button className={buttonPrimary} disabled={busy || request.trim() === ""} onClick={handleSend}>
            Guardar y enviar
          </button>
        </div>
      </div>
    </div>
  );
}
