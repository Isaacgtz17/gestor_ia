import { convertToExcalidrawElements, Excalidraw, serializeAsJSON } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { readDoc, writeDoc } from "../../lib/docs";
import type { SceneElement } from "../../lib/excalidrawToMermaid";
import { cleanMermaid, fitDiamondLabels, isMermaidSource, sceneJson } from "../../lib/mermaidBoard";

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
 * Convierte un diagrama escrito en Mermaid en elementos del pizarrón. El conversor es el que ya
 * trae Excalidraw; se carga solo cuando hace falta porque incluye Mermaid entero.
 */
async function mermaidToScene(source: string) {
  const { parseMermaidToExcalidraw } = await import("@excalidraw/mermaid-to-excalidraw");
  const { elements, files } = await parseMermaidToExcalidraw(cleanMermaid(source));
  return { elements: convertToExcalidrawElements(fitDiamondLabels(elements)), files: files ?? {} };
}

/**
 * Lienzo de Excalidraw para un archivo de `.planner/pizarron/`. Guarda solo al dejar
 * de dibujar. Este módulo se carga bajo demanda porque la librería es grande.
 */
export default function Board({ projectPath, name, onApi, onError }: Props) {
  const [initialData, setInitialData] = useState<InitialData | null>(null);
  /** El archivo no se pudo abrir: no se muestra el lienzo, para no guardarle un dibujo vacío encima. */
  const [failed, setFailed] = useState(false);
  const pendingRef = useRef<string | null>(null);
  const signatureRef = useRef("");
  const fittedRef = useRef(false);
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
      .then(async (text) => {
        if (cancelled) return;
        if (isMermaidSource(text)) {
          // Diagrama en Mermaid (así los escribe Claude): se dibuja y se guarda ya como pizarrón
          // normal, para que la próxima vez abra directo y se pueda editar a mano.
          let scene;
          try {
            scene = await mermaidToScene(text);
          } catch (e) {
            if (cancelled) return;
            setFailed(true);
            onError(`El archivo trae un diagrama en Mermaid que no se pudo dibujar: ${e}`);
            return;
          }
          if (cancelled) return;
          await writeDoc(projectPath, "pizarron", name, sceneJson(scene.elements, scene.files));
          if (cancelled) return;
          setInitialData({ elements: scene.elements, files: scene.files, scrollToContent: true });
          return;
        }
        const data = JSON.parse(text || "{}");
        setInitialData({
          elements: data.elements ?? [],
          // Del estado guardado solo se recupera el fondo; lo demás (zoom, selección) empieza limpio.
          appState: { viewBackgroundColor: data.appState?.viewBackgroundColor },
          files: data.files ?? {},
          scrollToContent: true,
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setFailed(true);
        onError(`No se pudo abrir el pizarrón: ${e}`);
      });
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

  if (failed) return null; // el motivo ya se muestra arriba
  if (!initialData) return <p className="p-3 text-xs text-stone-500">Abriendo pizarrón…</p>;

  const dark = document.documentElement.classList.contains("dark");
  return (
    <div className="h-full w-full">
      <Excalidraw
        initialData={initialData}
        theme={dark ? "dark" : "light"}
        langCode="es-ES"
        excalidrawAPI={(api) => {
          onApi(api as unknown as BoardApi);
          // Al abrir, encuadra el dibujo completo (con margen y sin agrandarlo): un diagrama alto no debe salir cortado.
          if (!api || fittedRef.current) return;
          fittedRef.current = true;
          window.setTimeout(() => api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.85, maxZoom: 1, animate: false }), 300);
        }}
        onChange={handleChange}
      />
    </div>
  );
}
