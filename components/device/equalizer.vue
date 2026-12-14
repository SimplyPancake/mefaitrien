<script setup lang="ts">
import {
  EQ_BAND_TYPES,
  EQ_LIMITS,
  EQ_OUTPUTS,
  EQ_OUTPUT_META,
  eqTypeTakesGain,
  normalizeEqBandType,
  normalizeEqConfig,
  type CommandResult,
  type EqBand,
  type EqBandType,
  type EqConfig,
  type EqOutput,
  type EqOutputConfig,
} from '~~/types/device'

const props = defineProps<{ online: boolean }>()
const { $api } = useNuxtApp()

const SAMPLE_RATE = 48_000
const GRAPH_DB_RANGE = EQ_LIMITS.maxGain
const GRAPH_VERTICAL_PADDING = 4
const LOG_MIN = Math.log(EQ_LIMITS.minFreq)
const LOG_MAX = Math.log(EQ_LIMITS.maxFreq)
const RESPONSE_SAMPLES = 180
const FREQ_GRID = [
  20, 30, 40, 50, 60, 70, 80, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 2000, 3000,
  4000, 5000, 6000, 7000, 8000, 9000, 10000, 20000,
]
const FREQ_LABELS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
const FREQ_MAJOR = new Set(FREQ_LABELS)
const DB_GRID = [-24, -18, -12, -6, 0, 6, 12, 18, 24]
const DB_LABELS = [12, 0, -12]
const DB_MAJOR = new Set([-24, -12, 0, 12, 24])

const BAND_TYPE_LABELS: Record<EqBandType, string> = {
  Peaking: 'Piek',
  Lowshelf: 'Lage shelf',
  Highshelf: 'Hoge shelf',
  Lowpass: 'Laagdoorlaat',
  Highpass: 'Hoogdoorlaat',
  Bandpass: 'Banddoorlaat',
  Notch: 'Uitsparing',
  Allpass: 'Allpassfilter',
}

const VALIDATION_SUMMARY = 'Controleer de gemarkeerde velden.'

function emptyEq(): EqConfig {
  return {
    woonkamer: { enabled: false, bands: [] },
    keuken: { enabled: false, bands: [] },
  }
}

function isEqOutput(value: string): value is EqOutput {
  return (EQ_OUTPUTS as readonly string[]).includes(value)
}

const loading = ref(false)
const loaded = ref(false)
const busy = ref(false)
const error = ref<string | null>(null)
const success = ref<string | null>(null)
const fieldErrors = ref<Record<string, string>>({})
const draft = ref<EqConfig>(emptyEq())
const saved = ref<EqConfig>(emptyEq())
const activeRoom = ref<EqOutput>('woonkamer')
const selectedIndexes = ref<Record<EqOutput, number>>({ woonkamer: 0, keuken: 0 })
const selectedIndex = computed({
  get: () => selectedIndexes.value[activeRoom.value],
  set: (value: number) => {
    selectedIndexes.value[activeRoom.value] = value
  },
})
const graphEl = ref<HTMLElement | null>(null)
const draggingIndex = ref<number | null>(null)

const activeConfig = computed(() => draft.value[activeRoom.value])
const activeMeta = computed(() => EQ_OUTPUT_META[activeRoom.value])
const otherRoom = computed<EqOutput>(() => (activeRoom.value === 'woonkamer' ? 'keuken' : 'woonkamer'))
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(saved.value))
const controlsDisabled = computed(() => busy.value || loading.value || !props.online)
const canAddBand = computed(() => activeConfig.value.bands.length < EQ_LIMITS.maxBands)
const selectedBand = computed(() => activeConfig.value.bands[selectedIndex.value] ?? null)
const anyEnabled = computed(() => draft.value.woonkamer.enabled || draft.value.keuken.enabled)
const overallStatus = computed(() => {
  const woonkamer = draft.value.woonkamer.enabled
  const keuken = draft.value.keuken.enabled
  if (woonkamer && keuken) return 'Beide actief'
  if (woonkamer) return 'Woonkamer actief'
  if (keuken) return 'Keuken actief'
  return 'Uitgeschakeld'
})

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function roundGain(value: number): number {
  return Math.round(value * 10) / 10
}

