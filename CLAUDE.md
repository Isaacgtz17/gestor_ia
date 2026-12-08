# Brakt — contexto para Claude Code

App de escritorio para uso personal (Windows 10/11): planificador de proyectos integrado con
Claude Code. Tauri 2 (Rust) + React 19 + TypeScript + Vite + Tailwind 4.

## Forma de trabajo acordada con el usuario

- Interfaz y comentarios del código en **español**; identificadores en inglés.
- Claridad sobre elegancia. Sin cuentas, sin servidor, sin base de datos.
- Antes de un cambio grande, mostrar un plan corto de archivos. Si algo no está definido,
  elegir la opción más simple y avisar.
- Al terminar: decir qué se hizo, qué se verificó de verdad y qué no, y cómo probarlo.
- Un commit por etapa o por cambio coherente, mensajes en español.
- El usuario no es experto en la terminal: explicar los pasos sin dar nada por sabido.

## Principio central

Los datos de cada proyecto viven como archivos de texto en `<proyecto>/.planner/` (tareas en
Markdown con frontmatter YAML, hitos y conversaciones en JSON, tiempo en JSONL, notas,
pizarrones, reportes). La app observa esa carpeta con `notify` y recarga en vivo. Lo global
está en `%APPDATA%\planner\`. Las sesiones de Claude Code (`~/.claude/projects`) **solo se leen**.

Reglas que se mantienen en todo el código:

- Escritura atómica (`config::write_atomic`: temporal + renombrar).
- Lectores tolerantes: un archivo o línea mala no rompe la lista; los campos desconocidos se
  conservan al guardar (`#[serde(flatten)] extra`).
- Nombres de archivo que vienen del frontend se validan para no salir de su carpeta.

## Mapa del código

`src-tauri/src/` (backend, un módulo por tema):

| Módulo | Qué hace |
| --- | --- |
| `config.rs` | `config.json` global y `write_atomic` |
| `claude_projects.rs` | Detecta proyectos en `~/.claude/projects` (decodifica la ruta) |
| `project.rs` | Estado e inicialización de `.planner/` |
| `tasks.rs`, `milestones.rs` | Tareas (con validación de ciclos) e hitos |
| `sessions.rs` | Lee sesiones JSONL; título, conteo y **ratos de actividad** (tiempo automático) |
| `conversations.rs` | Metadatos propios de sesiones (`conversaciones.json`) |
| `pty.rs` | Terminales con portable-pty (Claude y PowerShell) |
| `docs.rs` | Notas y pizarrones |
| `time.rs` | Registros de tiempo y cronómetro único |
| `overview.rs` | Lecturas de varios proyectos para vistas globales |
| `reports.rs` | Reportes diario/semanal, programador y resumen con `claude -p` en modo mínimo |
| `git.rs` | Resumen de git para la pestaña Git (solo lectura; PR con `gh` si está instalado) |
| `search.rs` | Índice para Ctrl+K |
| `claude_md.rs`, `hooks.rs` | Sección en CLAUDE.md y estado de los agentes mediante hooks |
| `tray.rs`, `alerts.rs` | Bandeja, ventanas y notificaciones |
| `watcher.rs` | Observa `.planner/` del proyecto activo |

`src/` (frontend): `lib/` tiene tipos y llamadas `invoke` por tema, más `layout.ts` (árbol del
mosaico) y `terminals.tsx` (estado global de paneles). `components/` sigue las pestañas:
`tasks/`, `timeline/` y `time/` (juntas en la pestaña Tiempo), `claude/`, `git/`, `docs/`, `whiteboard/`,
`terminal/` (escritorio de paneles), y las vistas globales `WeekView` (incluye el avance por
proyecto y los hitos cercanos), `ReportsView` (con selector de proyecto) y `SettingsView`.

## Detalles que no son obvios

