import { ApiError } from '@/lib/api'
import { refreshSession, sso } from '@/lib/sso'

export const SOLAR_API = '/api/studio/solar'
export const SITE_SLUG = 'bhadla-sim'
export const SAMPLE_URL = `${SOLAR_API}/sample`

export type SolarSeverity = 'low' | 'medium' | 'high'
export type MissionKind = 'demo' | 'upload' | 'archive'
export type MissionStatus = 'queued' | 'running' | 'ready' | 'failed'
export type MediaKind = 'rgb' | 'thermal' | 'fused'

export type GeoJsonGeometry = {
  type: string
  coordinates: unknown
}

export type GeoJsonFeature<P = Record<string, unknown>> = {
  type: 'Feature'
  geometry: GeoJsonGeometry | null
  properties: P
  id?: string | number
}

export type GeoJsonCollection<P = Record<string, unknown>> = {
  type: 'FeatureCollection'
  features: GeoJsonFeature<P>[]
}

export type SolarModel = {
  status?: string
  name?: string
  sha?: string
}

export type SolarStatus = {
  model_online: boolean
  model: SolarModel | null
  queue_length: number | null
  upload_max_mb: number | null
  uploads_per_day: number | null
  can_upload: boolean
  signed_in: boolean
}

export type SolarSite = {
  slug: string
  name: string
  epsg: number | null
  simulated: boolean
  boundary: GeoJsonGeometry | GeoJsonFeature | GeoJsonCollection | null
}

export type SolarMission = {
  id: string
  site_id?: string
  kind: MissionKind | string
  name: string
  status: MissionStatus | string
  stage: string
  progress: number
  error: string | null
  model: SolarModel | null
  stats: Record<string, unknown>
  timings: Record<string, unknown>
  flown_at?: string | null
  created_at?: string | null
}

export type ModuleProps = {
  id?: number
  label?: string
  row_no?: number
  col_no?: number
}

export type FrameProps = {
  id: string
  seq?: number
  captured_at?: string
  agl_m?: number
  gsd_thermal_cm?: number | null
  gsd_rgb_cm?: number | null
  fix_quality?: number | null
  alignment?: Record<string, unknown>
}

export type DefectProps = {
  id: number
  module_id?: number
  frame_id?: string
  label?: string | null
  confidence?: number | null
  probs?: Record<string, number> | number[] | null
  severity: SolarSeverity | string
  delta_t_c: number
  t_max_c: number
  t_ref_c: number
  frames_seen?: number
  module_label?: string
  label_name?: string
}

export type SearchResult = {
  count: number
  truncated: boolean
  query_ms: number | null
  frames: GeoJsonFeature<Record<string, unknown>>[]
}

export type ExplainPlan = {
  execution_ms: number | null
  node_types: string[]
}

export type ExplainResult = {
  with_index: ExplainPlan
  without_index: ExplainPlan
}

export function mediaUrl(frameId: string, kind: MediaKind): string {
  return `${SOLAR_API}/media/${frameId}/${kind}`
}

export function cropUrl(defectId: number): string {
  return `${SOLAR_API}/media/defects/${defectId}`
}

export function missionBusy(mission: SolarMission | null): boolean {
  return Boolean(mission && (mission.status === 'queued' || mission.status === 'running'))
}

export function modelOffline(model: SolarModel | null | undefined, status?: SolarStatus | null): boolean {
  if (model?.status === 'offline') return true
  if (status && !status.model_online) return true
  return false
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asBool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback
}

async function readError(response: Response, fallback: string): Promise<ApiError> {
  const body = await response.json().catch(() => ({}))
  const detail = typeof (body as { detail?: unknown }).detail === 'string' ? (body as { detail: string }).detail : fallback
  return new ApiError(response.status, detail)
}

function unreachable(): ApiError {
  return new ApiError(0, 'The solar API is not reachable. Start the backend and try again.')
}

async function solarFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const method = (init.method || 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = sso.csrfToken()
    if (csrf) headers.set('X-CSRF-Token', csrf)
  }
  try {
    return await fetch(`${SOLAR_API}${path}`, { ...init, headers, credentials: 'include' })
  } catch {
    throw unreachable()
  }
}

async function solarJson<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  let response = await solarFetch(path, { ...init, headers })
  if (response.status === 401 && retry && (await refreshSession())) {
    response = await solarFetch(path, { ...init, headers })
  }
  if (response.status === 204) return undefined as T
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    throw unreachable()
  }
  if (!response.ok) throw await readError(response, 'The solar request failed')
  return (await response.json()) as T
}

function parseModel(value: unknown): SolarModel | null {
  if (!value) return null
  if (typeof value === 'string') return { status: value }
  const row = asRecord(value)
  if (!Object.keys(row).length) return null
  return {
    status: asString(row.status) || undefined,
    name: asString(row.name) || undefined,
    sha: asString(row.sha) || undefined,
  }
}

