import { Excalidraw, serializeAsJSON } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { readDoc, writeDoc } from "../../lib/docs";
import type { SceneElement } from "../../lib/excalidrawToMermaid";

/** Lo que el resto de la app necesita del pizarrón abierto. */
export interface BoardApi {
  getSceneElements: () => readonly SceneElement[];
  getAppState: () => { selectedElementIds: Record<string, boolean> };
}

/** Tiempo sin dibujar antes de guardar solo. */
const SAVE_DELAY_MS = 800;

interface Props {
  projectPath: string;
  name: string;
  onApi: (api: BoardApi | null) => void;
  onError: (message: string) => void;
}

// Tipos de las funciones de Excalidraw, tomados de la propia librería.
type ExcalidrawProps = Parameters<typeof Excalidraw>[0];
type InitialData = NonNullable<ExcalidrawProps["initialData"]>;
type ChangeHandler = NonNullable<ExcalidrawProps["onChange"]>;

/**
 * Lienzo de Excalidraw para un archivo de `.planner/pizarron/`. Guarda solo al dejar
 * de dibujar. Este módulo se carga bajo demanda porque la librería es grande.
 */
export default function Board({ projectPath, name, onApi, onError }: Props) {
  const [initialData, setInitialData] = useState<InitialData | null>(null);
  const pendingRef = useRef<string | null>(null);
  const signatureRef = useRef("");
  const timerRef = useRef<number | undefined>(undefined);

  const save = useCallback(async () => {
    window.clearTimeout(timerRef.current);
    const content = pendingRef.current;
    if (content === null) return;
    pendingRef.current = null;
    try {
      await writeDoc(projectPath, "pizarron", name, content);
    } catch (e) {
      onError(String(e));
    }
  }, [projectPath, name, onError]);

  useEffect(() => {
    let cancelled = false;
    readDoc(projectPath, "pizarron", name)
      .then((text) => {
        if (cancelled) return;
        const data = JSON.parse(text || "{}");
        setInitialData({
          elements: data.elements ?? [],
          // Del estado guardado solo se recupera el fondo; lo demás (zoom, selección) empieza limpio.
          appState: { viewBackgroundColor: data.appState?.viewBackgroundColor },
          files: data.files ?? {},
          scrollToContent: true,
        });
      })
      .catch((e) => !cancelled && onError(`No se pudo abrir el pizarrón: ${e}`));
    return () => {
      cancelled = true;
      onApi(null);
      save(); // guardar lo pendiente al cerrar
    };
  }, [projectPath, name, onApi, onError, save]);

  const handleChange = useCallback<ChangeHandler>(
    (elements, appState, files) => {
      // `onChange` se dispara también al mover el cursor: solo se guarda si cambió el dibujo.
      const signature = `${elements.length}:${elements.reduce((sum, e) => sum + e.version, 0)}`;
      if (signature === signatureRef.current) return;
      const first = signatureRef.current === "";
      signatureRef.current = signature;
      if (first) return; // el primer aviso es la carga inicial, no un cambio
      pendingRef.current = serializeAsJSON(elements, appState, files, "local");
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(save, SAVE_DELAY_MS);
    },
    [save],
  );

  if (!initialData) return <p className="p-3 text-xs text-stone-500">Abriendo pizarrón…</p>;

  const dark = document.documentElement.classList.contains("dark");
  return (
    <div className="h-full w-full">
      <Excalidraw
        initialData={initialData}
        theme={dark ? "dark" : "light"}
        langCode="es-ES"
        excalidrawAPI={(api) => onApi(api as unknown as BoardApi)}
        onChange={handleChange}
      />
    </div>
  );
}
