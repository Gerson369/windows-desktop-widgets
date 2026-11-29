<script setup lang="ts">
import { computed } from 'vue'
import type { WeatherReading } from '../../main/weather-service'

const props = defineProps<{ reading: WeatherReading }>()
const forecastLow = computed(() => {
  const low = props.reading.days[0]?.low
  return typeof low === 'number' && Number.isFinite(low) ? `${Math.round(low)}°` : '—'
})
</script>

<template>
  <span class="weather-details">
    <span>体感 {{ Math.round(reading.apparent) }}°</span>
    <span>湿度 {{ reading.humidity }}%</span>
    <span>风速 {{ reading.wind }} km/h</span>
    <span title="预报最低气温">最低 {{ forecastLow }}</span>
  </span>
</template>

<style scoped>
.weather-details {
  display: grid;
  grid-template-columns: repeat(2, minmax(max-content, 1fr));
  gap: 3px 7px;
  white-space: nowrap;
}
</style>