function parseMission(value: unknown): SolarMission {
  const row = asRecord(value)
  return {
    id: asString(row.id),
    site_id: asString(row.site_id) || undefined,
    kind: asString(row.kind, 'demo'),
    name: asString(row.name, 'Mission'),
    status: asString(row.status, 'queued'),
    stage: asString(row.stage, 'queued'),
    progress: asNumber(row.progress) ?? 0,
    error: typeof row.error === 'string' ? row.error : null,
    model: parseModel(row.model),
    stats: asRecord(row.stats),
    timings: asRecord(row.timings),
    flown_at: typeof row.flown_at === 'string' ? row.flown_at : null,
    created_at: typeof row.created_at === 'string' ? row.created_at : null,
  }
}

function parseCollection<P = Record<string, unknown>>(value: unknown): GeoJsonCollection<P> {
  const row = asRecord(value)
  const features = Array.isArray(row.features) ? row.features : Array.isArray(value) ? value : []
  return {
    type: 'FeatureCollection',
    features: features.filter((item) => item && typeof item === 'object') as GeoJsonFeature<P>[],
  }
}

function parseStatus(value: unknown): SolarStatus {
  const row = asRecord(value)
  const model = parseModel(row.model)
  const onlineFlag = row.model_online ?? row.online
  const modelOnline =
    typeof onlineFlag === 'boolean'
      ? onlineFlag
      : model?.status === 'ok' || model?.status === 'online'
  return {
    model_online: Boolean(modelOnline),
    model,
    queue_length: asNumber(row.queue_length) ?? asNumber(row.queue) ?? asNumber(row.worker_queue),
    upload_max_mb: asNumber(row.upload_max_mb) ?? asNumber(asRecord(row.limits).upload_max_mb),
    uploads_per_day: asNumber(row.uploads_per_day) ?? asNumber(asRecord(row.limits).uploads_per_day),
    can_upload: asBool(row.can_upload, asBool(row.may_upload, false)),
    signed_in: asBool(row.signed_in, false),
  }
}

function parseSite(value: unknown): SolarSite {
  const row = asRecord(value)
  const nested = asRecord(row.site)
  const src = Object.keys(nested).length ? { ...nested, ...row } : row
  return {
    slug: asString(src.slug, SITE_SLUG),
    name: asString(src.name, 'Simulated plant'),
    epsg: asNumber(src.epsg) ?? asNumber(src.utm_zone),
    simulated: asBool(src.simulated, true),
    boundary: (src.boundary as SolarSite['boundary']) ?? null,
  }
}

function parseSearch(value: unknown): SearchResult {
  const row = asRecord(value)
  const collection = parseCollection(row.features ? row : row.frames ?? row)
  const frames = Array.isArray(row.frames)
    ? (row.frames as GeoJsonFeature<Record<string, unknown>>[])
    : collection.features
  return {
    count: asNumber(row.count) ?? frames.length,
    truncated: asBool(row.truncated, false),
    query_ms: asNumber(row.query_ms),
    frames,
  }
}

function parsePlan(value: unknown): ExplainPlan {
  const row = asRecord(value)
  const nodes = row.node_types ?? row.nodes ?? row.node_type
  return {
    execution_ms:
      asNumber(row.execution_ms) ??
      asNumber(row.execution_time_ms) ??
      asNumber(row.execution_time) ??
      asNumber(row.time_ms),
    node_types: Array.isArray(nodes) ? nodes.map(String) : typeof nodes === 'string' ? [nodes] : [],
  }
}

function parseExplain(value: unknown): ExplainResult {
  const row = asRecord(value)
  return {
    with_index: parsePlan(row.with_index ?? row.indexed ?? row.withIndex),
    without_index: parsePlan(row.without_index ?? row.sequential ?? row.withoutIndex ?? row.no_index),
  }
}

export async function solarStatus(): Promise<SolarStatus> {
  return parseStatus(await solarJson<unknown>('/status'))
}

export async function solarSite(slug = SITE_SLUG): Promise<SolarSite> {
  return parseSite(await solarJson<unknown>(`/sites/${slug}`))
}

export async function solarModules(slug = SITE_SLUG): Promise<GeoJsonCollection<ModuleProps>> {
  return parseCollection<ModuleProps>(await solarJson<unknown>(`/sites/${slug}/modules`))
}

export async function solarMissions(): Promise<SolarMission[]> {
  const body = await solarJson<unknown>('/missions')
  const list = Array.isArray(body) ? body : Array.isArray(asRecord(body).missions) ? asRecord(body).missions : []
  return (list as unknown[]).map(parseMission).filter((mission) => mission.id)
}

