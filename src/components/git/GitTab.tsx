import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { removeAgentWorktree } from "../../lib/claude";
import {
  gitCommitFiles,
  gitOverview,
  gitPullRequests,
  openInBrowser,
  type GitChange,
  type GitOverview,
  type PullRequests,
} from "../../lib/git";
import { GIT_CHANGED, GIT_REMOTE } from "../../lib/gitRemote";
import { typeInTerminal, useTerminals, type TerminalTab } from "../../lib/terminals";
import TerminalView from "../terminal/TerminalView";

const HEADING = "mb-1 text-[11px] uppercase tracking-widest text-stone-500";
const ROW = "flex gap-3 border-b border-stone-200 py-0.5 text-xs dark:border-stone-800";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className={HEADING}>{title}</h2>
      {children}
    </section>
  );
}

/** Comandos que se escriben en la terminal de la pestaña. Ninguno se envía solo: falta el Enter. */
const QUICK_COMMANDS: { label: string; text: string; title: string }[] = [
  { label: "pull", text: "git pull", title: "Traer lo nuevo del remoto" },
  { label: "fetch", text: "git fetch --all --prune", title: "Consultar el remoto sin cambiar tus archivos (actualiza ↑ ↓)" },
  { label: "status", text: "git status", title: "Ver qué cambió" },
  // Las comillas van cerradas y la flecha izquierda (\x1b[D) deja el cursor entre ellas: con una
  // comilla abierta, un Enter de más dejaba a PowerShell esperando el cierre (`>>`).
  { label: "commit", text: 'git add -A; git commit -m ""\x1b[D', title: "Confirmar todo: escribe el mensaje entre las comillas y pulsa Enter" },
  { label: "push", text: "git push", title: "Subir tus commits al remoto" },
];

const TERMINAL_KEY = "brakt.gitTerminal";
const SPLIT_KEY = "brakt.gitSplit";

/** Nombre de rama entre comillas de PowerShell, por si trae caracteres raros. */
function quoted(name: string): string {
  return `'${name.replace(/'/g, "''")}'`;
}

/** Marca y color de cada tipo de cambio, al estilo de git. */
const CHANGE_MARK: Record<GitChange["kind"], [string, string]> = {
  nuevo: ["+", "text-green-600"],
  agregado: ["+", "text-green-600"],
  cambiado: ["~", "text-amber-600"],
  renombrado: ["→", "text-amber-600"],
  borrado: ["-", "text-red-600"],
  conflicto: ["!", "font-bold text-red-600"],
};

/** Color de una línea `M ruta` de un commit según su letra. */
function fileColor(line: string): string {
  if (line.startsWith("A")) return "text-green-600";
  if (line.startsWith("D")) return "text-red-600";
  return "text-stone-500";
}

/**
 * Pestaña Git: resumen de solo lectura (rama, cambios, commits, ramas y PR abiertos).
 * No hay botones para confirmar, subir ni fusionar: eso se le pide a un agente o se hace
 * en la terminal.
 */
