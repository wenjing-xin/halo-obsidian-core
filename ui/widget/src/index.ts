/**
 * Theme-side <obsidian-graph> web component (Lit).
 *
 * Usage in a Halo theme template:
 *   <obsidian-graph mode="local" post="post-name" depth="2"></obsidian-graph>
 *
 * Attributes:
 *   mode           full | local | nodes (default: full)
 *   post           root post name for local mode
 *   nodes          comma-separated post names for nodes mode
 *   depth          BFS depth for local/nodes mode (1-5, default: 1)
 *   theme          auto (default) | light | dark; legacy dark="true|false" remains supported
 *   show-labels    draw node labels (default: true)
 *   show-arrows    draw direction arrows on wiki edges (default: false)
 *   show-broken    include unresolved links (default: false)
 *   show-taxonomy  include category/tag hubs (default: true, opt-out with show-taxonomy="false")
 *   endpoint       override of the public graph API URL
 *   clickable      open post permalink on click (default: true, opt-out with clickable="false")
 *   height         container height in px (default: 0 = CSS variable / 420px)
 *   width          container width in percent, 20-100 (default: 0 = full width)
 *   align          left | center | right, used when width < 100 (default: center)
 *
 * CSS custom properties:
 *   --obsidian-graph-height  container height (default: 420px)
 *   --obsidian-graph-border  frame border color (light: #e2e8f0; dark: transparent)
 *   Color overrides and theme integration: docs/theme-integration.md
 */
import {
  GRAPH_MIN_WIDTH,
  GRAPH_MIN_HEIGHT,
  normalizeGraphHeight,
  normalizeGraphWidth,
  normalizeGraphAlignment,
} from '../../src/shared/graph-renderer/embed-size'
import { LitElement, css, html, nothing } from 'lit'
import { GraphRenderer } from '../../src/shared/graph-renderer/renderer'
import {
  normalizeTheme,
  observeGraphTheme,
  readGraphTheme,
  resolveDark,
  systemPrefersDark,
} from '../../src/shared/graph-renderer/theme-controller'
import type { GraphPayload } from '../../src/shared/graph-renderer/types'
import { graphAction, graphActionStyles } from './graph-actions'

const DEFAULT_ENDPOINT = '/apis/api.obsidian-core.halo.run/v1alpha1/graph'

function boolWithDefault(defaultValue: boolean) {
  return (value: string | null): unknown => (value === null ? defaultValue : value !== 'false')
}

export class ObsidianGraphElement extends LitElement {
  static properties = {
    mode: { type: String },
    post: { type: String },
    nodes: { type: String },
    depth: { type: Number },
    dark: { type: String },
    theme: { type: String },
    currentPost: { type: String, attribute: 'data-current-post' },
    showLabels: {
      type: Boolean,
      attribute: 'show-labels',
      converter: boolWithDefault(true),
    },
    showArrows: {
      type: Boolean,
      attribute: 'show-arrows',
      converter: boolWithDefault(false),
    },
    showBroken: {
      type: Boolean,
      attribute: 'show-broken',
      converter: boolWithDefault(false),
    },
    showTaxonomy: {
      type: Boolean,
      attribute: 'show-taxonomy',
      converter: boolWithDefault(true),
    },
    endpoint: { type: String },
    clickable: { type: Boolean, converter: boolWithDefault(true) },
    height: { type: Number },
    width: { type: Number },
    align: { type: String },
  }

  declare mode: string

  declare post: string

  declare nodes: string

  declare depth: number

  declare dark: string | null

  declare theme: string | null

  declare currentPost: string

  declare showLabels: boolean

  declare showArrows: boolean

  declare showBroken: boolean

  declare showTaxonomy: boolean

  declare endpoint: string

  declare clickable: boolean

  declare height: number

  declare width: number

  declare align: string

  private renderer: GraphRenderer | null = null

  private status: 'loading' | 'ready' | 'forbidden' | 'error' = 'loading'

  private errorMessage = ''

  private container: HTMLElement | null = null

  private controller: AbortController | null = null

