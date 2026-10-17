<script setup lang="ts">
import { useDark } from '@vueuse/core'

// Applies the saved (or system) theme on every page, including those without the app header.
useDark()
</script>

<template>
  <RouterView />
  <!-- Room for the mobile tab bar, so the end of a page isn't hidden under it. -->
  <div v-if="!$route.meta.public" class="h-16 sm:hidden" aria-hidden="true" />
</template>
