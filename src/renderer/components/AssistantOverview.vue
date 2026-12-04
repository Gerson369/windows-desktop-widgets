<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import type {AppData} from '../../main/types'
import type {WeatherReading} from '../../main/weather-service'
import type {Metrics} from '../../main/device-metrics'
import {toolbox} from '../toolbox'
import {weatherDescription} from '../weather-description'
import { almanacDateKey, dailyAlmanac } from '../almanac'
import AssistantIcon from './AssistantIcon.vue'
import WeatherDetails from './WeatherDetails.vue'

const dateFormatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
const props=defineProps<{data:AppData;active:string}>()
const emit=defineEmits<{select:[id:'clock'|'weather'|'devices']}>()
const now=ref(Date.now()),weather=ref<WeatherReading|null>(null),metrics=ref<Metrics|null>(null)
const weatherError=ref(''),metricsError=ref('')
const city=computed(()=>props.data.suite.cities[0])
const cityName = computed(() => city.value?.name.split(' · ')[0] || '添加城市')
const zone=computed(()=>props.data.suite.timeZones[0] || Intl.DateTimeFormat().resolvedOptions().timeZone)
const timeFormatter = computed(() => new Intl.DateTimeFormat('zh-CN', { timeZone: zone.value, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }))
const time = computed(() => timeFormatter.value.format(now.value))
const dateKey = computed(() => almanacDateKey(now.value, zone.value))
const date = computed(() => dateKey.value ? dateFormatter.format(new Date(dateKey.value + 'T00:00:00Z')) : '')
const almanac = computed(() => dailyAlmanac(dateKey.value))
let alive=true,generation=0
let clockTimer:ReturnType<typeof setInterval>|undefined,weatherTimer:ReturnType<typeof setInterval>|undefined,metricTimer:ReturnType<typeof setInterval>|undefined
async function refreshWeather(){const id=city.value?.id,current=++generation;weatherError.value='';if(!id){weather.value=null;return}try{const next=await toolbox.suite.weather(id);if(alive && current===generation)weather.value=next}catch{if(alive && current===generation){weather.value=null;weatherError.value='天气暂不可用'}}}
async function refreshMetrics(){try{const next=await toolbox.suite.metrics();if(alive){metrics.value=next;metricsError.value=''}}catch{if(alive)metricsError.value='设备数据暂不可用'}}
const percent=(value:number|null|undefined)=>value==null?'—':`${value.toFixed(1)}%`
const speed=(value:number|null|undefined)=>value==null?'—':value>=1048576?`${(value/1048576).toFixed(1)}M/s`:`${(value/1024).toFixed(0)}K/s`
watch(()=>city.value?.id,()=>{weather.value=null;void refreshWeather()})
onMounted(()=>{void refreshWeather();void refreshMetrics();clockTimer=setInterval(()=>now.value=Date.now(),1000);weatherTimer=setInterval(()=>void refreshWeather(),15*60000);metricTimer=setInterval(()=>void refreshMetrics(),10000)})
onBeforeUnmount(()=>{alive=false;generation++;clearInterval(clockTimer);clearInterval(weatherTimer);clearInterval(metricTimer)})
</script>
<template>
<section class="assistant-overview" aria-label="时间天气与设备信息">
  <button id="overview-clock" class="overview-clock" :aria-pressed="active==='clock'" aria-label="查看今日宜忌和设置时区" aria-describedby="overview-date" @click="emit('select','clock')">
    <strong>{{time}}</strong>
    <span id="overview-date" class="overview-date">{{date}}</span>
    <span v-if="almanac" class="almanac-summary">
      <span class="almanac-summary-item"><b>宜</b><span>{{ almanac.yi[0] ?? '—' }}</span></span>
      <span class="almanac-summary-item"><b>忌</b><span>{{ almanac.ji[0] ?? '—' }}</span></span>
    </span>
  </button>
  <button id="overview-weather" class="overview-weather" :aria-pressed="active==='weather'" aria-label="查看和更换天气城市" @click="emit('select','weather')">
    <span class="weather-main">
      <AssistantIcon name="weather"/><b :title="cityName">{{cityName}}</b>
      <strong v-if="weather">{{Math.round(weather.temperature)}}°</strong>
      <small v-if="weather" class="weather-condition" :title="weatherDescription(weather.code)">{{weatherDescription(weather.code)}}</small>
      <small v-if="weather?.stale" title="更新失败，显示上次的天气读数">缓存</small>
    </span>
    <WeatherDetails v-if="weather" :reading="weather"/>
    <small v-else class="weather-placeholder">{{weatherError || (city?'正在读取天气…':'点击选择城市')}}</small>
  </button>
  <button id="overview-devices" class="overview-devices" :aria-pressed="active==='devices'" aria-label="查看设备读数" :title="metricsError || '点击查看设备详情'" @click="emit('select','devices')">
    <span class="device-stat device-cpu"><span>CPU</span><b>{{percent(metrics?.cpu)}}</b></span>
    <span class="device-stat device-memory"><span>内存</span><b>{{metrics?`${(metrics.memoryUsed/1073741824).toFixed(1)}/${(metrics.memoryTotal/1073741824).toFixed(1)}G`:'—'}}</b></span>
    <span class="device-stat device-gpu"><span>GPU</span><b>{{percent(metrics?.gpu)}}</b></span>
    <span class="network"><span class="network-rate" :aria-label="`下载速度 ${speed(metrics?.down)}`"><span aria-hidden="true">↓</span><b>{{speed(metrics?.down)}}</b></span><span class="device-batteries"><span v-for="battery in metrics?.batteries" :key="battery.name" :title="`${battery.name} ${battery.percent}%`">{{battery.name}} {{battery.percent}}% </span></span><span class="network-rate" :aria-label="`上传速度 ${speed(metrics?.up)}`"><span aria-hidden="true">↑</span><b>{{speed(metrics?.up)}}</b></span></span>
  </button>
