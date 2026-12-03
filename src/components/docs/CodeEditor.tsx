import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

// Los colores se heredan de la app (clases de Tailwind del contenedor), así el
// editor sigue al tema claro u oscuro sin tener que recrearse.
const appTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "inherit", fontSize: "13px" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.5" },
  ".cm-content": { caretColor: "#ea580c" },
  ".cm-cursor": { borderLeftColor: "#ea580c" },
  ".cm-gutters": { backgroundColor: "transparent", color: "#78716c", border: "none" },
  ".cm-activeLine": { backgroundColor: "rgba(120, 113, 108, 0.12)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "#ea580c" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: "rgba(234, 88, 12, 0.3)",
  },
});

/** Acciones de formato que usa la barra de ayuda de Markdown. */
export interface CodeEditorHandle {
  /** Rodea la selección (o un texto de ejemplo) con marcas, p. ej. `**negrita**`. */
  wrapSelection: (before: string, after: string, placeholder: string) => void;
  /** Pone un prefijo al inicio de cada línea seleccionada, p. ej. `- ` para una lista. */
  prefixLines: (prefix: (index: number) => string) => void;
  /** Inserta un bloque (tabla, diagrama…) debajo de la línea actual. */
  insertBlock: (text: string) => void;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  ref?: Ref<CodeEditorHandle>;
}

/** Editor de Markdown (CodeMirror 6). */
export default function CodeEditor({ value, onChange, ref }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      doc: value,
      parent: hostRef.current,
      extensions: [
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        appTheme,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChangeRef.current(update.state.doc.toString());
        }),
      ],
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // El editor se crea una vez; los cambios de `value` los aplica el efecto de abajo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Si el valor cambia desde fuera (otro archivo, o Claude editó el documento), se reemplaza el texto.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  useImperativeHandle(ref, () => ({
    wrapSelection(before, after, placeholder) {
      const view = viewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection.main;
      const text = view.state.sliceDoc(from, to) || placeholder;
      view.dispatch({
        changes: { from, to, insert: before + text + after },
        // Queda seleccionado el texto de dentro, listo para escribir encima.
        selection: { anchor: from + before.length, head: from + before.length + text.length },
      });
      view.focus();
    },
    prefixLines(prefix) {
      const view = viewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection.main;
      const doc = view.state.doc;
      const first = doc.lineAt(from).number;
      const last = doc.lineAt(to).number;
      const changes = [];
      for (let n = first; n <= last; n++) {
        changes.push({ from: doc.line(n).from, insert: prefix(n - first) });
      }
      view.dispatch({ changes });
      view.focus();
    },
    insertBlock(text) {
      const view = viewRef.current;
      if (!view) return;
      const line = view.state.doc.lineAt(view.state.selection.main.to);
      // Línea en blanco antes del bloque si la línea actual tiene texto.
      const insert = (line.length > 0 ? "\n\n" : "") + text + "\n";
      view.dispatch({
        changes: { from: line.to, insert },
        selection: { anchor: line.to + insert.length },
      });
      view.focus();
    },
  }));

  return <div ref={hostRef} className="h-full select-text overflow-hidden" />;
}
