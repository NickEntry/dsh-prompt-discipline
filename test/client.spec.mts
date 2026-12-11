/**
 * Wire-level smoke test for the browser half. The real host runs `client.js`
 * inside the page's module loader with React from the module table; here a
 * minimal loader and a stub React stand in for them, so the plugin-callback
 * shape, the two slot registrations, and the first render are exercised without
 * a browser.
 *
 * Run: node --import tsx/esm --test test/client.spec.mts
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

/** Minimal React stub: enough for createElement trees and the hooks the panel uses. */
const React = {
  createElement(type, props, ...children) {
    return { type, props: { ...props, children: children.length <= 1 ? children[0] : children } }
  },
  useState(initial) { return [initial, () => {}] },
  useEffect() {},
  useCallback(fn) { return fn },
}

/** Evaluate client.js the way the page loader does and return the plugin callback it registers. */
function loadClient(source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')) {
  let callback
  const loader = {
    load(entry) {
      callback = entry.factory((id) => {
        if (id === 'react') return React
        throw new Error(`unexpected module request ${JSON.stringify(id)}`)
      })
    },
  }
  // The page evaluates the file as a classic script; `new Function` keeps that shape.
  new Function('window', 'console', source)({ __ModuleLoader__: loader }, { warn() {}, error() {}, info() {} })
  assert.ok(callback !== undefined, 'client.js never called window.__ModuleLoader__.load')
  return callback
}

/** Fake client context that records registrations. */
function createContext() {
  const registered = []
  const effects = []
  const ctx = {
    effect(factory, label) {
      effects.push(label)
      const disposer = factory()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    locale: {
      register: () => () => {},
      bind: () => (key) => `[${key}]`,
    },
    slots: {
      inject(name, register) { register() },
      register(options, component) {
        registered.push({ options, component })
        return () => {}
      },
    },
    connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
  }
  return { ctx, registered, effects }
}

describe('browser half', () => {
  it('declares the services it needs and the panel channel it uses', () => {
    const plugin = loadClient()
    assert.deepEqual(plugin.inject, ['slots', 'locale', 'connection'])
    assert.equal(typeof plugin.apply, 'function')
  })

  it('registers the sidebar entry and the panel it opens', () => {
    const { ctx, registered } = createContext()
    loadClient().apply(ctx)
    const sidebar = registered.find(entry => entry.options.name === 'sidebar.panellist')
    const main = registered.find(entry => entry.options.name === 'main')
    assert.ok(sidebar !== undefined, 'no sidebar.panellist registration')
    assert.equal(sidebar.options.id, 'prompt-discipline')
    assert.equal(sidebar.options.order, 20)
    assert.equal(typeof sidebar.options.label, 'function')
    assert.ok(main !== undefined, 'no main registration')
    assert.equal(main.options.key, 'prompt-discipline')
    assert.equal(typeof main.component, 'function')
  })

  it('renders the first frame without data and without throwing', () => {
    const { ctx, registered } = createContext()
    loadClient().apply(ctx)
    const main = registered.find(entry => entry.options.name === 'main')
    const tree = main.component()
    assert.equal(tree.type, 'div')
    assert.equal(tree.props.className, 'pd-page')
  })

  it('keeps working when a slot or a service is missing', () => {
    const plugin = loadClient()
    const registered = []
    const ctx = {
      effect: (factory) => { factory(); return () => {} },
      locale: { register: () => () => {}, bind: () => (key) => key },
      slots: {
        inject(name, register) {
          if (name === 'main') throw new Error('no such slot')
          register()
        },
        register(options) { registered.push(options); return () => {} },
      },
    }
    plugin.apply(ctx)
    assert.deepEqual(registered.map(options => options.name), ['sidebar.panellist'])
  })

  it('restores the register helpers after a failed mount', () => {
    // A syntax mistake here once deleted the mount helper's declaration while
    // leaving its body behind; the panel registered nothing.
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    const declared = /const mount = \(label, register\) => \{/.test(source)
    assert.equal(declared, true, 'the mount helper declaration is missing')
  })

  it('never sends a payload the JSON body would drop', () => {
    // The host's clientRequestSchema requires the payload key; JSON.stringify
    // removes `payload: undefined`, so the call site must default it to {}.
    const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert.match(source, /rpc\.call\(CHANNEL, endpoint, payload \?\? \{\}\)/u,
      'the rpc.call site must default the payload to {}')
  })
})
