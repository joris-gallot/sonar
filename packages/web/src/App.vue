<script setup lang="ts">
import { useDark } from '@vueuse/core'

// Applies the saved (or system) theme on every page, including those without the app header.
useDark()
</script>

<template>
  <RouterView />
</template>
