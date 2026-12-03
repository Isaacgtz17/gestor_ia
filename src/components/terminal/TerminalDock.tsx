import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { docTitle, type DocFolder } from "../../lib/docs";
import { computeLayout, type DividerRect, type SplitDirection } from "../../lib/layout";
import { useTerminals, type Placement, type TerminalKind, type TerminalTab } from "../../lib/terminals";
import DocEditor from "../docs/DocEditor";
import BoardPanel from "../whiteboard/BoardPanel";
import { DOC_KINDS, NewDocDialog, OpenDocDialog } from "./PaneDialogs";
import TerminalView from "./TerminalView";

const MIN_HEIGHT = 120;
const HEIGHT_KEY = "planner.terminalHeight";
const MODE_KEY = "planner.terminalMode";

/** "mosaic" = todos los paneles visibles, divididos libremente; "tabs" = uno a la vez. */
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

/** Símbolo que identifica el tipo de panel en pestañas y encabezados. */
function paneIcon(pane: TerminalTab): string {
  if (pane.kind === "claude") return "✳ ";
  if (pane.kind === "shell") return "› ";
  return `${DOC_KINDS.find((k) => k.folder === pane.doc?.folder)?.icon ?? "▤"} `;
}

const percent = (fraction: number) => `${fraction * 100}%`;

interface Props {
  /** Carpeta del proyecto que se está viendo (para los paneles nuevos). */
  projectPath: string | null;
  projectName: string | null;
  /** El panel ocupa toda el área de trabajo (modo escritorio). */
  fill: boolean;
}

/** Menú para agregar paneles. `pane` es el panel sobre el que se hizo clic derecho, si lo hubo. */
interface AddMenu {
  x: number;
  y: number;
  pane: TerminalTab | null;
}

/** Lo que falta para colocar un panel nuevo: dónde y en qué proyecto. */
interface Target {
  projectPath: string | null;
  placement: Placement;
}

/**
 * Escritorio de paneles: terminales, sesiones de Claude, notas, diagramas y pizarrones
 * en un mosaico. Cada panel se puede partir a la derecha o hacia abajo (clic derecho),
 * los divisores se arrastran, y hay modo de uno a la vez. Fuera del modo escritorio
 * queda como panel inferior de altura ajustable. Las terminales siguen corriendo
 * aunque el panel esté plegado o se cambie de proyecto.
 */