</section>
</template>
<style scoped>
.assistant-overview {
  --overview-row-gap: 3px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
  gap: 8px 12px;
  padding: 8px 12px;
  flex: 0 0 auto;
}
.assistant-overview button{min-width:0;padding:4px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left;border-radius:8px}
.assistant-overview button:hover,.assistant-overview button[aria-pressed=true]{background:#b5e3ef0b}
.assistant-overview button:focus-visible{outline:2px solid #a4dbb6;outline-offset:2px}
.overview-clock,.overview-weather{display:grid;grid-template-rows:32px repeat(2,16px);row-gap:var(--overview-row-gap);align-items:center}
.overview-clock strong{font:600 clamp(20px,6.2vw,28px)/1.15 'Segoe UI','Microsoft YaHei UI',sans-serif;letter-spacing:-.4px;color:#e6f6f5;font-variant-numeric:tabular-nums;white-space:nowrap}
.overview-date,.almanac-summary{font-size:10px;line-height:16px;color:#c9d6d0}
.overview-date{white-space:nowrap}
.almanac-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.almanac-summary-item{display:flex;align-items:baseline;gap:3px;min-width:0;white-space:nowrap}
.almanac-summary-item>b{font-weight:600;color:#b8e1ca}
.almanac-summary-item+span>b{color:#ebc2ad}
.almanac-summary-item>span{overflow:hidden;text-overflow:ellipsis}
.weather-main{display:flex;align-items:center;gap:4px;min-width:0}
.weather-main svg{width:18px;height:18px;flex:0 0 auto;color:#b7e2e8}
.weather-main b{min-width:2em;font-size:11px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.weather-main strong{font:500 20px/1 Consolas,monospace;color:#c2edf1}
.weather-main small{font-size:9px;white-space:nowrap}
.weather-condition{min-width:2em;overflow:hidden;text-overflow:ellipsis}
.weather-details{grid-row:2 / 4;align-self:stretch;align-items:center;row-gap:var(--overview-row-gap);font-size:9px;color:#c3d4d5}
.weather-placeholder{font-size:9px;color:#c3d4d5}
.overview-devices{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr) minmax(0,1fr);gap:5px 9px;border-top:1px solid var(--widget-outline,#b6e7ef22)!important;padding-top:8px!important;color:#a5c3c9!important;font:10px/1.4 Consolas,'Microsoft YaHei UI',monospace!important;font-variant-numeric:tabular-nums!important}
.device-stat{display:flex;align-items:baseline;gap:4px;min-width:0;white-space:nowrap}.device-stat>span{color:#9bb6bc}.device-stat b{min-width:0;overflow:hidden;text-overflow:ellipsis}.device-cpu b,.device-gpu b{min-width:6ch;text-align:right}.device-memory{justify-content:center}.device-gpu{justify-content:flex-end}.overview-devices b{font-weight:500;color:#dcebed}.overview-devices .network{grid-column:1/-1;display:grid;grid-template-columns:max-content minmax(0,1fr) max-content;align-items:center;gap:8px;min-width:0;font-size:9px;line-height:1.4}.network-rate{display:flex;gap:4px;align-items:baseline;white-space:nowrap}.network-rate>span{color:#9bb6bc}.network-rate b{color:#b9cfd2;font-weight:400}.device-batteries{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;color:#a5bfc4}
</style>
