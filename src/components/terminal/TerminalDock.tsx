import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { computeLayout, type DividerRect, type SplitDirection } from "../../lib/layout";
import { useTerminals, type TerminalKind, type TerminalTab } from "../../lib/terminals";
import DocEditor from "../docs/DocEditor";
import TerminalView from "./TerminalView";

/** Símbolo que identifica el tipo de panel en pestañas y encabezados. */
function paneIcon(kind: TerminalTab["kind"]): string {
  return kind === "claude" ? "✳ " : kind === "doc" ? "▤ " : "› ";
}

const MIN_HEIGHT = 120;
const HEIGHT_KEY = "planner.terminalHeight";
const MODE_KEY = "planner.terminalMode";

/** "mosaic" = todas visibles, divididas libremente; "tabs" = una a la vez. */
type DockMode = "mosaic" | "tabs";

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

function folderName(path: string | null): string | null {
  return path?.split(/[\\/]/).filter(Boolean).pop() ?? null;
}

const percent = (fraction: number) => `${fraction * 100}%`;

interface Props {
  /** Carpeta del proyecto que se está viendo (para las terminales nuevas). */
  projectPath: string | null;
  projectName: string | null;
}

interface ContextMenu {
  x: number;
  y: number;
  /** Terminal sobre la que se hizo clic derecho. */
  terminal: TerminalTab;
}

/**
 * Panel inferior de terminales. En mosaico cada terminal se puede partir a la derecha
 * o hacia abajo (clic derecho) y los divisores se arrastran; también hay modo de una
 * a la vez, altura ajustable, maximizar y plegar. Las terminales siguen corriendo
 * aunque el panel esté plegado o se cambie de proyecto.
 */
