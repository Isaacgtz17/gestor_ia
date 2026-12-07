import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import {
  agentWorktreePending,
  isolatedAgentOptions,
  MERGE_REQUEST,
  removeAgentWorktree,
} from "../../lib/claude";
import { docTitle, type DocFolder } from "../../lib/docs";
import { useClaudeStates } from "../../lib/extras";
import { formatTokens, isCostlyModel, modelLabel, spentTokens, tokensDetail, useSessionTokens } from "../../lib/tokens";
import { computeLayout, type DividerRect, type SplitDirection } from "../../lib/layout";
import { shortTitle } from "../../lib/paneTitle";
import {
  isAgent,
  sendToTerminal,
  useTerminals,
  type Placement,
  type TerminalKind,
  type TerminalTab,
} from "../../lib/terminals";
import { useProjectData } from "../../lib/useProjectData";
import DocEditor from "../docs/DocEditor";
import PlannerInit from "../PlannerInit";
import BoardPanel from "../whiteboard/BoardPanel";
import { DOC_KINDS, kindOf, NewDocDialog, OpenDocDialog } from "./PaneDialogs";
import TerminalView from "./TerminalView";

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

/** Nombre del proyecto de un panel que está de visita en el escritorio de otro; si no, nada. */
function guestLabel(pane: TerminalTab): string {
  return pane.projectPath && pane.projectPath !== pane.desk ? ` ⟵ ${folderName(pane.projectPath)}` : "";
}

/** Nombre del panel sin repetir el del proyecto, para que quepa en el encabezado. */
function paneName(pane: TerminalTab): string {
  return shortTitle(pane.title, folderName(pane.projectPath));
}

/** Símbolo que identifica el tipo de panel en pestañas y encabezados. */
function paneIcon(pane: TerminalTab): string {
  if (isAgent(pane)) return "✳ ";
  if (pane.kind === "shell") return "› ";
  return `${pane.doc ? kindOf(pane.doc.folder).icon : "▤"} `;
}

const percent = (fraction: number) => `${fraction * 100}%`;

/** En el escritorio vacío: si el proyecto no tiene `.planner/`, ofrece crearlo ahí mismo. */
function PlannerInitNotice({ projectPath }: { projectPath: string }) {
  const { initialized, reload } = useProjectData(projectPath);
  if (initialized !== false) return null;
  return <PlannerInit projectPath={projectPath} onDone={reload} />;
}

