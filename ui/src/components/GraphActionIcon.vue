<script setup lang="ts">
  import { computed } from 'vue'

  const props = withDefaults(
    defineProps<{
      label: string
      disabled?: boolean
      busy?: boolean
      /** Transparent background, for icons stacked inside a vertical pill bar. */
      bare?: boolean
    }>(),
    { disabled: false, busy: false, bare: false },
  )
  const emit = defineEmits<{ activate: [] }>()

  const btnClass = computed(() => {
    const base =
      'inline-flex h-9 w-9 flex-none items-center justify-center rounded-full p-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&>svg]:h-5 [&>svg]:w-5 [&>svg]:flex-none'
    const tone = props.bare
      ? 'bg-transparent text-foreground-secondary hover:bg-surface-hover hover:text-foreground'
      : 'bg-surface-fill text-foreground-muted hover:bg-surface-hover hover:text-foreground'
    const state = props.disabled ? 'cursor-default opacity-disabled' : 'cursor-pointer'
    return [base, tone, state]
  })
</script>

<template>
  <div
    v-tooltip="label"
    role="button"
    :tabindex="disabled ? -1 : 0"
    :aria-label="label"
    :aria-disabled="disabled"
    :aria-busy="busy"
    :class="btnClass"
    @click.stop="!disabled && emit('activate')"
    @keydown.enter.stop.prevent="!disabled && emit('activate')"
    @keydown.space.stop.prevent="!disabled && emit('activate')"
  >
    <slot />
  </div>
</template>
