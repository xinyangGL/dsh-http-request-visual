// Business-graph metadata for a space. The graph is a view over requests and
// flow steps; only layout, annotations and mutes are persisted here. Execution
// order always comes from flow.steps, never from this file.

import {
  StoreError,
  emptyGraph,
  loadStore,
  mutate,
  normalizeGraph,
} from './store.js'
import { findProject } from './projects.js'
import { clone, isObject, nowIso, str } from './util.js'

function projectOrThrow(store, ref) {
  const project = findProject(store, ref)
  if (project === null) throw new StoreError('project_not_found', '空间不存在: ' + ref, 404)
  return project
}

function graphOf(store, projectId) {
  return normalizeGraph(store.graphs[projectId] || emptyGraph())
}

function ensureGraph(store, projectId) {
  if (!isObject(store.graphs[projectId])) store.graphs[projectId] = emptyGraph()
  return store.graphs[projectId]
}

function graphNodeIds(store, projectId) {
  const ids = new Set()
  for (const request of store.requests) {
    if (request.projectId === projectId) ids.add(request.id)
  }
  for (const flow of store.flows || []) {
    if (flow.projectId !== projectId) continue
    for (const step of flow.steps || []) {
      if (typeof step.id === 'string' && step.id !== '') ids.add(step.id)
    }
  }
  return ids
}

function assertGraphNode(store, projectId, nodeId) {
  const id = str(nodeId, '')
  if (graphNodeIds(store, projectId).has(id)) return id
  throw new StoreError('request_not_found', '图节点不存在: ' + id, 404)
}

export function getGraph(projectId) {
  const store = loadStore()
  const project = projectOrThrow(store, projectId)
  return {
    project: clone(project),
    graph: graphOf(store, project.id),
    revision: store.revision,
  }
}

