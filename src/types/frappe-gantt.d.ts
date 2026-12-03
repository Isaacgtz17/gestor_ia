// Tipos mínimos de frappe-gantt (el paquete no trae los suyos). Solo lo que usa la app.
declare module "frappe-gantt" {
  export interface GanttTask {
    id: string;
    name: string;
    start: string;
    end: string;
    progress?: number;
    dependencies?: string[];
    custom_class?: string;
  }

  export interface GanttOptions {
    view_mode?: string;
    language?: string;
    popup?: false;
    readonly_progress?: boolean;
    move_dependencies?: boolean;
    today_button?: boolean;
    scroll_to?: string | null;
    bar_height?: number;
    bar_corner_radius?: number;
    padding?: number;
    on_click?: (task: GanttTask) => void;
    on_date_change?: (task: GanttTask, start: Date, end: Date) => void;
  }

  export default class Gantt {
    constructor(wrapper: HTMLElement, tasks: GanttTask[], options?: GanttOptions);
    $container: HTMLElement;
    refresh(tasks: GanttTask[]): void;
    change_view_mode(mode?: string, maintainPosition?: boolean): void;
  }
}
