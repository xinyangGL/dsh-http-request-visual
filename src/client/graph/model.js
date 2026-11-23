// Pure graph derivation. Execution order is read from flow.steps; this module
// never invents execution semantics from the canvas.

function rowText(row) {
  return [row?.key, row?.value].filter((value) => value !== undefined && value !== null).join(':')
}

function requestTexts(request) {
  if (!request) return []
  const body = request.body || {}
  const auth = request.auth || {}
  const texts = [
    request.url,
    body.raw,
    body.binaryBase64,
    auth.token,
    auth.username,
    auth.password,
    auth.key,
    auth.value,
  ]
  for (const row of Array.isArray(request.params) ? request.params : []) texts.push(rowText(row))
  for (const row of Array.isArray(request.headers) ? request.headers : []) texts.push(rowText(row))
  for (const row of Array.isArray(body.urlencoded) ? body.urlencoded : []) texts.push(rowText(row))
  for (const row of Array.isArray(body.formdata) ? body.formdata : []) texts.push(rowText(row))
  for (const row of Array.isArray(request.variables) ? request.variables : []) texts.push(rowText(row))
  return texts.filter((text) => typeof text === 'string' && text !== '')
}

export function requestUsesVariable(request, name) {
  const needle = '{{' + name + '}}'
  return requestTexts(request).some((text) => text.includes(needle))
}

export function stepUsesVariable(step, request, name) {
  if (requestUsesVariable(request, name)) return true
  const needle = '{{' + name + '}}'
  const rows = step && Array.isArray(step.variables) ? step.variables : []
  return rows.some((row) => row && row.enabled !== false && typeof row.value === 'string' && row.value.includes(needle))
}

export function stepIndexForRequest(flow, requestId) {
  if (!flow || !Array.isArray(flow.steps)) return -1
  return flow.steps.findIndex((step) => step.requestId === requestId && step.enabled !== false)
}

export function stepIndexForStepId(flow, stepId) {
  if (!flow || !Array.isArray(flow.steps) || typeof stepId !== 'string' || stepId === '') return -1
  return flow.steps.findIndex((step) => step.id === stepId)
}

