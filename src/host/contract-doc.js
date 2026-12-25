// Deterministic Markdown API contract for one workspace project.
// Renders only the already-sanitized workspace-export view: no timestamps,
// local paths, environment values or unmasked credentials ever enter the doc.

import { buildWorkspaceExport } from './workspace-export.js'

const STATUS_LABELS = { active: '已启用', draft: '草稿', deprecated: '已废弃' }
const NOTE_LABELS = { gotcha: '注意', convention: '约定', fixture: '夹具', deprecation: '废弃' }

function text(value) {
  return String(value === undefined || value === null ? '' : value)
}

function compareText(left, right) {
  const a = text(left)
  const b = text(right)
  return a < b ? -1 : a > b ? 1 : 0
}

function oneLine(value) {
  return text(value).replace(/\s*\r?\n\s*/g, ' ').trim()
}

function tableCell(value) {
  const raw = text(value).replace(/\r\n?/g, '\n').trim()
  if (raw === '') return '—'
  return raw.replace(/\|/g, '\\|').replace(/\n/g, '<br>')
}

function inlineCode(value) {
  const raw = oneLine(value)
  if (raw === '') return '—'
  const runs = raw.match(/`+/g) || []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(longest + 1)
  const pad = raw.startsWith('`') || raw.endsWith('`') ? ' ' : ''
  return fence + pad + raw + pad + fence
}

function codeBlock(value, language = '') {
  const raw = text(value).replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  const runs = raw.match(/`+/g) || []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return [fence + language, raw, fence]
}

function table(headers, rows) {
  const lines = []
  lines.push('| ' + headers.join(' | ') + ' |')
  lines.push('| ' + headers.map(() => '---').join(' | ') + ' |')
  for (const row of rows) lines.push('| ' + row.map(tableCell).join(' | ') + ' |')
  return lines
}

function activeRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row === 'object' && row.enabled !== false && oneLine(row.key) !== '')
}

function requestLines(request, linkedCases) {
  const lines = []
  const name = oneLine(request.name) || oneLine(request.method + ' ' + request.url)
  lines.push('### ' + name)
  const status = STATUS_LABELS[request.status] || text(request.status || 'active')
  lines.push('')
  lines.push(inlineCode(request.method) + ' ' + inlineCode(request.url) + ' · 状态：' + status)
  lines.push('')
  if (oneLine(request.purpose) !== '') lines.push('- **用途**：' + oneLine(request.purpose))
  if (oneLine(request.expectation) !== '') lines.push('- **预期**：' + oneLine(request.expectation))
  if (oneLine(request.description) !== '') lines.push('- **说明**：' + oneLine(request.description))
  if (Array.isArray(request.tags) && request.tags.length > 0) lines.push('- **标签**：' + request.tags.map(text).join(', '))
  if (oneLine(request.key) !== '') lines.push('- **key**：' + inlineCode(request.key))
  if (lines[lines.length - 1] !== '') lines.push('')

  const params = activeRows(request.params)
  if (params.length > 0) {
    lines.push('#### 查询参数', '')
    lines.push(...table(['参数', '示例值', '说明'], params.map((row) => [inlineCode(row.key), row.value, row.description])))
    lines.push('')
  }

  const headers = activeRows(request.headers)
  if (headers.length > 0) {
    lines.push('#### 请求头', '')
    lines.push(...table(['名称', '示例值', '说明'], headers.map((row) => [inlineCode(row.key), row.value, row.description])))
    lines.push('')
  }

  const auth = request.auth && typeof request.auth === 'object' ? request.auth : {}
  if (auth.type && auth.type !== 'none') {
    lines.push('#### 认证', '')
    if (auth.type === 'apiKey') {
      lines.push('类型：`apiKey`；名称：' + inlineCode(auth.key || 'X-API-Key') + '；位置：' + (auth.in === 'query' ? 'query' : 'header') + '（凭据值不在此文档中展示）')
    } else {
      lines.push('类型：' + inlineCode(auth.type) + '（凭据值不在此文档中展示）')
    }
    lines.push('')
  }

  const variables = activeRows(request.variables)
  if (variables.length > 0) {
    lines.push('#### 请求变量', '')
    lines.push(...table(['变量', '示例值', '说明'], variables.map((row) => [inlineCode(row.key), row.secret === true ? '***' : row.value, row.description])))
    lines.push('')
  }

  const body = request.body && typeof request.body === 'object' ? request.body : { type: 'none', raw: '' }
  const bodyType = text(body.type || 'none')
  if (bodyType !== 'none') {
    lines.push('#### 请求体（' + bodyType + '）', '')
    if (bodyType === 'binary') {
      lines.push('_二进制请求体已省略。_')
    } else if (bodyType === 'urlencoded' || bodyType === 'formdata') {
      const rows = activeRows(body[bodyType])
      if (rows.length > 0) {
        lines.push(...table(['字段', '示例值', '说明'], rows.map((row) => [inlineCode(row.key), row.value, row.description])))
      } else if (text(body.raw).trim() !== '') {
        lines.push(...codeBlock(body.raw, 'text'))
      } else {
        lines.push('_（空）_')
      }
    } else if (text(body.raw).trim() !== '') {
      const language = bodyType === 'json' ? 'json' : bodyType === 'xml' ? 'xml' : bodyType === 'text' ? 'text' : ''
      lines.push(...codeBlock(body.raw, language))
    } else {
      lines.push('_（空）_')
    }
    lines.push('')
  }

  lines.push('#### 接口契约', '')
  const contract = text(request.contract).replace(/\r\n?/g, '\n').trim()
  if (contract === '') lines.push('_尚未填写。建议在这里补充响应字段、错误码与示例。_')
  else lines.push(contract)
  lines.push('')

  const notes = (Array.isArray(request.notes) ? request.notes : []).filter((note) => note && oneLine(note.text) !== '')
  if (notes.length > 0) {
    lines.push('#### 备注', '')
    for (const note of notes) {
      const kind = NOTE_LABELS[note.kind] || text(note.kind || '约定')
      lines.push('- **' + kind + '**：' + oneLine(note.text))
    }
    lines.push('')
  }

  lines.push('#### 关联用例', '')
  if (linkedCases.length === 0) {
    lines.push('_暂无关联用例。_')
  } else {
    for (const item of linkedCases) {
      const meta = []
      if (oneLine(item.key) !== '') meta.push('key：' + inlineCode(item.key))
      if (Array.isArray(item.tags) && item.tags.length > 0) meta.push('tags：' + item.tags.map(text).join(', '))
      const count = (Array.isArray(item.assertions) ? item.assertions : []).filter((assertion) => assertion && assertion.enabled !== false).length
      meta.push('断言：' + count + ' 条')
      const status = item.status === 'draft' ? ' · 草稿' : ''
      lines.push('- **' + oneLine(item.name) + '**（' + meta.join('；') + '）' + status)
    }
  }
  return lines
}