- **Nombre**: la app se llama **Brakt** (antes Planner). Solo cambió lo visible: título, barra
  lateral, bandeja, avisos, instalador e icono (`src-tauri/icons/icon.svg`). Por dentro sigue
  siendo `planner`: carpetas `.planner/` y `%APPDATA%\planner\`, paquete de Cargo, identificador
  `com.planner.app` y nombres en el código. No renombrarlos: se perderían los datos existentes.
- **Un escritorio por proyecto**: cada panel tiene `desk` (por defecto, su proyecto) y hay un
  mosaico por escritorio (`layouts` en `terminals.tsx`). Los paneles de otros escritorios siguen
  montados y vivos, solo ocultos. `moveTerminal` pasa un panel a otro escritorio sin reiniciarlo.
- **Los escritorios se recuerdan**: paneles, acomodo y último proyecto se guardan en el
  `localStorage` de la ventana (`brakt.desks`, `brakt.lastProject`), no en archivos. Al reabrir,
  los paneles vuelven marcados `restored` y su proceso arranca al verse por primera vez
  (`TerminalView`): una sesión de Claude se reanuda con `--resume` si existe, o se crea con el
  mismo id; una terminal PowerShell empieza limpia en la carpeta del proyecto y, si tenía un
  Claude dentro, escribe sola `claude --resume <id>`.
- **Estado de los agentes**: `pty.rs` lanza `claude --settings <archivo>` con los hooks de la app
  (`hooks::agent_settings_file`), así avisan sin instalar nada en el proyecto. En las terminales
  PowerShell, `claude` queda envuelto en una función que agrega ese mismo `--settings`, así que
  un Claude escrito a mano también cuenta como agente. Cada aviso trae el panel de origen
  (variable `BRAKT_PANE` = id del PTY) y `terminals.tsx` anota en el panel qué sesión tiene
  dentro; con `SessionEnd` la terminal deja de ser agente.
- **Qué hace cada agente**: cada aviso trae una línea de contexto (`hooks::parse_signal`: lo que
  le encargaste, la pregunta que hace o lo último que dijo). La barra lateral solo la muestra
  cuando el agente espera; en los demás va en la ayuda al pasar el ratón, para no ocupar espacio.
- **"Espera" no se queda pegada**: Claude no avisa al aprobar un permiso, así que la terminal
  avisa por su cuenta (`markAnswered`) cuando se pulsa Enter o un número en un agente que espera.
- **Parpadeo en la barra de tareas**: si la ventana no tiene el foco, `start_signal_poller` pide
  atención (`request_user_attention`): continua cuando un agente espera, breve cuando terminó.
- **Tarea y agente**: la tarjeta de una tarea muestra la marca de su agente (la última sesión de
  `task.conversaciones`, creada con "Trabajar con Claude"); clic va a su panel o reanuda la sesión.
- **Lo privado no va a git**: al abrir un proyecto (`watch_project`), `ignore_private_files`
  anota `.planner/`, `.env` y `.env.*` en `.git/info/exclude` (local, no toca el `.gitignore`).
  No deshace lo ya confirmado: la pestaña Git avisa en rojo si `.planner/` o archivos con pinta
  de credenciales (`is_secret_name`) están versionados o sin ignorar.
- **Respaldo de `.planner/` en git (opcional)**: Ajustes › Respaldo en git, por proyecto, apagado
  por defecto y con una lista de riesgos que hay que aceptar. Se guarda como `versionPlanner` en
  la entrada del proyecto de `config.json` (campo extra; `project::planner_versioned`). Activado,
  `private_exclude` quita `.planner/` de `.git/info/exclude` y deja fuera solo `.planner/reportes/`
  y los `.env`. La pestaña Git revisa entonces el contenido de `.planner/` (`git::looks_like_secret`:
  llaves privadas, llaves de servicios, `password=…`) y avisa en rojo; es una sospecha por
  patrones, no una garantía. La app sigue sin confirmar ni subir nada.
- **Aviso de cambios en el remoto**: `useRemoteNews` (en `Sidebar`) llama a `git_check_remote`
  (un `git fetch` + contar) para cada proyecto visible, de uno en uno, al arrancar y cada 10
  minutos; la barra lateral muestra `↓N` junto al proyecto. No hace pull: solo avisa.
- **Limpiar un agente aislado**: "Cerrar y limpiar su copia" (menú del panel) consulta
  `agent_worktree_pending`; si hay trabajo sin traer, pregunta. Luego cierra el panel, espera a
  que muera el proceso y llama a `remove_agent_worktree` (desbloquea, borra la copia y la rama).
  Las copias huérfanas ya fusionadas se limpian desde la pestaña Git ("✓ fusionada · limpiar").
- **Tokens a la vista**: `sessions.rs` lee de cada respuesta su `usage` y su modelo (una vez por
  id de mensaje: Claude Code repite la cifra en cada trozo de la misma respuesta) y suma los
  subagentes (`<sesión>/subagents/*.jsonl`). `lib/tokens.ts` da el formato; la cifra visible es
  leído nuevo + escrito, y la caché va solo en la ayuda al pasar el ratón. Se muestra en el
  encabezado del panel (`usageBadge`, se relee con `claude-state`), en Sesiones y en Mi semana.
  No se traduce a dinero ni a "% del plan": la app no conoce el plan del usuario.
- **Pizarrones en Mermaid**: un archivo de `.planner/pizarron/*.excalidraw` puede traer Mermaid en
  vez de JSON (`lib/mermaidBoard.ts`: todo lo que no empieza con `{`). `Board.tsx` lo convierte al
  abrirlo con `@excalidraw/mermaid-to-excalidraw` (el conversor que ya trae Excalidraw, cargado
  bajo demanda) y lo guarda enseguida como pizarrón normal. Si no se puede dibujar, avisa y no
  monta el lienzo, para no pisar el archivo con un dibujo vacío. `FORMATO.md` define dos modos:
  rápido (Mermaid, por defecto; un flujo de 6 cajas son ~150 caracteres contra ~21,000) y
  detallado (JSON de Excalidraw, solo si el usuario dice "detallado", avisando antes del costo).
  En Mermaid los colores (`classDef`/`style`) sí se convierten; `subgraph` no: el conversor falla
  ("SubGraph element not found") y deja todo como imagen fija, por eso se le pide no usarlo.
  `fitDiamondLabels` ensancha los rombos para que no partan palabras.
- **Sonido de espera**: `config.waitSound` (campo extra, apagado por defecto); `App.tsx` llama a
  `playWaitSound` (tonos generados con WebAudio, sin archivo) cuando un agente pasa a esperar.
- **Terminal de la pestaña Git**: `GitTab` monta un `TerminalView` propio (id `git-xxxx`) que no
  está en la lista de paneles: vive mientras la pestaña está abierta. Los botones y los clics en
  ramas usan `typeInTerminal`, que escribe el comando sin Enter: la app nunca ejecuta git sola.
- **Pantalla de las terminales PowerShell**: `TerminalView` guarda lo que hay en pantalla
  (`@xterm/addon-serialize`, últimos 1000 renglones) en el `localStorage` (`brakt.screen.<id>`,
  ver `lib/screens.ts`) 1.5 s después de cada salida, porque no hay aviso fiable del cierre. Al
  reabrir lo escribe antes de lanzar el proceso: ConPTY arranca donde esté el cursor
  (`PSUEDOCONSOLE_INHERIT_CURSOR` en portable-pty), así PowerShell sigue debajo. No se restaura si
  la terminal tenía un Claude dentro (él repinta su conversación) ni en la terminal de la pestaña Git.
- **Agentes aislados** (⑂, Alt+A): `isolatedAgentOptions` abre `claude --worktree brakt-xxxx`.
  Claude Code crea la copia en `<proyecto>/.claude/worktrees/<nombre>` (rama `worktree-<nombre>`)
  y guarda la sesión bajo la carpeta de esa copia, no la del proyecto: por eso `TerminalView`
  busca ahí al reanudar y `detect_claude_projects` descarta esas rutas. `ignore_agent_worktrees`
  las anota en `.git/info/exclude`. "Traer sus cambios" solo le escribe al agente que fusione.
  Sus sesiones no salen en la pestaña Sesiones ni en el tiempo del proyecto.
- **Atajos con Alt** (en `Sidebar.tsx`, fase de captura para ganarle a la terminal): Alt+1…9
  panel del proyecto, Alt+N agente nuevo, Alt+A agente aislado, Alt+T terminal nueva, Alt+E siguiente agente que espera o que terminó sin que lo hayas visto, Alt+↑/↓
  cambiar de proyecto (salvo en el editor de notas, donde mueve el renglón). Con Ctrl no cuentan (sería AltGr).
- **Barra lateral**: su ancho se cambia arrastrando el borde derecho (`lib/sidebarWidth.ts`,
  `brakt.sidebarWidth` en el `localStorage`; doble clic lo restablece). Cada proyecto muestra solo
  `✳` al pasar el ratón; agente aislado, terminal y ocultar van en su menú de clic derecho. Los
  paneles de un proyecto se pliegan con `▾` (`brakt.collapsed`). No volver a llenar la fila de botones.
  Alt+B la esconde entera (`brakt.sidebarHidden`): queda una tira delgada que sigue avisando; el
  componente no se desmonta, porque ahí viven los atajos con Alt. Con `config.autoFold` (Ajustes,
  apagado por defecto) al cambiar de proyecto se pliegan los demás.
  Cada panel listado tiene `×` al pasar el ratón; una terminal o un agente que trabaja piden un
  segundo clic ("¿cerrar?"). El menú del proyecto tiene "■ Cerrar paneles": cierra todo lo abierto
  de ese proyecto, también con segundo clic.
- **Color por proyecto** (`lib/projectColor.ts`): nunca se repite. `colorAt(n)` es una lista sin
  fin: 8 colores elegidos a mano (sin naranja) y después tonos generados. `assignColors` (efecto
  en `App.tsx`) da a cada proyecto sin color, o con uno repetido, el primero libre y lo guarda
  como `color` en su entrada de `config.json` (campo extra). El clic derecho del proyecto solo
  ofrece colores libres (`colorChoices`). No volver al color por hash de la ruta: daba varios
  proyectos del mismo tono. Doble clic en un proyecto pliega o despliega sus paneles.
  Es una franja a la izquierda: en la barra lateral (proyecto y sus paneles), en el
  encabezado de cada panel (`TerminalDock` recibe `colors`) y junto al nombre en `ProjectTabs`.
- **Soltar archivos en una terminal** (`lib/fileDrop.ts`): pega la ruta, sin Enter (con
  `term.paste`, no como teclas: así Claude Code convierte una imagen en `[Image #N]`). Tauri
  intercepta el arrastre (`onDragDropEvent`; el navegador no da rutas reales) y da el punto en
  píxeles físicos; se busca debajo el recuadro `data-terminal-id` de `TerminalView`. Vale también
  para la terminal de la pestaña Git. No poner `dragDropEnabled: false`: se perderían las rutas.
- **Aviso de inactividad de Claude**: "Claude is waiting for your input" (`idle_prompt`) no es una
  pregunta; `hooks::is_idle_notice` lo descarta para que el agente no quede en "espera" ni
  parpadee la barra de tareas. Solo cuentan como espera los permisos y las preguntas.
- **Sesión de Claude dentro de `tauri dev`**: si se trabaja en este repositorio desde un panel de
  la app en modo desarrollo, cada cambio en `src-tauri/` (y varios en `src/`) reinicia la app y
  corta la sesión a media tarea. Para trabajar en Brakt, usar la versión instalada.
- **Aviso de versión nueva**: `lib/updates.ts` pregunta a la API de GitHub por la última release
  15 s tras arrancar y cada 24 h, y la barra lateral muestra `↑ x.y.z` (clic abre la página; no
  descarga ni instala). Se apaga con `config.checkUpdates: false` (Ajustes › Avisos). La versión
  propia llega por `__APP_VERSION__` (`define` en `vite.config.ts`, de `npm_package_version`).
  Al publicar: subir la versión en `package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`
  y `tauri.conf.json`, y etiquetar `vX.Y.Z`; si la etiqueta no tiene esa forma, nadie recibe aviso.
- **Instalador**: el `.msi` sale en español (`bundle.windows.wix` en `tauri.conf.json`). El `.exe`
  (NSIS) se queda en inglés a propósito: con `languages: ["Spanish"]` Windows Defender lo borraba
  al descargarlo (`Trojan:Win32/Wacatac.B!ml`, falso positivo). Antes de publicar, escanear el
  `.exe` con `MpCmdRun.exe -Scan -ScanType 3 -File <ruta> -DisableRemediation`.
- **Variables heredadas**: `pty.rs` quita `CLAUDE_CODE_*` y `NO_COLOR` del entorno. Si la app se
  lanza desde una sesión de Claude Code, sin eso las sesiones no se guardan y salen sin color.
- **Editar `terminals.tsx` con la app abierta** rompe la recarga en caliente (pantalla en
  blanco): hay que reiniciar `tauri dev`. Editar `TerminalView.tsx` reinicia las terminales.
- **Orden y pestañas a medida**: en `config.json`, `projectOrder: "manual"` (orden de proyectos
  al arrastrar) y `tabs: { order, hidden }` (barra de pestañas). Viven en los campos extra.
- **Solo notas y pizarrones**: ya no hay diagramas ni ideas como tipos aparte, ni Mermaid en la
  vista previa. Las carpetas `ideas/` y `diagramas/` de proyectos antiguos se siguen leyendo y
  se muestran mezcladas con las notas (`NOTE_FOLDERS`); nada nuevo se crea ahí. "Enviar a
  Claude" desde el pizarrón guarda una nota. Excalidraw trae su propio Mermaid: no es nuestro.
- **Sección en el CLAUDE.md de cada proyecto** (`claude_md.rs`): corta a propósito (se carga en
  todas las sesiones) y pasiva: Claude no toca `.planner/` si no se lo piden, ni genera
  pizarrones. El formato completo vive en `.planner/FORMATO.md`, que solo lee cuando hace falta.
  Con `config.claudeManagesTasks` (Ajustes › Claude y tus tareas, apagado por defecto) la sección
  le pide mantener las tareas al día. Al abrir un proyecto que ya tiene la sección,
  `refresh_claude_md` la pone al día. No volver a alargarla: gasta tokens de quien usa la app.
- **Inicializar un proyecto** (`init_planner`) también pone la sección de Planner en su
  `CLAUDE.md`. El botón está en `PlannerInit.tsx` y se usa en todas las vistas que lo necesitan.
- **Sin botones "Actualizar"**: las listas se refrescan con `planner-changed`, `claude-state` y
  al volver a la ventana.
- **Paneles**: todos son hijos directos de un contenedor y se colocan con posiciones absolutas
  calculadas del árbol (`computeLayout`). No anidar componentes por panel: reubicar un panel en
  el árbol de React reiniciaría su terminal.
- **Escritorio vs pestañas**: son vistas exclusivas. Fuera del escritorio el `TerminalDock` se
  oculta con CSS pero sigue montado para no matar las terminales.
- **Ids de paneles** aleatorios (`uniqueId`), no contadores: la recarga en caliente reiniciaba
  los contadores y producía ids repetidos.
- **`claude -p` para reportes** se llama con `--restricted --strict-mcp-config --tools ""
  --no-session-persistence --system-prompt …` para que cueste cientos de tokens y no cargue los
  plugins ni hooks del usuario.
- **Prueba de PTY real**: no funciona dentro de `cargo test` (sin consola); no reintroducirla.
- Tras cambiar código Rust, `tauri dev` reinicia la app y **las terminales abiertas se cierran**
  (las sesiones de Claude se reanudan con "Abrir").

## Comandos

```powershell
npm install
npm run tauri dev            # desarrollo
npm run build                # tipos + bundle del frontend
npm test                     # pruebas del frontend (Vitest)
cd src-tauri; cargo test     # pruebas del backend
npm run tauri build          # instaladores .msi y .exe (ver README)
```

## Estado

Hechas las etapas 0 a 7 del plan original, salvo el instalador, que el usuario pidió posponer
hasta probar bien la app. Casi todo lo visual está **sin verificar por Claude**: se validó con
pruebas de Rust, compilación de tipos y capturas del usuario.

Pendientes conocidos:

- Generar y probar el instalador (`npm run tauri build`); el primer intento se interrumpió.
- Probar a mano la Etapa 7: bandeja (opcional, en Ajustes), captura rápida (Ctrl+Alt+N o botón
  de la barra lateral), CLAUDE.md y avisos de Claude. Ctrl+K ya se vio funcionando.
- Probar que la X cierra la app y que la ventanita de captura aparece y guarda.
- Idea abierta: abrir también Tareas o Timeline como panel dentro del escritorio.
- `npm audit`: quedan 5 avisos (katex y nanoid 4, dentro de Excalidraw/Mermaid) que solo se
  arreglan bajando Excalidraw de versión. El resto se resolvió con `overrides` en `package.json`.
- Al cerrar la app se cierran los procesos; al reabrir, los paneles vuelven, Claude se reanuda y
  una terminal PowerShell muestra lo que tenía en pantalla, pero su proceso es nuevo: se pierden
  la carpeta a la que se hubiera cambiado, las variables y lo que estuviera corriendo.
- Pruebas del frontend: solo cubren funciones sin interfaz (`src/lib/*.test.ts`). Los componentes
  y `useRemoteNews` no tienen pruebas.
- Textos de la interfaz: cortos, sin aclaraciones dentro de la etiqueta (van en el `title`).

<!-- planner:start -->
## Brakt

Este proyecto usa la app Brakt: sus tareas y notas son archivos de texto en `.planner/`.

- No leas ni cambies `.planner/` por tu cuenta: solo si el usuario lo pide.
- Si te pide crear o cambiar tareas, hitos o notas, lee antes `.planner/FORMATO.md`.
- No generes pizarrones ni diagramas salvo petición expresa. Si te piden uno, lee antes
  `.planner/FORMATO.md`: va en Mermaid, y en formato largo solo si lo piden "detallado".
<!-- planner:end -->
