/**
 * Node editor: facilities as nodes, prerequisites as links (prerequisite → dependent).
 *
 * Selection is controlled by the page (not by React Flow) so that Shift+click multi-selection, the detail
 * panel, the context menu and the keyboard all act on one set. Every deletion goes through the model
 * (`onDelete`), which cleans up references and records one undo step.
 */
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  getBezierPath,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useViewport,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type OnEdgesChange,
  type OnNodesChange,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { FacilityStats } from '../../../engine/index.ts';
import { useStore, useT, useToast } from '../../context.tsx';
import { addPrerequisite, linkId, moveNode, parseLinkId, wouldCreateCycle, type Link } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { num, secsValue, unitSuffix } from '../../format.ts';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import type { ModelIssues } from '../../issues.ts';

export const FACILITY_ICONS: IconName[] = ['press', 'sort', 'fire', 'box', 'bolt', 'layers', 'coin', 'network'];

export interface Selection {
  nodes: string[];
  edges: string[];
}
export const EMPTY_SELECTION: Selection = { nodes: [], edges: [] };

/** Minimum on-screen width (px) of a link's click area, at every zoom level. */
export const LINK_HIT_PX = 24;
/** How long a link stays "hovered" after the pointer leaves it, so the × can be reached. */
const HOVER_GRACE_MS = 350;

type FacilityData = {
  name: string;
  cost: string;
  mult: string;
  first: string | null;
  firstLabel: string;
  icon: IconName;
  locked: boolean;
  invalid: boolean;
  unit: string;
};
type FNode = Node<FacilityData, 'facility'>;

type LinkData = {
  level: number;
  hovered: boolean;
  removeLabel: string;
  onHover: (id: string, on: boolean) => void;
  onRemove: (id: string) => void;
  onPick: (id: string, additive: boolean) => void;
  onMenu: (e: ReactMouseEvent, id: string) => void;
};
type LEdge = Edge<LinkData, 'link'>;

const FacilityNode = memo(function FacilityNode({ data, selected }: NodeProps<FNode>) {
  return (
    <div className={`fnode ${selected ? 'selected' : ''} ${data.locked ? 'locked' : ''} ${data.invalid ? 'invalid' : ''}`} data-testid="fnode" aria-selected={selected}>
      <Handle type="target" id="t-left" position={Position.Left} className="handle" />
      {/* routing-only handles: links attach to the side facing the other node */}
      <Handle type="target" id="t-top" position={Position.Top} className="handle ghost" isConnectable={false} />
      <Handle type="target" id="t-right" position={Position.Right} className="handle ghost" isConnectable={false} />
      <Handle type="target" id="t-bottom" position={Position.Bottom} className="handle ghost" isConnectable={false} />
      <Handle type="source" id="s-top" position={Position.Top} className="handle ghost" isConnectable={false} />
      <Handle type="source" id="s-left" position={Position.Left} className="handle ghost" isConnectable={false} />
      <Handle type="source" id="s-bottom" position={Position.Bottom} className="handle ghost" isConnectable={false} />
      <div className="row">
        <span className="ic sm">
          <Icon name={data.icon} size={15} />
        </span>
        <strong className="clip">{data.name}</strong>
        {data.invalid && (
          <span className="tag err" title="!">
            !
          </span>
        )}
      </div>
      <small>
        {data.cost}
        {data.unit} · {data.mult}
      </small>
      <span className={`fnode-time ${data.first ? '' : 'na'}`} title={data.firstLabel}>
        {data.first ?? '—'}
      </span>
      <Handle type="source" id="s-right" position={Position.Right} className="handle" />
    </div>
  );
});

/**
 * A prerequisite link: wide invisible hit path (constant on-screen width), a level chip at the midpoint and,
 * while hovered or selected, a × button inside that chip. The chip itself counts as hover, so moving the
 * pointer from the line onto the × never hides it.
 */
