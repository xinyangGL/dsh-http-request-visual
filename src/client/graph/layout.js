import dagre from '@dagrejs/dagre'

export const NODE_WIDTH = 216
export const NODE_HEIGHT = 72

// Deterministic left-to-right layout. Saved positions always win; dagre fills
// the rest so a newly added request never lands at (0, 0) on top of another.
export function layoutGraph(nodes, edges, savedLayout = {}) {
  const graph = new dagre.graphlib.Graph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({ rankdir: 'LR', ranksep: 96, nodesep: 32, marginx: 24, marginy: 24 })
  for (const node of nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  }
  for (const edge of edges) {
    const kind = edge.data ? edge.data.kind : 'sequence'
    if (kind === 'manual') continue
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue
    graph.setEdge(edge.source, edge.target)
  }
  dagre.layout(graph)

  const positions = new Map()
  for (const node of nodes) {
    const saved = savedLayout && savedLayout[node.id]
    if (saved && Number.isFinite(Number(saved.x)) && Number.isFinite(Number(saved.y))) {
      positions.set(node.id, { x: Math.round(Number(saved.x)), y: Math.round(Number(saved.y)) })
      continue
    }
    const point = graph.node(node.id)
    positions.set(node.id, point
      ? { x: Math.round(point.x - NODE_WIDTH / 2), y: Math.round(point.y - NODE_HEIGHT / 2) }
      : { x: 0, y: 0 })
  }

  const orphans = nodes.filter((node) => node.data && node.data.orphan)
  if (orphans.length > 0) {
    let maxX = 0
    for (const node of nodes) {
      if (node.data && node.data.orphan) continue
      const position = positions.get(node.id)
      if (position) maxX = Math.max(maxX, position.x)
    }
    const laneX = maxX + NODE_WIDTH + 96
    orphans.forEach((node, index) => {
      if (savedLayout && savedLayout[node.id]) return
      positions.set(node.id, { x: laneX, y: 24 + index * (NODE_HEIGHT + 28) })
    })
  }

  return nodes.map((node) => ({ ...node, position: positions.get(node.id) || { x: 0, y: 0 } }))
}
