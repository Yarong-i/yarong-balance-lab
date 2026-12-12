/** Node editor: facilities as nodes, prerequisites as edges (prerequisite → dependent). */
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import type { FacilityStats } from '../../../engine/index.ts';
import { useStore, useT, useToast } from '../../context.tsx';
import { addPrerequisite, moveNode, removeFacility, removePrerequisite, wouldCreateCycle } from '../../model/edit.ts';
import type { ProjectDoc } from '../../model/project.ts';
import { num, secsValue } from '../../format.ts';
import { Icon, type IconName } from '../../ui/Icon.tsx';
import type { ModelIssues } from '../../issues.ts';

export const FACILITY_ICONS: IconName[] = ['press', 'sort', 'fire', 'box', 'bolt', 'layers', 'coin', 'network'];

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

const FacilityNode = memo(function FacilityNode({ data, selected }: NodeProps<FNode>) {
  return (
    <div className={`fnode ${selected ? 'selected' : ''} ${data.locked ? 'locked' : ''} ${data.invalid ? 'invalid' : ''}`} data-testid="fnode">
      <Handle type="target" id="t-left" position={Position.Left} className="handle" />
      {/* routing-only handles: edges attach to the side facing the other node */}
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

const nodeTypes = { facility: FacilityNode };

/** Handle ids for an edge from a to b: horizontal when the nodes are side by side, else vertical. */
function sides(a?: { x: number; y: number }, b?: { x: number; y: number }): [string, string] {
  if (!a || !b) return ['s-right', 't-left'];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy) * 1.5) return dx >= 0 ? ['s-right', 't-left'] : ['s-left', 't-right'];
  return dy >= 0 ? ['s-bottom', 't-top'] : ['s-top', 't-bottom'];
}

export function FlowEditor(props: {
  project: ProjectDoc;
  issues: ModelIssues;
  facilitySummary: Map<string, FacilityStats> | null;
  selectedEdge: string | null;
  onSelectEdge: (id: string | null) => void;
}) {
  const { project, issues, facilitySummary } = props;
  const store = useStore();
  const toast = useToast();
  const { t, lang } = useT();
  const model = project.model;
  const selectedId = project.ui.selectedFacilityId;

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
          unit: lang === 'ko' ? '원' : ' C',
        },
        selected: f.id === selectedId,
      };
    });
  }, [model.facilities, project.layout, facilitySummary, issues, selectedId, t, lang]);

  const edgeData = useMemo(() => {
    const out: Edge[] = [];
    for (const f of model.facilities)
      for (const p of f.prerequisites) {
        const id = `${p.facilityId}->${f.id}`;
        const [sourceHandle, targetHandle] = sides(project.layout[p.facilityId], project.layout[f.id]);
        out.push({
          id,
          source: p.facilityId,
          target: f.id,
          sourceHandle,
          targetHandle,
          label: `Lv ${p.level}`,
          markerEnd: { type: MarkerType.ArrowClosed, color: '#8478bf', width: 16, height: 16 },
          selected: id === props.selectedEdge,
        });
      }
    return out;
  }, [model.facilities, props.selectedEdge, project.layout]);

  const [nodes, setNodes, onNodesChange] = useNodesState<FNode>(nodeData);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(edgeData);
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
      else {
        const name = (id: string) => model.facilities.find((f) => f.id === id)?.name ?? id;
        toast(t('economy.linked', { to: name(c.target), from: name(c.source) }));
      }
    },
    [store, toast, t, model.facilities],
  );

  return (
    <div className="flow-box" data-testid="flow">
      <ReactFlow<FNode, Edge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        deleteKeyCode={['Delete', 'Backspace']}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1.1 }}
        minZoom={0.15}
        maxZoom={2}
        onNodeDragStart={() => {
          dragging.current = true;
        }}
        onNodeDragStop={(_e, _node, moved) => {
          dragging.current = false;
          store.edit((c) => moved.reduce((acc, n) => moveNode(acc, n.id, { x: Math.round(n.position.x), y: Math.round(n.position.y) }), c));
        }}
        onNodeClick={(_e, n) => {
          props.onSelectEdge(null);
          if (n.id !== selectedId) store.setUi({ selectedFacilityId: n.id });
        }}
        onEdgeClick={(_e, e) => {
          props.onSelectEdge(e.id);
        }}
        onPaneClick={() => {
          props.onSelectEdge(null);
          if (selectedId !== null) store.setUi({ selectedFacilityId: null });
        }}
        onBeforeDelete={async ({ nodes: dn, edges: de }) => {
          // Deletions go through the model (with reference clean-up and undo); React Flow re-syncs from it.
          if (dn.length === 0 && de.length === 0) return false;
          let report = { prerequisites: 0, planSteps: 0, variables: 0, targets: 0 };
          const names: string[] = [];
          store.edit((c) => {
            let cur = c;
            for (const e of de) if (!dn.some((n) => n.id === e.target || n.id === e.source)) cur = removePrerequisite(cur, e.target, e.source);
            for (const n of dn) {
              const f = cur.model.facilities.find((x) => x.id === n.id);
              if (!f) continue;
              names.push(f.name);
              const r = removeFacility(cur, n.id);
              cur = r.content;
              report = {
                prerequisites: report.prerequisites + r.report.prerequisites,
                planSteps: report.planSteps + r.report.planSteps,
                variables: report.variables + r.report.variables,
                targets: report.targets + r.report.targets,
              };
            }
            return cur;
          });
          if (names.length) {
            store.setUi({ selectedFacilityId: null });
            toast(t('economy.removed', { name: names.join(', '), pre: report.prerequisites, plan: report.planSteps, v: report.variables, t: report.targets }));
          }
          props.onSelectEdge(null);
          return false;
        }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="#3a3b4a" />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  );
}
