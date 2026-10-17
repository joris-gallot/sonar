<script setup lang="ts">
import type { ExceptionInfo } from './sentry'
import { computed, ref } from 'vue'

const props = defineProps<{ exception: ExceptionInfo, raised: boolean }>()

// Library frames are noise most of the time; the in-app ones tell the story.
const showAll = ref(false)
const hasInApp = computed(() => props.exception.frames.some(f => f.inApp))
const frames = computed(() => showAll.value || !hasInApp.value ? props.exception.frames : props.exception.frames.filter(f => f.inApp))
const hidden = computed(() => props.exception.frames.length - frames.value.length)
// The innermost in-app frame (where it broke) shows its code right away.
const firstInApp = computed(() => props.exception.frames.findIndex(f => f.inApp))
</script>

<template>
  <section class="min-w-0" :aria-label="`${exception.type} stack trace`">
    <p class="font-mono text-[13px] break-words">
      <span class="font-semibold">{{ exception.type }}</span>{{ exception.value ? `: ${exception.value}` : '' }}
    </p>
    <p v-if="!raised || exception.handled === false" class="mt-0.5 text-xs text-muted-foreground">
      {{ [!raised && 'Caused the error above.', exception.handled === false && `Not handled by the app (caught by ${exception.mechanism ?? 'the SDK'}).`].filter(Boolean).join(' ') }}
    </p>

    <p v-if="!exception.frames.length" class="mt-3 text-sm text-muted-foreground">
      No stack trace sent.
    </p>
    <ol v-else class="mt-3 divide-y overflow-hidden rounded-md border">
      <li v-for="(frame, i) in frames" :key="i" :class="!frame.inApp && 'bg-muted/40 text-muted-foreground'">
        <details :open="exception.frames.indexOf(frame) === firstInApp && !!frame.context">
          <summary class="flex cursor-pointer flex-wrap items-baseline gap-x-2 px-3 py-1.5 font-mono text-xs" :class="!frame.context && 'cursor-default'">
            <span :class="frame.inApp && 'font-medium text-foreground'">{{ frame.function ?? '<anonymous>' }}</span>
            <span class="min-w-0 break-all text-muted-foreground">
              {{ frame.file ?? '?' }}<template v-if="frame.line">:{{ frame.line }}</template><template v-if="frame.column">:{{ frame.column }}</template>
            </span>
          </summary>
          <pre v-if="frame.context" class="overflow-x-auto border-t bg-muted/60 py-1.5 font-mono text-xs leading-relaxed"><span
            v-for="row in frame.context"
            :key="row.line"
            class="block px-3"
            :class="row.current && 'bg-level-error/10 text-foreground'"
          ><span class="mr-3 inline-block w-10 text-right text-muted-foreground select-none">{{ row.line }}</span>{{ row.code }}</span></pre>
        </details>
      </li>
    </ol>
    <button v-if="hasInApp && (hidden > 0 || showAll)" type="button" class="mt-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" @click="showAll = !showAll">
      {{ showAll ? 'Hide library frames' : `Show ${hidden} library frame${hidden === 1 ? '' : 's'}` }}
    </button>
  </section>
</template>
