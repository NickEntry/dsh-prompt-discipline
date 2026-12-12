/**
 * Web client half: the sidebar entry and the settings panel for
 * dsh-prompt-discipline.
 *
 * The panel is a thin form over the Host's `/prompt-discipline` RPC channel:
 * `state` returns the effective settings plus what the last assembly actually
 * did with each section, `save` persists the complete form, and `reset`
 * removes the stored file so the patch config applies again.
 *
 * Version tolerance: the client registers into `sidebar.panellist` and `main`
 * through `slots.inject`, so a surface that never appears simply keeps the
 * entry unmounted; every registration is guarded so a renamed slot or a
 * missing service degrades to a console warning instead of a broken page.
 */

window.__ModuleLoader__.load({
  id: 'dsh-prompt-discipline',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState } = React

    const NS = 'promptDiscipline'
    const CHANNEL = '/prompt-discipline'
    const PANEL_ID = 'prompt-discipline'

    const DICT = {
      zh: {
        panel: '读码纪律',
        title: '读码纪律',
        subtitle: '纠正内置的 read / grep / edit / lsp 工具提示词，并补一段探索纪律。保存后从下一次模型请求生效。',
        tools: '工具提示词覆盖',
        toolsHint: '只改提示词，不改工具的读取窗口与裁剪阈值。',
        read: 'read',
        grep: 'grep',
        edit: 'edit',
        lsp: 'lsp',
        readHint: '先定位再读；`Use offset=N to continue` 视为没读完。',
        grepHint: '改定义前先聚齐调用点、测试、配置、类型。',
        editHint: '改之前读完要改的区间与依赖它的地方。',
        lspHint: '改符号前用 findReferences 拿准确引用集。',
        strict: '只覆盖原样未改的提示词',
        strictHint: '关闭后，即使上游改写过措辞也会强制覆盖。',
        unread: '读结果补一行「没读完」',
        unreadHint: 'read 被截断时，在结果里写明还差多少行，而不是只在提示词里教它怎么看页脚。',
        discipline: '探索纪律段',
        disciplineHint: '并发、参考面、结论前点名证据。',
        editText: '编辑文本',
        hideText: '收起文本',
        textPlaceholder: '留空使用内置文本。',
        save: '保存',
        saving: '保存中…',
        loading: '加载中…',
        working: '处理中…',
        saved: '已保存，下一次模型请求生效。',
        reset: '恢复默认',
        resetDone: '已恢复默认。',
        loadFailed: '读取设置失败：',
        saveFailed: '保存失败：',
        stateApplied: '已替换',
        stateUnmatched: '原文不匹配',
        stateAbsent: '工具未挂载',
        stateOff: '已关闭',
        stateUnknown: '尚未装配',
        statePending: '还没有模型请求过。发一条消息后回到这里（或点「刷新」），每一项才会显示实际结果。',
        refresh: '刷新',
        file: '配置文件',
        warnings: '加载警告',
        unsaved: '有未保存的改动',
        notConnected: '未连接 Host，设置不可读写。',
      },
      en: {
        panel: 'Read discipline',
        title: 'Read discipline',
        subtitle: 'Corrects the shipped read / grep / edit / lsp guidance and adds an exploration-discipline section. Saved settings apply from the next model request.',
        tools: 'Tool guidance overrides',
        toolsHint: 'Prompt text only; the read window and pruning thresholds stay as they are.',
        read: 'read',
        grep: 'grep',
        edit: 'edit',
        lsp: 'lsp',
        readHint: 'Locate before reading; `Use offset=N to continue` means not fully read.',
        grepHint: 'Collect callers, tests, configuration, and types before changing a definition.',
        editHint: 'Read the edited region and its dependents first.',
        lspHint: 'Use findReferences before touching a symbol.',
        strict: 'Only override unchanged shipped text',
        strictHint: 'Off forces the override even when upstream reworded it.',
        unread: 'Mark incomplete reads in the result',
        unreadHint: 'Appends how many lines were not returned, instead of teaching the footer only in the prompt.',
        discipline: 'Exploration discipline section',
        disciplineHint: 'Concurrency, reference sets, and evidence before a conclusion.',
        editText: 'Edit text',
        hideText: 'Hide text',
        textPlaceholder: 'Empty uses the built-in text.',
        save: 'Save',
        saving: 'Saving…',
        loading: 'Loading…',
        working: 'Working…',
        saved: 'Saved. It applies from the next model request.',
        reset: 'Reset to defaults',
        resetDone: 'Restored the defaults.',
        loadFailed: 'Could not read the settings: ',
        saveFailed: 'Could not save: ',
        stateApplied: 'Applied',
        stateUnmatched: 'Text changed upstream',
        stateAbsent: 'Tool not mounted',
        stateOff: 'Off',
        stateUnknown: 'Not assembled yet',
        statePending: 'No model request has run yet. Send a message, then come back (or press Refresh) to see what each row actually did.',
        refresh: 'Refresh',
        file: 'Settings file',
        warnings: 'Load warnings',
        unsaved: 'Unsaved changes',
        notConnected: 'The Host is not connected; settings are unavailable.',
      },
    }

    const CSS = `
.pd-page{max-width:720px;margin:0 auto;padding:28px 24px 48px;color:var(--dsw-alias-label-primary,#111);font-size:13px;line-height:1.5}
.pd-head{display:flex;align-items:flex-start;gap:12px;margin-bottom:4px}
.pd-title{margin:0;font-size:20px;font-weight:600}
.pd-sub{margin:6px 0 24px;color:var(--dsw-alias-label-secondary,#666)}
.pd-card{border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.1));border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);margin-bottom:16px;overflow:hidden}
.pd-card-title{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;font-weight:600}
.pd-card-hint{padding:0 16px 12px;color:var(--dsw-alias-label-tertiary,#888);font-size:12px}
.pd-row{display:flex;align-items:center;gap:12px;padding:10px 16px;border-top:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.07));min-height:44px}
.pd-row-main{flex:1;min-width:0}
.pd-row-name{font-weight:500}
.pd-row-hint{color:var(--dsw-alias-label-tertiary,#888);font-size:12px;margin-top:2px}
.pd-state{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary,#666);font-size:12px;white-space:nowrap}
.pd-dot{width:6px;height:6px;border-radius:999px;background:var(--dsw-alias-label-quaternary,#bbb);flex:none}
.pd-dot.ok{background:var(--dsw-alias-brand-primary,#2f6fed)}
.pd-dot.warn{background:var(--dsw-alias-label-tertiary,#999)}
.pd-switch{position:relative;flex:none;width:40px;height:24px;border-radius:999px;border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.16));background:var(--dsw-alias-bg-layer-2,#f1f2f4);cursor:pointer;padding:0;transition:background .15s ease}
.pd-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,#2f6fed);border-color:transparent}
.pd-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6fed);outline-offset:2px}
.pd-switch::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s ease}
.pd-switch[aria-checked="true"]::after{transform:translateX(16px)}
.pd-switch:disabled{opacity:.5;cursor:default}
.pd-text{width:100%;box-sizing:border-box;margin:0 0 12px;padding:10px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.14));background:var(--dsw-alias-bg-layer-2,#fafafa);color:inherit;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;resize:vertical;min-height:180px}
.pd-foot{display:flex;align-items:center;gap:12px;margin-top:20px}
.pd-btn{height:32px;padding:0 14px;border-radius:8px;border:1px solid var(--dsw-alias-border-subtle,rgba(0,0,0,.14));background:transparent;color:inherit;font-size:13px;cursor:pointer}
.pd-btn:hover{background:var(--dsw-alias-interactive-bg-hover-solid,#f1f2f4)}
.pd-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6fed);outline-offset:2px}
.pd-btn:disabled{opacity:.5;cursor:default}
.pd-btn.primary{background:var(--dsw-alias-brand-primary,#2f6fed);border-color:transparent;color:#fff}
.pd-btn.primary:hover{filter:brightness(.95)}
.pd-btn.ghost{border-color:transparent;color:var(--dsw-alias-label-secondary,#666)}
.pd-status{flex:1;min-width:0;color:var(--dsw-alias-label-secondary,#666)}
.pd-error{color:var(--dsw-alias-label-danger,#c62828)}
.pd-meta{margin-top:18px;color:var(--dsw-alias-label-tertiary,#888);font-size:11px;display:flex;flex-direction:column;gap:4px}
.pd-meta code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
`

    const TOOL_KEYS = ['read', 'grep', 'edit', 'lsp']

    function Switch({ checked, onChange, label, disabled }) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        className: 'pd-switch',
        disabled,
        onClick: () => { onChange(!checked) },
      })
    }

    function StateLabel({ t, state }) {
      const text = state === 'applied' ? t('stateApplied')
        : state === 'unmatched' ? t('stateUnmatched')
          : state === 'absent' ? t('stateAbsent')
            : state === 'off' ? t('stateOff')
              : t('stateUnknown')
      const tone = state === 'applied' ? 'ok' : state === 'unmatched' || state === 'absent' ? 'warn' : ''
      return h('span', { className: 'pd-state' }, h('span', { className: `pd-dot ${tone}` }), text)
    }

    function Icon({ size = 18 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
        h('rect', { x: 4, y: 3, width: 13, height: 18, rx: 2 }),
        h('path', { d: 'M7.5 8h6M7.5 11.5h6M7.5 15h3.5' }),
        h('path', { d: 'M13.5 18.2l1.7 1.7L19 16' }))
    }

    /** Build the panel component once the client context is known. */
    function createPanel(t, request) {
      return function DisciplinePanel() {
        const [view, setView] = useState(null)
        const [draft, setDraft] = useState(null)
        const [busy, setBusy] = useState(false)
        const [error, setError] = useState('')
        const [notice, setNotice] = useState('')
        const [textOpen, setTextOpen] = useState(false)

        /** The editable copy of one server state; a refresh keeps an existing draft. */
        const draftOf = (settings) => ({
          strict: settings.strict,
          unreadNotice: settings.unreadNotice,
          overrides: { ...settings.overrides },
          discipline: { enabled: settings.discipline.enabled, text: settings.discipline.text },
        })

        const applyView = useCallback((value, resetDraft) => {
          setView(value)
          setDraft((current) => (resetDraft === true || current === null ? draftOf(value.settings) : current))
          setError('')
        }, [])

        /** Re-read the server state; the assembly outcome changes on every model step. */
        const refresh = useCallback(() => {
          setBusy(true)
          return request('state')
            .then((value) => { applyView(value, false) })
            .catch((err) => { setError(`${t('loadFailed')}${err?.message ?? err}`) })
            .finally(() => { setBusy(false) })
        }, [applyView, request, t])

        useEffect(() => {
          let alive = true
          setBusy(true)
          request('state')
            .then((value) => { if (alive) applyView(value, true) })
            .catch((err) => { if (alive) setError(`${t('loadFailed')}${err?.message ?? err}`) })
            .finally(() => { if (alive) setBusy(false) })
          return () => { alive = false }
        }, [applyView])

        // A panel that stays mounted while the Agent works would otherwise show
        // the outcome of the last assembly it happened to see on mount.
        useEffect(() => {
          if (typeof document === 'undefined' || typeof window === 'undefined') return undefined
          const onVisible = () => {
            if (document.visibilityState === 'hidden') return
            void refresh()
          }
          document.addEventListener('visibilitychange', onVisible)
          window.addEventListener('focus', onVisible)
          return () => {
            document.removeEventListener('visibilitychange', onVisible)
            window.removeEventListener('focus', onVisible)
          }
        }, [refresh])

        const run = async (endpoint, payload, successText) => {
          setBusy(true)
          setError('')
          setNotice('')
          try {
            applyView(await request(endpoint, payload), true)
            if (successText) setNotice(successText)
          } catch (err) {
            setError(`${endpoint === 'save' ? t('saveFailed') : t('loadFailed')}${err?.message ?? err}`)
          } finally {
            setBusy(false)
          }
        }

        if (draft === null || view === null) {
          return h('div', { className: 'pd-page' },
            h('style', null, CSS),
            h('p', { className: 'pd-sub' }, busy ? t('loading') : ''),
            error ? h('p', { className: 'pd-error', role: 'alert' }, error) : null)
        }

        const dirty = JSON.stringify(draft) !== JSON.stringify({
          strict: view.settings.strict,
          unreadNotice: view.settings.unreadNotice,
          overrides: view.settings.overrides,
          discipline: { enabled: view.settings.discipline.enabled, text: view.settings.discipline.text },
        })

        const setOverride = (key, enabled) => {
          setDraft((current) => ({ ...current, overrides: { ...current.overrides, [key]: enabled } }))
          setNotice('')
        }

        const rows = TOOL_KEYS.map((key) => h('div', { className: 'pd-row', key },
          h('div', { className: 'pd-row-main' },
            h('div', { className: 'pd-row-name' }, t(key)),
            h('div', { className: 'pd-row-hint' }, t(`${key}Hint`))),
          h(StateLabel, { t, state: view.application?.overrides?.[`tool:${key}`] }),
          h(Switch, {
            checked: draft.overrides[key] === true,
            label: t(key),
            disabled: busy,
            onChange: (enabled) => { setOverride(key, enabled) },
          })))

        // An empty outcome means no assembly has run since this process started.
        const assembled = Object.keys(view.application?.overrides ?? {}).length > 0

        return h('div', { className: 'pd-page' },
          h('style', null, CSS),
          h('div', { className: 'pd-head' },
            h('h1', { className: 'pd-title' }, t('title')),
            h('button', {
              type: 'button',
              className: 'pd-btn ghost',
              disabled: busy,
              onClick: () => { void refresh() },
            }, t('refresh'))),
          h('p', { className: 'pd-sub' }, t('subtitle')),

          h('section', { className: 'pd-card' },
            h('div', { className: 'pd-card-title' }, t('tools')),
            h('div', { className: 'pd-card-hint' }, t('toolsHint')),
            assembled ? null : h('div', { className: 'pd-card-hint' }, t('statePending')),
            ...rows),

          h('section', { className: 'pd-card' },
            h('div', { className: 'pd-row' },
              h('div', { className: 'pd-row-main' },
                h('div', { className: 'pd-row-name' }, t('strict')),
                h('div', { className: 'pd-row-hint' }, t('strictHint'))),
              h(Switch, {
                checked: draft.strict,
                label: t('strict'),
                disabled: busy,
                onChange: (enabled) => { setDraft((current) => ({ ...current, strict: enabled })); setNotice('') },
              }))),

          h('section', { className: 'pd-card' },
            h('div', { className: 'pd-row' },
              h('div', { className: 'pd-row-main' },
                h('div', { className: 'pd-row-name' }, t('unread')),
                h('div', { className: 'pd-row-hint' }, t('unreadHint'))),
              h(Switch, {
                checked: draft.unreadNotice,
                label: t('unread'),
                disabled: busy,
                onChange: (enabled) => {
                  setDraft((current) => ({ ...current, unreadNotice: enabled }))
                  setNotice('')
                },
              }))),

          h('section', { className: 'pd-card' },
            h('div', { className: 'pd-row' },
              h('div', { className: 'pd-row-main' },
                h('div', { className: 'pd-row-name' }, t('discipline')),
                h('div', { className: 'pd-row-hint' }, t('disciplineHint'))),
              h(StateLabel, { t, state: view.application?.discipline }),
              h(Switch, {
                checked: draft.discipline.enabled,
                label: t('discipline'),
                disabled: busy,
                onChange: (enabled) => {
                  setDraft((current) => ({ ...current, discipline: { ...current.discipline, enabled } }))
                  setNotice('')
                },
              })),
            h('div', { className: 'pd-row' },
              h('div', { className: 'pd-row-main' },
                h('button', {
                  type: 'button',
                  className: 'pd-btn ghost',
                  onClick: () => { setTextOpen(open => !open) },
                }, textOpen ? t('hideText') : t('editText')))),
            textOpen && h('div', { style: { padding: '0 16px 16px' } },
              h('textarea', {
                className: 'pd-text',
                value: draft.discipline.text,
                placeholder: t('textPlaceholder'),
                disabled: busy,
                onChange: (event) => {
                  const text = event.target.value
                  setDraft((current) => ({ ...current, discipline: { ...current.discipline, text } }))
                  setNotice('')
                },
              }))),

          h('div', { className: 'pd-foot' },
            h('button', {
              type: 'button',
              className: 'pd-btn primary',
              disabled: busy || !dirty,
              onClick: () => { void run('save', draft, t('saved')) },
            }, busy ? t('working') : t('save')),
            h('button', {
              type: 'button',
              className: 'pd-btn',
              disabled: busy,
              onClick: () => { void run('reset', {}, t('resetDone')) },
            }, t('reset')),
            h('div', { className: `pd-status${error ? ' pd-error' : ''}`, role: error ? 'alert' : undefined },
              error || notice || (dirty ? t('unsaved') : ''))),

          (view.warnings?.length ?? 0) > 0 && h('div', { className: 'pd-meta' },
            h('strong', null, t('warnings')),
            ...view.warnings.map((warning, index) => h('div', { key: index }, warning))),

          h('div', { className: 'pd-meta' },
            h('div', null, `${t('file')}: `, h('code', null, view.configPath)),
            view.savedAt ? h('div', null, `saved: ${view.savedAt}`) : null))
      }
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        const t = (() => {
          try {
            ctx.effect(() => ctx.locale.register(NS, DICT), 'prompt-discipline: dictionaries')
            return ctx.locale.bind(NS)
          } catch (error) {
            console.warn('[prompt-discipline] locale unavailable', error)
            const dict = DICT.en
            return key => dict[key] ?? key
          }
        })()

        const request = async (endpoint, payload) => {
          const rpc = ctx.connection?.rpc
          if (typeof rpc?.call !== 'function') throw new Error(t('notConnected'))
          // The host's clientRequestSchema requires the payload key to be
          // present; JSON.stringify drops `payload: undefined`, so an omitted
          // argument would be rejected as "invalid client-request message".
          const result = await rpc.call(CHANNEL, endpoint, payload ?? {})
          if (!result || result.ok !== true) throw new Error(result?.error?.message ?? 'unknown error')
          return result.value
        }

        const Panel = createPanel(t, request)

        // Each surface is optional: a client build without that slot keeps the rest working.
        const mount = (label, register) => {
          try {
            ctx.slots.inject(label.slot, register)
          } catch (error) {
            console.warn(`[prompt-discipline] could not register ${label.slot}`, error)
          }
        }

        mount({ slot: 'sidebar.panellist' }, () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 20, locale: NS, label: () => t('panel'),
        }, Icon))

        mount({ slot: 'main' }, () => ctx.slots.register({
          name: 'main', key: PANEL_ID, locale: NS,
        }, Panel))
      },
    }
  },
})