export default function TerminalDock({ projectPath, projectName }: Props) {
  const {
    terminals,
    layout,
    activeId,
    maximized,
    openTerminal,
    closeTerminal,
    setActiveId,
    resizeSplit,
    setMaximized,
  } = useTerminals();
  const [height, setHeight] = useState(() => {
    const saved = Number(readStored(HEIGHT_KEY));
    return saved >= MIN_HEIGHT ? saved : 320;
  });
  const [mode, setMode] = useState<DockMode>(() => (readStored(MODE_KEY) === "tabs" ? "tabs" : "mosaic"));
  const [collapsed, setCollapsed] = useState(false);
  const [menu, setMenu] = useState<ContextMenu | null>(null);

  const bodyRef = useRef<HTMLDivElement>(null);
  const heightDrag = useRef<{ startY: number; startHeight: number } | null>(null);
  const dividerDrag = useRef<DividerRect | null>(null);

  const mosaic = mode === "mosaic";
  const showBody = terminals.length > 0 && !collapsed;
  const { panes, dividers } = useMemo(() => computeLayout(layout), [layout]);

  // Al abrir o elegir una terminal, el panel se despliega.
  useEffect(() => {
    if (activeId) setCollapsed(false);
  }, [activeId, terminals.length]);

  // El menú contextual se cierra con cualquier clic o con Escape.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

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

  // ---- Divisores del mosaico ----

  function onDividerDown(event: PointerEvent<HTMLDivElement>, divider: DividerRect) {
    dividerDrag.current = divider;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onDividerMove(event: PointerEvent<HTMLDivElement>) {
    const divider = dividerDrag.current;
    const body = bodyRef.current;
    if (!divider || !body) return;
    const bounds = body.getBoundingClientRect();
    // Posición del cursor como fracción del espacio que ocupa esa división.
    const ratio =
      divider.direction === "row"
        ? (event.clientX - bounds.left - divider.parent.x * bounds.width) / (divider.parent.w * bounds.width)
        : (event.clientY - bounds.top - divider.parent.y * bounds.height) / (divider.parent.h * bounds.height);
    resizeSplit(divider.splitId, ratio);
  }

  // ---- Crear terminales ----

  /** Abre una terminal. Con `beside`, parte ese panel en la dirección indicada. */
  function open(kind: TerminalKind, path: string | null, beside?: string, direction?: SplitDirection) {
    const name = folderName(path) ?? projectName;
    if (kind === "claude" && !path) return;
    // Las sesiones de Claude nacen con id propio, para poder vincularlas a tareas e ideas.
    const sessionId = kind === "claude" ? crypto.randomUUID() : undefined;
    openTerminal(
      {
        kind,
        title: kind === "claude" ? `Claude ${name ?? ""}`.trim() : name ? `PS ${name}` : "PowerShell",
        projectPath: path,
        sessionId,
        args: sessionId ? ["--session-id", sessionId] : undefined,
      },
      { besideId: beside, direction },
    );
    // Partir un panel solo se nota en mosaico.
    if (beside && !mosaic) changeMode("mosaic");
  }

  function onPaneContextMenu(event: MouseEvent, terminal: TerminalTab) {
    event.preventDefault();
    setActiveId(terminal.id);
    setMenu({ x: event.clientX, y: event.clientY, terminal });
  }

  const barButton = "px-2 py-1 text-xs text-stone-400 hover:bg-stone-800 hover:text-stone-100";
  const menuItem =
    "block w-full px-3 py-1 text-left text-xs text-stone-200 hover:bg-orange-700 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent";

  return (
    <div
      className={`flex flex-col border-t border-stone-700 bg-stone-900 text-stone-200 ${
        maximized && showBody ? "min-h-0 flex-1" : "shrink-0"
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
              onContextMenu={(e) => onPaneContextMenu(e, t)}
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
                {paneIcon(t.kind)}
                {t.title}
              </button>
              <button
                title="Cerrar panel (si es una terminal, termina su proceso)"
                className="px-2 py-1 text-xs hover:text-red-400"
                onClick={() => closeTerminal(t.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <button className={barButton} title="Nueva terminal PowerShell" onClick={() => open("shell", projectPath)}>
          + Terminal
        </button>
        <button
          className={`${barButton} disabled:opacity-30`}
          title={projectPath ? "Nueva sesión de Claude Code en este proyecto" : "Abre un proyecto primero"}
          disabled={!projectPath}
          onClick={() => open("claude", projectPath)}
        >
          + Claude
        </button>
        {terminals.length > 0 && (
          <>
            <span className="mx-1 h-4 w-px bg-stone-700" />
            <button
              title="Mosaico: todas visibles (clic derecho en una terminal para dividirla)"
              className={`${barButton} ${mosaic ? "!text-orange-400" : ""}`}
              onClick={() => changeMode("mosaic")}
            >
              ▦
            </button>
            <button
              title="Una a la vez (pestañas)"
              className={`${barButton} ${mosaic ? "" : "!text-orange-400"}`}
              onClick={() => changeMode("tabs")}
            >
              ▭
            </button>
            <button
              className={barButton}
              title={maximized ? "Restaurar tamaño" : "Maximizar"}
              onClick={() => {
                setMaximized(!maximized);
                setCollapsed(false);
              }}
            >
              {maximized ? "❐" : "□"}
            </button>
            <button
              className={barButton}
              title="Plegar o desplegar"
              onClick={() => {
                // Plegar también quita el maximizado, para que vuelva a verse el contenido.
                if (!collapsed) setMaximized(false);
                setCollapsed((v) => !v);
              }}
            >
              {collapsed ? "▲" : "▼"}
            </button>
          </>
        )}
      </div>

      {/* Todas las terminales son hijas directas de este contenedor y se acomodan con
          posiciones absolutas: así dividir, cerrar o cambiar de modo nunca las reinicia. */}
      <div
        ref={bodyRef}
        className={`relative min-h-0 overflow-hidden bg-stone-950 ${maximized && showBody ? "flex-1" : ""}`}
        style={maximized && showBody ? undefined : { height: showBody ? height : 0 }}
      >
        {terminals.map((t) => {
          const rect = panes.find((p) => p.id === t.id)?.rect;
          const paneVisible = showBody && (mosaic ? !!rect : t.id === activeId);
          const position =
            mosaic && rect
              ? { left: percent(rect.x), top: percent(rect.y), width: percent(rect.w), height: percent(rect.h) }
              : { left: 0, top: 0, width: "100%", height: "100%" };
          return (
            <div
              key={t.id}
              className="absolute flex-col"
              style={{ ...position, display: paneVisible ? "flex" : "none" }}
              onPointerDownCapture={() => setActiveId(t.id)}
              onContextMenu={(e) => onPaneContextMenu(e, t)}
            >
              {mosaic && (
                <div
                  className={`flex shrink-0 items-center border-b border-stone-800 text-[11px] ${
                    t.id === activeId ? "bg-stone-900 text-orange-400" : "text-stone-500"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate px-2 py-0.5">
                    {paneIcon(t.kind)}
                    {t.title}
                  </span>
                  <button title="Cerrar terminal" className="px-2 hover:text-red-400" onClick={() => closeTerminal(t.id)}>
                    ×
                  </button>
                </div>
              )}
              <div className="relative min-h-0 flex-1">
                {t.kind === "doc" && t.doc && t.projectPath ? (
                  <DocEditor
                    projectPath={t.projectPath}
                    folder={t.doc.folder}
                    name={t.doc.name}
                    initialMode="preview"
                  />
                ) : (
                  <TerminalView terminal={t} visible={paneVisible} focused={t.id === activeId} />
                )}
              </div>
            </div>
          );
        })}

        {mosaic &&
          showBody &&
          dividers.map((divider) => {
            const { parent, ratio, direction } = divider;
            const style =
              direction === "row"
                ? {
                    left: percent(parent.x + parent.w * ratio),
                    top: percent(parent.y),
                    height: percent(parent.h),
                    width: 5,
                    transform: "translateX(-50%)",
                  }
                : {
                    top: percent(parent.y + parent.h * ratio),
                    left: percent(parent.x),
                    width: percent(parent.w),
                    height: 5,
                    transform: "translateY(-50%)",
                  };
            return (
              <div
                key={divider.splitId}
                title="Arrastra para repartir el espacio"
                className={`absolute z-10 bg-stone-700 hover:bg-orange-700 ${
                  direction === "row" ? "cursor-col-resize" : "cursor-row-resize"
                }`}
                style={style}
                onPointerDown={(e) => onDividerDown(e, divider)}
                onPointerMove={onDividerMove}
                onPointerUp={() => (dividerDrag.current = null)}
              />
            );
          })}
      </div>

      {menu && (
        <div
          className="fixed z-30 min-w-56 border border-stone-600 bg-stone-900 py-1 shadow-lg"
          style={{
            left: Math.min(menu.x, window.innerWidth - 240),
            top: Math.min(menu.y, window.innerHeight - 190),
          }}
          // Que el clic dentro del menú no lo cierre antes de ejecutar la opción.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setMenu(null)}
        >
          <button className={menuItem} onClick={() => open("shell", menu.terminal.projectPath, menu.terminal.id, "row")}>
            › Terminal a la derecha
          </button>
          <button className={menuItem} onClick={() => open("shell", menu.terminal.projectPath, menu.terminal.id, "column")}>
            › Terminal abajo
          </button>
          <div className="my-1 border-t border-stone-700" />
          <button
            className={menuItem}
            disabled={!menu.terminal.projectPath}
            onClick={() => open("claude", menu.terminal.projectPath, menu.terminal.id, "row")}
          >
            ✳ Claude a la derecha
          </button>
          <button
            className={menuItem}
            disabled={!menu.terminal.projectPath}
            onClick={() => open("claude", menu.terminal.projectPath, menu.terminal.id, "column")}
          >
            ✳ Claude abajo
          </button>
          <div className="my-1 border-t border-stone-700" />
          <button className={menuItem} onClick={() => closeTerminal(menu.terminal.id)}>
            × Cerrar esta terminal
          </button>
        </div>
      )}
    </div>
  );
}