export function buildContractMarkdown(store, options = {}) {
  const projectId = typeof options.projectId === 'string' ? options.projectId : ''
  const payload = buildWorkspaceExport(store, { projectId })
  const project = payload.project
  const collections = payload.collections.slice().sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id))
  const collectionIds = new Set(collections.map((item) => item.id))
  const collectionById = new Map(collections.map((item) => [item.id, item]))
  const allRequests = payload.requests.filter((item) => item && item.status !== 'deprecated')
  const requests = allRequests.slice().sort((a, b) => (
    compareText(a.name, b.name) || compareText(a.method, b.method) || compareText(a.id, b.id)
  ))
  const deprecated = payload.requests.length - requests.length
  const casesByRequest = new Map()
  const linkedCases = (payload.cases || [])
    .filter((item) => item && item.status !== 'deprecated' && item.requestId)
    .slice()
    .sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id))
  for (const item of linkedCases) {
    if (!casesByRequest.has(item.requestId)) casesByRequest.set(item.requestId, [])
    casesByRequest.get(item.requestId).push(item)
  }
  const groups = new Map()
  for (const item of requests) {
    const key = item.collectionId && collectionIds.has(item.collectionId) ? item.collectionId : '__none__'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  const lines = []
  const projectName = oneLine(project.name) || project.id
  lines.push('# ' + projectName + ' 接口契约', '')
  lines.push('> 本文件由「接口台」根据已保存请求生成，可直接提交到代码库；`draft` 表示仍在确认中的草稿，已废弃接口不导出。', '')
  const description = text(project.description).trim()
  if (description !== '') lines.push(description, '')
  const drafts = requests.filter((item) => item.status === 'draft').length
  let summary = '共导出 ' + requests.length + ' 个接口'
  if (drafts > 0) summary += '（其中草稿 ' + drafts + ' 个）'
  if (deprecated > 0) summary += '；已跳过 ' + deprecated + ' 个已废弃接口'
  lines.push(summary + '。', '')
  const orderedGroups = []
  for (const collection of collections) {
    const group = groups.get(collection.id)
    if (group && group.length > 0) orderedGroups.push({ key: collection.id, title: '集合：' + oneLine(collection.name), description: text(collection.description).trim(), requests: group })
  }
  const ungrouped = groups.get('__none__')
  if (ungrouped && ungrouped.length > 0) orderedGroups.push({ key: '__none__', title: '未分组接口', description: '', requests: ungrouped })
  if (orderedGroups.length === 0) {
    lines.push('暂无接口。', '')
  }
  for (const group of orderedGroups) {
    lines.push('## ' + group.title, '')
    if (group.description !== '') lines.push(group.description, '')
    for (const request of group.requests) {
      lines.push(...requestLines(request, casesByRequest.get(request.id) || []), '')
    }
  }
  const markdown = lines.join('\n').replace(/\s+$/, '') + '\n'
  return {
    markdown,
    filename: 'api-contract.md',
    counts: {
      requests: requests.length,
      drafts,
      deprecated,
      cases: linkedCases.length,
    },
  }
}
