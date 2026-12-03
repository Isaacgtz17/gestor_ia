import { Fragment, useEffect, useRef, useState, type PointerEvent } from "react";
import { useTerminals } from "../../lib/terminals";
import TerminalView from "./TerminalView";

const MIN_HEIGHT = 120;
/** Peso mínimo de un panel al arrastrar un divisor (el peso normal es 1). */
const MIN_WEIGHT = 0.15;
const HEIGHT_KEY = "planner.terminalHeight";
const MODE_KEY = "planner.terminalMode";

/** "tabs" = una terminal a la vez; "row" = todas lado a lado; "column" = todas apiladas. */
type DockMode = "tabs" | "row" | "column";

const MODES: { id: DockMode; label: string; title: string }[] = [
  { id: "tabs", label: "▭", title: "Una a la vez (pestañas)" },
  { id: "row", label: "▥", title: "Dividir lado a lado" },
  { id: "column", label: "▤", title: "Dividir apiladas" },
];

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // sin almacenamiento local: se usan los valores por defecto
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // no pasa nada si no se puede recordar la preferencia
  }
}

interface Props {
  /** Carpeta del proyecto que se está viendo (para las terminales nuevas). */
  projectPath: string | null;
  projectName: string | null;
}

/**
 * Panel inferior de terminales. Se puede ver una a la vez (pestañas) o todas juntas
 * en mosaico (lado a lado o apiladas) con divisores arrastrables; cambiar la altura
 * arrastrando el borde superior, maximizar y plegar. Las terminales siguen corriendo
 * aunque el panel esté plegado o se cambie de proyecto.
 */