  private stopTheme: (() => void) | null = null
  private payload: GraphPayload | null = null
  private settingsOpen = false
  private groups = false
  private keyword = ''

  private displayOptions() {
    const dark = resolveDark(this, normalizeTheme(this.theme, this.dark), systemPrefersDark())
    return {
      dark,
      theme: readGraphTheme(this, dark),
      showLabels: this.showLabels,
      showArrows: this.showArrows,
      showBroken: this.showBroken,
      showTaxonomy: this.showTaxonomy,
      showCategories: this.showTaxonomy,
      showTags: this.showTaxonomy,
      showGroups: this.groups,
    }
  }

  private syncTheme = (): void => {
    this.renderer?.setOptions(this.displayOptions())
    this.requestUpdate()
  }

  static styles = css`
    :host {
      display: block;
      position: relative;
      box-sizing: border-box;
      /* Never collapse in shrink-to-fit parents (flex/grid items): percentage
         min-width cannot resolve there and the sigma canvas would fall back
         to its 300x150 default and get clipped. */
      width: 100%;
      min-width: min(320px, 100%);
      max-width: 100%;
      min-height: 300px;
      height: var(--obsidian-graph-height, 420px);
      border-radius: var(--ui-radius-lg, 8px);
      overflow: hidden;
    }
    .stage {
      position: absolute;
      inset: 0;
      display: block;
      width: auto;
      height: auto;
      overflow: hidden;
      touch-action: none;
    }
    /* Keep Sigma's absolutely positioned render layers anchored to the full
       stage; inherited theme positioning rules must not shift the viewport. */
    .stage > canvas,
    .stage > .sigma-mouse {
      left: 0;
      top: 0;
    }
    .overlay {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      gap: 8px;
      font:
        13px/1.6 -apple-system,
        'PingFang SC',
        'Microsoft YaHei',
        sans-serif;
      color: var(--graph-text);
      background: var(--graph-bg);
      text-align: center;
      padding: 16px;
    }
    .frame {
      width: 100%;
      height: 100%;
      position: relative;
      overflow: hidden;
      color: var(--graph-text);
      background: var(--graph-bg);
      border-radius: inherit;
    }
    /* Overlay the frame so canvas coordinates and picking dimensions do not change. */
    .frame::after {
      content: '';
      position: absolute;
      inset: 0;
      z-index: 4;
      box-sizing: border-box;
      border: 1px solid var(--obsidian-graph-border, var(--graph-frame-border));
      border-radius: inherit;
      pointer-events: none;
    }
    input,
    select {
      font: inherit;
    }
    input:focus-visible,
    select:focus-visible {
      outline: 2px solid var(--ui-color-ring, var(--graph-accent));
      outline-offset: 2px;
    }
    .settings {
      position: absolute;
      z-index: 2;
      box-sizing: border-box;
      right: 68px;
      top: 12px;
      width: min(220px, calc(100% - 80px));
      max-height: calc(100% - 24px);
      overflow-y: auto;
      padding: 12px;
      border: 1px solid var(--ui-color-border, var(--graph-tool-border));
      border-radius: var(--ui-radius-lg, 8px);
      background: var(--ui-color-surface-elevated, var(--graph-bg));
      color: var(--ui-color-foreground, var(--graph-text));
      box-shadow: var(--ui-shadow-lg, 0 5px 20px #0002);
      font: 12px/1.6 sans-serif;
      display: grid;
      gap: 10px;
    }
    .settings-title {
      margin: 0;
      color: var(--ui-color-foreground, var(--graph-tool-active));
      font-size: 12px;
      font-weight: 600;
    }
    label {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    input[type='checkbox'] {
      margin: 0;
      accent-color: var(--ui-color-primary, var(--graph-accent));
    }
    input[type='search'] {
      min-width: 0;
      border: 1px solid var(--ui-color-input, #8884);
      border-radius: var(--ui-radius-sm, 4px);
      padding: 6px;
      background: var(--ui-color-surface, transparent);
      color: inherit;
    }
    select {
      min-width: 0;
      max-width: 140px;
      padding: 4px 6px;
      border: 1px solid var(--ui-color-border, var(--graph-tool-border));
      border-radius: var(--ui-radius-sm, 4px);
      background: var(--ui-color-surface, var(--graph-bg));
      color: var(--ui-color-foreground, var(--graph-tool-active));
      color-scheme: inherit;
    }
    .theme-hint {
      margin: 0;
      font-size: 11px;
      line-height: 1.6;
    }
    .notice {
      position: absolute;
      left: 10px;
      bottom: 8px;
      font: 11px/1.5 sans-serif;
    }
    ${graphActionStyles}
  `

