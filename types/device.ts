export interface DeviceState {
  type: 'state'
  hostname: string
  uptime_s: number
  camilladsp: string
  preset: string | null
  presets: string[]
}

export type LogUnit = 'camilladsp' | 'dsp-agent' | 'kernel'
export type ConfigFile = 'active' | 'base' | 'presets'
export type EditableConfigFile = Exclude<ConfigFile, 'active'>
export const MAX_CONFIG_BYTES = 64_000

export const EQ_BAND_TYPES = [
  'Peaking',
  'Lowshelf',
  'Highshelf',
  'Lowpass',
  'Highpass',
  'Bandpass',
  'Notch',
  'Allpass',
] as const

export type EqBandType = (typeof EQ_BAND_TYPES)[number]

export const EQ_LIMITS = {
  minFreq: 20,
  maxFreq: 20_000,
  minGain: -24,
  maxGain: 24,
  minQ: 0.1,
  maxQ: 20,
  maxBands: 32,
} as const

export interface EqBand {
  type: EqBandType
  freq: number
  gain?: number
  q: number
  enabled: boolean
}

export const EQ_OUTPUTS = ['woonkamer', 'keuken'] as const

export type EqOutput = (typeof EQ_OUTPUTS)[number]

export const EQ_OUTPUT_META: Record<EqOutput, { label: string; letter: string; channels: string }> = {
  woonkamer: { label: 'Woonkamer', letter: 'A', channels: '0–1' },
  keuken: { label: 'Keuken', letter: 'B', channels: '2–3' },
}

export interface EqOutputConfig {
  enabled: boolean
  bands: EqBand[]
}

export interface EqConfig {
  woonkamer: EqOutputConfig
  keuken: EqOutputConfig
}

// page -> server -> device (the server adds `id`)
export type Command =
  | { type: 'ping' }
  | { type: 'get_state' }
  | { type: 'get_info' }
  | { type: 'get_audio' }
  | { type: 'get_config'; file: ConfigFile }
  | { type: 'get_logs'; unit: LogUnit; lines: number }
  | { type: 'restart_camilladsp' }
  | { type: 'get_eq' }
  | { type: 'set_eq'; woonkamer: EqOutputConfig; keuken: EqOutputConfig }
  | { type: 'set_preset'; preset: string }
  | { type: 'update_config'; file: EditableConfigFile; content: string }

// device -> server
export interface Reply {
  type: 'reply'
  id: string
  ok: boolean
  data?: unknown
  error?: string
  ms: number // time the device spent on the command
}

export interface DeviceLog {
  type: 'log'
  level: 'info' | 'warn' | 'error'
  msg: string
  ts: number
}

// server -> page
export interface DebugEvent {
  ts: number
  source: 'server' | 'device'
  level: 'info' | 'warn' | 'error'
  msg: string
}

export interface CommandResult {
  ok: boolean
  data?: unknown
  error?: string
  deviceMs?: number
  roundTripMs: number
}

export interface DeviceStatus {
  online: boolean
  lastSeen: number
  connectedAt: number
  state: DeviceState | null
}

const LOG_UNITS: readonly LogUnit[] = ['camilladsp', 'dsp-agent', 'kernel']
const CONFIG_FILES: readonly ConfigFile[] = ['active', 'base', 'presets']
const EQ_GAIN_TYPES: readonly EqBandType[] = ['Peaking', 'Lowshelf', 'Highshelf']
const EQ_TYPE_KEYS = new Map(EQ_BAND_TYPES.map((type) => [type.toLowerCase(), type]))

export function eqTypeTakesGain(type: EqBandType): boolean {
  return EQ_GAIN_TYPES.includes(type)
}

export function normalizeEqBandType(value: unknown): EqBandType | null {
  if (typeof value !== 'string') return null
  const key = value.trim().toLowerCase().replace(/[_\-\s]/g, '')
  return EQ_TYPE_KEYS.get(key) ?? null
}

function eqNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value >= min && value <= max ? value : null
}

const EQ_BAND_KEYS = new Set(['type', 'freq', 'gain', 'q', 'enabled'])
const EQ_OUTPUT_KEYS = new Set(['enabled', 'bands'])
const EQ_OUTPUT_SET = new Set<string>(EQ_OUTPUTS)