export default function TerminalDock({ projectPath, projectName }: Props) {
  const { terminals, activeId, openTerminal, closeTerminal, setActiveId } = useTerminals();
  const [height, setHeight] = useState(() => {
    const saved = Number(readStored(HEIGHT_KEY));
    return saved >= MIN_HEIGHT ? saved : 320;
  });
  const [mode, setMode] = useState<DockMode>(() => {
    const saved = readStored(MODE_KEY);
    return saved === "row" || saved === "column" ? saved : "tabs";
  });
  const [collapsed, setCollapsed] = useState(false);
  const [maximized, setMaximized] = useState(false);
  /** Tamaño relativo de cada panel en modo mosaico (por id de terminal). */
  const [weights, setWeights] = useState<Record<string, number>>({});

  const bodyRef = useRef<HTMLDivElement>(null);
  const heightDrag = useRef<{ startY: number; startHeight: number } | null>(null);
  const dividerDrag = useRef<{
    start: number;
    perPixel: number;
    firstId: string;
    secondId: string;
    firstWeight: number;
    secondWeight: number;
  } | null>(null);

  const split = mode !== "tabs";
  const showBody = terminals.length > 0 && !collapsed;
  const weightOf = (id: string) => weights[id] ?? 1;

  // Al abrir o elegir una terminal, el panel se despliega.
  useEffect(() => {
    if (activeId) setCollapsed(false);
  }, [activeId, terminals.length]);

  // Sin terminales no tiene sentido seguir maximizado.
  useEffect(() => {
    if (terminals.length === 0) setMaximized(false);
  }, [terminals.length]);

  function changeMode(next: DockMode) {
    setMode(next);
    store(MODE_KEY, next);
    setCollapsed(false);
  }

  // ---- Altura del panel (borde superior) ----

  function onHeightDown(event: PointerEvent<HTMLDivElement>) {
    heightDrag.current = { startY: event.clientY, startHeight: height };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onHeightMove(event: PointerEvent<HTMLDivElement>) {
    const drag = heightDrag.current;
    if (!drag) return;
    const maxHeight = window.innerHeight - 120;
    setHeight(Math.min(maxHeight, Math.max(MIN_HEIGHT, drag.startHeight + drag.startY - event.clientY)));
  }

  function onHeightUp() {
    if (!heightDrag.current) return;
    heightDrag.current = null;
    store(HEIGHT_KEY, String(height));
  }

  // ---- Divisores entre paneles (modo mosaico) ----

  function onDividerDown(event: PointerEvent<HTMLDivElement>, firstId: string, secondId: string) {
    const body = bodyRef.current;
    if (!body) return;
    const size = mode === "row" ? body.clientWidth : body.clientHeight;
    const totalWeight = terminals.reduce((sum, t) => sum + weightOf(t.id), 0);
    dividerDrag.current = {
      start: mode === "row" ? event.clientX : event.clientY,
      perPixel: totalWeight / Math.max(1, size),
      firstId,
      secondId,
      firstWeight: weightOf(firstId),
      secondWeight: weightOf(secondId),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onDividerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dividerDrag.current;
    if (!drag) return;
    const position = mode === "row" ? event.clientX : event.clientY;
    // Lo que gana un panel lo pierde el vecino; ninguno baja del mínimo.
    const delta = Math.min(
      drag.secondWeight - MIN_WEIGHT,
      Math.max(MIN_WEIGHT - drag.firstWeight, (position - drag.start) * drag.perPixel),
    );
    setWeights((current) => ({
      ...current,
      [drag.firstId]: drag.firstWeight + delta,
      [drag.secondId]: drag.secondWeight - delta,
    }));
  }

  function newShell() {
    openTerminal({
      kind: "shell",
      title: projectName ? `PS ${projectName}` : "PowerShell",
      projectPath,
    });
  }

  function newClaude() {
    if (!projectPath) return;
    openTerminal({ kind: "claude", title: `Claude ${projectName ?? ""}`.trim(), projectPath });
  }

  const barButton = "px-2 py-1 text-xs text-stone-400 hover:bg-stone-800 hover:text-stone-100";

  return (
    <div
      className={`flex flex-col border-t border-stone-700 bg-stone-900 text-stone-200 ${
        maximized && showBody ? "absolute inset-0 z-10" : "shrink-0"
      }`}
    >
      {showBody && !maximized && (
        <div
          title="Arrastra para cambiar la altura"
          className="h-1 shrink-0 cursor-row-resize bg-stone-700 hover:bg-orange-700"
          onPointerDown={onHeightDown}
          onPointerMove={onHeightMove}
          onPointerUp={onHeightUp}
        />
      )}

      <div className="flex shrink-0 items-center border-b border-stone-800">
        <span className="px-3 text-[11px] uppercase tracking-widest text-stone-500">Terminales</span>
        <div className="flex min-w-0 flex-1 overflow-x-auto">
          {terminals.map((t) => (
            <div
              key={t.id}
              className={`flex shrink-0 items-center border-r border-stone-800 ${
                t.id === activeId && !collapsed ? "bg-stone-950 text-orange-400" : "text-stone-400"
              }`}
            >
              <button
                title={t.projectPath ?? undefined}
                className="max-w-56 truncate py-1 pr-1 pl-3 text-xs hover:text-stone-100"
                onClick={() => {
                  setActiveId(t.id);
                  setCollapsed(false);
                }}
              >
                {t.kind === "claude" ? "✳ " : "› "}
                {t.title}
              </button>
              <button
                title="Cerrar terminal (termina el proceso)"
                className="px-2 py-1 text-xs hover:text-red-400"
                onClick={() => closeTerminal(t.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button className={barButton} title="Nueva terminal PowerShell" onClick={newShell}>
          + Terminal
        </button>
        <button
          className={`${barButton} disabled:opacity-30`}
          title={projectPath ? "Nueva sesión de Claude Code en este proyecto" : "Abre un proyecto primero"}
          disabled={!projectPath}
          onClick={newClaude}
        >
          + Claude
        </button>
        {terminals.length > 0 && (
          <>
            <span className="mx-1 h-4 w-px bg-stone-700" />
            {MODES.map((m) => (
              <button
                key={m.id}
                title={m.title}
                className={`${barButton} ${mode === m.id ? "!text-orange-400" : ""}`}
                onClick={() => changeMode(m.id)}
              >
                {m.label}
              </button>
            ))}
            <button
              className={barButton}
              title={maximized ? "Restaurar tamaño" : "Maximizar"}
              onClick={() => {
                setMaximized((v) => !v);
                setCollapsed(false);
              }}
            >
              {maximized ? "❐" : "□"}
            </button>
            <button className={barButton} title="Plegar o desplegar" onClick={() => setCollapsed((v) => !v)}>
              {collapsed ? "▲" : "▼"}
            </button>
          </>
        )}
      </div>

      {/* El cuerpo sigue montado aunque esté plegado, para no matar las terminales.
          La estructura es la misma en todos los modos: así cambiar de modo no las reinicia. */}
      <div
        ref={bodyRef}
        className={`flex min-h-0 bg-stone-950 ${mode === "column" ? "flex-col" : "flex-row"} ${
          maximized && showBody ? "flex-1" : ""
        }`}
        style={maximized && showBody ? undefined : { height: showBody ? height : 0 }}
      >
        {terminals.map((t, index) => {
          const paneVisible = showBody && (split || t.id === activeId);
          const previous = terminals[index - 1];
          return (
            <Fragment key={t.id}>
              {split && showBody && previous && (
                <div
                  title="Arrastra para repartir el espacio"
                  className={`shrink-0 bg-stone-700 hover:bg-orange-700 ${
                    mode === "row" ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"
                  }`}
                  onPointerDown={(e) => onDividerDown(e, previous.id, t.id)}
                  onPointerMove={onDividerMove}
                  onPointerUp={() => (dividerDrag.current = null)}
                />
              )}
              <div
                className="min-h-0 min-w-0 flex-col"
                style={{ display: paneVisible ? "flex" : "none", flex: `${weightOf(t.id)} 1 0` }}
                onPointerDownCapture={() => setActiveId(t.id)}
              >
                {split && (
                  <div
                    className={`flex shrink-0 items-center border-b border-stone-800 text-[11px] ${
                      t.id === activeId ? "bg-stone-900 text-orange-400" : "text-stone-500"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate px-2 py-0.5">
                      {t.kind === "claude" ? "✳ " : "› "}
                      {t.title}
                    </span>
                    <button
                      title="Cerrar terminal"
                      className="px-2 hover:text-red-400"
                      onClick={() => closeTerminal(t.id)}
                    >
                      ×
                    </button>
                  </div>
                )}
                <div className="relative min-h-0 flex-1">
                  <TerminalView terminal={t} visible={paneVisible} focused={t.id === activeId} />
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
