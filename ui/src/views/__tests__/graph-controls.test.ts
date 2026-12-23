import { afterEach, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
const calls = vi.hoisted(() => ({
  replay: vi.fn(),
  reindex: vi.fn().mockResolvedValue({ data: true }),
  hasPermission: vi.fn().mockReturnValue(true),
}))
vi.mock('@halo-dev/ui-shared', () => ({
  utils: { permission: { has: calls.hasPermission } },
}))
vi.mock('@halo-dev/components', () => {
  const icon = defineComponent({ setup: () => () => h('svg') })
  const button = defineComponent({
    setup:
      (_, { attrs, slots }) =>
      () =>
        h('button', attrs, [slots.icon?.(), slots.default?.()]),
  })
  const box = defineComponent({
    setup:
      (_, { slots }) =>
      () =>
        h('div', [slots.header?.(), slots.default?.()]),
  })
  const segmented = defineComponent({
    name: 'VSegmentedControl',
    props: ['modelValue', 'options'],
    emits: ['update:modelValue'],
    setup:
      (_, { slots }) =>
      () =>
        h('div', slots.default?.()),
  })
  return {
    VButton: button,
    IconRefreshLine: icon,
    VAlert: box,
    VEmpty: box,
    VLoading: box,
    VModal: box,
    VSwitch: box,
    VSegmentedControl: segmented,
  }
})
vi.mock('../../components/ObsidianGraphCanvas.vue', () => ({
  default: defineComponent({
    name: 'ObsidianGraphCanvas',
    props: { dark: Boolean },
    setup(props, { expose }) {
      expose({ replay: calls.replay })
      return () => h('div', { 'data-graph-dark': String(props.dark) })
    },
  }),
}))
vi.mock('../../components/NodeDetailPanel.vue', () => ({ default: { render: () => null } }))
vi.mock('../../components/BacklinksModal.vue', () => ({ default: { render: () => null } }))
vi.mock('../../api/obsidian', () => ({
  fetchConsoleGraph: vi.fn().mockResolvedValue({ data: { nodes: [], edges: [] } }),
  fetchCategoryOptions: vi.fn().mockResolvedValue([]),
  fetchTagOptions: vi.fn().mockResolvedValue([]),
  fetchSummary: vi.fn().mockResolvedValue({ data: { reindexing: false } }),
  reindexAll: calls.reindex,
}))
import GraphView from '../GraphView.vue'
let wrapper: ReturnType<typeof mount>
afterEach(() => {
  wrapper?.unmount()
  document.documentElement.removeAttribute('data-theme')
  document.body.className = ''
  document.body.innerHTML = ''
  vi.clearAllMocks()
})
it('starts collapsed and exposes uniformly sized standalone icon actions', async () => {
  calls.hasPermission.mockReturnValue(true)
  wrapper = mount(GraphView, {
    global: {
      stubs: { FormKit: true },
      directives: { tooltip: (el, binding) => el.setAttribute('data-tooltip', binding.value) },
    },
  })
  await flushPromises()
  expect(wrapper.find('aside').exists()).toBe(false)
  const refresh = wrapper.get('[aria-label="重新索引并刷新图谱"]')
  expect(refresh.element.tagName).toBe('DIV')
  expect(refresh.attributes('role')).toBe('button')
  // Collapsed state: icons are bare inside a vertical pill toolbar.
  expect(refresh.classes()).toContain('rounded-full')
  expect(refresh.classes()).toContain('h-9')
  expect(refresh.classes()).toContain('w-9')
  expect(refresh.classes()).toContain('[&>svg]:h-5')
  expect(refresh.element.parentElement?.className).toContain('rounded-full')
  expect(wrapper.findAll('[role="button"]')).toHaveLength(7)
  expect(refresh.element.querySelector('button')).toBeNull()
  expect(refresh.attributes('data-tooltip')).toBe('重新索引并刷新图谱')
  const play = wrapper.get('[aria-label="播放关系图谱生成动画"]')
  expect(play.text()).toBe('')
  expect(play.attributes('data-tooltip')).toBe('播放关系图谱生成动画')
  await play.trigger('click')
  expect(calls.replay).toHaveBeenCalled()
  await wrapper.get('[aria-label="图谱设置"]').trigger('click')
  expect(wrapper.find('aside').exists()).toBe(true)
  await wrapper.get('[aria-label="收起面板"]').trigger('click')
  expect(wrapper.find('aside').exists()).toBe(false)
})

it('only refreshes the graph for read-only users without calling the indexing endpoint', async () => {
  calls.hasPermission.mockReturnValue(false)
  wrapper = mount(GraphView, {
    global: { stubs: { FormKit: true }, directives: { tooltip: () => {} } },
  })
  await flushPromises()
  expect(wrapper.find('[aria-label="重新索引并刷新图谱"]').exists()).toBe(false)
  await wrapper.get('[aria-label="刷新图谱"]').trigger('click')
  await flushPromises()
  expect(calls.reindex).not.toHaveBeenCalled()
})

it('follows the Halo host appearance while allowing an explicit graph theme', async () => {
  document.documentElement.setAttribute('data-theme', 'dark')
  wrapper = mount(GraphView, {
    attachTo: document.body,
    global: { stubs: { FormKit: true }, directives: { tooltip: () => {} } },
  })
  await flushPromises()
  const canvas = () => wrapper.findComponent({ name: 'ObsidianGraphCanvas' })
  expect(canvas().props('dark')).toBe(true)

  document.documentElement.setAttribute('data-theme', 'light')
  await vi.waitFor(() => expect(canvas().props('dark')).toBe(false))

  await wrapper.get('[aria-label="图谱设置"]').trigger('click')
  wrapper.findComponent({ name: 'VSegmentedControl' }).vm.$emit('update:modelValue', 'dark')
  await flushPromises()
  expect(canvas().props('dark')).toBe(true)
})
