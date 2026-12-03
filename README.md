# Planner

Planificador de proyectos de escritorio integrado con Claude Code. Uso personal, Windows 10/11.

Tauri 2 (Rust) + React + TypeScript + Tailwind. Sin cuentas, sin servidor, sin base de datos: todo
son archivos de texto dentro de cada proyecto.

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

La carpeta `.planner\` es texto plano: Claude Code puede leerla y editarla, y se puede versionar con Git.
La app la observa y se actualiza sola cuando cambia. Las sesiones de Claude (`~\.claude`) solo se leen,
nunca se modifican.

## Requisitos para compilar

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

Pruebas del backend (dentro de `src-tauri\`):

```powershell
cargo test
# Pruebas manuales contra los datos reales de la máquina:
cargo test real_daily_report -- --ignored --nocapture   # genera el reporte de hoy
cargo test real_ai_summary -- --ignored --nocapture     # llama a claude -p (gasta unos cientos de tokens)
```

## Instalador de Windows

```powershell
npm run tauri build
```

Genera los instaladores en `src-tauri\target\release\bundle\`:

- `msi\Planner_<versión>_x64_es-ES.msi` (o `en-US`)
- `nsis\Planner_<versión>_x64-setup.exe`

La primera vez descarga WiX y NSIS automáticamente. El instalador no está firmado, así que Windows
SmartScreen puede pedir confirmación al ejecutarlo.

## Notas de uso

- **Cerrar la ventana cierra la app.** En Ajustes se puede elegir que se esconda en la bandeja y
  siga corriendo (terminales, cronómetro, reportes); en ese modo se sale con clic derecho en el
  ícono de la bandeja → *Salir*.
- **Consumo de tokens**: lo único que usa IA es el resumen de reportes, y es opcional (Ajustes).
  Por defecto solo se usa al pulsar "Redactar con IA".
- **Estado de los agentes**: los que se abren desde la app avisan solos cuando trabajan, terminan
  o te necesitan (con notificación de Windows). No se instala nada en el proyecto.
- **Abrir un agente**: desde la app (✳ en la barra lateral o "+ Agregar"). Un `claude` escrito a
  mano dentro de una terminal funciona, pero la app no lo sigue como agente.
