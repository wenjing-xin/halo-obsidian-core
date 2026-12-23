# Halo 2.28 插件适配指南

本文整理 Halo 插件升级到 **2.28.0** 时需要同步处理的版本、构建、样式隔离、组件 API、明暗模式和主题端适配项。其他 Halo 插件可以直接按清单逐项迁移。

官方依据：

- [样式与设计变量](https://docs.halo.run/developer-guide/plugin/basics/ui/styles)
- [API 变更日志](https://docs.halo.run/developer-guide/plugin/api-changelog)
- [UI 构建](https://docs.halo.run/developer-guide/plugin/basics/ui/build)
- [UI 基础组件](https://docs.halo.run/developer-guide/plugin/api-reference/ui/components/)

## 1. 版本与构建目标

1. 将 `plugin.yaml` 的最低版本提升到 `2.28.0`：

   ```yaml
   spec:
     requires: ">=2.28.0"
   ```

2. 对齐后端构建与本地运行版本：

   ```groovy
   dependencies {
     implementation platform('run.halo.tools.platform:plugin:2.28.0')
   }

   halo {
     version = '2.28'
   }
   ```

3. 将所有在用的 `@halo-dev/*` UI 包升级到 `2.28.x`，包括 `@halo-dev/components`、`@halo-dev/api-client`、`@halo-dev/ui-shared`、`@halo-dev/ui-plugin-bundler-kit` 和 `@halo-dev/design-tokens`。
4. Vite 项目继续从 `@halo-dev/ui-plugin-bundler-kit/vite` 导入 `viteConfig`，不要使用已在 2.27 移除的包根入口。
5. 输出保持 ESM。`requires: ">=2.28.0"` 通常可以自动推导，仍建议明确配置，便于检查清单：

   ```ts
   export default viteConfig({
     format: 'esm',
     targetHaloVersion: '2.28.0',
     vite: {},
   })
   ```

6. 生产构建后检查 `ui-plugin.json` 的 `format` 为 `esm`，并确认入口脚本不再出现 `require(`。

## 2. CSS 分层隔离

Halo 2.28 在 Console 和用户中心固定声明：

```css
@layer properties, theme, base, halo-plugins, components, utilities;
```

插件样式必须放入 `halo-plugins.<pluginId>` 或其子层。`<pluginId>` 对应 `plugin.yaml` 中的 `metadata.name`。例如本插件使用：

```css
@layer halo-plugins.obsidian-core {
  .my-card {
    color: var(--ui-color-foreground);
  }
}
```

### 必须遵守的边界

- 不要自行声明宿主的顶层 `@layer` 顺序。
- 不要使用 `:root`、`html`、`body`、`*` 编写会改变宿主页面的全局规则。
- 不要在插件里定义或覆盖宿主变量，包括 `--ui-*`、`--spacing`、`--font-*`、`--default-*`、`--color-*`、`--text-*`、`--radius-*` 和 `--shadow-*`。
- Vue 单文件组件的 `<style scoped>` 也不会自动分层，需要包进 `@layer`。
- `@property`、`@keyframes`、`@font-face` 属于全局命名空间，名称必须带插件前缀。例如 `obsidian-core-graph-action-spin`。
- 插件私有 CSS 变量也要带插件前缀，或只定义在插件自己的局部容器上。
- 确实需要压过宿主 `components` / `utilities` 层时，仅在插件界面范围内使用 `!` 修饰符，不要全局放宽选择器。

普通 CSS 文件可直接包裹。若使用 `@import`，`@import` 必须位于最上方，并显式指定插件层。

## 3. UnoCSS 与设计变量

### 新项目

新项目使用 `presetWind4`，并接入官方设计变量 preset：

```ts
import presetHaloDesignTokens from '@halo-dev/design-tokens/unocss'
import { defineConfig, presetWind4 } from 'unocss'

const pluginLayer = 'halo-plugins.<pluginId>'

export default defineConfig({
  presets: [
    presetWind4({
      variablePrefix: '<pluginId>-',
      dark: { dark: '[data-theme="dark"]' },
      preflights: { reset: false },
    }),
    presetHaloDesignTokens({ preset: 'wind4' }),
  ],
  outputToCssLayers: {
    cssLayerName: (layer) =>
      layer === 'default' ? pluginLayer : `${pluginLayer}.${layer}`,
  },
})
```

### 存量 Wind3 项目

`presetWind3` 不提供 Wind4 的 theme preflight，适合先完成 2.28 兼容、避免同时迁移整套工具类的项目：

```ts
import presetHaloDesignTokens from '@halo-dev/design-tokens/unocss'
import { defineConfig, presetWind3 } from 'unocss'

const pluginLayer = 'halo-plugins.<pluginId>'

export default defineConfig({
  presets: [
    presetWind3({
      variablePrefix: '<pluginId>-',
      dark: { dark: '[data-theme="dark"]' },
      preflight: false,
    }),
    presetHaloDesignTokens(),
  ],
  outputToCssLayers: {
    cssLayerName: (layer) =>
      layer === 'default' ? pluginLayer : `${pluginLayer}.${layer}`,
  },
})
```

UnoCSS 66 的 Wind3 关闭 reset 属性名是 `preflight`；部分 Halo 文档采用较新版本的 `preflights.reset` 写法。以项目实际安装版本的 TypeScript 类型为准。

### Tailwind CSS v4

Tailwind 入口应使用 `@reference` 提供编译上下文，只输出用到的 utilities，不输出宿主 theme 与 preflight：

```css
@reference "tailwindcss";
@import "tailwindcss/utilities.css" layer(halo-plugins.<pluginId>.utilities);
@source "./**/*.{vue,ts,tsx}";
@import "@halo-dev/design-tokens/tailwind.css";
```

不要执行 `@import "tailwindcss"`，也不要引入 `@halo-dev/design-tokens/tokens.css` 或 `base.css`。宿主已经在运行时注入对应变量。

## 4. 语义化工具类与变量

优先使用语义 token，不写死十六进制颜色和灰阶类。Halo 2.28 不包含旧灰阶调色板映射，`text-gray-500` 一类工具类不会跟随外观或 UITheme。

| 用途 | 工具类 | CSS 变量 |
| --- | --- | --- |
| 页面背景 | `bg-background` | `--ui-color-background` |
| 卡片、输入框表面 | `bg-surface` | `--ui-color-surface` |
| 静态次级表面 | `bg-surface-subtle` | `--ui-color-surface-subtle` |
| 静态弱化层 | `bg-surface-muted` | `--ui-color-surface-muted` |
| 浮层表面 | `bg-surface-elevated` | `--ui-color-surface-elevated` |
| 正文 | `text-foreground` | `--ui-color-foreground` |
| 次要文字 | `text-foreground-secondary` | `--ui-color-foreground-secondary` |
| 辅助说明 | `text-foreground-muted` | `--ui-color-foreground-muted` |
| 装饰、禁用图标 | `text-foreground-subtle` | `--ui-color-foreground-subtle` |
| 分隔线 | `border-border` | `--ui-color-border` |
| 控件边框 | `border-input` | `--ui-color-input` |
| 焦点环 | `ring-ring` | `--ui-color-ring` |
| 卡片圆角 | `rounded-base` | `--ui-radius` |

语义色包括 `primary`、`neutral`、`danger`、`success`、`warning` 和 `info`。实心背景使用 `*-foreground` 配对文字；浅色底使用 `*-soft`，其上的彩色文字使用 `*-strong`。

交互状态要区分：

- 悬停：`bg-surface-hover`
- 持续选中：`bg-surface-selected`
- 按下：`bg-surface-pressed`
- 非交互填充：`bg-surface-fill`
- 禁用：`opacity-disabled`

控件和标签尺寸优先使用 `h-control-*`、`px-control-x-*`、`text-control-*`、`h-tag-*` 等 token。可以在同一插件页面根容器内局部覆盖 `--ui-color-*`、`--ui-radius-*`，不要挂到 `:root`。

## 5. 内置组件 API 迁移

Halo 2.28 统一了颜色、变体、形状和受控弹层语义。旧属性部分仍保留兼容并输出开发期警告，计划在 2.31 移除，应尽快迁移。

### VButton

```vue
<!-- 旧 -->
<VButton type="secondary" ghost>取消</VButton>
<VButton circle><IconClose /></VButton>

<!-- 新 -->
<VButton color="neutral" variant="outline">取消</VButton>
<VButton color="neutral" variant="ghost" shape="circle" label="关闭" />
```

- `type` → `color`
- `ghost` → `variant="ghost"`
- `circle` → `shape="circle"`
- 只有图标时补充 `label`；组件会将其用于无障碍名称。
- `secondary` 语义迁移为 `neutral`，不要继续使用已移除的 `secondary` 颜色。

### VTag

- `theme` → `color`
- 自定义颜色使用 `customColor` 或 `style`
- 依赖点击的标签显式设置 `clickable`
- 默认尺寸调整为 `md`，紧凑区域显式使用 `size="sm"`

```vue
<VTag color="primary" variant="soft" size="sm">文章</VTag>
<VTag color="danger" variant="soft" size="sm">待修复</VTag>
```

### VAlert、VStatusDot、VTabbar

- `VAlert`：`type` → `color`；默认外观为浅色底。
- `VStatusDot`：`state` → `color`；不要依赖已移除的 `processing`。
- `VTabs` / `VTabbar`：`type` → `variant`，例如 `variant="outline"`。

### 受控弹层

`VModal`、`VDialog`、`VDrawer`、`VPopover`、`VDropdown` 等组件只要传入了受控状态，就不会再自行改写状态，而是发出 `update:*`。只监听 `@close` 会导致二次打开失败。

```vue
<!-- 错误：只监听了 close -->
<VModal :visible="open" @close="open = false" />

<!-- 正确：监听完整的 v-model 状态 -->
<VModal v-model:visible="open" />

<!-- 若确实需要手动接管 -->
<VModal :visible="open" @update:visible="open = $event" />
```

还要注意：

- `VDropdown` 默认触发方式改为 `click`。
- `VTooltip` 不再支持 `click`、`pointer` 和 `touch` 触发；需要点击展开的浮层改用 `VPopover`。
- `VCard` 的边框使用 ring；需要裁切内容时谨慎使用 `overflow-hidden`，避免切掉 1px 边框。
- 页面结构优先使用 `VPageShell` + `VPageHeader`；列表与表单优先复用 `VTable`、`VEntity`、`VSegmentedControl`、`VDrawer`、`VPopover` 等官方组件。

## 6. 明暗模式与 UITheme

Halo 2.28 的外观由根元素 `data-theme="light|dark"` 表示。控制台主题（UITheme）改变的是 `--ui-*` 变量，不一定改变主题名称。因此：

- 使用语义工具类或 `--ui-color-*` 的 UI 会自动跟随外观和 UITheme。
- 只监听 `data-theme`，不要依赖固定的 `data-theme-preset` 名称。
- UnoCSS 的 `dark` 变体需要映射到 `[data-theme="dark"]`。
- 不要使用 `.dark` 作为唯一选择器，除非主题端明确使用该 Class。
- 组件内部通过 Canvas、WebGL 或第三方库读取具体颜色时，需要监听 `data-theme`、Class 与系统配色变化，在变化后重新计算颜色。
- 卸载组件时清理 `MutationObserver` 和 `matchMedia` 监听器。

插件在 Console 中用于页面外壳的颜色应始终跟随 Halo 宿主。图谱等需要独立画布调色板的功能，可以提供“自动 / 明亮 / 暗黑”选项：自动模式跟随宿主，显式模式只控制该画布。

## 7. 主题端与 Shadow DOM 组件

主题端 Web Component 无法像 Console 页面那样直接继承 UnoCSS 工具类，建议采用令牌优先的回退链：

```css
.toolbar {
  color: var(--ui-color-foreground-muted, #6b7280);
  background: var(--ui-color-surface-elevated, #ffffff);
  border-color: var(--ui-color-border, #e2e8f0);
  border-radius: var(--ui-radius-lg, 8px);
  box-shadow: var(--ui-shadow-lg, 0 5px 20px rgb(0 0 0 / 0.13));
}
```

这样在 Halo 2.28 主题中自动跟随设计变量，在独立文档站或未注入 token 的旧主题中仍保留原始配色。需要保留插件自身品牌变量的覆盖顺序：

1. 插件公开变量，例如 `--obsidian-graph-bg`
2. 第三方插件兼容变量，例如超链接编辑器的 `--halo-hyperlink-card-inline-*`
3. Halo 语义变量 `--ui-*`
4. 插件默认色值

如果主题端的配色同时受页面主题 Class 和显式组件主题影响，组件应监听祖先属性变化，并在 `theme="auto"` 时跟随；显式 `light` / `dark` 则固定外观。

静态发布内容中的普通自定义标签还需要一份普通 CSS 回退，以处理未执行脚本或 Shadow DOM 尚未升级时的展示。该 CSS 同样要放入插件层。

## 8. 构建后审计

执行项目自己的类型检查、单测和完整构建，然后检查最终 CSS 与清单：

```bash
rg -n '@layer' ui/build/dist --glob '*.css'
rg -n ':root|^html|^body|^\*' ui/build/dist --glob '*.css'
rg -n '@property|@keyframes|@font-face' ui/build/dist --glob '*.css'
rg -n 'require\(' ui/build/dist --glob '*.js'
cat ui/build/dist/ui-plugin.json
```

检查清单：

- 所有 `@layer` 名称均以 `halo-plugins.<pluginId>` 开头。
- 普通规则不在层外；只有带前缀的全局 at-rule 位于层外。
- 没有 `:root`、`html`、`body`、`*` 宿主覆盖规则。
- 没有定义宿主 `--ui-*`、`--spacing`、`--font-*`、`--text-*`、`--radius-*` 等变量。
- `@property`、`@keyframes`、`@font-face` 名称带插件前缀。
- `ui-plugin.json` 中 `format` 为 `esm`，入口脚本没有 `require(`。
- 打包后的 JAR 同时包含 `ui-plugin.json`、入口脚本、启动样式和异步 chunks。

最后在真实 Halo 2.28 实例中安装打包后的 JAR，检查：

- 插件状态为 `STARTED`，控制台无资源加载和版本兼容错误。
- 桌面与窄屏无横向溢出。
- 在用户菜单切换明暗外观，并切换可用 UITheme，插件页面、浮层、输入框和画布颜色即时变化。
- 受控弹层、下拉、提示、编辑器和主题端组件可以正常打开和关闭。

单测和静态构建不能替代真实实例上的视觉与交互确认。
