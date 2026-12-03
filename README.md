# Planner

Planificador de proyectos de escritorio integrado con Claude Code. Tauri 2 (Rust) + React + TypeScript + Tailwind. Uso personal, Windows 10/11.

## Requisitos

- **Node.js** 20 o superior
- **Rust** (rustup, toolchain `stable-msvc`)
- **Visual Studio Build Tools 2022** con la carga "Desarrollo para el escritorio con C++" (incluye Windows SDK)
- **WebView2 Runtime** (ya viene con Windows 11)

Instalación de lo que falte:

```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install --id Rustlang.Rustup
```

## Desarrollo

```powershell
npm install
npm run tauri dev
```

Pruebas del backend: `cargo test` dentro de `src-tauri/`.

## Datos

- Configuración global: `%APPDATA%\planner\config.json`
- Datos de cada proyecto: `<proyecto>\.planner\` (a partir de la Etapa 1)
