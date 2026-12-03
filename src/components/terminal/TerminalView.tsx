import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import {
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  registerTerminalSender,
  type PtyOutput,
  type TerminalTab,
} from "../../lib/terminals";

interface Props {
  terminal: TerminalTab;
  /** Solo la terminal visible ocupa espacio; las demás siguen vivas pero ocultas. */
  visible: boolean;
  /** Es la terminal activa (la que recibe el teclado). */
  focused: boolean;
}

// La terminal es oscura en ambos temas, como una consola normal.
const THEME = {
  background: "#0c0a09",
  foreground: "#e7e5e4",
  cursor: "#ea580c",
  selectionBackground: "#78350f",
};

/** Una terminal: xterm.js en pantalla conectado a un PTY del backend. */
export default function TerminalView({ terminal, visible, focused }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<() => void>(() => {});

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: THEME,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    termRef.current = term;

    // Id propio de este montaje, para no mezclar eventos con uno anterior.
    const ptyId = `${terminal.id}-${Date.now()}`;
    let disposed = false;
    let spawned = false;
    const unlisteners: Promise<UnlistenFn>[] = [];

    const fit = () => {
      // Oculta (display: none) no tiene tamaño: no se puede ajustar.
      if (container.offsetWidth === 0 || container.offsetHeight === 0) return;
      fitAddon.fit();
      if (spawned) ptyResize(ptyId, term.cols, term.rows).catch(() => {});
    };
    fitRef.current = fit;

    // El arranque se retrasa un instante: en desarrollo React monta, desmonta y vuelve
    // a montar, y así el primer montaje se cancela sin llegar a lanzar un proceso.
    const startTimer = window.setTimeout(async () => {
      unlisteners.push(
        listen<PtyOutput>("pty-output", (event) => {
          if (event.payload.id === ptyId) term.write(event.payload.data);
        }),
        listen<string>("pty-exit", (event) => {
          if (event.payload === ptyId) term.write("\r\n\x1b[90m[proceso terminado]\x1b[0m\r\n");
        }),
      );
      // Escuchar antes de lanzar, para no perder la primera salida.
      await Promise.all(unlisteners);
      if (disposed) return;
      fit();
      try {
        await ptySpawn({
          id: ptyId,
          kind: terminal.kind === "claude" ? "claude" : "shell",
          cwd: terminal.projectPath,
          args: terminal.args ?? [],
          cols: term.cols,
          rows: term.rows,
        });
        spawned = true;
        if (disposed) ptyKill(ptyId).catch(() => {});
      } catch (e) {
        term.write(`\x1b[31m${String(e)}\x1b[0m\r\n`);
      }
    }, 50);

    const dataSubscription = term.onData((data) => {
      if (spawned) ptyWrite(ptyId, data).catch(() => {});
    });
    // Permite que otras partes de la app (p. ej. "Enviar a Claude") escriban en esta terminal.
    const unregisterSender = registerTerminalSender(terminal.id, (text) => {
      if (spawned) ptyWrite(ptyId, text).catch(() => {});
    });

    // Copiar y pegar como en una terminal de Windows.
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown" || !event.ctrlKey) return true;
      const key = event.key.toLowerCase();
      if (key === "c" && term.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        return false; // con texto seleccionado, Ctrl+C copia en vez de interrumpir
      }
      if (key === "v") return false; // deja que el navegador pegue; xterm recibe el texto
      return true;
    });

    const resizeObserver = new ResizeObserver(fit);
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      window.clearTimeout(startTimer);
      resizeObserver.disconnect();
      dataSubscription.dispose();
      unregisterSender();
      unlisteners.forEach((promise) => promise.then((stop) => stop()));
      if (spawned) ptyKill(ptyId).catch(() => {});
      term.dispose();
      termRef.current = null;
    };
    // Una terminal no cambia después de creada: solo importa su id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal.id]);

  // Al volverse visible: ajustar tamaño. Solo la terminal activa toma el foco.
  useEffect(() => {
    if (!visible) return;
    fitRef.current();
    if (focused) termRef.current?.focus();
  }, [visible, focused]);

  return (
    // El margen va en el contenedor de fuera: xterm mide el alto del de dentro para calcular
    // cuántos renglones caben. Si el margen estuviera en el mismo, sobraría un renglón y la
    // última línea quedaría tapada por el panel de abajo.
    <div
      className="absolute inset-0 px-1 pt-1 pb-1.5"
      style={{ display: visible ? "block" : "none", background: THEME.background }}
    >
      <div ref={containerRef} className="h-full w-full overflow-hidden" />
    </div>
  );
}
