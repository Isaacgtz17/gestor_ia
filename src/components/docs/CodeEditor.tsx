import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";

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

interface Props {
  value: string;
  onChange: (value: string) => void;
}

/** Editor de Markdown (CodeMirror 6). */
export default function CodeEditor({ value, onChange }: Props) {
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

  return <div ref={hostRef} className="h-full select-text overflow-hidden" />;
}
