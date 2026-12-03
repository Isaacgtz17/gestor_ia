/** Contenido provisional para vistas que se construyen en etapas posteriores. */
export default function Placeholder({ title, stage }: { title: string; stage: number }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-stone-500">
      <p className="text-sm uppercase tracking-widest text-stone-700 dark:text-stone-300">{title}</p>
      <p className="text-xs">// próximamente — etapa {stage}</p>
    </div>
  );
}
