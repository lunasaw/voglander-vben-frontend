import type { Draft } from './pipeline';

import { requestWithErrorMeta } from '#/api/request';

export type NodeId =
  | 'asset'
  | 'confidence'
  | 'person'
  | 'publishEvent'
  | 'snap';
export type Port = 'frame' | 'image' | 'result';

export interface FlowNode {
  config: { confidenceMin?: number };
  id: NodeId;
  kind: string;
  x: number;
  y: number;
}
export interface FlowEdge {
  from: NodeId;
  fromPort: Port;
  to: NodeId;
  toPort: Port;
}
export interface FlowDocument {
  edges: FlowEdge[];
  nodes: FlowNode[];
  templateName: string;
}
export interface DraftCanvas extends FlowDocument {
  complete: boolean;
  draftId: string;
  state: Draft['state'];
  version: number;
}
export interface ReleaseCanvas extends FlowDocument {
  complete: true;
  releaseId: string;
  revision: number;
}

function path(id: string, draft: boolean) {
  if (!/^[\w-]{1,128}$/.test(id) || id.startsWith('vplan_'))
    throw new Error('Invalid pipeline resource');
  return `/api/v1/vision/pipeline-templates/${draft ? 'drafts/' : ''}${id}/canvas`;
}

export function getDraftCanvas(id: string, signal: AbortSignal) {
  return requestWithErrorMeta<DraftCanvas>(path(id, true), {
    method: 'GET',
    signal,
  });
}

export function getReleaseCanvas(id: string, signal: AbortSignal) {
  return requestWithErrorMeta<ReleaseCanvas>(path(id, false), {
    method: 'GET',
    signal,
  });
}

export function saveCanvas(
  draft: Draft,
  document: FlowDocument,
  signal: AbortSignal,
) {
  const data = {
    expectedVersion: draft.version,
    templateName: document.templateName,
    nodes: document.nodes.map(({ id, kind, x, y, config }) => ({
      id,
      kind,
      x,
      y,
      config:
        id === 'person' || id === 'confidence'
          ? { confidenceMin: config.confidenceMin }
          : {},
    })),
    edges: document.edges.map(({ from, fromPort, to, toPort }) => ({
      from,
      fromPort,
      to,
      toPort,
    })),
  };
  return requestWithErrorMeta<DraftCanvas>(path(draft.draftId, true), {
    method: 'POST',
    signal,
    data,
    replayAfterRefresh: false,
  });
}
