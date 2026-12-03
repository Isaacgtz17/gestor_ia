import type { RefObject } from "react";
import type { CodeEditorHandle } from "./CodeEditor";

interface Tool {
  label: string;
  /** Explicación que aparece al pasar el cursor, con lo que se escribe en Markdown. */
  help: string;
  run: (editor: CodeEditorHandle) => void;
}

const prefix = (text: string) => (editor: CodeEditorHandle) => editor.prefixLines(() => text);

const TABLE = "| Columna 1 | Columna 2 |\n| --- | --- |\n| dato | dato |\n| dato | dato |";
const DIAGRAM = '```mermaid\nflowchart TD\n  A["Inicio"] --> B["Paso"]\n  B --> C["Fin"]\n```';

/** Grupos de botones; entre grupos va un separador. */
const GROUPS: Tool[][] = [
  [
    { label: "Título", help: "Título grande. Se escribe:  # Título", run: prefix("# ") },
    { label: "Subtítulo", help: "Subtítulo. Se escribe:  ## Subtítulo", run: prefix("## ") },
  ],
  [
    {
      label: "Negrita",
      help: "Texto en negrita. Se escribe:  **texto**",
      run: (e) => e.wrapSelection("**", "**", "texto"),
    },
    {
      label: "Cursiva",
      help: "Texto en cursiva. Se escribe:  *texto*",
      run: (e) => e.wrapSelection("*", "*", "texto"),
    },
  ],
  [
    { label: "• Lista", help: "Lista con viñetas. Se escribe:  - elemento", run: prefix("- ") },
    {
      label: "1. Lista",
      help: "Lista numerada. Se escribe:  1. elemento",
      run: (e) => e.prefixLines((index) => `${index + 1}. `),
    },
    {
      label: "☐ Pendientes",
      help: "Lista de pendientes con casillas. Se escribe:  - [ ] pendiente   y   - [x] hecho",
      run: prefix("- [ ] "),
    },
  ],
  [
    { label: "Cita", help: "Cita o nota destacada. Se escribe:  > texto", run: prefix("> ") },
    {
      label: "Código",
      help: "Texto como código o comando. Se escribe:  `comando`",
      run: (e) => e.wrapSelection("`", "`", "comando"),
    },
    {
      label: "Enlace",
      help: "Enlace a una página. Se escribe:  [texto](https://direccion)",
      run: (e) => e.wrapSelection("[", "](https://)", "texto"),
    },
  ],
  [
    { label: "Tabla", help: "Inserta una tabla de ejemplo para rellenar", run: (e) => e.insertBlock(TABLE) },
    {
      label: "Diagrama",
      help: "Inserta un diagrama de flujo (Mermaid) de ejemplo: cajas unidas con flechas",
      run: (e) => e.insertBlock(DIAGRAM),
    },
    { label: "Línea", help: "Línea divisoria. Se escribe:  ---", run: (e) => e.insertBlock("---") },
  ],
];

/**
 * Barra de ayuda para escribir Markdown sin saber la sintaxis: cada botón aplica
 * el formato a la selección o inserta un ejemplo listo para editar.
 */
export default function MarkdownToolbar({ editor }: { editor: RefObject<CodeEditorHandle | null> }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-0.5 border-b border-stone-300 px-2 py-1 dark:border-stone-700">
      {GROUPS.map((group, index) => (
        <div key={index} className="flex items-center gap-1">
          {index > 0 && <span className="mx-0.5 h-3.5 w-px bg-stone-400 dark:bg-stone-600" />}
          {group.map((tool) => (
            <button
              key={tool.label}
              title={tool.help}
              // Sin esto el botón le quita el foco (y la selección) al editor.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.current && tool.run(editor.current)}
              className="px-1.5 py-0.5 text-[11px] text-stone-600 hover:bg-orange-700 hover:text-white dark:text-stone-400"
            >
              {tool.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