  constructor() {
    super()
    this.mode = 'full'
    this.post = ''
    this.nodes = ''
    this.depth = 1
    this.dark = null
    this.theme = null
    this.currentPost = ''
    this.showLabels = true
    this.showArrows = false
    this.showBroken = false
    this.showTaxonomy = true
    this.endpoint = DEFAULT_ENDPOINT
    this.clickable = true
    this.height = 0
    this.width = 0
    this.align = ''
  }

  connectedCallback(): void {
    super.connectedCallback()
    this.stopTheme = observeGraphTheme(this, this.syncTheme)
    void this.updateComplete.then(() => {
      if (this.isConnected && this.hasUpdated && !this.controller) void this.load()
    })
  }

  disconnectedCallback(): void {
    super.disconnectedCallback()
    this.controller?.abort()
    this.controller = null
    this.stopTheme?.()
    this.stopTheme = null
    this.renderer?.destroy()
    this.renderer = null
  }

  protected updated(changed: Map<string, unknown>): void {
    const reloadKeys = [
      'mode',
      'post',
      'nodes',
      'depth',
      'showBroken',
      'showTaxonomy',
      'endpoint',
      'currentPost',
    ]
    if (reloadKeys.some((key) => changed.has(key))) {
      void this.load()
    }
    if (['theme', 'dark', 'showLabels', 'showArrows'].some((key) => changed.has(key))) {
      this.syncTheme()
    }
    if (['height', 'width', 'align'].some((key) => changed.has(key))) {
      this.applySizing()
    }
  }

  /**
   * Apply height/width/align attributes to the host element. Inline styles
   * emitted by the editor's renderHTML take precedence when already present.
   */
  private applySizing(): void {
    this.style.minWidth = `min(${GRAPH_MIN_WIDTH}px, 100%)`
    this.style.maxWidth = '100%'
    this.style.minHeight = `${GRAPH_MIN_HEIGHT}px`
    if (this.hasAttribute('height') || this.height !== 0) {
      this.style.height = `${normalizeGraphHeight(this.height)}px`
    }
    if (this.hasAttribute('width') || this.width !== 0) {
      this.style.width = `${normalizeGraphWidth(this.width)}%`
    }
    const align = normalizeGraphAlignment(this.align)
    this.style.marginLeft = align === 'left' ? '0' : 'auto'
    this.style.marginRight = align === 'right' ? '0' : 'auto'
  }

  private query(): string {
    const mode =
      this.dataset.mode && !this.hasAttribute('mode') ? this.dataset.mode : this.mode || 'full'
    const post = this.post || this.dataset.post || this.currentPost
    const nodes = this.nodes || this.dataset.nodes || ''
    if (mode === 'local' && !post)
      throw new Error('局部图谱需要中心文章，请在文章中发布或指定 post')
    if (mode === 'nodes' && !nodes.trim()) throw new Error('请选择局部图谱中的文章')
    if (!['full', 'local', 'nodes'].includes(mode)) throw new Error('未知图谱模式')
    const params = new URLSearchParams({ mode })
    if (post) params.set('post', post)
    if (nodes) params.set('nodes', nodes)
    params.set(
      'depth',
      String(Math.min(Math.max(Number(this.dataset.depth || this.depth) || 1, 1), 5)),
    )
    params.set('showBroken', String(this.showBroken))
    params.set('showTaxonomy', String(this.showTaxonomy))
    const endpoint = new URL(this.endpoint || DEFAULT_ENDPOINT, document.baseURI)
    params.forEach((value, key) => endpoint.searchParams.set(key, value))
    return endpoint.href
  }

