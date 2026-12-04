# Brakt

Planificador de proyectos de escritorio integrado con [Claude Code](https://claude.com/claude-code).
Para Windows 10/11.

Tauri 2 (Rust) + React + TypeScript + Tailwind. Sin cuentas, sin servidor, sin base de datos: todo
son archivos de texto dentro de cada proyecto. La app no envía tus datos a ningún lado.

Es un proyecto personal que comparto por si le sirve a alguien más. Gratis para usar, estudiar y
modificar; **no se puede vender** (ver [Licencia](#licencia)).

![Escritorio de Brakt: terminal y nota lado a lado](docs/capturas/01-escritorio.png)

| Tareas | Mi semana |
| --- | --- |
| ![Tablero Kanban](docs/capturas/02-tareas.png) | ![Vista semanal](docs/capturas/03-mi-semana.png) |

| Pizarrón | Notas |
| --- | --- |
| ![Diagrama en el pizarrón](docs/capturas/05-pizarron.png) | ![Nota con vista previa](docs/capturas/06-notas.png) |

![Sesiones con su modelo y tokens gastados](docs/capturas/07-sesiones.png)

## Instalar

1. Ve a [Releases](../../releases) y descarga `Brakt_<versión>_x64-setup.exe`.
2. Ábrelo. El instalador no está firmado, así que Windows SmartScreen avisa de "editor
   desconocido": **Más información → Ejecutar de todas formas**.
3. Abre Brakt y agrega la carpeta de un proyecto con el **+** de la barra lateral. Los proyectos
   que ya usas con Claude Code aparecen solos.

Necesitas:

- **Claude Code** instalado y en el PATH (`claude`). Sin él la app abre, pero no hay agentes ni
  sesiones.
- **WebView2 Runtime**: ya viene con Windows 11; en Windows 10 se instala desde Microsoft.
- **Git** en el PATH, opcional: para la pestaña Git y los commits en los reportes.

Para actualizar, descarga el instalador nuevo y ejecútalo encima. Tus datos no se tocan: viven en
tus proyectos, no en la app.

## Qué hace

- **Un escritorio por proyecto**: terminales (PowerShell), agentes de Claude Code, notas y
  pizarrones en un mosaico que se divide con clic derecho. La barra lateral lista lo abierto en
  cada proyecto y el estado de cada agente (trabajando, espera tu respuesta, terminó).
- **Tareas**: Kanban, dependencias, hitos y plan tipo Gantt.
- **Sesiones**: las de Claude Code del proyecto, con nombre propio, favoritas, notas y vínculo con
  tareas; "Trabajar con Claude" desde una tarea y "Enviar a Claude" desde el pizarrón.
- **Tiempo automático**: se calcula con las horas de los mensajes de cada sesión; cronómetro manual opcional.
- **Reportes** diarios y semanales (plantilla sin IA, o resumen opcional con `claude -p`).
- **Mi semana** (con el avance de cada proyecto), búsqueda global (**Ctrl+K**), captura rápida
  (**Ctrl+Alt+N**, configurable) e ícono en la bandeja.

## Dónde viven los datos

| Qué | Dónde |
| --- | --- |
| Datos de un proyecto | `<proyecto>\.planner\` (tareas, notas, pizarrón, tiempo, reportes) |
| Configuración global | `%APPDATA%\planner\config.json` |
| Reportes globales | `%APPDATA%\planner\reportes\` |
| Cronómetro en marcha | `%APPDATA%\planner\timer.json` |

La carpeta `.planner\` es texto plano: Claude Code puede leerla y editarla. La app la observa y se
actualiza sola cuando cambia. Las sesiones de Claude (`~\.claude`) solo se leen, nunca se modifican.

**Privacidad con Git**: al abrir un proyecto, Brakt le dice a Git (en `.git\info\exclude`, sin tocar
tu `.gitignore`) que ignore `.planner\` y los archivos `.env`, para que tus notas no se suban por
accidente. Si quieres respaldar `.planner\` en Git, se activa proyecto por proyecto en
**Ajustes → Respaldo en git**, donde se explican los riesgos. La pestaña Git avisa si algo con
pinta de credencial está por entrar al repositorio; es una ayuda por patrones, no una garantía.

## Compilar desde el código

Solo hace falta si quieres modificar la app. Requisitos:

- **Node.js** 20 o superior
- **Rust** (rustup, toolchain `stable-msvc`)
- **Visual Studio Build Tools 2022** con la carga "Desarrollo para el escritorio con C++" (incluye Windows SDK)
- **WebView2 Runtime** (ya viene con Windows 11; en Windows 10 se instala desde Microsoft)
- **Claude Code** en el PATH (`claude`), para las sesiones y el resumen con IA
- **Git** en el PATH, para los commits en los reportes

Instalación de lo que falte:

```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install --id Rustlang.Rustup
```

Después de instalar Rust hay que abrir una terminal nueva para que `cargo` esté en el PATH.

## Desarrollo

```powershell
npm install
npm run tauri dev
```

Pruebas:

```powershell
npm test          # frontend
cd src-tauri
cargo test        # backend
# Pruebas manuales contra los datos reales de la máquina:
cargo test real_daily_report -- --ignored --nocapture   # genera el reporte de hoy
cargo test real_ai_summary -- --ignored --nocapture     # llama a claude -p (gasta unos cientos de tokens)
```

## Instalador de Windows

```powershell
npm run tauri build
```

Genera los instaladores en `src-tauri\target\release\bundle\`:

- `msi\Brakt_<versión>_x64_es-ES.msi` (o `en-US`)
- `nsis\Brakt_<versión>_x64-setup.exe`

La primera vez descarga WiX y NSIS automáticamente. El instalador no está firmado, así que Windows
SmartScreen puede pedir confirmación al ejecutarlo.

## Notas de uso

- **Cerrar la ventana cierra la app.** En Ajustes se puede elegir que se esconda en la bandeja y
  siga corriendo (terminales, cronómetro, reportes); en ese modo se sale con clic derecho en el
  ícono de la bandeja → *Salir*.
- **Consumo de tokens**: la app no usa IA para funcionar. Lo único que llama a Claude por su
  cuenta es el resumen de reportes, opcional y apagado salvo que pulses "Redactar con IA". Los
  agentes que abres en un panel son tu Claude Code de siempre, con tu modelo y tu plan: gastan
  lo mismo que en cualquier terminal. Para que ese gasto no sea una sorpresa, Brakt lo muestra:
  cada panel de agente lleva su modelo y los tokens de la sesión (Opus sale en ámbar), y Mi semana
  y la pestaña Sesiones los suman por día y por sesión. Son las cifras que anota Claude Code;
  leerlas no gasta nada.
- **Diagramas baratos**: si le pides un diagrama a Claude, lo escribe en Mermaid (unas pocas
  líneas) y Brakt lo convierte en un pizarrón editable al abrirlo. Escrito directamente en el
  formato del pizarrón, el mismo dibujo ocupa más de cien veces más texto. Si quieres uno
  acomodado a mano (columnas, zonas, leyenda), pídelo **detallado**: Claude avisa que es caro y
  lento, y lo hace en el formato completo.
- **Claude y tus tareas**: por defecto Claude no toca tu tablero; las tarjetas las mueves tú o se
  lo pides. En Ajustes puedes dejar que las mueva solo mientras trabaja, a cambio de más tokens.
  Brakt deja unas líneas en el `CLAUDE.md` del proyecto para explicárselo (entre
  `<!-- planner:start -->` y `<!-- planner:end -->`); puedes borrarlas cuando quieras.
- **Estado de los agentes**: los que se abren desde la app avisan solos cuando trabajan, terminan
  o te necesitan (con notificación de Windows). No se instala nada en el proyecto.
- **Abrir un agente**: con ✳ en la barra lateral o "+ Agregar", o escribiendo `claude` en una
  terminal de la app; de las dos formas se sigue su estado y se reanuda al reabrir.
- **Al reabrir la app**: los paneles vuelven a su lugar, las sesiones de Claude se reanudan y las
  terminales PowerShell muestran lo que tenían en pantalla (el proceso es nuevo).

## Estado del proyecto

Lo hago en mi tiempo libre y lo uso a diario, pero es una versión temprana: puede tener fallos y
cambiar sin aviso. Solo está probado en Windows 11. Si encuentras un problema o tienes una idea,
abre un [issue](../../issues).

## Licencia

[Apache 2.0 con Commons Clause](LICENSE). En corto:

- **Sí** puedes usarla gratis (también en tu trabajo), leer el código, modificarla y compartir tus
  cambios, conservando el aviso de licencia y la autoría.
- **No** puedes venderla, ni vender un producto o servicio cuyo valor venga principalmente de ella.

Por esa restricción no es "open source" en el sentido estricto del término: es código disponible
(*source-available*). El texto que manda es el del archivo [LICENSE](LICENSE), no este resumen.

© 2026 Isaac Gutiérrez