function freqToPercent(freq: number): number {
  const clamped = clamp(freq, EQ_LIMITS.minFreq, EQ_LIMITS.maxFreq)
  return ((Math.log(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 100
}

function percentToFreq(percent: number): number {
  const t = clamp(percent, 0, 100) / 100
  return Math.exp(LOG_MIN + t * (LOG_MAX - LOG_MIN))
}

function dbToPercent(db: number): number {
  const span = 50 - GRAPH_VERTICAL_PADDING
  return 50 - (clamp(db, -GRAPH_DB_RANGE, GRAPH_DB_RANGE) / GRAPH_DB_RANGE) * span
}

function percentToDb(percent: number): number {
  const span = 50 - GRAPH_VERTICAL_PADDING
  return ((50 - clamp(percent, 0, 100)) / span) * GRAPH_DB_RANGE
}

function formatHz(freq: number): string {
  if (!Number.isFinite(freq)) return '—'
  if (freq >= 1000) {
    return `${(freq / 1000).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} kHz`
  }
  return `${Math.round(freq).toLocaleString('nl-NL')} Hz`
}

function formatDb(value: number | undefined): string {
  const number = Number.isFinite(value) ? (value ?? 0) : 0
  const rounded = Math.round(number * 10) / 10
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${Math.abs(rounded).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} dB`
}

function formatQ(q: number): string {
  return q.toLocaleString('nl-NL', { maximumFractionDigits: 2 })
}

function formatDbTick(db: number): string {
  if (db > 0) return `+${db}`
  if (db < 0) return `−${Math.abs(db)}`
  return '0'
}

function freqLabelStyle(freq: number): Record<string, string> {
  const left = freqToPercent(freq)
  if (freq <= EQ_LIMITS.minFreq) return { left: '0%' }
  if (freq >= EQ_LIMITS.maxFreq) return { left: '100%', transform: 'translateX(-100%)' }
  return { left: `${left}%`, transform: 'translateX(-50%)' }
}

function handleStyle(band: EqBand): Record<string, string> {
  const left = freqToPercent(band.freq)
  const top = dbToPercent(eqTypeTakesGain(band.type) ? (band.gain ?? 0) : 0)
  return { left: `${left}%`, top: `${top}%` }
}

function handleLabel(index: number, band: EqBand): string {
  const parts = [`Band ${index + 1}`, formatHz(band.freq)]
  if (eqTypeTakesGain(band.type)) parts.push(formatDb(band.gain))
  parts.push(`Q ${formatQ(band.q)}`)
  if (!band.enabled) parts.push('uitgeschakeld')
  return parts.join(', ')
}

interface Biquad {
  b0: number
  b1: number
  b2: number
  a0: number
  a1: number
  a2: number
}

function bandBiquad(band: EqBand): Biquad | null {
  const freq = band.freq
  const q = band.q
  if (
    !Number.isFinite(freq) ||
    freq <= 0 ||
    freq >= SAMPLE_RATE / 2 ||
    !Number.isFinite(q) ||
    q <= 0
  ) {
    return null
  }

  const w0 = (2 * Math.PI * freq) / SAMPLE_RATE
  const cos = Math.cos(w0)
  const sin = Math.sin(w0)
  const alpha = sin / (2 * q)
  const gain = Number.isFinite(band.gain) ? (band.gain ?? 0) : 0
  const a = 10 ** (gain / 40)
  const sqrtA = Math.sqrt(a)

  switch (band.type) {
    case 'Peaking':
      return {
        b0: 1 + alpha * a,
        b1: -2 * cos,
        b2: 1 - alpha * a,
        a0: 1 + alpha / a,
        a1: -2 * cos,
        a2: 1 - alpha / a,
      }
    case 'Lowshelf':
      return {
        b0: a * (a + 1 - (a - 1) * cos + 2 * sqrtA * alpha),
        b1: 2 * a * (a - 1 - (a + 1) * cos),
        b2: a * (a + 1 - (a - 1) * cos - 2 * sqrtA * alpha),
        a0: a + 1 + (a - 1) * cos + 2 * sqrtA * alpha,
        a1: -2 * (a - 1 + (a + 1) * cos),
        a2: a + 1 + (a - 1) * cos - 2 * sqrtA * alpha,
      }
    case 'Highshelf':
      return {
        b0: a * (a + 1 + (a - 1) * cos + 2 * sqrtA * alpha),
        b1: -2 * a * (a - 1 + (a + 1) * cos),
        b2: a * (a + 1 + (a - 1) * cos - 2 * sqrtA * alpha),
        a0: a + 1 - (a - 1) * cos + 2 * sqrtA * alpha,
        a1: 2 * (a - 1 - (a + 1) * cos),
        a2: a + 1 - (a - 1) * cos - 2 * sqrtA * alpha,
      }
    case 'Lowpass':
      return {
        b0: (1 - cos) / 2,
        b1: 1 - cos,
        b2: (1 - cos) / 2,
        a0: 1 + alpha,
        a1: -2 * cos,
        a2: 1 - alpha,
      }
    case 'Highpass':
      return {
        b0: (1 + cos) / 2,
        b1: -(1 + cos),
        b2: (1 + cos) / 2,
        a0: 1 + alpha,
        a1: -2 * cos,
        a2: 1 - alpha,
      }
    case 'Bandpass':
      return {
        b0: alpha,
        b1: 0,
        b2: -alpha,
        a0: 1 + alpha,
        a1: -2 * cos,
        a2: 1 - alpha,
      }
    case 'Notch':
      return {
        b0: 1,
        b1: -2 * cos,
        b2: 1,
        a0: 1 + alpha,
        a1: -2 * cos,
        a2: 1 - alpha,
      }
    case 'Allpass':
      return {
        b0: 1 - alpha,
        b1: -2 * cos,
        b2: 1 + alpha,
        a0: 1 + alpha,
        a1: -2 * cos,
        a2: 1 - alpha,
      }
    default:
      return null
  }
}

function biquadDb(biquad: Biquad, freq: number): number {
  const w = (2 * Math.PI * freq) / SAMPLE_RATE
  const cos1 = Math.cos(w)
  const sin1 = Math.sin(w)
  const cos2 = Math.cos(2 * w)
  const sin2 = Math.sin(2 * w)
  const numR = biquad.b0 + biquad.b1 * cos1 + biquad.b2 * cos2
  const numI = -biquad.b1 * sin1 - biquad.b2 * sin2
  const denR = biquad.a0 + biquad.a1 * cos1 + biquad.a2 * cos2
  const denI = -biquad.a1 * sin1 - biquad.a2 * sin2
  const magnitude = Math.hypot(numR, numI) / Math.max(Math.hypot(denR, denI), 1e-12)
  return 20 * Math.log10(Math.max(magnitude, 1e-9))
}

function responseDbAt(freq: number, bands: EqBand[] = activeConfig.value.bands): number {
  let total = 0
  for (const band of bands) {
    if (!band.enabled) continue
    const biquad = bandBiquad(band)
    if (biquad) total += biquadDb(biquad, freq)
  }
  return total
}

function buildResponsePath(responseAt: (freq: number) => number): string {
  let path = ''
  for (let index = 0; index <= RESPONSE_SAMPLES; index += 1) {
    const progress = index / RESPONSE_SAMPLES
    const freq = Math.exp(LOG_MIN + progress * (LOG_MAX - LOG_MIN))
    const x = progress * 1000
    const y = dbToPercent(responseAt(freq))
    path += `${index === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)} `
  }
  return path.trim()
}

const responsePath = computed(() => buildResponsePath((freq) => responseDbAt(freq)))
const responseAreaPath = computed(() => `${responsePath.value} L1000 100 L0 100 Z`)
const otherResponsePath = computed(() => {
  const other = draft.value[otherRoom.value]
  if (!other.enabled) return ''
  return buildResponsePath((freq) => responseDbAt(freq, other.bands))
})
const selectedResponsePath = computed(() => {
  const band = selectedBand.value
  if (!band || !band.enabled) return ''
  const biquad = bandBiquad(band)
  if (!biquad) return ''
  return buildResponsePath((freq) => biquadDb(biquad, freq))
})
const selectedCrosshairX = computed(() =>
  selectedBand.value ? freqToPercent(selectedBand.value.freq) * 10 : 0
)
const selectedCrosshairY = computed(() => {
  const band = selectedBand.value
  if (!band || !eqTypeTakesGain(band.type)) return dbToPercent(0)
  return dbToPercent(band.gain ?? 0)
})

function cloneRoomEq(eq: EqOutputConfig): EqOutputConfig {
  return {
    enabled: eq.enabled,
    bands: eq.bands.map((band) =>
      eqTypeTakesGain(band.type)
        ? {
            type: band.type,
            freq: band.freq,
            gain: band.gain ?? 0,
            q: band.q,
            enabled: band.enabled,
          }
        : { type: band.type, freq: band.freq, q: band.q, enabled: band.enabled }
    ),
  }
}

function cloneEq(eq: EqConfig): EqConfig {
  return {
    woonkamer: cloneRoomEq(eq.woonkamer),
    keuken: cloneRoomEq(eq.keuken),
  }
}

function fieldId(key: string): string {
  return `eq-field-${key.replace('.', '-')}`
}

function errorFieldId(key: string): string {
  return `${fieldId(key)}-error`
}

function activeFieldKey(field: string): string {
  return `${activeRoom.value}.${selectedIndex.value}.${field}`
}

function apiErrorText(cause: unknown, fallback: string): string {
  const err = cause as {
    statusCode?: number
    statusMessage?: string
    data?: { statusMessage?: string }
  }
  if (err?.statusCode === 403) return 'Je hebt geen rechten om de equalizer aan te passen.'
  return err?.data?.statusMessage ?? err?.statusMessage ?? fallback
}

function deviceErrorText(message: string | undefined): string {
  if (!message) return 'Onbekende fout.'
  if (message === 'device offline') return 'Het apparaat is offline.'
  if (message.includes('unknown or invalid command')) {
    return 'Deze apparaatversie ondersteunt equalizer-instellingen nog niet.'
  }
  return message
}

async function loadEq() {
  if (!props.online) return
  loading.value = true
  error.value = null
  try {
    const res = await $api<CommandResult>('/api/device/eq')
    if (!res.ok) {
      error.value = `Equalizer laden mislukt: ${deviceErrorText(res.error)}`
      return
    }
    const eq = normalizeEqConfig(res.data)
    if (!eq) {
      error.value = 'Het apparaat stuurde een ongeldige equalizer-configuratie.'
      return
    }
    saved.value = cloneEq(eq)
    draft.value = cloneEq(eq)
    fieldErrors.value = {}
    selectedIndexes.value = { woonkamer: 0, keuken: 0 }
    loaded.value = true
  } catch (cause) {
    error.value = apiErrorText(cause, 'Kon de equalizer niet laden.')
  } finally {
    loading.value = false
  }
}

function validateDraft(): Record<string, string> {
  const errors: Record<string, string> = {}
  const validNumber = (value: unknown, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

  for (const output of EQ_OUTPUTS) {
    draft.value[output].bands.forEach((band, index) => {
      const keyPrefix = `${output}.${index}`
      if (!validNumber(band.freq, EQ_LIMITS.minFreq, EQ_LIMITS.maxFreq)) {
        errors[`${keyPrefix}.freq`] = 'Voer een frequentie tussen 20 en 20.000 Hz in.'
      }
      if (
        eqTypeTakesGain(band.type) &&
        !validNumber(band.gain, EQ_LIMITS.minGain, EQ_LIMITS.maxGain)
      ) {
        errors[`${keyPrefix}.gain`] = 'Voer een versterking tussen -24 en 24 dB in.'
      }
      if (!validNumber(band.q, EQ_LIMITS.minQ, EQ_LIMITS.maxQ)) {
        errors[`${keyPrefix}.q`] = 'Voer een Q-factor tussen 0,1 en 20 in.'
      }
    })
  }
  return errors
}

async function saveEq() {
  error.value = null
  success.value = null
  const errors = validateDraft()
  fieldErrors.value = errors
  if (Object.keys(errors).length > 0) {
    error.value = VALIDATION_SUMMARY
    const firstKey = Object.keys(errors)[0]
    const [firstRoom, firstIndexPart] = firstKey.split('.')
    const firstIndex = Number(firstIndexPart)
    if (isEqOutput(firstRoom)) {
      activeRoom.value = firstRoom
      if (Number.isInteger(firstIndex)) selectedIndexes.value[firstRoom] = firstIndex
    }
    await nextTick()
    document.getElementById(fieldId(firstKey))?.focus()
    return
  }

  const eq = normalizeEqConfig(draft.value)
  if (!eq) {
    error.value = VALIDATION_SUMMARY
    return
  }

  busy.value = true
  try {
    const res = await $api<CommandResult>('/api/device/eq', {
      method: 'POST',
      body: eq,
    })
    if (!res.ok) {
      error.value = `Opslaan mislukt: ${deviceErrorText(res.error)}`
      useSonner.error('De equalizer kon niet worden opgeslagen.')
      return
    }
    saved.value = cloneEq(eq)
    draft.value = cloneEq(eq)
    success.value = 'Equalizer opgeslagen en toegepast.'
    useSonner.success(success.value)
  } catch (cause) {
    error.value = apiErrorText(cause, 'Kon de equalizer niet opslaan.')
    useSonner.error(error.value)
  } finally {
    busy.value = false
  }
}

function clearFieldError(key: string) {
  if (!fieldErrors.value[key]) return
  const next = { ...fieldErrors.value }
  delete next[key]
  fieldErrors.value = next
}

function clearBandErrors(room: EqOutput, index: number) {
  const prefix = `${room}.${index}.`
  const next = { ...fieldErrors.value }
  for (const key of Object.keys(next)) {
    if (key.startsWith(prefix)) delete next[key]
  }
  fieldErrors.value = next
}

function selectRoom(room: EqOutput) {
  draggingIndex.value = null
  activeRoom.value = room
}

function selectBand(index: number) {
  if (index < 0 || index >= activeConfig.value.bands.length) return
  selectedIndex.value = index
}

function addBand() {
  if (!canAddBand.value || controlsDisabled.value) return
  activeConfig.value.bands.push({
    type: 'Peaking',
    freq: 1000,
    gain: 0,
    q: 1,
    enabled: true,
  })
  selectedIndex.value = activeConfig.value.bands.length - 1
}

function addBandAtGraph(event: MouseEvent) {
  if (!canAddBand.value || controlsDisabled.value) return
  const rect = graphEl.value?.getBoundingClientRect()
  if (!rect) return
  const xPercent = ((event.clientX - rect.left) / rect.width) * 100
  const yPercent = ((event.clientY - rect.top) / rect.height) * 100
  const freq = clamp(Math.round(percentToFreq(xPercent)), EQ_LIMITS.minFreq, EQ_LIMITS.maxFreq)
  const gain = roundGain(percentToDb(yPercent))
  activeConfig.value.bands.push({
    type: 'Peaking',
    freq,
    gain,
    q: 1,
    enabled: true,
  })
  selectedIndex.value = activeConfig.value.bands.length - 1
}

function removeBand(index: number) {
  if (controlsDisabled.value) return
  activeConfig.value.bands.splice(index, 1)
  fieldErrors.value = {}
  if (activeConfig.value.bands.length === 0) {
    selectedIndex.value = 0
  } else if (selectedIndex.value >= activeConfig.value.bands.length) {
    selectedIndex.value = activeConfig.value.bands.length - 1
  } else if (selectedIndex.value > index) {
    selectedIndex.value -= 1
  }
}

function changeBandType(index: number, event: Event) {
  const type = normalizeEqBandType((event.target as HTMLSelectElement).value)
  if (!type) return
  const band = activeConfig.value.bands[index]
  if (!band) return
  const next: EqBand = eqTypeTakesGain(type)
    ? { type, freq: band.freq, gain: band.gain ?? 0, q: band.q, enabled: band.enabled }
    : { type, freq: band.freq, q: band.q, enabled: band.enabled }
  activeConfig.value.bands.splice(index, 1, next)
  clearBandErrors(activeRoom.value, index)
}

function startDrag(index: number, event: PointerEvent) {
  if (controlsDisabled.value || event.button !== 0) return
  selectBand(index)
  draggingIndex.value = index
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}

function dragBand(index: number, event: PointerEvent) {
  if (draggingIndex.value !== index) return
  const rect = graphEl.value?.getBoundingClientRect()
  const band = activeConfig.value.bands[index]
  if (!rect || !band) return
  const xPercent = ((event.clientX - rect.left) / rect.width) * 100
  const yPercent = ((event.clientY - rect.top) / rect.height) * 100
  band.freq = clamp(Math.round(percentToFreq(xPercent)), EQ_LIMITS.minFreq, EQ_LIMITS.maxFreq)
  if (eqTypeTakesGain(band.type)) {
    band.gain = roundGain(clamp(percentToDb(yPercent), EQ_LIMITS.minGain, EQ_LIMITS.maxGain))
  }
  clearBandErrors(activeRoom.value, index)
  event.preventDefault()
}

function endDrag() {
  draggingIndex.value = null
}

function handleKeydown(index: number, event: KeyboardEvent) {
  if (controlsDisabled.value) return
  const band = activeConfig.value.bands[index]
  if (!band) return
  const fine = event.shiftKey
  let handled = true

  switch (event.key) {
    case 'ArrowLeft':
      band.freq = clamp(
        Math.round(band.freq / (fine ? 1.01 : 1.05)),
        EQ_LIMITS.minFreq,
        EQ_LIMITS.maxFreq
      )
      break
    case 'ArrowRight':
      band.freq = clamp(
        Math.round(band.freq * (fine ? 1.01 : 1.05)),
        EQ_LIMITS.minFreq,
        EQ_LIMITS.maxFreq
      )
      break
    case 'ArrowUp':
      if (!eqTypeTakesGain(band.type)) return
      band.gain = roundGain(
        clamp((band.gain ?? 0) + (fine ? 0.1 : 0.5), EQ_LIMITS.minGain, EQ_LIMITS.maxGain)
      )
      break
    case 'ArrowDown':
      if (!eqTypeTakesGain(band.type)) return
      band.gain = roundGain(
        clamp((band.gain ?? 0) - (fine ? 0.1 : 0.5), EQ_LIMITS.minGain, EQ_LIMITS.maxGain)
      )
      break
    default:
      handled = false
  }

  if (handled) {
    event.preventDefault()
    clearBandErrors(activeRoom.value, index)
  }
}

function discardChanges() {
  draft.value = cloneEq(saved.value)
  fieldErrors.value = {}
  error.value = null
  success.value = null
  for (const output of EQ_OUTPUTS) {
    const length = draft.value[output].bands.length
    if (selectedIndexes.value[output] >= length) {
      selectedIndexes.value[output] = Math.max(0, length - 1)
    }
  }
}

watch(
  () => props.online,
  (online, wasOnline) => {
    if (online && !wasOnline && (!loaded.value || !dirty.value)) void loadEq()
  }
)

onMounted(() => {
  if (props.online) void loadEq()
})

watch(
  draft,
  () => {
    success.value = null
    if (error.value === VALIDATION_SUMMARY) error.value = null
  },
  { deep: true }
)
</script>

<template>
  <section class="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-sm">
    <header class="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-4 sm:px-6">
      <div class="flex min-w-0 items-center gap-3">
        <div
          class="flex size-9 shrink-0 items-center justify-center rounded-xl border bg-background/50 text-primary"
        >
          <Icon name="lucide:audio-lines" class="size-4" />
        </div>
        <div class="min-w-0">
          <h2 id="eq-heading" class="text-base font-semibold tracking-tight">Equalizer</h2>
          <p class="text-xs text-muted-foreground">
            Pas de klank van de woonkamer en keuken apart aan. Wijzigingen gelden na opslaan.
          </p>
        </div>
      </div>
      <div class="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <span
          v-if="dirty"
          class="rounded-full bg-yellow-500/10 px-2.5 py-1 font-medium text-yellow-600"
        >
          Niet-opgeslagen wijzigingen
        </span>
        <span
          v-else-if="loaded"
          class="rounded-full px-2.5 py-1 font-medium"
          :class="
            anyEnabled
              ? 'bg-emerald-500/10 text-emerald-500'
              : 'bg-muted text-muted-foreground'
          "
        >
          {{ overallStatus }}
        </span>
        <Icon v-if="busy || loading" name="lucide:loader-circle" class="size-4 animate-spin text-primary" />
      </div>
    </header>

    <div v-if="!props.online && !loaded" class="p-6 text-center text-sm text-muted-foreground">
      Het apparaat is offline; de equalizer kan niet worden geladen of aangepast.
    </div>

    <div
      v-else-if="loading && !loaded"
      class="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground"
    >
      <Icon name="lucide:loader-circle" class="size-4 animate-spin text-primary" />
      Equalizer laden…
    </div>

    <div v-else-if="error && !loaded" class="space-y-3 p-4 sm:p-6">
      <div
        role="alert"
        class="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
      >
        <Icon name="lucide:circle-alert" class="mt-0.5 size-4 shrink-0" />
        <p class="min-w-0 break-words">{{ error }}</p>
      </div>
      <button
        type="button"
        class="inline-flex h-10 items-center justify-center gap-2 rounded-lg border bg-background px-3 text-sm font-medium transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="loading || !props.online"
        @click="loadEq"
      >
        <Icon name="lucide:rotate-ccw" class="size-4" /> Opnieuw proberen
      </button>
    </div>

    <form
      v-else-if="loaded"
      class="space-y-4 p-4 sm:p-6"
      aria-labelledby="eq-heading"
      @submit.prevent="saveEq"
    >
      <div
        v-if="!props.online"
        class="flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
      >
        <Icon name="lucide:circle-alert" class="mt-0.5 size-4 shrink-0" />
        <p>Het apparaat is offline. De equalizer kan tijdelijk niet worden aangepast of opgeslagen.</p>
      </div>

      <div
        v-if="error"
        role="alert"
        class="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
      >
        <Icon name="lucide:circle-alert" class="mt-0.5 size-4 shrink-0" />
        <p class="min-w-0 break-words">{{ error }}</p>
      </div>
      <p v-if="success" role="status" class="text-sm text-emerald-600">{{ success }}</p>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Kies uitgang"
          class="inline-flex rounded-xl border bg-background/40 p-1"
        >
          <button
            v-for="room in EQ_OUTPUTS"
            :key="room"
            type="button"
            class="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm transition-colors"
            :class="
              activeRoom === room
                ? 'bg-primary/15 font-medium text-foreground shadow-sm'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            "
            :aria-pressed="activeRoom === room"
            @click="selectRoom(room)"
          >
            <span
              class="size-1.5 rounded-full"
              :class="draft[room].enabled ? 'bg-emerald-500' : 'bg-muted-foreground/40'"
            ></span>
            {{ EQ_OUTPUT_META[room].label }}
            <span class="text-[10px] font-normal text-muted-foreground">
              Uitgang {{ EQ_OUTPUT_META[room].letter }}
            </span>
          </button>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-xs tabular-nums text-muted-foreground">
            {{ activeConfig.bands.length }} / {{ EQ_LIMITS.maxBands }} banden
          </span>
          <button
            type="button"
            class="inline-flex h-10 items-center justify-center gap-2 rounded-lg border bg-background px-3 text-sm font-medium transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="controlsDisabled || !canAddBand"
            @click="addBand"
          >
            <Icon name="lucide:plus" class="size-4" /> Band toevoegen
          </button>
        </div>
      </div>

      <div class="flex items-start gap-3">
        <UiSwitch
          :id="`eq-enabled-${activeRoom}`"
          v-model:checked="activeConfig.enabled"
          :disabled="controlsDisabled"
          :aria-describedby="`eq-enabled-hint-${activeRoom}`"
        />
        <div>
          <label :for="`eq-enabled-${activeRoom}`" class="text-sm font-medium">
            Equalizer voor {{ activeMeta.label.toLowerCase() }} actief
          </label>
          <p :id="`eq-enabled-hint-${activeRoom}`" class="text-xs text-muted-foreground">
            Alleen voor uitgang {{ activeMeta.letter }} ({{ activeMeta.label.toLowerCase() }},
            kanalen {{ activeMeta.channels }}).
          </p>
        </div>
      </div>

      <div class="space-y-2">
        <div class="relative">
          <div
            ref="graphEl"
            class="eq-plot relative h-[280px] w-full select-none overflow-hidden rounded-xl border sm:h-[340px]"
            @dblclick="addBandAtGraph"
          >
            <svg
              class="absolute inset-0 h-full w-full"
              viewBox="0 0 1000 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="eq-response-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" class="eq-stop-top" />
                  <stop offset="55%" class="eq-stop-mid" />
                  <stop offset="100%" class="eq-stop-bottom" />
                </linearGradient>
              </defs>

              <line
                v-for="freq in FREQ_GRID"
                :key="`f-${freq}`"
                :x1="freqToPercent(freq) * 10"
                :x2="freqToPercent(freq) * 10"
                y1="0"
                y2="100"
                :class="FREQ_MAJOR.has(freq) ? 'eq-grid-major' : 'eq-grid-minor'"
                vector-effect="non-scaling-stroke"
              />
              <line
                v-for="db in DB_GRID"
                :key="`d-${db}`"
                x1="0"
                x2="1000"
                :y1="dbToPercent(db)"
                :y2="dbToPercent(db)"
                :class="DB_MAJOR.has(db) ? 'eq-grid-major' : 'eq-grid-minor'"
                vector-effect="non-scaling-stroke"
              />

              <path
                :d="responseAreaPath"
                fill="url(#eq-response-fill)"
                :style="{ opacity: activeConfig.enabled ? 1 : 0.35 }"
              />
              <path
                v-if="otherResponsePath"
                :d="otherResponsePath"
                class="eq-ghost-curve"
                vector-effect="non-scaling-stroke"
              />

              <template v-if="selectedBand">
                <line
                  :x1="selectedCrosshairX"
                  :x2="selectedCrosshairX"
                  y1="0"
                  y2="100"
                  class="eq-crosshair"
                  vector-effect="non-scaling-stroke"
                />
                <line
                  v-if="eqTypeTakesGain(selectedBand.type)"
                  x1="0"
                  x2="1000"
                  :y1="selectedCrosshairY"
                  :y2="selectedCrosshairY"
                  class="eq-crosshair"
                  vector-effect="non-scaling-stroke"
                />
              </template>

              <path
                v-if="selectedResponsePath"
                :d="selectedResponsePath"
                class="eq-selected-curve"
                :style="{ opacity: activeConfig.enabled ? 0.55 : 0.2 }"
                vector-effect="non-scaling-stroke"
              />
              <path
                :d="responsePath"
                class="eq-curve"
                :style="{ opacity: activeConfig.enabled ? 1 : 0.35 }"
                vector-effect="non-scaling-stroke"
              />
            </svg>

            <div
              v-for="db in DB_LABELS"
              :key="`dl-${db}`"
              class="pointer-events-none absolute left-2 z-10 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground/70"
              :style="{ top: `${dbToPercent(db)}%` }"
            >
              {{ formatDbTick(db) }}
            </div>

            <div
              v-for="freq in FREQ_LABELS"
              :key="`fl-${freq}`"
              class="pointer-events-none absolute bottom-1.5 z-10 text-[10px] tabular-nums text-muted-foreground/70"
              :style="freqLabelStyle(freq)"
            >
              {{ freq >= 1000 ? `${freq / 1000}k` : freq }}
            </div>

            <div
              class="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-1.5"
            >
              <template v-if="selectedBand">
                <span
                  class="rounded-full border bg-background/75 px-2 py-0.5 text-[11px] font-medium tabular-nums backdrop-blur-sm"
                >
                  Band {{ selectedIndex + 1 }}
                </span>
                <span
                  class="rounded-full border bg-background/75 px-2 py-0.5 text-[11px] tabular-nums backdrop-blur-sm"
                >
                  {{ formatHz(selectedBand.freq) }}
                </span>
                <span
                  v-if="eqTypeTakesGain(selectedBand.type)"
                  class="rounded-full border bg-background/75 px-2 py-0.5 text-[11px] tabular-nums backdrop-blur-sm"
                >
                  {{ formatDb(selectedBand.gain) }}
                </span>
                <span
                  class="rounded-full border bg-background/75 px-2 py-0.5 text-[11px] tabular-nums backdrop-blur-sm"
                >
                  Q {{ formatQ(selectedBand.q) }}
                </span>
                <span
                  v-if="!selectedBand.enabled"
                  class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-500"
                >
                  Uit
                </span>
              </template>
              <span
                v-if="!activeConfig.enabled"
                class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-500"
              >
                Bypass
              </span>
            </div>

            <div
              v-if="otherResponsePath"
              class="pointer-events-none absolute right-3 top-3 z-20 hidden items-center gap-3 rounded-full border bg-background/70 px-2.5 py-1 text-[10px] text-muted-foreground backdrop-blur-sm sm:flex"
            >
              <span class="inline-flex items-center gap-1.5">
                <span class="h-0.5 w-3 rounded-full bg-primary"></span>
                {{ activeMeta.label }}
              </span>
              <span class="inline-flex items-center gap-1.5">
                <span class="h-0.5 w-3 border-t border-dashed border-foreground/50"></span>
                {{ EQ_OUTPUT_META[otherRoom].label }}
              </span>
            </div>

            <button
              v-for="(band, index) in activeConfig.bands"
              :key="index"
              type="button"
              class="eq-handle absolute z-10 flex size-7 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums disabled:cursor-not-allowed sm:size-8"
              :class="[
                index === selectedIndex
                  ? 'eq-handle-selected z-30 border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background/90 text-foreground hover:border-primary/60',
                !band.enabled ? 'opacity-50' : '',
              ]"
              :style="handleStyle(band)"
              :disabled="controlsDisabled"
              :aria-label="handleLabel(index, band)"
              :aria-pressed="index === selectedIndex"
              aria-describedby="eq-graph-hint"
              @click="selectBand(index)"
              @focus="selectBand(index)"
              @pointerdown="startDrag(index, $event)"
              @pointermove="dragBand(index, $event)"
              @pointerup="endDrag"
              @pointercancel="endDrag"
              @lostpointercapture="endDrag"
              @keydown="handleKeydown(index, $event)"
              @dblclick.stop
            >
              {{ index + 1 }}
            </button>

            <div
              v-if="activeConfig.bands.length === 0"
              class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-6 text-center"
            >
              <Icon name="lucide:audio-waveform" class="size-5 text-muted-foreground/70" />
              <p class="max-w-sm text-sm text-muted-foreground">
                Nog geen banden ingesteld. Dubbelklik in de grafiek of gebruik Band toevoegen.
              </p>
            </div>
          </div>
        </div>
        <p id="eq-graph-hint" class="text-xs text-muted-foreground">
          Sleep de genummerde punten om frequentie en versterking aan te passen. Met de
          pijltjestoetsen stel je ze nauwkeuriger in; dubbelklik in de grafiek om een band toe te
          voegen.
        </p>
      </div>

      <div
        v-if="activeConfig.bands.length > 0"
        role="group"
        :aria-label="`Banden ${activeMeta.label.toLowerCase()}`"
        class="space-y-2"
      >
        <ul class="flex gap-1.5 overflow-x-auto pb-1">
          <li v-for="(band, index) in activeConfig.bands" :key="index">
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs transition-colors"
              :class="[
                index === selectedIndex
                  ? 'border-primary/70 bg-primary/10 text-foreground'
                  : 'border-border bg-background/40 text-muted-foreground hover:border-primary/40 hover:text-foreground',
                !band.enabled ? 'opacity-60' : '',
              ]"
              :aria-pressed="index === selectedIndex"
              @click="selectBand(index)"
            >
              <span
                class="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums"
                :class="
                  index === selectedIndex
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                "
              >
                {{ index + 1 }}
              </span>
              {{ formatHz(band.freq) }}
              <span v-if="!band.enabled" class="text-[10px] text-amber-500">uit</span>
            </button>
          </li>
        </ul>

        <div v-if="selectedBand" class="rounded-xl border bg-background/35 p-3 sm:p-4">
          <div class="flex flex-wrap items-center gap-3">
            <div class="flex min-w-0 items-center gap-2">
              <span
                class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
              >
                {{ selectedIndex + 1 }}
              </span>
              <label :for="`eq-band-${activeRoom}-${selectedIndex}-type`" class="sr-only">
                Type filter
              </label>
              <select
                :id="`eq-band-${activeRoom}-${selectedIndex}-type`"
                :value="selectedBand.type"
                :disabled="controlsDisabled"
                class="h-10 min-w-0 rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                @change="changeBandType(selectedIndex, $event)"
              >
                <option v-for="type in EQ_BAND_TYPES" :key="type" :value="type">
                  {{ BAND_TYPE_LABELS[type] }}
                </option>
              </select>
            </div>

            <div class="ml-auto flex items-center gap-2">
              <label
                :for="`eq-band-${activeRoom}-${selectedIndex}-enabled`"
                class="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border bg-background/60 px-3 text-sm font-medium"
              >
                <input
                  :id="`eq-band-${activeRoom}-${selectedIndex}-enabled`"
                  v-model="selectedBand.enabled"
                  type="checkbox"
                  :disabled="controlsDisabled"
                  class="size-4 rounded border-input accent-primary disabled:cursor-not-allowed disabled:opacity-50"
                />
                Actief
              </label>
              <button
                type="button"
                class="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-destructive/30 px-3 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="controlsDisabled"
                :aria-label="`Band ${selectedIndex + 1} verwijderen`"
                @click="removeBand(selectedIndex)"
              >
                <Icon name="lucide:trash-2" class="size-3.5" /> Verwijderen
              </button>
            </div>
          </div>

          <div
            class="mt-3 grid gap-3 sm:grid-cols-2"
            :class="eqTypeTakesGain(selectedBand.type) ? 'lg:grid-cols-3' : 'lg:grid-cols-2'"
          >
            <div class="min-w-0 space-y-1">
              <label
                :for="fieldId(activeFieldKey('freq'))"
                class="text-xs font-medium text-muted-foreground"
              >
                Frequentie
              </label>
              <div class="relative">
                <input
                  :id="fieldId(activeFieldKey('freq'))"
                  v-model.number="selectedBand.freq"
                  type="number"
                  :name="`${activeRoom}.bands[${selectedIndex}].freq`"
                  :min="EQ_LIMITS.minFreq"
                  :max="EQ_LIMITS.maxFreq"
                  step="1"
                  inputmode="decimal"
                  :disabled="controlsDisabled"
                  :aria-invalid="fieldErrors[activeFieldKey('freq')] ? 'true' : 'false'"
                  :aria-describedby="
                    fieldErrors[activeFieldKey('freq')]
                      ? errorFieldId(activeFieldKey('freq'))
                      : undefined
                  "
                  class="h-10 w-full rounded-lg border bg-background pl-3 pr-10 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  :class="
                    fieldErrors[activeFieldKey('freq')] ? 'border-destructive' : 'border-input'
                  "
                  @input="clearFieldError(activeFieldKey('freq'))"
                />
                <span
                  class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
                >
                  Hz
                </span>
              </div>
              <p
                v-if="fieldErrors[activeFieldKey('freq')]"
                :id="errorFieldId(activeFieldKey('freq'))"
                class="text-xs text-destructive"
              >
                {{ fieldErrors[activeFieldKey('freq')] }}
              </p>
            </div>

            <div v-if="eqTypeTakesGain(selectedBand.type)" class="min-w-0 space-y-1">
              <label
                :for="fieldId(activeFieldKey('gain'))"
                class="text-xs font-medium text-muted-foreground"
              >
                Versterking
              </label>
              <div class="relative">
                <input
                  :id="fieldId(activeFieldKey('gain'))"
                  v-model.number="selectedBand.gain"
                  type="number"
                  :name="`${activeRoom}.bands[${selectedIndex}].gain`"
                  :min="EQ_LIMITS.minGain"
                  :max="EQ_LIMITS.maxGain"
                  step="0.1"
                  inputmode="decimal"
                  :disabled="controlsDisabled"
                  :aria-invalid="fieldErrors[activeFieldKey('gain')] ? 'true' : 'false'"
                  :aria-describedby="
                    fieldErrors[activeFieldKey('gain')]
                      ? errorFieldId(activeFieldKey('gain'))
                      : undefined
                  "
                  class="h-10 w-full rounded-lg border bg-background pl-3 pr-10 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  :class="
                    fieldErrors[activeFieldKey('gain')] ? 'border-destructive' : 'border-input'
                  "
                  @input="clearFieldError(activeFieldKey('gain'))"
                />
                <span
                  class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
                >
                  dB
                </span>
              </div>
              <p
                v-if="fieldErrors[activeFieldKey('gain')]"
                :id="errorFieldId(activeFieldKey('gain'))"
                class="text-xs text-destructive"
              >
                {{ fieldErrors[activeFieldKey('gain')] }}
              </p>
            </div>

            <div class="min-w-0 space-y-1">
              <label
                :for="fieldId(activeFieldKey('q'))"
                class="text-xs font-medium text-muted-foreground"
              >
                Q-factor
              </label>
              <input
                :id="fieldId(activeFieldKey('q'))"
                v-model.number="selectedBand.q"
                type="number"
                :name="`${activeRoom}.bands[${selectedIndex}].q`"
                :min="EQ_LIMITS.minQ"
                :max="EQ_LIMITS.maxQ"
                step="0.1"
                inputmode="decimal"
                :disabled="controlsDisabled"
                :aria-invalid="fieldErrors[activeFieldKey('q')] ? 'true' : 'false'"
                :aria-describedby="
                  fieldErrors[activeFieldKey('q')]
                    ? errorFieldId(activeFieldKey('q'))
                    : undefined
                "
                class="h-10 w-full rounded-lg border bg-background px-3 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                :class="
                  fieldErrors[activeFieldKey('q')] ? 'border-destructive' : 'border-input'
                "
                @input="clearFieldError(activeFieldKey('q'))"
              />
              <p
                v-if="fieldErrors[activeFieldKey('q')]"
                :id="errorFieldId(activeFieldKey('q'))"
                class="text-xs text-destructive"
              >
                {{ fieldErrors[activeFieldKey('q')] }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2 border-t pt-4">
        <button
          type="button"
          class="inline-flex h-10 items-center justify-center gap-2 rounded-lg border bg-background px-3 text-sm font-medium transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="controlsDisabled || dirty"
          :title="dirty ? 'Verwerp eerst je wijzigingen' : undefined"
          @click="loadEq"
        >
          <Icon name="lucide:rotate-ccw" class="size-4" /> Opnieuw laden
        </button>
        <button
          v-if="dirty"
          type="button"
          class="inline-flex h-10 items-center justify-center rounded-lg border bg-background px-3 text-sm font-medium transition hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="busy"
          @click="discardChanges"
        >
          Wijzigingen verwerpen
        </button>
        <button
          type="submit"
          class="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:ml-auto"
          :disabled="controlsDisabled || !dirty"
        >
          <Icon v-if="busy" name="lucide:loader-circle" class="size-4 animate-spin" />
          <Icon v-else name="lucide:save" class="size-4" />
          Opslaan en toepassen
        </button>
      </div>
      <p class="text-xs text-muted-foreground">
        Opslaan herstart CamillaDSP kort; het geluid valt daarbij even weg. De equalizer geldt per
        uitgang: woonkamer (A) en keuken (B). Alleen beheerders en audiobeheerders kunnen de
        equalizer aanpassen.
      </p>
    </form>
  </section>
</template>

<style scoped>
.eq-plot {
  border-color: color-mix(in oklab, var(--foreground) 10%, transparent);
  background:
    radial-gradient(
      120% 110% at 50% 0%,
      color-mix(in oklab, var(--primary) 13%, transparent),
      transparent 58%
    ),
    linear-gradient(
      180deg,
      color-mix(in oklab, var(--background) 78%, #000) 0%,
      color-mix(in oklab, var(--background) 94%, #000) 100%
    );
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / 0.04),
    inset 0 0 48px rgb(0 0 0 / 0.28);
}

.eq-grid-minor {
  stroke: color-mix(in oklab, var(--foreground) 8%, transparent);
}

.eq-grid-major {
  stroke: color-mix(in oklab, var(--foreground) 18%, transparent);
}

.eq-crosshair {
  stroke: var(--primary);
  stroke-width: 1;
  stroke-dasharray: 3 5;
  opacity: 0.32;
}

.eq-curve {
  fill: none;
  stroke: var(--primary);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  filter: drop-shadow(0 0 6px color-mix(in oklab, var(--primary) 45%, transparent));
}

.eq-selected-curve {
  fill: none;
  stroke: var(--primary);
  stroke-width: 1.25;
  stroke-dasharray: 4 4;
}

.eq-ghost-curve {
  fill: none;
  stroke: color-mix(in oklab, var(--foreground) 55%, transparent);
  stroke-width: 1.25;
  stroke-dasharray: 3 5;
  opacity: 0.55;
}

.eq-stop-top {
  stop-color: var(--primary);
  stop-opacity: 0.34;
}

.eq-stop-mid {
  stop-color: var(--primary);
  stop-opacity: 0.1;
}

.eq-stop-bottom {
  stop-color: var(--primary);
  stop-opacity: 0;
}

.eq-handle {
  cursor: grab;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  transform: translate(-50%, -50%);
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.35);
  transition:
    transform 150ms ease,
    box-shadow 150ms ease,
    background-color 150ms ease,
    border-color 150ms ease,
    color 150ms ease;
}

.eq-handle:hover {
  transform: translate(-50%, -50%) scale(1.08);
}

.eq-handle:active {
  cursor: grabbing;
}

.eq-handle-selected {
  transform: translate(-50%, -50%) scale(1.12);
}

.eq-handle:focus-visible {
  outline: 2px solid var(--foreground);
  outline-offset: 3px;
}

@media (prefers-reduced-motion: reduce) {
  .eq-handle {
    transition: none;
  }

  .eq-handle:hover,
  .eq-handle-selected {
    transform: translate(-50%, -50%);
  }
}
</style>
