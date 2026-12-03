import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  gitCommitFiles,
  gitOverview,
  gitPullRequests,
  type GitChange,
  type GitOverview,
  type PullRequests,
} from "../../lib/git";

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
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      stop.then((off) => off());
    };
  }, [reload, reloadPulls]);

  if (!overview) return <p className="p-4 text-xs text-stone-500">Leyendo git…</p>;
  if (!overview.isRepo) return <p className="p-4 text-xs text-stone-500">Este proyecto no usa git.</p>;

  const { status, changes, commits, branches, plannerTracked, secretsTracked, secretsLoose } = overview;
  const risky = plannerTracked || secretsTracked.length > 0 || secretsLoose.length > 0;
  const dirty = status.modified + status.untracked + status.conflicts;
  // Las ramas ya fusionadas son ruido: se esconden salvo que se pidan.
  const mergedCount = branches.filter((b) => b.merged && !b.current).length;
  const shownBranches = showMerged ? branches : branches.filter((b) => b.current || !b.merged);

  return (
    <div className="h-full overflow-y-auto p-4 text-stone-800 dark:text-stone-200">
      {/* Ancho limitado: en pantallas anchas la fecha quedaba demasiado lejos del texto. */}
      <div className="max-w-6xl">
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
          {plannerTracked && (
            <p title="Brakt ya ignora .planner/, pero lo que entró a un commit sigue en git. Pídele a un agente: git rm -r --cached .planner">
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
            <span className="text-stone-500" title={`Sigue a ${status.upstream}. Dato de la última vez que se consultó el remoto.`}>
              ↑{status.ahead} ↓{status.behind}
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
            <div key={pr.number} className={ROW} title={pr.url}>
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
        {shownBranches.map((branch) => (
          <div key={branch.name} className={ROW} title={branch.subject}>
            <span
              className={`min-w-0 flex-1 truncate ${
                branch.current ? "font-bold text-orange-700 dark:text-orange-500" : ""
              }`}
            >
              {branch.current ? "* " : branch.agent ? "⑂ " : "  "}
              {branch.name}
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
              ) : branch.merged ? (
                <span className="text-stone-500">✓ fusionada</span>
              ) : (
                <span className="text-amber-600">+{branch.ahead} sin traer</span>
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
    </div>
  );
}