const LinkEdge = memo(function LinkEdge(props: EdgeProps<LEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, selected, data } = props;
  const { zoom } = useViewport();
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const active = !!selected || !!data?.hovered;
  if (!data) return null;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={LINK_HIT_PX / zoom} className={active ? 'link-active' : ''} />
      <EdgeLabelRenderer>
        <div
          className={`edge-chip nodrag nopan ${active ? 'active' : ''} ${selected ? 'selected' : ''}`}
          style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px) scale(${1 / zoom})` }}
          data-testid="edge-chip"
          data-edge={id}
          onMouseEnter={() => data.onHover(id, true)}
          onMouseLeave={() => data.onHover(id, false)}
          onClick={(e) => {
            e.stopPropagation();
            data.onPick(id, e.shiftKey);
          }}
          onContextMenu={(e) => data.onMenu(e, id)}
        >
          <span>Lv {data.level}</span>
          {active && (
            <button
              type="button"
              className="edge-x"
              aria-label={data.removeLabel}
              title={data.removeLabel}
              data-testid="edge-x"
              onClick={(e) => {
                e.stopPropagation();
                data.onRemove(id);
              }}
            >
              <Icon name="close" size={12} />
            </button>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
});

const nodeTypes = { facility: FacilityNode };
const edgeTypes = { link: LinkEdge };

/** Handle ids for a link from a to b: horizontal when the nodes are side by side, else vertical. */
function sides(a?: { x: number; y: number }, b?: { x: number; y: number }): [string, string] {
  if (!a || !b) return ['s-right', 't-left'];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy) * 1.5) return dx >= 0 ? ['s-right', 't-left'] : ['s-left', 't-right'];
  return dy >= 0 ? ['s-bottom', 't-top'] : ['s-top', 't-bottom'];
}

/** True when keyboard input belongs to a text field (Delete / Backspace / Esc must then only edit text). */
export function isTextInput(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

type Menu = { x: number; y: number; kind: 'node' | 'edge'; id: string };

export function FlowEditor(props: {
  project: ProjectDoc;
  issues: ModelIssues;
  facilitySummary: Map<string, FacilityStats> | null;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onDelete: (facilityIds: string[], links: Link[]) => void;
  onDuplicate: (id: string) => void;
}) {
  const { project, issues, facilitySummary, selection, onSelect, onDelete } = props;
  const store = useStore();
  const toast = useToast();
  const { t, lang } = useT();
  const model = project.model;
  const box = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);

  // hover with a grace period (see LinkEdge)
  const [hovered, setHovered] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onHover = useCallback((id: string, on: boolean) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
    if (on) setHovered(id);
    else hoverTimer.current = setTimeout(() => setHovered((h) => (h === id ? null : h)), HOVER_GRACE_MS);
  }, []);
  useEffect(() => () => void (hoverTimer.current && clearTimeout(hoverTimer.current)), []);

  const names = useMemo(() => new Map(model.facilities.map((f) => [f.id, f.name || f.id])), [model.facilities]);
  const selRef = useRef(selection);
  selRef.current = selection;

  const pick = useCallback(
    (kind: 'nodes' | 'edges', id: string, additive: boolean) => {
      const cur = selRef.current;
      setMenu(null);
      if (additive) onSelect({ ...cur, [kind]: toggle(cur[kind], id) });
      else onSelect(kind === 'nodes' ? { nodes: [id], edges: [] } : { nodes: [], edges: [id] });
    },
    [onSelect],
  );
  const removeLink = useCallback(
    (id: string) => {
      const l = parseLinkId(id);
      setMenu(null);
      if (l) onDelete([], [l]);
    },
    [onDelete],
  );
  const openMenu = useCallback(
    (e: ReactMouseEvent | MouseEvent, kind: 'node' | 'edge', id: string) => {
      e.preventDefault();
      e.stopPropagation();
      const cur = selRef.current;
      const list = kind === 'node' ? cur.nodes : cur.edges;
      if (!list.includes(id)) onSelect(kind === 'node' ? { nodes: [id], edges: [] } : { nodes: [], edges: [id] });
      const r = box.current!.getBoundingClientRect();
      setMenu({ x: Math.min(e.clientX - r.left, r.width - 210), y: Math.min(e.clientY - r.top, r.height - 120), kind, id });
    },
    [onSelect],
  );

  const nodeData = useMemo(() => {
    return model.facilities.map((f, i): FNode => {
      const s = facilitySummary?.get(f.id);
      const first = s && s.firstPurchaseTime !== null ? `${secsValue(s.firstPurchaseTime)}${t('sec')}` : null;
      return {
        id: f.id,
        type: 'facility',
        position: project.layout[f.id] ?? { x: i * 280, y: 0 },
        data: {
          name: f.name || f.id,
          cost: num(f.baseCost),
          mult: t('economy.nodeMult', { x: num(f.multiplierPerLevel, 4) }),
          first,
          firstLabel: t('economy.firstPurchase'),
          icon: FACILITY_ICONS[i % FACILITY_ICONS.length]!,
          locked: !f.purchasable,
          invalid: issues.byFacility.has(f.id),
          unit: unitSuffix(t('unitC')),
        },
        selected: selection.nodes.includes(f.id),
      };
    });
  }, [model.facilities, project.layout, facilitySummary, issues, selection.nodes, t, lang]);

  const edgeData = useMemo(() => {
    const out: LEdge[] = [];
    for (const f of model.facilities)
      for (const p of f.prerequisites) {
        const id = linkId({ source: p.facilityId, target: f.id });
        const [sourceHandle, targetHandle] = sides(project.layout[p.facilityId], project.layout[f.id]);
        const selected = selection.edges.includes(id);
        const active = selected || hovered === id;
        out.push({
          id,
          type: 'link',
          source: p.facilityId,
          target: f.id,
          sourceHandle,
          targetHandle,
          selected,
          markerEnd: { type: MarkerType.ArrowClosed, color: active ? '#b4a4ff' : '#8478bf', width: 16, height: 16 },
          data: {
            level: p.level,
            hovered: hovered === id,
            removeLabel: t('economy.unlinkOf', { from: names.get(p.facilityId) ?? p.facilityId, to: names.get(f.id) ?? f.id }),
            onHover,
            onRemove: removeLink,
            onPick: (eid, add) => pick('edges', eid, add),
            onMenu: (e, eid) => openMenu(e, 'edge', eid),
          },
        });
      }
    return out;
  }, [model.facilities, selection.edges, hovered, project.layout, names, t, onHover, removeLink, pick, openMenu]);

  const [nodes, setNodes, onNodesChange] = useNodesState<FNode>(nodeData);
  const [edges, setEdges, onEdgesChange] = useEdgesState<LEdge>(edgeData);
  const dragging = useRef(false);

  // Model → view. Keeps React Flow's measured sizes; never moves a node that is being dragged.
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return nodeData.map((n) => {
        const o = old.get(n.id);
        if (!o) return n;
        return { ...o, data: n.data, selected: n.selected, position: dragging.current && o.dragging ? o.position : n.position };
      });
    });
  }, [nodeData, setNodes]);
  useEffect(() => setEdges(edgeData), [edgeData, setEdges]);

  // React Flow may only move and measure; selection and removal are owned by the page and the model.
  const nodeChanges = useCallback<OnNodesChange<FNode>>(
    (ch) => {
      for (const c of ch.toArray()) if (c.type === 'select' || c.type === 'remove') ch.remove(c);
      onNodesChange(ch);
    },
    [onNodesChange],
  );
  const edgeChanges = useCallback<OnEdgesChange<LEdge>>(
    (ch) => {
      for (const c of ch.toArray()) if (c.type === 'select' || c.type === 'remove') ch.remove(c);
      onEdgesChange(ch);
    },
    [onEdgesChange],
  );

  // Keyboard: Delete / Backspace remove the selection, Esc clears it and closes the menu.
  // Text fields keep these keys for text editing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextInput(e.target) || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') {
        if (menu || selRef.current.nodes.length || selRef.current.edges.length) {
          setMenu(null);
          onSelect(EMPTY_SELECTION);
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const cur = selRef.current;
        if (cur.nodes.length === 0 && cur.edges.length === 0) return;
        e.preventDefault();
        setMenu(null);
        onDelete(cur.nodes, cur.edges.map(parseLinkId).filter((l): l is Link => l !== null));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menu, onSelect, onDelete]);

  // Close the menu on any press outside it.
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.('.ctx-menu')) setMenu(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      if (!c.source || !c.target || c.source === c.target) return false;
      const target = model.facilities.find((f) => f.id === c.target);
      if (!target || target.prerequisites.some((p) => p.facilityId === c.source)) return false;
      return !wouldCreateCycle(model, c.target, c.source);
    },
    [model],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      let refused: string | null = null;
      store.edit((content) => {
        const r = addPrerequisite(content, c.target, c.source, 1);
        if (!r.ok) {
          refused = r.reason;
          return content;
        }
        return r.content;
      });
      if (refused) toast(t(`economy.linkRefused.${refused}` as 'economy.linkRefused.cycle'), 'err');
      else toast(t('economy.linked', { to: names.get(c.target) ?? c.target, from: names.get(c.source) ?? c.source }));
    },
    [store, toast, t, names],
  );

  const total = selection.nodes.length + selection.edges.length;
  const menuInSelection = menu && total > 1 && (menu.kind === 'node' ? selection.nodes : selection.edges).includes(menu.id);
  const deleteSelection = () => {
    setMenu(null);
    onDelete(selection.nodes, selection.edges.map(parseLinkId).filter((l): l is Link => l !== null));
  };

  return (
    <div className="flow-box" data-testid="flow" ref={box}>
      <ReactFlow<FNode, LEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={nodeChanges}
        onEdgesChange={edgeChanges}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
        minZoom={0.15}
        maxZoom={2}
        onMoveStart={() => setMenu(null)}
        onNodeDragStart={() => {
          dragging.current = true;
          setMenu(null);
        }}
        onNodeDragStop={(_e, _node, moved) => {
          dragging.current = false;
          store.edit((c) => moved.reduce((acc, n) => moveNode(acc, n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }), c));
        }}
        onNodeClick={(e, n) => pick('nodes', n.id, e.shiftKey)}
        onEdgeClick={(e, ed) => pick('edges', ed.id, e.shiftKey)}
        onEdgeMouseEnter={(_e, ed) => onHover(ed.id, true)}
        onEdgeMouseLeave={(_e, ed) => onHover(ed.id, false)}
        onNodeContextMenu={(e, n) => openMenu(e, 'node', n.id)}
        onEdgeContextMenu={(e, ed) => openMenu(e, 'edge', ed.id)}
        onPaneContextMenu={(e) => {
          e.preventDefault();
          setMenu(null);
        }}
        onPaneClick={() => {
          setMenu(null);
          if (total > 0) onSelect(EMPTY_SELECTION);
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#3a3b4a" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>

      {total > 1 && (
        <div className="flow-selection" data-testid="flow-selection">
          {t('economy.selectedN', { f: selection.nodes.length, l: selection.edges.length })}
        </div>
      )}

      {menu && (
        <div className="ctx-menu" role="menu" aria-label={t('economy.ctxMenu')} style={{ left: menu.x, top: menu.y }} data-testid="ctx-menu" onContextMenu={(e) => e.preventDefault()}>
          {menu.kind === 'node' ? (
            <>
              <div className="ctx-title">{names.get(menu.id)}</div>
              <button
                type="button"
                role="menuitem"
                data-testid="ctx-duplicate"
                onClick={() => {
                  setMenu(null);
                  props.onDuplicate(menu.id);
                }}
              >
                <Icon name="copy" size={15} />
                {t('duplicate')}
              </button>
              <button
                type="button"
                role="menuitem"
                className="danger"
                data-testid="ctx-delete"
                onClick={() => {
                  setMenu(null);
                  onDelete([menu.id], []);
                }}
              >
                <Icon name="trash" size={15} />
                {t('economy.deleteFacility')}
              </button>
            </>
          ) : (
            <>
              <div className="ctx-title">{(() => {
                const l = parseLinkId(menu.id);
                return l ? `${names.get(l.source)} → ${names.get(l.target)}` : '';
              })()}</div>
              <button type="button" role="menuitem" className="danger" data-testid="ctx-unlink" onClick={() => removeLink(menu.id)}>
                <Icon name="close" size={15} />
                {t('economy.removeEdge')}
              </button>
            </>
          )}
          {menuInSelection && (
            <button type="button" role="menuitem" className="danger" data-testid="ctx-delete-selected" onClick={deleteSelection}>
              <Icon name="trash" size={15} />
              {t('economy.ctxDeleteSelected', { n: total })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
