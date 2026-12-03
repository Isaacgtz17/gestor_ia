import { useState } from "react";
import { initPlanner, watchProject } from "../lib/projects";
import { buttonPrimary } from "../lib/ui";

interface Props {
  projectPath: string;
  /** Se llama cuando `.planner/` ya existe, para que la vista se recargue. */
  onDone?: () => void;
}

/** Aviso de "este proyecto todavía no usa Planner" con el botón para empezar ahí mismo. */
export default function PlannerInit({ projectPath, onDone }: Props) {
  const [error, setError] = useState<string | null>(null);

  async function handleInit() {
    try {
      await initPlanner(projectPath);
      // El observador solo se puede crear cuando la carpeta ya existe.
      await watchProject(projectPath);
      onDone?.();
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <p className="text-xs text-stone-500">Este proyecto todavía no usa Planner.</p>
      <button
        className={buttonPrimary}
        title={`Crea la carpeta .planner en ${projectPath} (tareas, notas, pizarrones y reportes) y le explica a Claude cómo usarla en CLAUDE.md`}
        onClick={handleInit}
      >
        Inicializar .planner
      </button>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}