export default function TerminalDock({ projectPath, projectName, fill }: Props) {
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
  const [menu, setMenu] = useState<AddMenu | null>(null);
  const [creating, setCreating] = useState<(Target & { folder: DocFolder }) | null>(null);
  const [picking, setPicking] = useState<Target | null>(null);

  const bodyRef = useRef<HTMLDivElement>(null);
  const heightDrag = useRef<{ startY: number; startHeight: number } | null>(null);
  const dividerDrag = useRef<DividerRect | null>(null);

  const mosaic = mode === "mosaic";
  // En modo escritorio el cuerpo siempre se ve, aunque esté vacío.
  const showBody = fill || (terminals.length > 0 && !collapsed);
  const { panes, dividers } = useMemo(() => computeLayout(layout), [layout]);

  // Al abrir o elegir un panel, el panel inferior se despliega.
  useEffect(() => {
    if (activeId) setCollapsed(false);
  }, [activeId, terminals.length]);

  // El menú se cierra con cualquier clic o con Escape.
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

  // ---- Altura del panel inferior (borde superior) ----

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

  // ---- Agregar paneles ----

  /** Partir un panel solo se nota en mosaico. */
  function ensureMosaic(placement: Placement) {
    if (placement.besideId && !mosaic) changeMode("mosaic");
  }

  function openShellOrClaude(kind: TerminalKind, target: Target) {
    const path = target.projectPath;
    if (kind === "claude" && !path) return;
    const name = folderName(path) ?? projectName;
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
      target.placement,
    );
    ensureMosaic(target.placement);
  }

  function openDoc(target: Target, folder: DocFolder, name: string, isNew: boolean) {
    if (!target.projectPath) return;
    openTerminal(
      {
        kind: "doc",
        title: docTitle(name),
        projectPath: target.projectPath,
        doc: { folder, name },
        // Uno recién creado se abre listo para escribir; uno existente, para leer.
        docMode: isNew ? "edit" : "preview",
        // El mismo documento no se abre dos veces: se enfoca el panel que ya lo tiene.
        reuseKey: `doc:${target.projectPath}:${folder}:${name}`,
      },
      target.placement,
    );
    ensureMosaic(target.placement);
  }

  function showMenu(event: MouseEvent, pane: TerminalTab | null) {
    event.preventDefault();
    if (pane) setActiveId(pane.id);
    setMenu({ x: event.clientX, y: event.clientY, pane });
  }

  /** Destino de lo que se elija en el menú: junto al panel del clic, en su mismo proyecto. */
  function targetFor(direction: SplitDirection): Target {
    return {
      projectPath: menu?.pane ? menu.pane.projectPath : projectPath,
      placement: { besideId: menu?.pane?.id, direction },
    };
  }

  const barButton = "px-2 py-1 text-xs text-stone-400 hover:bg-stone-800 hover:text-stone-100";
  const menuProject = menu?.pane ? menu.pane.projectPath : projectPath;

  /** Fila del menú: clic en el nombre agrega a la derecha; "↓" agrega abajo. */
  function menuRow(label: string, disabled: boolean, action: (target: Target) => void) {
    return (
      <div key={label} className={`flex items-stretch ${disabled ? "opacity-30" : ""}`}>
        <button
          disabled={disabled}
          title={menu?.pane ? "Agregar a la derecha de este panel" : undefined}
          className="min-w-0 flex-1 truncate px-3 py-1 text-left text-xs text-stone-200 enabled:hover:bg-orange-700 enabled:hover:text-white"
          onClick={() => action(targetFor("row"))}
        >
          {label}
        </button>
        {menu?.pane && (
          <button
            disabled={disabled}
            title="Agregar debajo de este panel"
            className="border-l border-stone-700 px-2.5 text-xs text-stone-400 enabled:hover:bg-orange-700 enabled:hover:text-white"
            onClick={() => action(targetFor("column"))}
          >
            ↓
          </button>
        )}
      </div>
    );
  }

  const quickAdd =
    "border border-stone-600 px-3 py-1.5 text-xs text-stone-300 hover:border-orange-600 hover:bg-orange-700 hover:text-white disabled:opacity-30";

  return (
    <div
      className={`flex flex-col border-t border-stone-700 bg-stone-900 text-stone-200 ${
        fill ? "min-h-0 flex-1" : "shrink-0"
      }`}
    >
      {showBody && !fill && (
        <div
          title="Arrastra para cambiar la altura"
          className="h-1 shrink-0 cursor-row-resize bg-stone-700 hover:bg-orange-700"
          onPointerDown={onHeightDown}
          onPointerMove={onHeightMove}
          onPointerUp={onHeightUp}
        />
      )}

      <div className="flex shrink-0 items-center border-b border-stone-800">
        <span className="px-3 text-[11px] uppercase tracking-widest text-stone-500">Paneles</span>
        <div className="flex min-w-0 flex-1 overflow-x-auto">
          {terminals.map((t) => (
            <div
              key={t.id}
              onContextMenu={(e) => showMenu(e, t)}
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
                {paneIcon(t)}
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
        <button
          className={`${barButton} !text-orange-400`}
          title="Agregar terminal, Claude, nota, diagrama o pizarrón (también con clic derecho sobre un panel)"
          onClick={(e) => showMenu(e, null)}
        >
          + Agregar
        </button>
        <span className="mx-1 h-4 w-px bg-stone-700" />
        <button
          title="Mosaico: todos visibles (clic derecho en un panel para dividirlo)"
          className={`${barButton} ${mosaic ? "!text-orange-400" : ""}`}
          onClick={() => changeMode("mosaic")}
        >
          ▦
        </button>
        <button
          title="Uno a la vez (pestañas)"
          className={`${barButton} ${mosaic ? "" : "!text-orange-400"}`}
          onClick={() => changeMode("tabs")}
        >
          ▭
        </button>
        <button
          className={barButton}
          title={maximized ? "Volver a panel inferior" : "Escritorio: paneles a pantalla completa"}
          onClick={() => {
            setMaximized(!maximized);
            setCollapsed(false);
          }}
        >
          {maximized ? "❐" : "□"}
        </button>
        {!fill && terminals.length > 0 && (
          <button className={barButton} title="Plegar o desplegar" onClick={() => setCollapsed((v) => !v)}>
            {collapsed ? "▲" : "▼"}
          </button>
        )}
      </div>

      {/* Todos los paneles son hijos directos de este contenedor y se acomodan con
          posiciones absolutas: así dividir, cerrar o cambiar de modo nunca reinicia una terminal. */}
      <div
        ref={bodyRef}
        className={`relative min-h-0 overflow-hidden bg-stone-950 ${fill ? "flex-1" : ""}`}
        style={fill ? undefined : { height: showBody ? height : 0 }}
        onContextMenu={(e) => terminals.length === 0 && showMenu(e, null)}
      >
        {terminals.length === 0 && showBody && (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="text-sm text-stone-300">
              Escritorio de {projectName ?? "trabajo"} — vacío por ahora
            </p>
            <p className="max-w-lg text-xs text-stone-500">
              Agrega paneles y acomódalos como quieras. Con clic derecho sobre cualquier panel lo partes en
              dos, a la derecha o hacia abajo; las líneas entre paneles se arrastran.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button className={quickAdd} onClick={() => openShellOrClaude("shell", { projectPath, placement: {} })}>
                › Terminal
              </button>
              <button
                className={quickAdd}
                disabled={!projectPath}
                onClick={() => openShellOrClaude("claude", { projectPath, placement: {} })}
              >
                ✳ Claude
              </button>
              {DOC_KINDS.filter((k) => k.folder !== "ideas").map((kind) => (
                <button
                  key={kind.folder}
                  className={quickAdd}
                  disabled={!projectPath}
                  onClick={() => setCreating({ folder: kind.folder, projectPath, placement: {} })}
                >
                  {kind.icon} {kind.label}
                </button>
              ))}
              <button
                className={quickAdd}
                disabled={!projectPath}
                onClick={() => setPicking({ projectPath, placement: {} })}
              >
                Abrir existente…
              </button>
            </div>
          </div>
        )}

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
            >
              {mosaic && (
                <div
                  onContextMenu={(e) => showMenu(e, t)}
                  className={`flex shrink-0 items-center border-b border-stone-800 text-[11px] ${
                    t.id === activeId ? "bg-stone-900 text-orange-400" : "text-stone-500"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate px-2 py-0.5">
                    {paneIcon(t)}
                    {t.title}
                  </span>
                  <button
                    title="Dividir: agregar otro panel junto a este"
                    className="px-2 hover:text-orange-400"
                    onClick={(e) => showMenu(e, t)}
                  >
                    ＋
                  </button>
                  <button title="Cerrar panel" className="px-2 hover:text-red-400" onClick={() => closeTerminal(t.id)}>
                    ×
                  </button>
                </div>
              )}
              <div
                className="relative min-h-0 flex-1"
                // En terminales el clic derecho abre el menú de paneles. En notas y pizarrones
                // se respeta el menú propio del editor (copiar, pegar…): ahí se usa el "＋" del encabezado.
                onContextMenu={t.kind === "doc" ? undefined : (e) => showMenu(e, t)}
              >
                {t.kind !== "doc" ? (
                  <TerminalView terminal={t} visible={paneVisible} focused={t.id === activeId} />
                ) : !t.doc || !t.projectPath ? null : t.doc.folder === "pizarron" ? (
                  <BoardPanel projectPath={t.projectPath} name={t.doc.name} />
                ) : (
                  <DocEditor
                    projectPath={t.projectPath}
                    folder={t.doc.folder}
                    name={t.doc.name}
                    initialMode={t.docMode ?? "preview"}
                  />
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
          className="fixed z-30 w-64 border border-stone-600 bg-stone-900 py-1 shadow-lg"
          style={{
            left: Math.max(4, Math.min(menu.x, window.innerWidth - 264)),
            top: Math.max(4, Math.min(menu.y, window.innerHeight - 300)),
          }}
          // Que el clic dentro del menú no lo cierre antes de ejecutar la opción.
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setMenu(null)}
        >
          <p className="px-3 pt-1 pb-1.5 text-[10px] uppercase tracking-widest text-stone-500">
            {menu.pane ? "Agregar junto a este panel  ·  → derecha   ↓ abajo" : "Agregar panel"}
          </p>
          {menuRow("› Terminal (PowerShell)", false, (target) => openShellOrClaude("shell", target))}
          {menuRow("✳ Claude Code", !menuProject, (target) => openShellOrClaude("claude", target))}
          <div className="my-1 border-t border-stone-700" />
          {DOC_KINDS.filter((k) => k.folder !== "ideas").map((kind) =>
            menuRow(`${kind.icon} ${kind.label} nuevo`.replace("Nota nuevo", "Nota nueva"), !menuProject, (target) =>
              setCreating({ ...target, folder: kind.folder }),
            ),
          )}
          {menuRow("Abrir uno existente…", !menuProject, (target) => setPicking(target))}
          {menu.pane && (
            <>
              <div className="my-1 border-t border-stone-700" />
              <button
                className="block w-full px-3 py-1 text-left text-xs text-stone-200 hover:bg-red-700 hover:text-white"
                onClick={() => closeTerminal(menu.pane!.id)}
              >
                × Cerrar este panel
              </button>
            </>
          )}
        </div>
      )}

      {creating && creating.projectPath && (
        <NewDocDialog
          projectPath={creating.projectPath}
          folder={creating.folder}
          onCreated={(name) => openDoc(creating, creating.folder, name, true)}
          onClose={() => setCreating(null)}
        />
      )}
      {picking && picking.projectPath && (
        <OpenDocDialog
          projectPath={picking.projectPath}
          onPick={(folder, name) => openDoc(picking, folder, name, false)}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
