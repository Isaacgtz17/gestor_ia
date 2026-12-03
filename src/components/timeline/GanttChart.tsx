import Gantt, { type GanttTask } from "frappe-gantt";
import { useEffect, useRef } from "react";

export type GanttViewMode = "Day" | "Week" | "Month";

interface Props {
  items: GanttTask[];
  viewMode: GanttViewMode;
  onClick: (id: string) => void;
  /** Se llama al soltar una barra arrastrada o estirada. `end` es el último día (inclusive). */
  onDateChange: (id: string, start: Date, end: Date) => void;
}

/** Envoltura de React para frappe-gantt (que dibuja directamente sobre el DOM). */
export default function GanttChart({ items, viewMode, onClick, onDateChange }: Props) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const ganttRef = useRef<Gantt | null>(null);
  // Los manejadores se guardan en refs para que el gráfico use siempre los más recientes.
  const onClickRef = useRef(onClick);
  const onDateChangeRef = useRef(onDateChange);
  onClickRef.current = onClick;
  onDateChangeRef.current = onDateChange;

  // Al desmontar se limpia el DOM que creó la librería.
  useEffect(() => {
    const wrapper = wrapperRef.current;
    return () => {
      ganttRef.current = null;
      if (wrapper) wrapper.innerHTML = "";
    };
  }, []);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    if (items.length === 0) {
      ganttRef.current = null;
      wrapper.innerHTML = "";
      return;
    }
    // La librería modifica los objetos que recibe: se le pasan copias.
    const copies = items.map((item) => ({ ...item, dependencies: [...(item.dependencies ?? [])] }));

    if (ganttRef.current) {
      // Actualizar sin perder la posición de scroll.
      const container = ganttRef.current.$container;
      const { scrollLeft, scrollTop } = container;
      ganttRef.current.refresh(copies);
      container.scrollLeft = scrollLeft;
      container.scrollTop = scrollTop;
      return;
    }

    ganttRef.current = new Gantt(wrapper, copies, {
      view_mode: viewMode,
      language: "es",
      popup: false,
      readonly_progress: true,
      // Mover una tarea no arrastra a las que dependen de ella: cada fecha se cambia a mano.
      move_dependencies: false,
      today_button: false,
      scroll_to: "today",
      bar_height: 24,
      bar_corner_radius: 0,
      padding: 14,
      on_click: (task) => onClickRef.current(task.id),
      on_date_change: (task, start, end) => onDateChangeRef.current(task.id, start, end),
    });
    // `viewMode` solo se usa al crear; sus cambios los aplica el efecto de abajo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  useEffect(() => {
    ganttRef.current?.change_view_mode(viewMode, true);
  }, [viewMode]);

  return <div ref={wrapperRef} className="planner-gantt" />;
}