export function normalizeEqBand(raw: unknown): EqBand | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const band = raw as Record<string, unknown>
  if (Object.keys(band).some((key) => !EQ_BAND_KEYS.has(key))) return null

  const type = normalizeEqBandType(band.type)
  if (!type) return null

  const freq = eqNumber(band.freq, EQ_LIMITS.minFreq, EQ_LIMITS.maxFreq)
  if (freq === null) return null
  const q = eqNumber(band.q, EQ_LIMITS.minQ, EQ_LIMITS.maxQ)
  if (q === null) return null

  const takesGain = eqTypeTakesGain(type)
  const gain = takesGain ? eqNumber(band.gain, EQ_LIMITS.minGain, EQ_LIMITS.maxGain) : null
  if (takesGain && gain === null) return null
  if (!takesGain && band.gain !== undefined && band.gain !== null) return null

  let enabled = true
  if (band.enabled !== undefined) {
    if (typeof band.enabled !== 'boolean') return null
    enabled = band.enabled
  }

  if (gain !== null) return { type, freq, gain, q, enabled }
  return { type, freq, q, enabled }
}

export function normalizeEqOutputConfig(raw: unknown): EqOutputConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const output = raw as Record<string, unknown>
  if (Object.keys(output).some((key) => !EQ_OUTPUT_KEYS.has(key))) return null
  if (typeof output.enabled !== 'boolean' || !Array.isArray(output.bands)) return null
  if (output.bands.length > EQ_LIMITS.maxBands) return null

  const bands: EqBand[] = []
  for (const rawBand of output.bands) {
    const band = normalizeEqBand(rawBand)
    if (!band) return null
    bands.push(band)
  }
  return { enabled: output.enabled, bands }
}

export function normalizeEqConfig(raw: unknown): EqConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const eq = raw as Record<string, unknown>
  if (Object.keys(eq).some((key) => !EQ_OUTPUT_SET.has(key))) return null
  if (Object.keys(eq).length !== EQ_OUTPUTS.length) return null

  const result = {} as Record<EqOutput, EqOutputConfig>
  for (const output of EQ_OUTPUTS) {
    const normalized = normalizeEqOutputConfig(eq[output])
    if (!normalized) return null
    result[output] = normalized
  }
  return result as unknown as EqConfig
}

export function isEqConfig(x: unknown): x is EqConfig {
  return normalizeEqConfig(x) !== null
}

export function parseCommand(x: unknown): Command | null {
  const c = x as Record<string, unknown> | null
  if (!c || typeof c.type !== 'string') return null
  const t = c.type
  switch (t) {
    case 'ping':
    case 'get_state':
    case 'get_info':
    case 'get_audio':
    case 'restart_camilladsp':
      return { type: t }
    case 'get_config':
      return CONFIG_FILES.includes(c.file as ConfigFile)
        ? { type: 'get_config', file: c.file as ConfigFile }
        : null
    case 'get_eq':
      return { type: 'get_eq' }
    case 'set_eq': {
      const eq = normalizeEqConfig({ woonkamer: c.woonkamer, keuken: c.keuken })
      return eq ? { type: 'set_eq', ...eq } : null
    }
    case 'get_logs': {
      const lines = Number(c.lines ?? 100)
      return LOG_UNITS.includes(c.unit as LogUnit) && Number.isInteger(lines) && lines >= 1 && lines <= 500
        ? { type: 'get_logs', unit: c.unit as LogUnit, lines }
        : null
    }
    case 'set_preset':
      return typeof c.preset === 'string' ? { type: 'set_preset', preset: c.preset } : null
    case 'update_config':
      return (
        (c.file === 'base' || c.file === 'presets') &&
        typeof c.content === 'string' &&
        new TextEncoder().encode(c.content).length <= MAX_CONFIG_BYTES
      )
        ? { type: 'update_config', file: c.file, content: c.content }
        : null
    default:
      return null
  }
}

export function isDeviceState(x: unknown): x is DeviceState {
  const s = x as Partial<DeviceState> | null
  return (
    !!s &&
    s.type === 'state' &&
    typeof s.hostname === 'string' &&
    typeof s.uptime_s === 'number' &&
    typeof s.camilladsp === 'string' &&
    (s.preset === null || typeof s.preset === 'string') &&
    Array.isArray(s.presets) &&
    s.presets.every((p) => typeof p === 'string')
  )
}

export function isReply(x: unknown): x is Reply {
  const r = x as Partial<Reply> | null
  return !!r && r.type === 'reply' && typeof r.id === 'string' && typeof r.ok === 'boolean' && typeof r.ms === 'number'
}

export function isDeviceLog(x: unknown): x is DeviceLog {
  const l = x as Partial<DeviceLog> | null
  return (
    !!l &&
    l.type === 'log' &&
    (l.level === 'info' || l.level === 'warn' || l.level === 'error') &&
    typeof l.msg === 'string'
  )
}