  private async load(): Promise<void> {
    if (!this.isConnected) {
      return
    }
    this.controller?.abort()
    const controller = new AbortController()
    this.controller = controller
    this.status = 'loading'
    this.errorMessage = ''
    this.requestUpdate()
    try {
      const response = await fetch(this.query(), {
        signal: controller.signal,
        credentials: 'omit',
      })
      if (controller.signal.aborted) return
      if (response.status === 403) {
        this.renderer?.destroy()
        this.renderer = null
        this.payload = null
        this.status = 'forbidden'
        this.requestUpdate()
        return
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const payload = (await response.json()) as GraphPayload
      if (controller.signal.aborted) {
        return
      }
      await this.updateComplete
      if (controller.signal.aborted || !this.isConnected) return
      this.payload = payload
      this.applyPayload(payload)
      this.status = 'ready'
    } catch (error) {
      if (controller.signal.aborted) {
        return
      }
      this.status = 'error'
      this.errorMessage = error instanceof Error ? error.message : String(error)
    }
    this.requestUpdate()
  }

  private applyPayload(payload: GraphPayload): void {
    if (!this.container) {
      return
    }
    if (!this.renderer) {
      this.renderer = new GraphRenderer(this.container, {
        ...this.displayOptions(),
        onSelect: (node) => {
          if (this.clickable === false || !node) {
            return
          }
          if (node.type === 'post' && node.permalink) {
            const target = new URL(node.permalink, document.baseURI)
            if (target.protocol === 'http:' || target.protocol === 'https:') {
              window.open(target.href, '_blank', 'noopener')
            }
          }
        },
      })
    }
    this.renderer.setData(payload, this.displayOptions())
    this.renderer.setHighlight(this.keyword)
  }

  protected render() {
    const { theme, dark } = this.displayOptions()
    const themeMode = normalizeTheme(this.theme, this.dark)
    const unavailable = this.status !== 'ready' || !this.payload || !this.renderer
    const frameStyle = [
      `color-scheme:${dark ? 'dark' : 'light'}`,
      `--graph-bg:${theme.background}`,
      `--graph-text:${theme.label}`,
      `--graph-accent:${theme.focusNode}`,
      `--graph-frame-border:${dark ? 'transparent' : 'var(--ui-color-border, #e2e8f0)'}`,
      `--graph-tool-bg:var(--ui-color-surface-elevated, ${dark ? '#171717e6' : '#ffffffe6'})`,
      `--graph-tool-border:var(--ui-color-border, ${dark ? '#ffffff1a' : '#0f172a14'})`,
      `--graph-tool-color:var(--ui-color-foreground-muted, ${dark ? '#d1d5db' : '#6b7280'})`,
      `--graph-tool-active:var(--ui-color-foreground, ${dark ? '#f3f4f6' : '#1f2937'})`,
      `--graph-tool-hover:var(--ui-color-surface-hover, ${dark ? '#ffffff1a' : '#f3f4f6'})`,
    ].join(';')
    return html`
      <div
        class="frame"
        style=${frameStyle}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === 'Escape' && this.settingsOpen) {
            this.settingsOpen = false
            this.requestUpdate()
            this.renderRoot.querySelector<HTMLButtonElement>('[aria-label="图谱设置"]')?.focus()
          }
        }}
      >
        <div class="stage" part="canvas"></div>
        <div class="controls controls-main" role="group" aria-label="图谱工具栏">
          ${graphAction('refresh', '刷新图谱', () => void this.load(), {
            disabled: this.status === 'loading',
            busy: this.status === 'loading',
          })}
          ${graphAction(
            'settings',
            '图谱设置',
            () => {
              this.settingsOpen = !this.settingsOpen
              this.requestUpdate()
            },
            { expanded: this.settingsOpen },
          )}
          ${graphAction('replay', '播放关系图谱生成动画', () => this.renderer?.replay(), {
            disabled: unavailable,
          })}
        </div>
        <div class="controls controls-viewport" role="group" aria-label="图谱视图操作">
          ${graphAction('zoomIn', '放大', () => this.renderer?.zoomBy(1.25), { disabled: unavailable })}
          ${graphAction('zoomOut', '缩小', () => this.renderer?.zoomBy(0.8), { disabled: unavailable })}
          ${graphAction('refresh', '重置视图', () => this.renderer?.resetViewport(), { disabled: unavailable })}
        </div>
        ${
          this.settingsOpen
            ? html`<section class="settings" aria-label="图谱设置">
                <h3 class="settings-title">显示设置</h3>
                <label
                  >主题模式<select
                    aria-label="图谱主题模式"
                    .value=${themeMode}
                    @change=${(event: Event) => {
                      this.theme = (event.target as HTMLSelectElement).value
                      this.dark = null
                    }}
                  >
                    <option value="auto" ?selected=${themeMode === 'auto'}>跟随主题</option>
                    <option value="light" ?selected=${themeMode === 'light'}>固定明亮</option>
                    <option value="dark" ?selected=${themeMode === 'dark'}>固定暗黑</option>
                  </select></label
                >
                ${
                  themeMode !== 'auto'
                    ? html`<p class="theme-hint">
                        当前图谱固定为${themeMode === 'dark' ? '暗黑' : '明亮'}，选择“跟随主题”可同步页面配色。本次切换仅影响当前浏览。
                      </p>`
                    : nothing
                }
                <input
                  type="search"
                  aria-label="搜索节点"
                  placeholder="搜索节点…"
                  .value=${this.keyword}
                  @input=${(e: Event) => {
                    this.keyword = (e.target as HTMLInputElement).value
                    this.renderer?.setHighlight(this.keyword)
                  }}
                />
                <label
                  >显示名称<input
                    type="checkbox"
                    .checked=${this.showLabels}
                    @change=${(e: Event) => {
                      this.showLabels = (e.target as HTMLInputElement).checked
                    }}
                /></label>
                <label
                  >显示箭头<input
                    type="checkbox"
                    .checked=${this.showArrows}
                    @change=${(e: Event) => {
                      this.showArrows = (e.target as HTMLInputElement).checked
                    }}
                /></label>
                <label
                  >分类与标签<input
                    type="checkbox"
                    .checked=${this.showTaxonomy}
                    @change=${(e: Event) => {
                      this.showTaxonomy = (e.target as HTMLInputElement).checked
                    }}
                /></label>
                <label
                  >分组颜色<input
                    type="checkbox"
                    .checked=${this.groups}
                    @change=${(e: Event) => {
                      this.groups = (e.target as HTMLInputElement).checked
                      this.syncTheme()
                    }}
                /></label>
              </section>`
            : nothing
        }
        ${this.status === 'ready' && this.payload?.truncated ? html`<div class="notice">节点数量已达上限，请缩小图谱范围</div>` : nothing}
        ${this.status === 'ready' && !this.payload?.nodes.length && !this.payload?.brokenNodes.length ? html`<div class="overlay">该范围内暂无公开文章</div>` : nothing}
        ${
          this.status === 'loading' && !this.renderer
            ? html`<div class="overlay">图谱加载中…</div>`
            : nothing
        }
        ${
          this.status === 'forbidden'
            ? html`<div class="overlay">
                关系图谱未开放匿名访问，请在插件设置中开启「开放主题端图谱」。
              </div>`
            : nothing
        }
        ${
          this.status === 'error'
            ? html`<div class="overlay">图谱加载失败：${this.errorMessage}</div>`
            : nothing
        }
      </div>
    `
  }

  protected firstUpdated(): void {
    this.container = this.renderRoot.querySelector('.stage')
  }
}

if (!customElements.get('obsidian-graph')) {
  customElements.define('obsidian-graph', ObsidianGraphElement)
}

declare global {
  interface HTMLElementTagNameMap {
    'obsidian-graph': ObsidianGraphElement
  }
}
