import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Maximize2, Pin, RotateCcw, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { MemoryCategory, MemoryItem } from '../types/pi';

interface MemoryNetworkGraphProps {
  memories: MemoryItem[];
  onTogglePin: (id: string) => void;
  onDeleteMemory: (id: string) => void;
}

type GraphNodeKind = 'root' | 'category' | 'role' | 'memory';

interface GraphNode extends d3.SimulationNodeDatum {
  id: string;
  kind: GraphNodeKind;
  label: string;
  category?: MemoryCategory;
  memory?: MemoryItem;
  radius: number;
  color: string;
}

interface GraphLink extends d3.SimulationLinkDatum<GraphNode> {
  source: string | GraphNode;
  target: string | GraphNode;
  kind: 'root-cat' | 'cat-mem' | 'role-mem';
}

const CATEGORY_COLORS: Record<MemoryCategory, string> = {
  preferencias: '#2563eb',
  conocimiento: '#0891b2',
  tecnico: '#7c3aed',
  proyectos: '#059669',
  adaptacion: '#d97706',
};

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  preferencias: 'Preferencias',
  conocimiento: 'Conocimiento',
  tecnico: 'Técnico',
  proyectos: 'Proyectos',
  adaptacion: 'Adaptación',
};

export function MemoryNetworkGraph({
  memories,
  onTogglePin,
  onDeleteMemory,
}: MemoryNetworkGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [dims, setDims] = useState({ width: 760, height: 420 });
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);

  const selectedMemory = useMemo(
    () =>
      selectedNodeId?.startsWith('mem:')
        ? memories.find((m) => `mem:${m.id}` === selectedNodeId) || null
        : null,
    [memories, selectedNodeId],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120) {
        setDims({
          width: Math.max(320, Math.round(rect.width)),
          height: Math.max(360, Math.min(520, Math.round(rect.width * 0.56))),
        });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const graphData = useMemo(() => {
    const nodes: GraphNode[] = [];
    const links: GraphLink[] = [];
    const seenNodeIds = new Set<string>();

    const addNode = (node: GraphNode) => {
      if (seenNodeIds.has(node.id)) return;
      seenNodeIds.add(node.id);
      nodes.push(node);
    };

    addNode({
      id: 'root:pi',
      kind: 'root',
      label: 'Cerebro PiAgent',
      radius: 22,
      color: '#0f172a',
    });

    const presentCats = Array.from(new Set(memories.map((m) => m.category)));
    for (const cat of presentCats) {
      const catId = `cat:${cat}`;
      addNode({
        id: catId,
        kind: 'category',
        label: CATEGORY_LABELS[cat] || cat,
        category: cat,
        radius: 15,
        color: CATEGORY_COLORS[cat] || '#3b82f6',
      });
      links.push({
        source: 'root:pi',
        target: catId,
        kind: 'root-cat',
      });
    }

    const presentRoles = Array.from(
      new Set(
        memories
          .map((m) => (m.sourceRole || 'General').trim() || 'General')
          .slice(0, 24),
      ),
    );
    for (const roleName of presentRoles) {
      const roleId = `role:${roleName}`;
      addNode({
        id: roleId,
        kind: 'role',
        label: roleName,
        radius: 13,
        color: '#475569',
      });
    }

    for (const mem of memories.slice(0, 80)) {
      const memNodeId = `mem:${mem.id}`;
      const importanceBoost = Math.min(5, Math.max(1, Number(mem.importance || 3)));
      const reinfBoost = Math.min(4, Math.floor((mem.reinforcements || 1) / 2));
      addNode({
        id: memNodeId,
        kind: 'memory',
        label:
          mem.content.length > 34 ? `${mem.content.slice(0, 34)}…` : mem.content,
        category: mem.category,
        memory: mem,
        radius: 7 + importanceBoost + reinfBoost * 0.5,
        color: CATEGORY_COLORS[mem.category] || '#3b82f6',
      });

      links.push({
        source: `cat:${mem.category}`,
        target: memNodeId,
        kind: 'cat-mem',
      });

      const roleName = (mem.sourceRole || 'General').trim() || 'General';
      if (seenNodeIds.has(`role:${roleName}`)) {
        links.push({
          source: `role:${roleName}`,
          target: memNodeId,
          kind: 'role-mem',
        });
      }
    }

    return { nodes, links };
  }, [memories]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    if (memories.length === 0) return;

    const { width, height } = dims;
    const g = svg.append('g');

    const zoom = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.4, 3.2])
      .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
        g.attr('transform', event.transform.toString());
      });
    zoomBehaviorRef.current = zoom;
    svg.call(zoom);

    const nodes: GraphNode[] = graphData.nodes.map((n) => ({ ...n }));
    const links: GraphLink[] = graphData.links.map((l) => ({ ...l }));

    const simulation = d3
      .forceSimulation<GraphNode>(nodes)
      .force(
        'link',
        d3
          .forceLink<GraphNode, GraphLink>(links)
          .id((d) => d.id)
          .distance((d) =>
            d.kind === 'root-cat' ? 92 : d.kind === 'cat-mem' ? 66 : 84,
          )
          .strength((d) => (d.kind === 'role-mem' ? 0.35 : 0.75)),
      )
      .force('charge', d3.forceManyBody<GraphNode>().strength(-185))
      .force('center', d3.forceCenter<GraphNode>(width / 2, height / 2))
      .force(
        'collide',
        d3.forceCollide<GraphNode>().radius((d) => d.radius + 14),
      );

    const linkSelection = g
      .append('g')
      .attr('stroke-opacity', 0.45)
      .selectAll('line')
      .data(links)
      .join('line')
      .attr('stroke', (d) =>
        d.kind === 'role-mem' ? '#94a3b8' : '#64748b',
      )
      .attr('stroke-dasharray', (d) => (d.kind === 'role-mem' ? '3 3' : ''))
      .attr('stroke-width', (d) => (d.kind === 'root-cat' ? 2 : 1.25));

    const nodeGroup = g
      .append('g')
      .selectAll<SVGGElement, GraphNode>('g')
      .data(nodes)
      .join('g')
      .style('cursor', 'pointer')
      .on('mouseenter', (_event, d) => setHoveredNode(d))
      .on('mouseleave', () => setHoveredNode(null))
      .on('click', (_event, d) => {
        setSelectedNodeId((prev) => (prev === d.id ? null : d.id));
      });

    // Outer pinned ring for pinned memories
    nodeGroup
      .filter((d) => Boolean(d.memory?.pinned))
      .append('circle')
      .attr('r', (d) => d.radius + 4)
      .attr('fill', 'none')
      .attr('stroke', '#f59e0b')
      .attr('stroke-width', 1.75)
      .attr('stroke-dasharray', '3 2');

    nodeGroup
      .append('circle')
      .attr('r', (d) => d.radius)
      .attr('fill', (d) => d.color)
      .attr('stroke', (d) =>
        d.kind === 'root'
          ? '#38bdf8'
          : d.id === selectedNodeId
            ? '#f59e0b'
            : '#ffffff',
      )
      .attr('stroke-width', (d) => (d.kind === 'root' ? 2.5 : 1.5));

    nodeGroup
      .append('text')
      .text((d) => d.label)
      .attr('x', (d) => d.radius + 5)
      .attr('y', 3)
      .attr('font-size', (d) =>
        d.kind === 'root' ? '12px' : d.kind === 'category' || d.kind === 'role' ? '11px' : '10px',
      )
      .attr('font-weight', (d) => (d.kind === 'memory' ? '400' : '600'))
      .attr('fill', 'currentColor')
      .style('pointer-events', 'none');

    const dragBehavior = d3
      .drag<SVGGElement, GraphNode>()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x;
        d.fy = event.y;
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      });

    nodeGroup.call(dragBehavior);

    simulation.on('tick', () => {
      linkSelection
        .attr('x1', (d) => (d.source as GraphNode).x ?? 0)
        .attr('y1', (d) => (d.source as GraphNode).y ?? 0)
        .attr('x2', (d) => (d.target as GraphNode).x ?? 0)
        .attr('y2', (d) => (d.target as GraphNode).y ?? 0);

      nodeGroup.attr(
        'transform',
        (d) => `translate(${d.x ?? width / 2}, ${d.y ?? height / 2})`,
      );
    });

    return () => {
      simulation.stop();
    };
  }, [dims, graphData, memories.length, selectedNodeId]);

  const handleZoom = (factor: number) => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(200)
      .call(zoomBehaviorRef.current.scaleBy, factor);
  };

  const handleResetView = () => {
    if (!svgRef.current || !zoomBehaviorRef.current) return;
    d3.select(svgRef.current)
      .transition()
      .duration(240)
      .call(zoomBehaviorRef.current.transform, d3.zoomIdentity);
  };

  return (
    <div
      ref={containerRef}
      className="pi-neon-surface relative overflow-hidden rounded-xl"
    >
      {/* Top Graph Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 px-3.5 py-2 text-xs dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-800 dark:text-slate-100">
            Mapa Mental de Memoria (D3)
          </span>
          <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
            {(Object.keys(CATEGORY_COLORS) as MemoryCategory[]).map((cat) => (
              <span key={cat} className="inline-flex items-center gap-1">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: CATEGORY_COLORS[cat] }}
                />
                <span>{CATEGORY_LABELS[cat]}</span>
              </span>
            ))}
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-slate-600" />
              <span>Roles</span>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label="Acercar mapa"
            onClick={() => handleZoom(1.25)}
            className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Alejar mapa"
            onClick={() => handleZoom(0.8)}
            className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Restablecer vista del mapa"
            onClick={handleResetView}
            className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {memories.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          <Maximize2 className="mb-2 h-6 w-6 opacity-40" />
          <p className="font-medium text-slate-700 dark:text-slate-200">
            El grafo de memoria se dibujará aquí automáticamente
          </p>
          <p className="mt-1">
            Guarda recuerdos manuales o conversa con Pi para visualizar conexiones entre recuerdos, categorías y roles.
          </p>
        </div>
      ) : (
        <div className="relative">
          <svg
            ref={svgRef}
            width={dims.width}
            height={dims.height}
            viewBox={`0 0 ${dims.width} ${dims.height}`}
            className="block w-full text-slate-700 dark:text-slate-200 select-none"
          />

          {hoveredNode && !selectedMemory && (
            <div className="pointer-events-none absolute bottom-3 left-3 max-w-sm rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-[11px] shadow-md backdrop-blur-xs dark:border-slate-700 dark:bg-slate-900/95">
              <p className="font-semibold text-slate-900 dark:text-white">
                {hoveredNode.kind === 'role'
                  ? `Rol: ${hoveredNode.label}`
                  : hoveredNode.kind === 'category'
                    ? `Categoría: ${hoveredNode.label}`
                    : hoveredNode.kind === 'root'
                      ? 'Núcleo central de Memoria'
                      : hoveredNode.memory?.content}
              </p>
              {hoveredNode.memory && (
                <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {hoveredNode.memory.category} · Rol: {hoveredNode.memory.sourceRole} · Prioridad{' '}
                  {hoveredNode.memory.importance}/5
                </p>
              )}
            </div>
          )}

          {selectedMemory && (
            <div className="absolute bottom-3 right-3 z-10 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur-xs dark:border-slate-700 dark:bg-slate-900/95">
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-wide text-blue-600 dark:text-cyan-400">
                  {selectedMemory.category} · Rol: {selectedMemory.sourceRole}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  className="text-[10px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  Cerrar
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-900 dark:text-slate-100">
                {selectedMemory.content}
              </p>
              <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400 tabular-nums">
                <span>
                  Prioridad {selectedMemory.importance}/5 · {selectedMemory.reinforcements || 1}x
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onTogglePin(selectedMemory.id)}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                      selectedMemory.pinned
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <Pin className="h-3 w-3" />
                    <span>{selectedMemory.pinned ? 'Fijado' : 'Fijar'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteMemory(selectedMemory.id);
                      setSelectedNodeId(null);
                    }}
                    className="inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 font-medium text-red-600 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Eliminar</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
