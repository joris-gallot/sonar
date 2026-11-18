import type { Ref, WatchSource } from 'vue'
import { watch } from 'vue'

// A pane that scrolls on its own keeps its offset across route changes, unlike the window.
export function useScrollTopOn(el: Readonly<Ref<HTMLElement | null>>, source: WatchSource) {
  watch(source, () => el.value?.scrollTo({ top: 0 }), { flush: 'post' })
}
