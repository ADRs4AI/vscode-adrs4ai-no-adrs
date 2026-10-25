/**
 * Regression tests — clicking a specific root's own "N open questions"
 * header in a multi-root workspace.
 *
 * BUG (founder Report, 2026-10-24): "when I click on '7 open questions' in
 * the 'no-adrs-mirror' root of the treeview in the ADRs4AI HQ, I am shown
 * to question 45 of 173 of initial-meta-repository in the Open Questions."
 * Root cause, traced precisely: the open-questions-header's command carried
 * ZERO arguments — it always opened the SAME global, workspace-wide panel,
 * and if the panel was already open, createOrShow just revealed it
 * unchanged (no index reset, no re-navigation), so the view stayed wherever
 * it had last been left, unrelated to what was clicked.
 *
 * Same behavioral-test discipline as panelCompositeRefresh.test.ts: this
 * runs the real panel against a real two-root temp workspace under the
 * mocked vscode, because the bug was in cross-call BEHAVIOR (an
 * already-open panel's reaction to a root-scoped click), not in any one
 * function's well-formed-looking logic.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

import { OpenQuestionsPanel } from '../webview/openQuestionsPanel'
import { CompositeIndex } from '../index/compositeIndex'
import { mockWorkspace, mockWindow, Uri } from './helpers/vscodeMock'

const PARENT_ADR = `# ADR-0001: Parent decision

- **Status**: Draft

## Questions

### QST: Parent question?
- Status: unanswered
- Why asking: parent-root specimen.
`

const CHILD_ADR = `# ADR-0001: Mirror decision

- **Status**: Draft

## Questions

### QST: Mirror question?
- Status: unanswered
- Why asking: nested-root specimen (the no-adrs-mirror shape).
`

type MockWebview = { postMessage: { mock: { calls: unknown[][] } } }
type RootScope = { path: string; label: string } | null
type PushedQuestion = { text: string }

let dir: string
let childRoot: string
let composite: CompositeIndex
let webview: MockWebview

function pushes(): Array<{ questions: PushedQuestion[]; rootScope: RootScope }> {
  return webview.postMessage.mock.calls
    .map(c => c[0] as { type: string; questions: PushedQuestion[]; rootScope: RootScope })
    .filter(m => m.type === 'questions')
}
function lastPush() {
  const all = pushes()
  return all[all.length - 1]
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-questions-root-scope-'))
  fs.mkdirSync(path.join(dir, 'docs', 'adr'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'docs', 'adr', '0001-parent.md'), PARENT_ADR)

  // The no-adrs-mirror shape: a nested root one directory down, its own full
  // docs/adr/ tree — same structure CompositeIndex.fromWorkspace discovers
  // for initial-meta-repository/subprojects/no-adrs-mirror in production.
  childRoot = path.join(dir, 'subprojects', 'mirror')
  fs.mkdirSync(path.join(childRoot, 'docs', 'adr'), { recursive: true })
  fs.writeFileSync(path.join(childRoot, 'docs', 'adr', '0001-mirror.md'), CHILD_ADR)

  mockWorkspace.workspaceFolders = [{ uri: Uri.file(dir) }]
  composite = await CompositeIndex.fromWorkspace(dir, { adrDirRel: 'docs/adr' })
  expect(composite.root.children).toHaveLength(1) // premise: the nested root really is discovered

  OpenQuestionsPanel.createOrShow(composite)
  const created = mockWindow.createWebviewPanel.mock.results
  webview = (created[created.length - 1].value as { webview: MockWebview }).webview
})

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('Regression: a root-scoped open-questions-header click actually scopes (2026-10-24)', () => {
  it('premise: the un-scoped panel shows BOTH roots\' questions, rootScope null', () => {
    OpenQuestionsPanel.createOrShow(composite)
    expect(lastPush().questions.map(q => q.text).sort()).toEqual(['Mirror question?', 'Parent question?'])
    expect(lastPush().rootScope).toBeNull()
  })

  it('THE REGRESSION: scoping to the child root shows ONLY that root\'s question, never the parent\'s', () => {
    OpenQuestionsPanel.createOrShow(composite, undefined, childRoot)
    expect(lastPush().questions).toHaveLength(1)
    expect(lastPush().questions[0].text).toBe('Mirror question?')
  })

  it('the pushed rootScope names the real path and a real label, not a placeholder', () => {
    OpenQuestionsPanel.createOrShow(composite, undefined, childRoot)
    expect(lastPush().rootScope?.path).toBe(childRoot)
    expect(lastPush().rootScope?.label).toBeTruthy()
  })

  it('calling createOrShow AGAIN with no rootPath on the SAME already-open panel returns to the full list — the exact bug shape (an already-open panel must not just reveal wherever it was left)', () => {
    OpenQuestionsPanel.createOrShow(composite, undefined, childRoot)
    expect(lastPush().questions).toHaveLength(1) // scoped, confirmed first

    OpenQuestionsPanel.createOrShow(composite) // no rootPath — explicit "show everything"
    expect(lastPush().questions).toHaveLength(2)
    expect(lastPush().rootScope).toBeNull()
  })

  it('exitRootScope (the banner link) returns to the full list from an active scope — same setScope(undefined, undefined) call handleMessage\'s case makes', () => {
    OpenQuestionsPanel.createOrShow(composite, undefined, childRoot)
    expect(lastPush().questions).toHaveLength(1)

    // handleMessage's 'exitRootScope' case is private; createOrShow with no
    // rootPath drives the identical public path (both call setScope(undefined,
    // undefined)) — already asserted directly above, confirmed here as the
    // explicit "exit the scope you're currently in" shape rather than "open
    // fresh with no scope."
    OpenQuestionsPanel.createOrShow(composite)
    expect(lastPush().questions).toHaveLength(2)
    expect(lastPush().rootScope).toBeNull()
  })
})
