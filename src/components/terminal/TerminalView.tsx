import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { listSessions } from "../../lib/claude";
import { markAnswered } from "../../lib/extras";
import { loadScreen, remembersScreen, saveScreen, SCREEN_LINES } from "../../lib/screens";
import {
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  registerTerminalPaster,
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
  // La sesión de Claude puede cambiar con el panel ya abierto (p. ej. `claude` escrito a mano).
  const sessionRef = useRef(terminal.sessionId);
  sessionRef.current = terminal.sessionId;
  // Un panel recordado de la vez anterior no lanza su proceso hasta que se ve por primera vez.
  const [started, setStarted] = useState(!terminal.restored);

  useEffect(() => {
    if (visible) setStarted(true);
  }, [visible]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !started) return;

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

    // Una terminal PowerShell guarda lo que tiene en pantalla, para mostrarlo al reabrir la app.
    // No hay aviso fiable de que la app se cierra, así que se guarda poco después de cada salida.
    let saveTimer: number | undefined;
    let screenSubscription: { dispose: () => void } | undefined;
    if (terminal.kind === "shell" && remembersScreen(terminal.id)) {
      const serializer = new SerializeAddon();
      term.loadAddon(serializer);
      screenSubscription = term.onWriteParsed(() => {
        if (saveTimer !== undefined) return;
        saveTimer = window.setTimeout(() => {
          saveTimer = undefined;
          saveScreen(terminal.id, serializer.serialize({ scrollback: SCREEN_LINES }));
        }, 1500);
      });
    }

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
        let args = terminal.args ?? [];
        if (terminal.restored && terminal.sessionId) {
          // La sesión de un agente aislado se guarda bajo la carpeta de su copia, no la del proyecto.
          const home =
            terminal.projectPath && terminal.worktree
              ? `${terminal.projectPath}\\.claude\\worktrees\\${terminal.worktree}`
              : terminal.projectPath;
          const sessions = home ? await listSessions(home).catch(() => []) : [];
          const exists = sessions.some((s) => s.sessionId === terminal.sessionId);
          if (terminal.kind === "claude") {
            // Si la sesión llegó a guardarse se reanuda; si nunca se usó, se crea con el mismo id.
            args = exists
              ? ["--resume", terminal.sessionId]
              : [...(terminal.worktree ? ["--worktree", terminal.worktree] : []), "--session-id", terminal.sessionId];
          } else if (exists) {
            // En una terminal, los argumentos son los del `claude` con el que arranca (ver pty.rs).
            args = ["--resume", terminal.sessionId];
          }
          if (disposed) return;
        }
        // Terminal recordada: primero lo que tenía en pantalla; PowerShell arranca debajo, porque
        // la consola de Windows empieza donde esté el cursor. Con un Claude dentro no hace falta:
        // al reanudarse vuelve a pintar su conversación.
        if (terminal.restored && terminal.kind === "shell" && !terminal.sessionId) {
          const saved = loadScreen(terminal.id);
          if (saved) {
            await new Promise<void>((done) =>
              term.write(`${saved}\r\n\x1b[90m── sesión anterior ──\x1b[0m\r\n`, done),
            );
            if (disposed) return;
          }
        }
        await ptySpawn({
          id: ptyId,
          kind: terminal.kind === "claude" ? "claude" : "shell",
          cwd: terminal.projectPath,
          args,
          cols: term.cols,
          rows: term.rows,
        });
        spawned = true;
        if (disposed) ptyKill(ptyId).catch(() => {});
        else if (early) ptyWrite(ptyId, early).catch(() => {});
      } catch (e) {
        term.write(`\x1b[31m${String(e)}\x1b[0m\r\n`);
      }
    }, 50);

    // Lo que xterm conteste antes de que el arranque termine se guarda y se envía después.
    // Windows pregunta la posición del cursor nada más abrir la consola y, si esa respuesta
    // se pierde, la terminal se queda en blanco esperándola.
    let early = "";
    const dataSubscription = term.onData((data) => {
      if (spawned) ptyWrite(ptyId, data).catch(() => {});
      else early += data;
      // Enter o una opción numerada: así se contestan los permisos y preguntas de Claude.
      if (sessionRef.current && /^[\r1-9]$/.test(data)) markAnswered(sessionRef.current);
    });
    // Permite que otras partes de la app (p. ej. "Enviar a Claude") escriban en esta terminal.
    const unregisterSender = registerTerminalSender(terminal.id, (text) => {
      if (spawned) ptyWrite(ptyId, text).catch(() => {});
    });
    // Pegar desde fuera (archivos soltados): xterm lo envía como pegado si el programa lo pide.
    const unregisterPaster = registerTerminalPaster(terminal.id, (text) => term.paste(text));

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
      // Aquí no se guarda la pantalla: si el panel se cerró, su copia ya se borró.
      window.clearTimeout(saveTimer);
      screenSubscription?.dispose();
      dataSubscription.dispose();
      unregisterSender();
      unregisterPaster();
      unlisteners.forEach((promise) => promise.then((stop) => stop()));
      if (spawned) ptyKill(ptyId).catch(() => {});
      term.dispose();
      termRef.current = null;
    };
    // Una terminal no cambia después de creada: solo importa su id (y si ya le tocó arrancar).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal.id, started]);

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
      // Soltar un archivo aquí escribe su ruta (ver `lib/fileDrop.ts`).
      data-terminal-id={terminal.id}
      className="absolute inset-0 px-1 pt-1 pb-1.5"
      style={{ display: visible ? "block" : "none", background: THEME.background }}
    >
      <div ref={containerRef} className="h-full w-full overflow-hidden" />
    </div>
  );
}