export function buildGraph(options = {}) {
  const {
    requests = [],
    flow = null,
    graph = null,
    activeRun = null,
    selectedRequestId = '',
    selectedStepId = '',
  } = options
  const requestById = new Map(requests.map((request) => [request.id, request]))
  const steps = flow && Array.isArray(flow.steps) ? flow.steps : []
  const runSteps = activeRun && Array.isArray(activeRun.steps) ? activeRun.steps : []
  const runByIndex = new Map()
  for (const step of runSteps) {
    if (Number.isInteger(step.index)) runByIndex.set(step.index, step)
  }
  const layout = graph && graph.layout && typeof graph.layout === 'object' ? graph.layout : {}
  const mutes = new Set(graph && Array.isArray(graph.mutes) ? graph.mutes : [])
  const nodes = []
  const stepNodeByIndex = new Map()
  const nodeIds = new Set()
  const firstNodeByRequest = new Map()
  const occurrenceByRequest = new Map()
  const totalByRequest = new Map()

  for (const step of steps) {
    if (step && typeof step.requestId === 'string' && step.requestId !== '') {
      totalByRequest.set(step.requestId, (totalByRequest.get(step.requestId) || 0) + 1)
    }
  }

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const request = requestById.get(step.requestId) || null
    const nodeId = step && typeof step.id === 'string' && step.id !== '' ? step.id : 'step_' + index
    const runStep = runByIndex.get(index) || null
    const occurrence = request ? (occurrenceByRequest.get(request.id) || 0) + 1 : 1
    if (request) occurrenceByRequest.set(request.id, occurrence)
    const occurrences = request ? (totalByRequest.get(request.id) || 1) : 1
    const saved = layout[nodeId] || (occurrence === 1 && request ? layout[request.id] : null)
    const selected = selectedStepId !== ''
      ? nodeId === selectedStepId
      : (request ? request.id === selectedRequestId && occurrence === 1 : false)
    const node = {
      id: nodeId,
      type: 'request',
      position: saved
        ? { x: Number(saved.x) || 0, y: Number(saved.y) || 0 }
        : { x: 0, y: 0 },
      selected,
      data: {
        request,
        requestId: step.requestId,
        step,
        stepIndex: index + 1,
        occurrence,
        occurrences,
        duplicates: Math.max(0, occurrences - 1),
        runStep,
        flowName: flow ? flow.name : '',
        orphan: false,
        selected,
      },
    }
    nodes.push(node)
    nodeIds.add(nodeId)
    stepNodeByIndex.set(index, nodeId)
    if (request && !firstNodeByRequest.has(request.id)) firstNodeByRequest.set(request.id, nodeId)
  }

  for (const request of requests) {
    if (firstNodeByRequest.has(request.id)) continue
    const saved = layout[request.id] || null
    const selected = selectedStepId === '' && request.id === selectedRequestId
    nodes.push({
      id: request.id,
      type: 'request',
      position: saved
        ? { x: Number(saved.x) || 0, y: Number(saved.y) || 0 }
        : { x: 0, y: 0 },
      selected,
      data: {
        request,
        requestId: request.id,
        step: null,
        stepIndex: 0,
        occurrence: 1,
        occurrences: 1,
        duplicates: 0,
        runStep: null,
        flowName: flow ? flow.name : '',
        orphan: true,
        selected,
      },
    })
    nodeIds.add(request.id)
  }

  const edges = []
  const seqGroups = new Map()
  for (let index = 0; index < steps.length - 1; index += 1) {
    const from = steps[index]
    const to = steps[index + 1]
    if (from.enabled === false || to.enabled === false) continue
    const fromNode = stepNodeByIndex.get(index)
    const toNode = stepNodeByIndex.get(index + 1)
    if (!fromNode || !toNode || fromNode === toNode) continue
    const key = 'seq:' + fromNode + '->' + toNode
    if (mutes.has(key)) continue
    const group = seqGroups.get(key) || { fromNode, toNode, steps: [] }
    group.steps.push(index + 1)
    seqGroups.set(key, group)
  }
  for (const [key, group] of seqGroups) {
    edges.push({
      id: key,
      source: group.fromNode,
      target: group.toNode,
      type: 'smoothstep',
      label: group.steps.join(' · '),
      data: { kind: 'sequence', steps: group.steps },
      animated: false,
      style: { stroke: 'var(--hv-muted)' },
    })
  }

  const varGroups = new Map()
  for (let index = 0; index < steps.length; index += 1) {
    const source = steps[index]
    if (source.enabled === false) continue
    const fromNode = stepNodeByIndex.get(index)
    if (!fromNode) continue
    const extracts = Array.isArray(source.extract) ? source.extract : []
    for (const extract of extracts) {
      const variable = extract && typeof extract.variable === 'string' ? extract.variable.trim() : ''
      if (variable === '') continue
      for (let later = index + 1; later < steps.length; later += 1) {
        const target = steps[later]
        if (target.enabled === false) continue
        const targetNode = stepNodeByIndex.get(later)
        const request = requestById.get(target.requestId)
        if (!targetNode || !request || targetNode === fromNode) continue
        if (!stepUsesVariable(target, request, variable)) continue
        const key = 'var:' + fromNode + '->' + targetNode
        const group = varGroups.get(key) || { fromNode, toNode: targetNode, vars: new Set() }
        group.vars.add(variable)
        varGroups.set(key, group)
      }
    }
  }
  for (const [key, group] of varGroups) {
    if (mutes.has(key)) continue
    const visible = Array.from(group.vars).filter((variable) => !mutes.has(key + ':' + variable))
    if (visible.length === 0) continue
    edges.push({
      id: key,
      source: group.fromNode,
      target: group.toNode,
      type: 'smoothstep',
      label: visible.join(', '),
      data: { kind: 'variable', variables: visible },
      animated: true,
      style: { stroke: 'var(--hv-violet)', strokeDasharray: '6 4' },
    })
  }

  const annotations = graph && graph.annotations && Array.isArray(graph.annotations.edges)
    ? graph.annotations.edges
    : []
  for (const edge of annotations) {
    const fromNode = nodeIds.has(edge.from) ? edge.from : firstNodeByRequest.get(edge.from)
    const toNode = nodeIds.has(edge.to) ? edge.to : firstNodeByRequest.get(edge.to)
    if (!fromNode || !toNode || fromNode === toNode) continue
    edges.push({
      id: 'manual:' + edge.id,
      source: fromNode,
      target: toNode,
      type: 'straight',
      label: edge.label || '',
      data: { kind: 'manual', annotation: edge, from: edge.from, to: edge.to },
      style: { stroke: 'var(--hv-warn)', strokeDasharray: '2 4' },
    })
  }

  const orphanCount = nodes.filter((node) => node.data.orphan).length
  return {
    nodes,
    edges,
    flowId: flow ? flow.id : '',
    flowName: flow ? flow.name : '',
    stepCount: steps.length,
    requestCount: requests.length,
    orphanCount,
  }
}