export async function solarMission(id: string): Promise<SolarMission> {
  return parseMission(await solarJson<unknown>(`/missions/${id}`))
}

export async function solarFrames(id: string): Promise<GeoJsonCollection<FrameProps>> {
  return parseCollection<FrameProps>(await solarJson<unknown>(`/missions/${id}/frames`))
}

export async function solarDefects(
  id: string,
  filters: { severity?: string; label?: string } = {},
): Promise<GeoJsonCollection<DefectProps>> {
  const params = new URLSearchParams()
  if (filters.severity) params.set('severity', filters.severity)
  if (filters.label) params.set('label', filters.label)
  const query = params.toString()
  return parseCollection<DefectProps>(await solarJson<unknown>(`/missions/${id}/defects${query ? `?${query}` : ''}`))
}

export async function solarSearch(missionId: string, bbox: [number, number, number, number]): Promise<SearchResult> {
  const params = new URLSearchParams({
    mission_id: missionId,
    bbox: bbox.join(','),
  })
  return parseSearch(await solarJson<unknown>(`/frames/search?${params}`))
}

export async function solarExplain(missionId: string, bbox: [number, number, number, number]): Promise<ExplainResult> {
  const params = new URLSearchParams({
    mission_id: missionId,
    bbox: bbox.join(','),
  })
  return parseExplain(await solarJson<unknown>(`/frames/search/explain?${params}`))
}

/** Multipart POST. Never sets Content-Type: the browser adds the boundary. */
export async function solarUpload(file: File): Promise<SolarMission> {
  const send = () => {
    const form = new FormData()
    form.append('file', file)
    const headers = new Headers()
    const csrf = sso.csrfToken()
    if (csrf) headers.set('X-CSRF-Token', csrf)
    return fetch(`${SOLAR_API}/missions`, { method: 'POST', body: form, headers, credentials: 'include' })
  }
  let response: Response
  try {
    response = await send()
  } catch {
    throw unreachable()
  }
  if (response.status === 401 && (await refreshSession())) {
    try {
      response = await send()
    } catch {
      throw unreachable()
    }
  }
  if (response.status === 401) throw new ApiError(401, 'Sign in to upload a mission')
  if (!response.ok) throw await readError(response, 'The upload failed')
  return parseMission(await response.json())
}

export async function solarDelete(id: string): Promise<void> {
  await solarJson<void>(`/missions/${id}`, { method: 'DELETE' })
}

export function pickDemo(missions: SolarMission[]): SolarMission | null {
  return missions.find((mission) => mission.kind === 'demo' && mission.status === 'ready')
    ?? missions.find((mission) => mission.kind === 'demo')
    ?? null
}

export function pickArchive(missions: SolarMission[]): SolarMission | null {
  return missions.find((mission) => mission.kind === 'archive') ?? null
}

export function topClasses(
  probs: DefectProps['probs'],
  limit = 3,
): Array<{ label: string; probability: number }> {
  if (!probs) return []
  const rows = Array.isArray(probs)
    ? probs.map((probability, index) => ({ label: String(index), probability }))
    : Object.entries(probs).map(([label, probability]) => ({ label, probability: Number(probability) }))
  return rows
    .filter((row) => Number.isFinite(row.probability))
    .sort((a, b) => b.probability - a.probability)
    .slice(0, limit)
}

export function moduleName(props: DefectProps | ModuleProps | undefined): string {
  if (!props) return 'Module'
  if ('module_label' in props && props.module_label) return props.module_label
  if ('label_name' in props && props.label_name) return props.label_name
  if (props.label && /^R\d+-M\d+$/i.test(props.label)) return props.label
  if ('row_no' in props && 'col_no' in props && props.row_no != null && props.col_no != null) {
    return `R${String(props.row_no).padStart(2, '0')}-M${String(props.col_no).padStart(2, '0')}`
  }
  return props.label || 'Module'
}

export function evalNumbers(stats: Record<string, unknown>): Array<{ label: string; value: string }> {
  const evalBlock = asRecord(stats.eval)
  const source = Object.keys(evalBlock).length ? evalBlock : stats
  const labels: Record<string, string> = {
    align_after_px: 'Thermal to RGB error after refinement',
    align_before_px: 'Thermal to RGB error before refinement',
    ground_error_m: 'Ground position error',
    precision: 'Fault detection precision',
    recall: 'Fault detection recall',
    class_accuracy: 'Class accuracy on detected faults',
    precision_offline: 'Detection precision with the model offline',
    recall_offline: 'Detection recall with the model offline',
  }
  const rows: Array<{ label: string; value: string }> = []
  for (const [key, label] of Object.entries(labels)) {
    const value = source[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      rows.push({ label, value: String(value) })
    }
  }
  return rows
}
