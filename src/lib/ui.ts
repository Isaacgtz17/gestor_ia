// Clases de Tailwind compartidas, para mantener la misma estética en toda la app:
// bordes rectos, líneas marcadas y acento color óxido.

export const border = "border-stone-300 dark:border-stone-700";

export const button =
  "border border-stone-400 px-2.5 py-1 text-xs uppercase tracking-wide text-stone-700 " +
  "hover:bg-stone-200 disabled:opacity-40 dark:border-stone-600 dark:text-stone-300 dark:hover:bg-stone-800";

export const buttonPrimary =
  "border border-orange-800 bg-orange-700 px-2.5 py-1 text-xs uppercase tracking-wide text-white " +
  "hover:bg-orange-600 disabled:opacity-40";

export const buttonDanger =
  "border border-red-700 px-2.5 py-1 text-xs uppercase tracking-wide text-red-700 " +
  "hover:bg-red-700 hover:text-white dark:text-red-400 dark:hover:text-white";

export const input =
  "w-full border border-stone-400 bg-white px-2 py-1 text-sm text-stone-900 outline-none " +
  "focus:border-orange-600 dark:border-stone-600 dark:bg-stone-950 dark:text-stone-100";

export const label = "mb-1 block text-[11px] uppercase tracking-wider text-stone-500";