export async function updateLayout(input = {}) {
  const projectRef = input.projectId || input.project
  return mutate((draft) => {
    const project = projectOrThrow(draft, projectRef)
    const graph = ensureGraph(draft, project.id)
    const base = input.baseLayoutRev
    if (base !== undefined && base !== null && base !== '') {
      const expected = Number(base)
      if (!Number.isInteger(expected) || expected !== graph.layoutRev) {
        throw new StoreError('layout_conflict', '布局已被其他窗口更新', 409, {
          layoutRev: graph.layoutRev,
        })
      }
    }
    const moves = input.moves
    const allowed = graphNodeIds(draft, project.id)
    const entries = Array.isArray(moves)
      ? moves.map((item) => [item?.requestId || item?.id, item])
      : Object.entries(isObject(moves) ? moves : {})
    let updated = 0
    for (const [requestId, position] of entries) {
      if (typeof requestId !== 'string' || requestId === '' || !isObject(position)) continue
      const x = Number(position.x)
      const y = Number(position.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      if (!allowed.has(requestId)) continue
      graph.layout[requestId] = { x: Math.round(x), y: Math.round(y) }
      updated += 1
    }
    graph.layoutRev = (Number.isInteger(graph.layoutRev) ? graph.layoutRev : 0) + 1
    graph.updatedAt = nowIso()
    return {
      project: clone(project),
      graph: normalizeGraph(graph),
      revision: draft.revision,
      updated,
    }
  }, { domains: ['graph'], projectId: projectRef })
}

export async function addAnnotation(input = {}) {
  const projectRef = input.projectId || input.project
  const source = isObject(input.annotation) ? input.annotation : input
  return mutate((draft) => {
    const project = projectOrThrow(draft, projectRef)
    const graph = ensureGraph(draft, project.id)
    if (source.type === 'note' || typeof source.text === 'string') {
      const normalized = normalizeGraph({
        annotations: { notes: [{ id: source.id, x: source.x, y: source.y, text: source.text }] },
      }).annotations.notes[0]
      graph.annotations.notes.push(normalized)
      graph.updatedAt = nowIso()
      return {
        project: clone(project),
        annotation: normalized,
        graph: normalizeGraph(graph),
        revision: draft.revision,
      }
    }
    assertGraphNode(draft, project.id, str(source.from, ''))
    assertGraphNode(draft, project.id, str(source.to, ''))
    const normalized = normalizeGraph({
      annotations: {
        edges: [{
          id: source.id,
          from: source.from,
          to: source.to,
          label: source.label,
          note: source.note,
        }],
      },
    }).annotations.edges[0]
    graph.annotations.edges.push(normalized)
    graph.updatedAt = nowIso()
    return {
      project: clone(project),
      annotation: normalized,
      graph: normalizeGraph(graph),
      revision: draft.revision,
    }
  }, { domains: ['graph'], projectId: projectRef })
}

export async function updateAnnotation(id, input = {}) {
  const projectRef = input.projectId || input.project
  const patch = isObject(input.patch) ? input.patch : input
  return mutate((draft) => {
    const project = projectOrThrow(draft, projectRef)
    const graph = ensureGraph(draft, project.id)
    const edge = graph.annotations.edges.find((item) => item.id === id)
    if (edge !== undefined) {
      if (typeof patch.label === 'string') edge.label = patch.label.slice(0, 120)
      if (typeof patch.note === 'string') edge.note = patch.note.slice(0, 500)
      if (typeof patch.from === 'string' && patch.from !== '') {
        edge.from = assertGraphNode(draft, project.id, patch.from)
      }
      if (typeof patch.to === 'string' && patch.to !== '') {
        edge.to = assertGraphNode(draft, project.id, patch.to)
      }
      graph.updatedAt = nowIso()
      return {
        project: clone(project),
        annotation: clone(edge),
        graph: normalizeGraph(graph),
        revision: draft.revision,
      }
    }
    const note = graph.annotations.notes.find((item) => item.id === id)
    if (note !== undefined) {
      if (typeof patch.text === 'string') note.text = patch.text.slice(0, 1000)
      if (Number.isFinite(Number(patch.x))) note.x = Math.round(Number(patch.x))
      if (Number.isFinite(Number(patch.y))) note.y = Math.round(Number(patch.y))
      graph.updatedAt = nowIso()
      return {
        project: clone(project),
        annotation: clone(note),
        graph: normalizeGraph(graph),
        revision: draft.revision,
      }
    }
    throw new StoreError('annotation_not_found', '标注不存在: ' + id, 404)
  }, { domains: ['graph'], projectId: projectRef })
}

export async function deleteAnnotation(id, input = {}) {
  const projectRef = input.projectId || input.project
  return mutate((draft) => {
    const project = projectOrThrow(draft, projectRef)
    const graph = ensureGraph(draft, project.id)
    const before = graph.annotations.edges.length + graph.annotations.notes.length
    graph.annotations.edges = graph.annotations.edges.filter((item) => item.id !== id)
    graph.annotations.notes = graph.annotations.notes.filter((item) => item.id !== id)
    if (graph.annotations.edges.length + graph.annotations.notes.length === before) {
      throw new StoreError('annotation_not_found', '标注不存在: ' + id, 404)
    }
    graph.updatedAt = nowIso()
    return {
      project: clone(project),
      deleted: id,
      graph: normalizeGraph(graph),
      revision: draft.revision,
    }
  }, { domains: ['graph'], projectId: projectRef })
}

export async function addMute(input = {}) {
  const projectRef = input.projectId || input.project
  const key = str(input.key, '').trim()
  if (key === '') throw new StoreError('key_required', '需要边 key', 400)
  return mutate((draft) => {
    const project = projectOrThrow(draft, projectRef)
    const graph = ensureGraph(draft, project.id)
    if (!graph.mutes.includes(key)) graph.mutes.push(key)
    graph.updatedAt = nowIso()
    return {
      project: clone(project),
      key,
      graph: normalizeGraph(graph),
      revision: draft.revision,
    }
  }, { domains: ['graph'], projectId: projectRef })
}

export async function removeMute(key, input = {}) {
  const projectRef = input.projectId || input.project
  return mutate((draft) => {
    const project = projectOrThrow(draft, projectRef)
    const graph = ensureGraph(draft, project.id)
    graph.mutes = graph.mutes.filter((item) => item !== key)
    graph.updatedAt = nowIso()
    return {
      project: clone(project),
      key,
      graph: normalizeGraph(graph),
      revision: draft.revision,
    }
  }, { domains: ['graph'], projectId: projectRef })
}
