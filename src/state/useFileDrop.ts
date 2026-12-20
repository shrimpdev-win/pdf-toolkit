import { useEffect, useRef, useState, type DragEvent } from 'react';
import { onFileDrag } from '../lib/backend';
import type { ToolMode } from '../types/pdf';
import type { PdfToolkitController } from './controller';

const toolFrom = (node: Element | null) => (node?.closest<HTMLElement>('[data-open-tool]')?.dataset.openTool ?? null) as ToolMode | null;
const none = { active: false, tool: null as ToolMode | null };

/**
 * One place for files dropped on the window. A home tile under the pointer starts that tool right away; anywhere
 * else the files are simply added. Native drags arrive as coordinates, browser drags as DOM events.
 */
export function useFileDrop({ state: { isTauriRuntime }, actions }: PdfToolkitController) {
  const [hover, setHover] = useState(none);
  const depth = useRef(0);
  const show = (tool: ToolMode | null) => setHover(h => h.active && h.tool === tool ? h : { active: true, tool });
  const importFiles = (paths: string[], tool: ToolMode | null) => void actions.addFiles(paths, { tool: tool ?? undefined });
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    onFileDrag(({ type, paths, x, y }) => {
      if (disposed) return;
      if (type === 'leave') { setHover(none); return; }
      const tool = toolFrom(document.elementFromPoint(x, y));
      if (type === 'over') { show(tool); return; }
      setHover(none);
      importFiles(paths, tool);
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten; }, e => { if (!disposed) actions.showToast(String(e)); });
    return () => { disposed = true; stop?.(); };
  }, [actions]);

  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');
  const handlers = isTauriRuntime ? { onDragOver: (e: DragEvent) => e.preventDefault(), onDrop: (e: DragEvent) => e.preventDefault() } : {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      show(toolFrom(e.target as Element));
    },
    onDragOver: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      show(toolFrom(e.target as Element));
    },
    onDragLeave: () => {
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setHover(none);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      depth.current = 0;
      setHover(none);
      importFiles(Array.from(e.dataTransfer.files, f => f.name), toolFrom(e.target as Element));
    },
  };
  return { hover, handlers };
}