export default function GitTab({ projectPath }: { projectPath: string }) {
  const [overview, setOverview] = useState<GitOverview | null>(null);
  const [pulls, setPulls] = useState<PullRequests | null>(null);
  const [showMerged, setShowMerged] = useState(false);
  const { terminals } = useTerminals();
  const [notice, setNotice] = useState<string | null>(null);

  /** Borra la copia y la rama de un agente aislado que ya no tiene panel abierto. */
  function cleanAgentBranch(branch: string) {
    setNotice(null);
    removeAgentWorktree(projectPath, branch.replace(/^worktree-/, ""))
      .then(reload)
      .catch((e) => setNotice(String(e)));
  }

  // Terminal propia de la pestaña, en la carpeta del proyecto. No es un panel del escritorio:
  // vive mientras la pestaña está abierta y empieza limpia cada vez.
  const terminal = useMemo<TerminalTab>(
    () => ({
      id: `git-${crypto.randomUUID().slice(0, 8)}`,
      kind: "shell",
      title: "git",
      projectPath,
      desk: projectPath,
    }),
    [projectPath],
  );
  const terminalBox = useRef<HTMLDivElement>(null);
  // La terminal se puede cerrar para dejarle todo el ancho al resumen; se recuerda la elección.
  const [showTerminal, setShowTerminal] = useState(() => localStorage.getItem(TERMINAL_KEY) !== "0");
  // Ancho de la terminal en % de la pestaña; se cambia arrastrando la línea que las separa.
  const [split, setSplit] = useState(() => {
    const saved = Number(localStorage.getItem(SPLIT_KEY));
    return saved >= 20 && saved <= 80 ? saved : 40;
  });
  const layoutBox = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  function dragSplit(clientX: number) {
    const box = layoutBox.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    setSplit(Math.min(80, Math.max(20, ((box.right - clientX) / box.width) * 100)));
  }
  function toggleTerminal() {
    localStorage.setItem(TERMINAL_KEY, showTerminal ? "0" : "1");
    setShowTerminal(!showTerminal);
  }

  /** Deja un comando escrito en la terminal y le pasa el teclado: se envía con Enter. */
  function prepare(text: string) {
    const write = () => {
      typeInTerminal(terminal.id, text);
      terminalBox.current?.querySelector("textarea")?.focus();
    };
    if (showTerminal) return write();
    // Cerrada: se abre y se espera a que su proceso arranque antes de escribir.
    toggleTerminal();
    window.setTimeout(write, 1500);
  }
  /** Commit desplegado y los archivos que tocó (`null` mientras se leen). */
  const [openCommit, setOpenCommit] = useState<{ hash: string; files: string[] | null } | null>(null);

  function toggleCommit(hash: string) {
    if (openCommit?.hash === hash) return setOpenCommit(null);
    setOpenCommit({ hash, files: null });
    gitCommitFiles(projectPath, hash)
      .then((files) => setOpenCommit((current) => (current?.hash === hash ? { hash, files } : current)))
      .catch(() => setOpenCommit(null));
  }

  const reload = useCallback(() => {
    gitOverview(projectPath)
      .then(setOverview)
      .catch(() => setOverview(null));
  }, [projectPath]);
  // Los PR se consultan a GitHub: solo al abrir la pestaña y al volver a la ventana.
  const reloadPulls = useCallback(() => {
    gitPullRequests(projectPath)
      .then(setPulls)
      .catch(() => setPulls(null));
  }, [projectPath]);

  useEffect(() => {
    setOverview(null);
    setPulls(null);
    setOpenCommit(null);
    reload();
    reloadPulls();
  }, [reload, reloadPulls]);

  // Se refresca sola: cuando un agente avisa (pudo confirmar algo) y al volver a la ventana.
  useEffect(() => {
    let timer: number | undefined;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 600);
    };
    const onFocus = () => {
      soon();
      reloadPulls();
    };
    const stop = listen("claude-state", soon);
    // La barra lateral consultó el remoto y cambió lo que falta por traer en este proyecto.
    const onRemote = (event: Event) => {
      if ((event as CustomEvent<string>).detail === projectPath) soon();
    };
    window.addEventListener(GIT_REMOTE, onRemote);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(GIT_REMOTE, onRemote);
      stop.then((off) => off());
    };
  }, [reload, reloadPulls]);

  if (!overview) return <p className="p-4 text-xs text-stone-500">Leyendo git…</p>;
  if (!overview.isRepo) return <p className="p-4 text-xs text-stone-500">Este proyecto no usa git.</p>;

  const { status, changes, commits, branches, plannerTracked, secretsTracked, secretsLoose } = overview;
  const { plannerVersioned, plannerIgnored, plannerSecrets } = overview;
  // Con el respaldo activado en Ajustes, que `.planner/` esté en git es lo que se pidió.
  const plannerLeaked = plannerTracked && !plannerVersioned;
  const risky =
    plannerLeaked || plannerIgnored || plannerSecrets.length > 0 || secretsTracked.length > 0 || secretsLoose.length > 0;
  const dirty = status.modified + status.untracked + status.conflicts;
  // Las ramas ya fusionadas son ruido: se esconden salvo que se pidan.
  const mergedCount = branches.filter((b) => b.merged && !b.current && !b.agent).length;
  const shownBranches = showMerged ? branches : branches.filter((b) => b.current || !b.merged || b.agent);

  return (
    <div
      ref={layoutBox}
      className="flex h-full flex-col text-stone-800 lg:flex-row dark:text-stone-200"
      style={{ "--git-term": `${split}%` } as CSSProperties}
    >
      <div className="relative min-h-0 flex-1 overflow-y-auto p-4 lg:min-w-0">
        {!showTerminal && (
          <button
            title="Abrir la terminal de git"
            className="absolute top-3 right-4 px-1.5 text-[11px] text-stone-500 hover:bg-orange-700 hover:text-white"
            onClick={toggleTerminal}
          >
            › terminal
          </button>
        )}
      {risky && (
        <section className="mb-5 border border-red-600 px-3 py-2 text-xs">
          <h2 className="mb-1 font-bold uppercase tracking-widest text-red-600">! Cuidado</h2>
          {secretsTracked.length > 0 && (
            <p title="Pídele a un agente: saca estos archivos de git sin borrarlos (git rm --cached) e ignóralos. Si ya se subieron, cambia esas credenciales.">
              <span className="text-red-600">En git, con pinta de credenciales:</span> {secretsTracked.join(", ")}
            </p>
          )}
          {secretsLoose.length > 0 && (
            <p title="No están ignorados: entrarían con el próximo «git add». Agrégalos al .gitignore.">
              <span className="text-amber-600">Sin ignorar, con pinta de credenciales:</span> {secretsLoose.join(", ")}
            </p>
          )}
          {plannerSecrets.length > 0 && (
            <p title="El contenido parece traer una clave, contraseña o llave privada. Quítala del archivo antes de confirmar. Si ya se subió, cámbiala: borrarla después no la saca del historial.">
              <span className="text-red-600">En .planner/, con pinta de credenciales dentro:</span>{" "}
              {plannerSecrets.join(", ")}
            </p>
          )}
          {plannerIgnored && (
            <p title="Activaste el respaldo en Ajustes, pero otra regla sigue ignorando la carpeta. Quita «.planner/» del .gitignore del proyecto.">
              <span className="text-amber-600">.planner/ no se está respaldando:</span> el .gitignore del proyecto lo
              ignora.
            </p>
          )}
          {plannerLeaked && (
            <p title="Brakt ya ignora .planner/, pero lo que entró a un commit sigue en git. Pídele a un agente: git rm -r --cached .planner. Si lo quieres ahí a propósito, actívalo en Ajustes › Respaldo en git.">
              <span className="text-amber-600">.planner/ está dentro de git:</span> tus reportes y notas se suben
              con cada push.
            </p>
          )}
        </section>
      )}

      <Section title="Estado">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="font-bold text-orange-700 dark:text-orange-500">
            ⑂ {status.branch || "(commit suelto)"}
          </span>
          {status.upstream ? (
            <span className="text-stone-500" title={`Sigue a ${status.upstream}. El remoto se consulta solo cada 10 minutos; «fetch» lo consulta ya.`}>
              ↑{status.ahead}{" "}
              {status.behind > 0 ? (
                <button
                  title="Hay commits nuevos en el remoto: escribe «git pull» en la terminal"
                  className="font-bold text-sky-500 hover:text-sky-400"
                  onClick={() => prepare("git pull")}
                >
                  ↓{status.behind} traer
                </button>
              ) : (
                "↓0"
              )}
            </span>
          ) : (
            <span className="text-stone-500" title="Esta rama no está subida a ningún remoto">sin remoto</span>
          )}
          {dirty === 0 ? (
            <span className="text-green-600">✓ limpio</span>
          ) : (
            <>
              {status.modified > 0 && <span className="text-amber-600">~{status.modified} cambiados</span>}
              {status.untracked > 0 && <span className="text-stone-500">+{status.untracked} nuevos</span>}
              {status.conflicts > 0 && <span className="font-bold text-red-600">!{status.conflicts} en conflicto</span>}
            </>
          )}
        </p>
      </Section>

      {pulls?.available && (
        <Section title={`PR abiertos · ${pulls.list.length}`}>
          {pulls.list.length === 0 && <p className="text-xs text-stone-500">Ninguno.</p>}
          {pulls.list.map((pr) => (
            <div
              key={pr.number}
              className={`${ROW} cursor-pointer hover:bg-stone-200 dark:hover:bg-stone-900`}
              title={`Abrir en el navegador\n${pr.url}`}
              onClick={() => openInBrowser(pr.url).catch(() => {})}
            >
              <span className="w-10 shrink-0 text-orange-700 dark:text-orange-500">#{pr.number}</span>
              <span className="min-w-0 flex-1 truncate">
                {pr.draft && <span className="text-stone-500">[borrador] </span>}
                {pr.title}
              </span>
              <span className="hidden w-40 shrink-0 truncate text-stone-500 sm:block">{pr.branch}</span>
              <span className="w-24 shrink-0 truncate text-right text-stone-500">{pr.author}</span>
            </div>
          ))}
        </Section>
      )}

      {changes.length > 0 && (
        <Section title={`Sin confirmar · ${changes.length}`}>
          <div className="max-h-56 overflow-y-auto">
            {changes.map((change) => {
              const [mark, color] = CHANGE_MARK[change.kind] ?? CHANGE_MARK.cambiado;
              return (
                <div key={change.path} className={ROW} title={change.kind}>
                  <span className={`w-3 shrink-0 ${color}`}>{mark}</span>
                  <span className="min-w-0 flex-1 truncate">{change.path}</span>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      <Section title={`Ramas · ${shownBranches.length}`}>
        {notice && <p className="mb-1 text-xs text-red-600">{notice}</p>}
        {shownBranches.map((branch) => (
          <div key={branch.name} className={ROW} title={branch.subject}>
            <span
              className={`min-w-0 flex-1 truncate ${
                branch.current ? "font-bold text-orange-700 dark:text-orange-500" : ""
              }`}
            >
              {branch.current ? "* " : branch.agent ? "⑂ " : "  "}
              {branch.current ? (
                branch.name
              ) : (
                <button
                  title="Escribe en la terminal el comando para abrir esta rama"
                  className="hover:text-orange-600"
                  onClick={() => prepare(`git switch ${quoted(branch.name)}`)}
                >
                  {branch.name}
                </button>
              )}
            </span>
            <span
              className="w-28 shrink-0 text-right"
              title={
                branch.current
                  ? "Rama abierta"
                  : branch.merged
                    ? "Todo lo suyo ya está en la rama abierta"
                    : "Commits que faltan por traer a la rama abierta"
              }
            >
              {branch.current ? (
                <span className="text-stone-500">abierta</span>
              ) : branch.merged && branch.agent && !terminals.some((t) => `worktree-${t.worktree}` === branch.name) ? (
                <button
                  title="Agente aislado ya fusionado y sin panel abierto: borra su copia y su rama"
                  className="text-stone-500 hover:text-red-500"
                  onClick={() => cleanAgentBranch(branch.name)}
                >
                  ✓ fusionada · limpiar
                </button>
              ) : branch.merged ? (
                <span className="text-stone-500">✓ fusionada</span>
              ) : (
                <button
                  title="Escribe en la terminal el comando para fusionarla en la rama abierta"
                  className="text-amber-600 hover:text-amber-400"
                  onClick={() => prepare(`git merge ${quoted(branch.name)}`)}
                >
                  +{branch.ahead} sin traer
                </button>
              )}
            </span>
            <span className="w-20 shrink-0 text-right text-stone-500">{branch.date}</span>
          </div>
        ))}
        {mergedCount > 0 && (
          <button
            className="mt-1 text-[11px] text-stone-500 hover:text-orange-600"
            onClick={() => setShowMerged(!showMerged)}
          >
            {showMerged ? "Ocultar fusionadas" : `Ver fusionadas (${mergedCount})`}
          </button>
        )}
      </Section>

      <Section title="Últimos commits">
        {commits.length === 0 && <p className="text-xs text-stone-500">Todavía no hay commits.</p>}
        {commits.map((commit) => (
          <div key={commit.hash}>
          <div
            className={`${ROW} cursor-pointer hover:bg-stone-200 dark:hover:bg-stone-900`}
            onClick={() => toggleCommit(commit.hash)}
          >
            <span className="w-16 shrink-0 text-orange-700 dark:text-orange-500">
              {openCommit?.hash === commit.hash ? "▾" : "▸"} {commit.hash}
            </span>
            <span className="min-w-0 flex-1 truncate" title={commit.subject}>
              {commit.subject}
            </span>
            <span className="hidden w-28 shrink-0 truncate text-right text-stone-500 sm:block">{commit.author}</span>
            <span className="w-32 shrink-0 text-right text-stone-500">{commit.date}</span>
          </div>
          {openCommit?.hash === commit.hash && (
            <div className="border-b border-stone-200 py-1 pl-16 text-[11px] dark:border-stone-800">
              {openCommit.files === null ? (
                <p className="text-stone-500">…</p>
              ) : openCommit.files.length === 0 ? (
                <p className="text-stone-500">Sin archivos (fusión).</p>
              ) : (
                openCommit.files.map((line) => (
                  <p key={line} className={`truncate ${fileColor(line)}`}>
                    {line}
                  </p>
                ))
              )}
            </div>
          )}
          </div>
        ))}
      </Section>
      </div>

      {showTerminal && (
        // Línea para cambiar el ancho de la terminal (solo con la terminal a la derecha).
        <div
          title="Arrastra para cambiar el ancho de la terminal"
          className={`hidden w-1 shrink-0 cursor-col-resize lg:block ${
            dragging ? "bg-orange-600" : "bg-stone-300 hover:bg-orange-600 dark:bg-stone-700"
          }`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
          }}
          onPointerMove={(event) => dragging && dragSplit(event.clientX)}
          onPointerUp={() => {
            setDragging(false);
            localStorage.setItem(SPLIT_KEY, String(Math.round(split)));
          }}
        />
      )}
      {showTerminal && (
      <div className="flex h-72 shrink-0 flex-col border-t border-stone-300 lg:h-auto lg:w-[var(--git-term)] lg:min-w-0 lg:border-t-0 dark:border-stone-700">
        <div className="flex flex-wrap items-center gap-x-1 border-b border-stone-300 px-2 py-1 text-[11px] dark:border-stone-700">
          <span className="pr-1 uppercase tracking-widest text-stone-500" title="Cada botón escribe el comando; tú pulsas Enter">
            git
          </span>
          {QUICK_COMMANDS.map((command) => (
            <button
              key={command.label}
              title={`${command.title}\n${command.text.replace("\x1b[D", "")}`}
              className="px-1.5 py-0.5 text-stone-600 hover:bg-orange-700 hover:text-white dark:text-stone-300"
              onClick={() => prepare(command.text)}
            >
              {command.label}
            </button>
          ))}
          <button
            title="Cerrar la terminal (lo que haya en ella se pierde)"
            className="ml-auto px-1.5 py-0.5 text-stone-500 hover:bg-red-700 hover:text-white"
            onClick={toggleTerminal}
          >
            ×
          </button>
        </div>
        <div
          ref={terminalBox}
          className="relative min-h-0 flex-1"
          // Tras un Enter el comando pudo cambiar el repositorio: se vuelve a leer, dos veces
          // por si tarda (un pull o un push van a la red).
          onKeyDownCapture={(event) => {
            if (event.key !== "Enter") return;
            window.setTimeout(reload, 1500);
            window.setTimeout(() => {
              reload();
              // Y que la barra lateral vuelva a contar lo que falta por traer (p. ej. tras un pull).
              window.dispatchEvent(new CustomEvent(GIT_CHANGED, { detail: projectPath }));
            }, 6000);
          }}
        >
          <TerminalView key={terminal.id} terminal={terminal} visible focused={false} />
        </div>
      </div>
      )}
    </div>
  );
}