interface Props {
  /** Carpeta del proyecto que se está viendo (para los paneles nuevos). */
  projectPath: string | null;
  projectName: string | null;
  /** El panel ocupa toda el área de trabajo (modo escritorio). */
  fill: boolean;
  /** Color de cada proyecto, por su ruta: marca de quién es cada panel. */
  colors: Record<string, string>;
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
 * los divisores se arrastran, y hay modo de uno a la vez. Al pasar a otra vista
 * (Tareas, Timeline…) el escritorio se oculta, pero las terminales siguen corriendo.
 */
export default function TerminalDock({ projectPath, projectName, fill, colors }: Props) {
  /** Franja con el color del proyecto del panel (también en los traídos de otro proyecto). */
  const stripe = (pane: TerminalTab) =>
    pane.projectPath && colors[pane.projectPath]
      ? { borderLeft: `3px solid ${colors[pane.projectPath]}` }
      : undefined;
  const {
    terminals,
    deskTerminals,
    desk,
    moveTerminal,
    layout,
    activeId,
    openTerminal,
    closeTerminal,
    setActiveId,
    resizeSplit,
  } = useTerminals();
  const [mode, setMode] = useState<DockMode>(() => (readStored(MODE_KEY) === "tabs" ? "tabs" : "mosaic"));
  const claudeStates = useClaudeStates();
  // Carpetas donde Claude Code guarda las sesiones de los paneles: la del proyecto y, en los
  // agentes aislados, la de su copia.
  const sessionTokens = useSessionTokens(
    terminals.flatMap((t) =>
      !t.projectPath || !t.sessionId
        ? []
        : [t.worktree ? `${t.projectPath}\\.claude\\worktrees\\${t.worktree}` : t.projectPath],
    ),
  );
  const [menu, setMenu] = useState<AddMenu | null>(null);
  const [creating, setCreating] = useState<(Target & { folder: DocFolder }) | null>(null);
  const [picking, setPicking] = useState<Target | null>(null);
  /** Limpieza de un agente aislado que espera confirmación o que falló. */
  const [cleaning, setCleaning] = useState<{ pane: TerminalTab; pending: string[]; error?: string } | null>(null);

  /** Cierra el agente y borra su copia y su rama. Windows no deja borrar mientras el proceso vive. */
  function cleanIsolated(pane: TerminalTab) {
    if (!pane.projectPath || !pane.worktree) return;
    const { projectPath, worktree } = pane;
    closeTerminal(pane.id);
    setCleaning(null);
    window.setTimeout(() => {
      removeAgentWorktree(projectPath, worktree).catch((e) =>
        setCleaning({ pane, pending: [], error: String(e) }),
      );
    }, 2000);
  }

  /** "Cerrar y limpiar": si se perdería trabajo, pregunta antes. */
  function askCleanIsolated(pane: TerminalTab) {
    if (!pane.projectPath || !pane.worktree) return;
    agentWorktreePending(pane.projectPath, pane.worktree)
      .then((pending) => (pending.length === 0 ? cleanIsolated(pane) : setCleaning({ pane, pending })))
      .catch((e) => setCleaning({ pane, pending: [], error: String(e) }));
  }

  const bodyRef = useRef<HTMLDivElement>(null);
  const dividerDrag = useRef<DividerRect | null>(null);

  const mosaic = mode === "mosaic";
  // Los paneles solo se ven en el escritorio; fuera de él siguen vivos pero ocultos.
  const showBody = fill;
  const { panes, dividers } = useMemo(() => computeLayout(layout), [layout]);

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
        desk,
        sessionId,
        args: sessionId ? ["--session-id", sessionId] : undefined,
      },
      target.placement,
    );
    ensureMosaic(target.placement);
  }

  /** Agente que trabaja en su propia copia del proyecto (ver `isolatedAgentOptions`). */
  function openIsolatedAgent(target: Target) {
    const path = target.projectPath;
    if (!path) return;
    isolatedAgentOptions(path, folderName(path) ?? projectName ?? "")
      .then((options) => {
        openTerminal({ ...options, desk }, target.placement);
        ensureMosaic(target.placement);
      })
      .catch(() => {
        // Proyecto sin git: no se puede aislar. La barra lateral explica el motivo con Alt+A.
      });
  }

  function openDoc(target: Target, folder: DocFolder, name: string, isNew: boolean) {
    if (!target.projectPath) return;
    openTerminal(
      {
        kind: "doc",
        title: docTitle(name),
        projectPath: target.projectPath,
        desk,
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

  /** Modelo y tokens gastados por la sesión de Claude del panel, para que el gasto esté a la vista. */
  function usageBadge(pane: TerminalTab) {
    const usage = pane.sessionId ? sessionTokens[pane.sessionId] : undefined;
    if (!usage || spentTokens(usage.tokens) === 0) return null;
    return (
      <span
        title={tokensDetail(usage.tokens, usage.model)}
        className={`shrink-0 px-1 text-[11px] ${isCostlyModel(usage.model) ? "text-amber-500" : "text-stone-500"}`}
      >
        {usage.model ? `${modelLabel(usage.model)} · ` : ""}
        {formatTokens(spentTokens(usage.tokens))} tok
      </span>
    );
  }

  /** Marca de estado de una sesión de Claude (solo si el proyecto tiene los avisos instalados). */
  function stateBadge(pane: TerminalTab) {
    const state = pane.sessionId ? claudeStates[pane.sessionId] : undefined;
    if (!state) return null;
    if (state === "waiting") {
      return (
        <span title="Claude espera tu respuesta o un permiso" className="animate-pulse px-1 text-[11px] font-bold text-amber-400">
          ● espera
        </span>
      );
    }
    if (state === "done") {
      return (
        <span title="Claude terminó su turno" className="px-1 text-[11px] text-green-500">
          ✓ listo
        </span>
      );
    }
    return (
      <span title="Claude está trabajando" className="px-1 text-[11px] text-stone-500">
        … trabajando
      </span>
    );
  }

  const barButton = "px-2 py-1 text-xs text-stone-400 hover:bg-stone-800 hover:text-stone-100";
  const menuProject = menu?.pane ? menu.pane.projectPath : projectPath;
  /** Paneles abiertos en escritorios de otros proyectos, que se pueden traer a este. */
  const guests = terminals.filter((t) => t.desk !== desk && t.desk !== "");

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
      // Fuera del escritorio se oculta sin desmontarse, para no matar las terminales.
      className={`flex-col border-t border-stone-700 bg-stone-900 text-stone-200 ${
        fill ? "flex min-h-0 flex-1" : "hidden"
      }`}
    >
      <div className="flex shrink-0 items-center border-b border-stone-800">
        <span className="px-3 text-[11px] uppercase tracking-widest text-stone-500">Paneles</span>
        <div className="flex min-w-0 flex-1 overflow-x-auto">
          {deskTerminals.map((t) => (
            <div
              key={t.id}
              onContextMenu={(e) => showMenu(e, t)}
              style={stripe(t)}
              className={`flex shrink-0 items-center border-r border-stone-800 ${
                t.id === activeId ? "bg-stone-950 text-orange-400" : "text-stone-400"
              }`}
            >
              <button
                title={t.projectPath ? `${t.title}
${t.projectPath}` : t.title}
                className="max-w-56 truncate py-1 pr-1 pl-3 text-xs hover:text-stone-100"
                onClick={() => setActiveId(t.id)}
              >
                {paneIcon(t)}
                {paneName(t)}
                {guestLabel(t)}
              </button>
              {usageBadge(t)}
                  {stateBadge(t)}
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
      </div>

      {/* Todos los paneles son hijos directos de este contenedor y se acomodan con
          posiciones absolutas: así dividir, cerrar o cambiar de modo nunca reinicia una terminal. */}
      <div
        ref={bodyRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-stone-950"
        onContextMenu={(e) => deskTerminals.length === 0 && showMenu(e, null)}
      >
        {deskTerminals.length === 0 && showBody && (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="text-sm text-stone-300">
              Escritorio de {projectName ?? "trabajo"} — vacío por ahora
            </p>
            <p className="max-w-lg text-xs text-stone-500">
              Agrega paneles y acomódalos como quieras. Con clic derecho sobre cualquier panel lo partes en
              dos, a la derecha o hacia abajo; las líneas entre paneles se arrastran.
            </p>
            {projectPath && <PlannerInitNotice key={projectPath} projectPath={projectPath} />}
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
              {DOC_KINDS.map((kind) => (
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
          // Los paneles de otros escritorios siguen montados (y vivos), pero no se ven.
          const paneVisible = showBody && t.desk === desk && (mosaic ? !!rect : t.id === activeId);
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
                  style={stripe(t)}
                  // Mismo fondo que la terminal: el encabezado no debe verse como una franja aparte.
                  className={`flex shrink-0 items-center bg-stone-950 text-[11px] ${
                    t.id === activeId ? "text-orange-400" : "text-stone-600"
                  }`}
                >
                  <span title={t.title} className="min-w-0 flex-1 truncate px-2 py-0.5">
                    {paneIcon(t)}
                    {paneName(t)}
                    {guestLabel(t)}
                  </span>
                  {usageBadge(t)}
                  {stateBadge(t)}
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
                    width: 7,
                    transform: "translateX(-50%)",
                  }
                : {
                    top: percent(parent.y + parent.h * ratio),
                    left: percent(parent.x),
                    width: percent(parent.w),
                    height: 7,
                    transform: "translateY(-50%)",
                  };
            return (
              <div
                key={divider.splitId}
                title="Arrastra para repartir el espacio"
                // Zona de agarre cómoda pero invisible; lo único que se ve es una línea fina.
                className={`group absolute z-10 flex items-center justify-center ${
                  direction === "row" ? "cursor-col-resize" : "cursor-row-resize"
                }`}
                style={style}
                onPointerDown={(e) => onDividerDown(e, divider)}
                onPointerMove={onDividerMove}
                onPointerUp={() => (dividerDrag.current = null)}
              >
                <div
                  className={`bg-stone-800 group-hover:bg-orange-700 ${
                    direction === "row" ? "h-full w-px group-hover:w-0.5" : "h-px w-full group-hover:h-0.5"
                  }`}
                />
              </div>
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
            Agregar
          </p>
          {menuRow("› Terminal (PowerShell)", false, (target) => openShellOrClaude("shell", target))}
          {menuRow("✳ Claude Code", !menuProject, (target) => openShellOrClaude("claude", target))}
          {menuRow("⑂ Claude aislado (su propia copia)", !menuProject, openIsolatedAgent)}
          <div className="my-1 border-t border-stone-700" />
          {DOC_KINDS.map((kind) =>
            menuRow(`${kind.icon} ${kind.label} nuevo`.replace("Nota nuevo", "Nota nueva"), !menuProject, (target) =>
              setCreating({ ...target, folder: kind.folder }),
            ),
          )}
          {menuRow("Abrir uno existente…", !menuProject, (target) => setPicking(target))}
          {guests.length > 0 && (
            <>
              <div className="my-1 border-t border-stone-700" />
              <p className="px-3 pt-1 pb-1 text-[10px] uppercase tracking-widest text-stone-500">
                Traer de otro proyecto
              </p>
              {guests.map((guest) =>
                menuRow(`${paneIcon(guest)}${guest.title} · ${folderName(guest.desk) ?? ""}`, false, (target) => {
                  moveTerminal(guest.id, desk, target.placement);
                  ensureMosaic(target.placement);
                }),
              )}
            </>
          )}
          {menu.pane && menu.pane.projectPath !== null && menu.pane.projectPath !== menu.pane.desk && (
            <button
              className="block w-full px-3 py-1 text-left text-xs text-stone-200 hover:bg-orange-700 hover:text-white"
              onClick={() => moveTerminal(menu.pane!.id, menu.pane!.projectPath!)}
            >
              ↩ Devolver a su proyecto
            </button>
          )}
          {menu.pane?.worktree && (
            <button
              title="Le pide al agente que fusione su rama en el proyecto"
              className="block w-full px-3 py-1 text-left text-xs text-stone-200 hover:bg-orange-700 hover:text-white"
              onClick={() => sendToTerminal(menu.pane!.id, MERGE_REQUEST)}
            >
              ⇣ Traer sus cambios al proyecto
            </button>
          )}
          {menu.pane?.worktree && (
            <button
              title="Cierra el agente y borra su copia y su rama. Si tiene trabajo sin traer, pregunta antes."
              className="block w-full px-3 py-1 text-left text-xs text-stone-200 hover:bg-red-700 hover:text-white"
              onClick={() => askCleanIsolated(menu.pane!)}
            >
              ⌫ Cerrar y limpiar su copia
            </button>
          )}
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

      {cleaning && (
        <div className="fixed top-1/3 left-1/2 z-40 w-96 -translate-x-1/2 border border-red-600 bg-stone-900 p-3 text-xs text-stone-200 shadow-lg">
          <p className="mb-2 font-bold uppercase tracking-widest text-red-500">Limpiar {cleaning.pane.title}</p>
          {cleaning.error ? (
            <p className="mb-3 break-words">{cleaning.error}</p>
          ) : (
            <>
              <p className="mb-1">Esto se pierde para siempre:</p>
              {cleaning.pending.map((line) => (
                <p key={line} className="text-amber-500">
                  · {line}
                </p>
              ))}
              <p className="mt-2 mb-3 text-stone-400">Para conservarlo: antes, «Traer sus cambios al proyecto».</p>
            </>
          )}
          <div className="flex justify-end gap-2">
            {!cleaning.error && (
              <button
                className="border border-red-600 px-2 py-0.5 text-red-500 hover:bg-red-700 hover:text-white"
                onClick={() => cleanIsolated(cleaning.pane)}
              >
                Borrar de todos modos
              </button>
            )}
            <button className="border border-stone-600 px-2 py-0.5 hover:bg-stone-800" onClick={() => setCleaning(null)}>
              {cleaning.error ? "Cerrar" : "Cancelar"}
            </button>
          </div>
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
