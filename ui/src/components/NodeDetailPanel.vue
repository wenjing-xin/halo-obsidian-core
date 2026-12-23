<script setup lang="ts">
import { IconClose, VButton, VCard, VTag } from '@halo-dev/components'
import { computed } from 'vue'
import type { GraphNode } from '../shared/graph-renderer/types'

const props = defineProps<{
  node: GraphNode | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'view-backlinks', node: GraphNode): void
  (e: 'open-post', node: GraphNode): void
}>()

const typeLabel: Record<string, string> = {
  post: '文章',
  category: '分类',
  tag: '标签',
}

const hasActions = computed(() => props.node?.type === 'post' && !props.node?.broken)
</script>

<template>
  <VCard
    v-if="node"
    class="absolute left-3 top-3 z-[5] w-80 max-w-[calc(100%_-_1.5rem)] shadow-lg"
    :body-class="['!p-3']"
  >
    <template #header>
      <div class="flex min-w-0 w-full items-center gap-2 px-3 py-2.5">
        <VTag
          :color="node.broken ? 'danger' : 'primary'"
          variant="soft"
          size="sm"
          class="!cursor-default"
        >
          {{ typeLabel[node.type] ?? node.type }}
        </VTag>
        <h3 class="m-0 min-w-0 flex-1 truncate text-sm font-semibold leading-5" :title="node.title">
          {{ node.title }}
        </h3>
        <VButton
          label="关闭详情"
          color="neutral"
          variant="ghost"
          size="xs"
          shape="circle"
          class="flex-none"
          @click="emit('close')"
        >
          <template #icon>
            <IconClose class="!h-4 !w-4" />
          </template>
        </VButton>
      </div>
    </template>

    <div class="flex flex-col gap-2 text-[13px]">
      <div class="flex items-baseline gap-2">
        <span class="w-11 flex-none text-xs text-foreground-muted">连接数</span>
        <span class="min-w-0 text-foreground">{{ node.degree }}</span>
      </div>

      <template v-if="node.type === 'post'">
        <div v-if="node.categories.length" class="flex items-baseline gap-2">
          <span class="w-11 flex-none text-xs text-foreground-muted">分类</span>
          <span class="flex flex-wrap gap-1">
            <VTag v-for="cat in node.categories" :key="cat" size="sm" variant="outline">
              {{ cat }}
            </VTag>
          </span>
        </div>
        <div v-if="node.tags.length" class="flex items-baseline gap-2">
          <span class="w-11 flex-none text-xs text-foreground-muted">标签</span>
          <span class="flex flex-wrap gap-1">
            <VTag v-for="tag in node.tags" :key="tag" size="sm" variant="outline">
              {{ tag }}
            </VTag>
          </span>
        </div>
      </template>

      <p
        v-if="node.broken"
        class="m-0 rounded-base bg-danger-soft p-2 text-xs leading-5 text-danger-strong"
      >
        该双链未解析到任何文章，请检查标题或创建对应文章。
      </p>
    </div>

    <template v-if="hasActions" #footer>
      <div class="flex gap-2">
        <VButton size="sm" @click="emit('view-backlinks', node)">反向链接</VButton>
        <VButton v-if="node.permalink" size="sm" @click="emit('open-post', node)">
          打开文章
        </VButton>
      </div>
    </template>
  </VCard>
</template>
