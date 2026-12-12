import { expect, test } from 'bun:test'

import { encodeFigmaClipboard } from '@open-pencil/fig/clipboard'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { guid } from '@open-pencil/test-support/fig/guid'

import { prepareClipboardImport } from '#core/clipboard/fig-import'
import { createEditor } from '#core/editor'

// Figma keeps an instance's override of a layer deleted from its component, and a paint bound
// to a variable the copy no longer carries. Opening a file skips and reports both; a paste of
// the same records reads them the same way instead of failing whole.
const records = [
  { guid: guid(1), type: 'DOCUMENT' },
  { guid: guid(2), type: 'CANVAS', parentIndex: { guid: guid(1), position: '!' } },
  {
    guid: guid(3),
    type: 'CANVAS',
    internalOnly: true,
    parentIndex: { guid: guid(1), position: '"' }
  },
  { guid: guid(4), type: 'SYMBOL', name: 'Button', parentIndex: { guid: guid(3), position: '!' } },
  {
    guid: guid(5),
    type: 'RECTANGLE',
    name: 'Background',
    size: { x: 40, y: 20 },
    parentIndex: { guid: guid(4), position: '!' }
  },
  {
    guid: guid(6),
    type: 'INSTANCE',
    name: 'Pasted button',
    parentIndex: { guid: guid(2), position: '!' },
    symbolData: {
      symbolID: guid(4),
      symbolOverrides: [{ guidPath: { guids: [guid(99)] }, visible: false }]
    },
    fillPaints: [
      {
        type: 'SOLID',
        color: { r: 1, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        colorVar: { value: { alias: { assetRef: { key: 'deleted-variable', version: '1' } } } }
      }
    ]
  }
] as NodeChange[]

test('a paste skips overrides of deleted layers and unresolved bindings, and reports them', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const operation = prepareClipboardImport(records, graph, page)
  operation.commit()

  const [root] = operation.plan.rootIds.map((id) => graph.getNode(id))
  expect(root?.name).toBe('Pasted button')
  expect(graph.getChildren(root?.id ?? '').map((node) => node.name)).toEqual(['Background'])
  expect(operation.diagnostics.map((entry) => entry.kind).toSorted()).toEqual([
    'binding',
    'property'
  ])
})

// A swap override can name a component the copy does not carry. Opening a file keeps that
// instance childless and reports the missing component.
const swapRecords = [
  ...records.slice(0, 3),
  { guid: guid(10), type: 'SYMBOL', name: 'Icon', parentIndex: { guid: guid(3), position: '!' } },
  {
    guid: guid(11),
    type: 'RECTANGLE',
    name: 'Glyph',
    size: { x: 16, y: 16 },
    parentIndex: { guid: guid(10), position: '!' }
  },
  { guid: guid(12), type: 'SYMBOL', name: 'Button', parentIndex: { guid: guid(3), position: '"' } },
  {
    guid: guid(13),
    type: 'INSTANCE',
    name: 'Icon slot',
    symbolData: { symbolID: guid(10) },
    parentIndex: { guid: guid(12), position: '!' }
  },
  {
    guid: guid(14),
    type: 'INSTANCE',
    name: 'Pasted button',
    parentIndex: { guid: guid(2), position: '!' },
    symbolData: {
      symbolID: guid(12),
      symbolOverrides: [{ guidPath: { guids: [guid(13)] }, overriddenSymbolID: guid(50) }]
    }
  }
] as NodeChange[]

test('a paste keeps an instance swapped to a missing component childless, and reports it', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const operation = prepareClipboardImport(swapRecords, graph, page)
  operation.commit()

  const [root] = operation.plan.rootIds.map((id) => graph.getNode(id))
  const [slot] = graph.getChildren(root?.id ?? '')
  expect(slot.name).toBe('Icon slot')
  expect(slot.type).toBe('INSTANCE')
  expect(graph.getChildren(slot.id)).toEqual([])
  expect(operation.diagnostics).toEqual([
    { kind: 'component', diagnostic: { ownerId: '1:13', componentId: '1:50' } }
  ])
})

test('pasting Figma clipboard HTML returns the records it skipped', async () => {
  await initCodec()
  const editor = createEditor()
  try {
    const diagnostics = await editor.pasteFromHTML(encodeFigmaClipboard(records, [], 1))

    expect([...editor.graph.getAllNodes()].some((node) => node.name === 'Pasted button')).toBe(true)
    expect(diagnostics.map((entry) => entry.kind).toSorted()).toEqual(['binding', 'property'])
  } finally {
    editor.dispose()
  }
})

// Figma keeps a binding after its variable is deleted, and its copy carries the variable, marked
// soft-deleted, with its values. Its paste keeps the binding and the value, and so does ours.
const deletedVariableRecords = [
  ...records.slice(0, 3),
  {
    guid: guid(20),
    type: 'VARIABLE_SET',
    name: 'Colors',
    parentIndex: { guid: guid(3), position: '!' },
    variableSetModes: [{ id: guid(21), name: 'Mode 1', sortPosition: '!' }]
  },
  {
    guid: guid(22),
    type: 'VARIABLE',
    name: 'Red',
    parentIndex: { guid: guid(3), position: '"' },
    isSoftDeleted: true,
    variableSetID: { guid: guid(20) },
    variableResolvedType: 'COLOR',
    variableDataValues: {
      entries: [
        {
          modeID: guid(21),
          variableData: {
            value: { colorValue: { r: 1, g: 0, b: 0, a: 1 } },
            dataType: 'COLOR',
            resolvedDataType: 'COLOR'
          }
        }
      ]
    }
  },
  {
    guid: guid(23),
    type: 'RECTANGLE',
    name: 'Bound box',
    size: { x: 40, y: 20 },
    parentIndex: { guid: guid(2), position: '!' },
    fillPaints: [
      {
        type: 'SOLID',
        color: { r: 1, g: 0, b: 0, a: 1 },
        opacity: 1,
        visible: true,
        colorVar: { value: { alias: { guid: guid(22) } }, dataType: 'ALIAS' }
      }
    ]
  }
] as NodeChange[]

test('a paste keeps a binding to a deleted variable the copy carries, as Figma does', () => {
  const graph = new SceneGraph()
  const operation = prepareClipboardImport(deletedVariableRecords, graph, graph.getPages()[0].id)
  operation.commit()

  const [box] = operation.plan.rootIds.map((id) => graph.getNode(id))
  const variable = graph.variables.get(box?.boundVariables['fills/0/color'] ?? '')
  expect(variable?.name).toBe('Red')
  expect(variable?.deleted).toBe(true)
  expect(box?.fills[0]?.color).toEqual({ r: 1, g: 0, b: 0, a: 1 })
  expect(operation.diagnostics).toEqual([])
})
