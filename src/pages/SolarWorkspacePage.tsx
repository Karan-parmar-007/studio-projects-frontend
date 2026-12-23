import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { ApiError } from '@/lib/api'
import { sso } from '@/lib/sso'
import { useAuth } from '@/components/Auth'
import {
  SITE_SLUG,
  SAMPLE_URL,
  cropUrl,
  mediaUrl,
  missionBusy,
  modelOffline,
  moduleName,
  pickArchive,
  pickDemo,
  solarDefects,
  solarDelete,
  solarExplain,
  solarFrames,
  solarMission,
  solarMissions,
  solarModules,
  solarSearch,
  solarSite,
  solarStatus,
  solarUpload,
  topClasses,
  type DefectProps,
  type ExplainResult,
  type FrameProps,
  type GeoJsonCollection,
  type GeoJsonFeature,
  type ModuleProps,
  type SearchResult,
  type SolarMission,
  type SolarSeverity,
  type SolarStatus,
} from '@/lib/solar'

const TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const ATTRIBUTION = 'Tiles &copy; Esri'
const OFFLINE_LINE = "The model on Karan's PC is offline. Faults below come from temperature only."
const SEVERITIES: Array<SolarSeverity | 'all'> = ['all', 'high', 'medium', 'low']

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 0) return err.message
  if (err instanceof ApiError || err instanceof Error) return err.message
  return fallback
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function severityStyle(severity: string, selected: boolean): L.PathOptions {
  const weight = selected ? 4 : 2
  if (severity === 'high') {
    return { color: token('--color-fault-high'), weight: weight + 1, fillColor: token('--color-fault-high'), fillOpacity: 0.35 }
  }
  if (severity === 'medium') {
    return {
      color: token('--color-fault-medium'),
      weight,
      dashArray: '7 4',
      fillColor: token('--color-fault-medium'),
      fillOpacity: 0.28,
    }
  }
  return {
    color: token('--color-fault-low'),
    weight,
    dashArray: '2 4',
    fillColor: token('--color-fault-low'),
    fillOpacity: 0.22,
  }
}

function formatTemp(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)} C` : 'Not recorded'
}

function alignmentMethod(frame: FrameProps | undefined): string {
  const method = frame?.alignment && typeof frame.alignment.method === 'string' ? frame.alignment.method : ''
  if (method === 'layout_ecc') return 'Layout snap'
  if (method === 'mission_median') return 'Mission median'
  if (method === 'pose_only') return 'Pose only'
  return method || 'Not recorded'
}

function gpsFix(value: number | null | undefined): string {
  if (value == null) return 'Not recorded'
  if (value === 1) return 'Fixed'
  return String(value)
}

export function SolarWorkspacePage() {
  const { user } = useAuth()
  const mapNode = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const modulesLayer = useRef<L.GeoJSON | null>(null)
  const defectsLayer = useRef<L.GeoJSON | null>(null)
  const framesLayer = useRef<L.GeoJSON | null>(null)
  const searchLayer = useRef<L.Rectangle | null>(null)
  const clickStart = useRef<L.LatLng | null>(null)

  const [status, setStatus] = useState<SolarStatus | null>(null)
  const [missions, setMissions] = useState<SolarMission[]>([])
  const [mission, setMission] = useState<SolarMission | null>(null)
  const [modules, setModules] = useState<GeoJsonCollection<ModuleProps> | null>(null)
  const [frames, setFrames] = useState<GeoJsonCollection<FrameProps> | null>(null)
  const [defects, setDefects] = useState<GeoJsonCollection<DefectProps> | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [tilesFailed, setTilesFailed] = useState(false)
  const [showFootprints, setShowFootprints] = useState(false)
  const [severity, setSeverity] = useState<SolarSeverity | 'all'>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [opacity, setOpacity] = useState(0.5)
  const [searchMode, setSearchMode] = useState(false)
  const [searchHint, setSearchHint] = useState('')
  const [search, setSearch] = useState<SearchResult | null>(null)
  const [searchError, setSearchError] = useState('')
  const [searching, setSearching] = useState(false)
  const [explain, setExplain] = useState<ExplainResult | null>(null)
  const [explainError, setExplainError] = useState('')
  const [explaining, setExplaining] = useState(false)
  const [bbox, setBbox] = useState<[number, number, number, number] | null>(null)
  const [uploadError, setUploadError] = useState('')
  const [needSignIn, setNeedSignIn] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const selected = useMemo(
    () => defects?.features.find((feature) => feature.properties.id === selectedId) ?? null,
    [defects, selectedId],
  )
  const selectedFrame = useMemo(() => {
    const frameId = selected?.properties.frame_id
    if (!frameId || !frames) return undefined
    return frames.features.find((feature) => String(feature.properties.id) === String(frameId))?.properties
  }, [frames, selected])

  const visibleDefects = useMemo(() => {
    const rows = defects?.features ?? []
    if (severity === 'all') return rows
    return rows.filter((feature) => feature.properties.severity === severity)
  }, [defects, severity])

  const offline = modelOffline(mission?.model, status)

  const loadMissionData = useCallback(async (next: SolarMission) => {
    setMission(next)
    if (next.status !== 'ready') {
      setFrames(null)
      setDefects(null)
      return
    }
    const [nextFrames, nextDefects] = await Promise.all([solarFrames(next.id), solarDefects(next.id)])
    setFrames(nextFrames)
    setDefects(nextDefects)
  }, [])

  useEffect(() => {
    let live = true
    async function boot() {
      setLoading(true)
      setLoadError('')
      try {
        const [nextStatus, site, nextModules, nextMissions] = await Promise.all([
          solarStatus().catch(() => null),
          solarSite(SITE_SLUG).catch(() => null),
          solarModules(SITE_SLUG),
          solarMissions(),
        ])
        if (!live) return
        setStatus(nextStatus)
        setModules(nextModules)
        setMissions(nextMissions)
        const demo = pickDemo(nextMissions)
        const chosen = demo ?? nextMissions.find((item) => item.kind !== 'archive') ?? nextMissions[0] ?? null
        if (chosen) {
          const detail = await solarMission(chosen.id)
          if (!live) return
          await loadMissionData(detail)
        }
        if (!site && !nextModules.features.length) {
          setLoadError('The plant layout is not available yet.')
        }
      } catch (err) {
        if (!live) return
        setLoadError(messageOf(err, 'The solar API is not reachable. Start the backend and try again.'))
      } finally {
        if (live) setLoading(false)
      }
    }
    void boot()
    return () => {
      live = false
    }
  }, [loadMissionData])

  useEffect(() => {
    if (!missionBusy(mission) || !mission) return
    const id = mission.id
    const timer = window.setInterval(() => {
      solarMission(id)
        .then(async (detail) => {
          setMission(detail)
          setMissions((rows) => rows.map((row) => (row.id === detail.id ? detail : row)))
          if (detail.status === 'ready') await loadMissionData(detail)
        })
        .catch((err) => setLoadError(messageOf(err, 'Could not read mission status.')))
    }, 1500)
    return () => window.clearInterval(timer)
  }, [mission, loadMissionData])

  useEffect(() => {
    const node = mapNode.current
    if (!node || mapRef.current) return
    const map = L.map(node, {
      zoomControl: true,
      attributionControl: true,
      fadeAnimation: !reducedMotion(),
      zoomAnimation: !reducedMotion(),
    })
    map.setView([27.53, 71.91], 17)
    const tiles = L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19, maxNativeZoom: 18 })
    tiles.on('tileerror', () => setTilesFailed(true))
    tiles.addTo(map)
    mapRef.current = map
    const resize = () => map.invalidateSize()
    window.setTimeout(resize, 50)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !modules) return
    modulesLayer.current?.remove()
    const layer = L.geoJSON(modules as GeoJSON.GeoJsonObject, {
      style: {
        color: token('--color-module'),
        weight: 1,
        fillOpacity: 0,
      },
    })
    layer.addTo(map)
    modulesLayer.current = layer
    const bounds = layer.getBounds()
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24], animate: !reducedMotion() })
  }, [modules])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    defectsLayer.current?.remove()
    if (!visibleDefects.length) {
      defectsLayer.current = null
      return
    }
    const collection: GeoJsonCollection<DefectProps> = { type: 'FeatureCollection', features: visibleDefects }
    const layer = L.geoJSON(collection as GeoJSON.GeoJsonObject, {
      style: (feature) => {
        const props = (feature?.properties ?? {}) as DefectProps
        return severityStyle(String(props.severity), props.id === selectedId)
      },
      onEachFeature: (feature, featLayer) => {
        featLayer.on('click', () => {
          const id = (feature.properties as DefectProps).id
          if (typeof id === 'number') setSelectedId(id)
        })
      },
    })
    layer.addTo(map)
    defectsLayer.current = layer
  }, [visibleDefects, selectedId])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    framesLayer.current?.remove()
    framesLayer.current = null
    if (!showFootprints || !frames?.features.length) return
    const layer = L.geoJSON(frames as GeoJSON.GeoJsonObject, {
      style: {
        color: token('--color-footprint'),
        weight: 1,
        fillOpacity: 0.04,
      },
    })
    layer.addTo(map)
    framesLayer.current = layer
  }, [frames, showFootprints])

  useEffect(() => {
    const map = mapRef.current
    if (!map || selectedId == null || !defectsLayer.current) return
    defectsLayer.current.eachLayer((layer) => {
      const feature = (layer as L.GeoJSON & { feature?: GeoJsonFeature<DefectProps> }).feature
      if (feature?.properties.id === selectedId && 'getBounds' in layer) {
        const bounds = (layer as L.Polygon).getBounds()
        if (bounds.isValid()) map.panTo(bounds.getCenter(), { animate: !reducedMotion() })
      }
    })
  }, [selectedId])

  const runSearch = useCallback(
    async (box: [number, number, number, number]) => {
      const archive = pickArchive(missions)
      if (!archive) {
        setSearchError('The archive mission is not available yet.')
        return
      }
      setSearching(true)
      setSearchError('')
      setExplain(null)
      setExplainError('')
      setBbox(box)
      try {
        const detail = await solarMission(archive.id)
        await loadMissionData(detail)
        const result = await solarSearch(archive.id, box)
        setSearch(result)
      } catch (err) {
        setSearch(null)
        setSearchError(messageOf(err, 'The area search failed.'))
      } finally {
        setSearching(false)
      }
    },
    [loadMissionData, missions],
  )

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    function onClick(event: L.LeafletMouseEvent) {
      if (!searchMode) return
      if (!clickStart.current) {
        clickStart.current = event.latlng
        setSearchHint('Click the opposite corner.')
        return
      }
      const start = clickStart.current
      clickStart.current = null
      setSearchMode(false)
      setSearchHint('')
      const minLon = Math.min(start.lng, event.latlng.lng)
      const minLat = Math.min(start.lat, event.latlng.lat)
      const maxLon = Math.max(start.lng, event.latlng.lng)
      const maxLat = Math.max(start.lat, event.latlng.lat)
      searchLayer.current?.remove()
      const rect = L.rectangle(
        [
          [minLat, minLon],
          [maxLat, maxLon],
        ],
        { color: token('--color-search'), weight: 2, fillOpacity: 0.08 },
      )
      rect.addTo(map!)
      searchLayer.current = rect
      void runSearch([minLon, minLat, maxLon, maxLat])
    }
    map.on('click', onClick)
    return () => {
      map.off('click', onClick)
    }
  }, [searchMode, runSearch])

  async function onCompare() {
    const archive = pickArchive(missions)
    if (!archive || !bbox) return
    setExplaining(true)
    setExplainError('')
    try {
      setExplain(await solarExplain(archive.id, bbox))
    } catch (err) {
      setExplain(null)
      setExplainError(messageOf(err, 'The index comparison failed.'))
    } finally {
      setExplaining(false)
    }
  }

  async function onUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(true)
    setUploadError('')
    setNeedSignIn(false)
    try {
      const created = await solarUpload(file)
      setMissions((rows) => [created, ...rows.filter((row) => row.id !== created.id)])
      setMission(created)
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setNeedSignIn(true)
        setUploadError('Sign in to upload a mission.')
      } else {
        setUploadError(messageOf(err, 'The upload failed.'))
      }
    } finally {
      setUploading(false)
    }
  }

  async function onDelete() {
    if (!mission || mission.kind !== 'upload') return
    try {
      await solarDelete(mission.id)
      const next = missions.filter((row) => row.id !== mission.id)
      setMissions(next)
      const demo = pickDemo(next)
      if (demo) await loadMissionData(await solarMission(demo.id))
      else {
        setMission(null)
        setFrames(null)
        setDefects(null)
      }
    } catch (err) {
      setUploadError(messageOf(err, 'The mission could not be deleted.'))
    }
  }

  async function openMission(id: string) {
    try {
      await loadMissionData(await solarMission(id))
      setSelectedId(null)
    } catch (err) {
      setLoadError(messageOf(err, 'Could not open that mission.'))
    }
  }

  const rgb = selectedFrame?.id ? mediaUrl(String(selectedFrame.id), 'rgb') : ''
  const thermal = selectedFrame?.id ? mediaUrl(String(selectedFrame.id), 'thermal') : ''
  const classes = topClasses(selected?.properties.probs)

  return (
    <div className="space-y-4 pb-24">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-white">Solar map</h1>
          <p className="mt-2 text-sm text-slate">Simulated plant. Thermal crops are real.</p>
        </div>
        {missions.filter((item) => item.kind !== 'archive').length > 1 && (
          <label className="text-sm text-slate">
            Mission
            <select
              className={`mt-1 block rounded-xl border border-navy-border bg-light-navy px-3 py-2 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
              value={mission?.id ?? ''}
              onChange={(event) => void openMission(event.target.value)}
            >
              {missions
                .filter((item) => item.kind !== 'archive')
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>

      {offline && <p className="rounded-2xl border border-navy-border bg-light-navy px-4 py-3 text-sm text-white">{OFFLINE_LINE}</p>}

      {loadError && (
        <p className="rounded-2xl border border-navy-border bg-light-navy px-4 py-3 text-sm text-white" role="alert">
          {loadError}
        </p>
      )}

      {missionBusy(mission) && mission && (
        <p className="text-sm text-slate">
          Mission {mission.stage}, {mission.progress} percent.
        </p>
      )}
      {mission?.status === 'failed' && mission.error && (
        <p className="text-sm text-white" role="alert">
          {mission.error}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section className="space-y-3">
          <div className="relative overflow-hidden rounded-2xl border border-navy-border">
            <div ref={mapNode} className="solar-map h-[22rem] w-full lg:h-[36rem]" />
            <p className="pointer-events-none absolute right-3 top-3 z-[500] rounded-lg bg-map-banner px-3 py-1.5 text-xs text-on-image">
              Simulated plant. Thermal crops are real.
            </p>
            {tilesFailed && (
              <p className="absolute bottom-8 left-3 z-[500] rounded-lg bg-map-banner px-3 py-1.5 text-xs text-on-image">
                Satellite tiles did not load. The plant is still drawn.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`rounded-full border border-navy-border bg-light-navy px-4 py-2 text-sm text-white hover:border-green/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
              aria-pressed={showFootprints}
              onClick={() => setShowFootprints((value) => !value)}
            >
              {showFootprints ? 'Hide photo footprints' : 'Show photo footprints'}
            </button>
            <button
              type="button"
              className={`rounded-full border border-navy-border bg-light-navy px-4 py-2 text-sm text-white hover:border-green/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
              aria-pressed={searchMode}
              onClick={() => {
                clickStart.current = null
                setSearchMode(true)
                setSearchHint('Click two corners of the search area.')
              }}
            >
              Search by area
            </button>
          </div>
          {searchHint && <p className="text-sm text-slate">{searchHint}</p>}
        </section>

        <aside className="space-y-4">
          <section className="rounded-2xl border border-navy-border bg-light-navy p-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-white">Faults</h2>
              <label className="text-sm text-slate">
                Severity
                <select
                  className={`ml-2 rounded-lg border border-navy-border bg-navy px-2 py-1 text-sm text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
                  value={severity}
                  onChange={(event) => setSeverity(event.target.value as SolarSeverity | 'all')}
                >
                  {SEVERITIES.map((item) => (
                    <option key={item} value={item}>
                      {item === 'all' ? 'All' : item}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {loading && <p className="mt-3 text-sm text-slate">Loading faults.</p>}
            {!loading && loadError && !defects && <p className="mt-3 text-sm text-slate">{loadError}</p>}
            {!loading && !loadError && mission && mission.status !== 'ready' && mission.status !== 'failed' && (
              <p className="mt-3 text-sm text-slate">Faults appear when this mission finishes.</p>
            )}
            {!loading && mission?.status === 'ready' && visibleDefects.length === 0 && (
              <p className="mt-3 text-sm text-slate">No faults in this filter.</p>
            )}
            {!loading && !mission && !loadError && <p className="mt-3 text-sm text-slate">No mission is ready yet.</p>}
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto">
              {visibleDefects.map((feature) => {
                const props = feature.properties
                const active = props.id === selectedId
                return (
                  <li key={props.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(props.id)}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80 ${
                        active ? 'bg-green-tint text-white' : 'text-slate hover:bg-navy'
                      }`}
                    >
                      <span>
                        <span className="block font-medium text-white">{moduleName(props)}</span>
                        <span className="block">{props.label || 'Not classified'}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-white">{props.severity}</span>
                        <span className="block">{formatTemp(props.delta_t_c)}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>

          <section className="rounded-2xl border border-navy-border bg-light-navy p-4">
            <h2 className="text-base font-semibold text-white">Inspector</h2>
            {!selected && <p className="mt-3 text-sm text-slate">Select a fault on the map or in the list.</p>}
            {selected && (
              <div className="mt-3 space-y-3">
                {rgb ? (
                  <div className="relative overflow-hidden rounded-xl bg-navy">
                    <img src={rgb} alt="RGB frame for the selected fault" className="block w-full" />
                    {thermal && (
                      <img
                        src={thermal}
                        alt=""
                        className="absolute inset-0 h-full w-full object-cover"
                        style={{ opacity }}
                      />
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-slate">The evidence frame is not available.</p>
                )}
                <label className="block text-sm text-slate">
                  Thermal overlay
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={opacity}
                    onChange={(event) => setOpacity(Number(event.target.value))}
                    className={`mt-1 w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
                  />
                </label>
                <img
                  src={cropUrl(selected.properties.id)}
                  alt={`Thermal crop of ${moduleName(selected.properties)}`}
                  className="h-24 w-auto rounded-lg border border-navy-border bg-navy"
                />
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <dt className="text-slate">Max</dt>
                    <dd className="text-white">{formatTemp(selected.properties.t_max_c)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Reference</dt>
                    <dd className="text-white">{formatTemp(selected.properties.t_ref_c)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Difference</dt>
                    <dd className="text-white">{formatTemp(selected.properties.delta_t_c)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Photos that saw it</dt>
                    <dd className="text-white">{selected.properties.frames_seen ?? 'Not recorded'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Altitude</dt>
                    <dd className="text-white">
                      {selectedFrame?.agl_m != null ? `${selectedFrame.agl_m.toFixed(1)} m` : 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">GSD</dt>
                    <dd className="text-white">
                      {selectedFrame?.gsd_thermal_cm != null
                        ? `${selectedFrame.gsd_thermal_cm.toFixed(2)} cm`
                        : 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">GPS fix</dt>
                    <dd className="text-white">{gpsFix(selectedFrame?.fix_quality)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Alignment</dt>
                    <dd className="text-white">{alignmentMethod(selectedFrame)}</dd>
                  </div>
                </dl>
                <div>
                  <p className="text-sm text-slate">Top classes</p>
                  {classes.length ? (
                    <ul className="mt-1 space-y-1 text-sm text-white">
                      {classes.map((row) => (
                        <li key={row.label}>
                          {row.label} {row.probability.toFixed(2)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-slate">No class probabilities for this fault.</p>
                  )}
                </div>
              </div>
            )}
          </section>
        </aside>
      </div>

      <section className="rounded-2xl border border-navy-border bg-light-navy p-4">
        <h2 className="text-base font-semibold text-white">Area search</h2>
        <p className="mt-2 text-sm text-slate">
          Draw a rectangle with two clicks. The search runs on the archive of photo positions.
        </p>
        {searching && <p className="mt-3 text-sm text-slate">Searching.</p>}
        {searchError && (
          <p className="mt-3 text-sm text-white" role="alert">
            {searchError}
          </p>
        )}
        {!searching && !search && !searchError && <p className="mt-3 text-sm text-slate">No area has been searched yet.</p>}
        {search && (
          <div className="mt-3 space-y-2 text-sm">
            <p className="text-white">
              {search.count} matches
              {search.query_ms != null ? `, ${search.query_ms} ms` : ''}
              {search.truncated ? ', truncated' : ''}
            </p>
            <button
              type="button"
              className={`rounded-full bg-green px-4 py-2 text-sm font-semibold text-ink hover:bg-green-hover disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
              onClick={() => void onCompare()}
              disabled={explaining}
            >
              Compare without index
            </button>
          </div>
        )}
        {explaining && <p className="mt-2 text-sm text-slate">Comparing plans.</p>}
        {explainError && (
          <p className="mt-2 text-sm text-white" role="alert">
            {explainError}
          </p>
        )}
        {explain && (
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate">With index</dt>
              <dd className="text-white">
                {explain.with_index.execution_ms != null ? `${explain.with_index.execution_ms} ms` : 'Time not returned'}
                {explain.with_index.node_types.length ? ` (${explain.with_index.node_types.join(', ')})` : ''}
              </dd>
            </div>
            <div>
              <dt className="text-slate">Without index</dt>
              <dd className="text-white">
                {explain.without_index.execution_ms != null
                  ? `${explain.without_index.execution_ms} ms`
                  : 'Time not returned'}
                {explain.without_index.node_types.length ? ` (${explain.without_index.node_types.join(', ')})` : ''}
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section className="rounded-2xl border border-navy-border bg-light-navy p-4">
        <h2 className="text-base font-semibold text-white">Run it yourself</h2>
        <p className="mt-2 text-sm text-slate">Download the sample ZIP, then upload it. Upload needs a signed-in account.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a
            href={SAMPLE_URL}
            className={`inline-flex rounded-full border border-navy-border bg-navy px-4 py-2 text-sm font-medium text-white hover:border-green/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
          >
            Download sample
          </a>
          <button
            type="button"
            className={`rounded-full bg-green px-4 py-2 text-sm font-semibold text-ink hover:bg-green-hover disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? 'Uploading' : 'Upload mission'}
          </button>
          <input ref={fileRef} type="file" accept=".zip,application/zip" hidden onChange={(event) => void onUpload(event)} />
          {mission?.kind === 'upload' && user && (
            <button
              type="button"
              className={`rounded-full border border-navy-border px-4 py-2 text-sm text-white hover:border-green/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}
              onClick={() => void onDelete()}
            >
              Delete this upload
            </button>
          )}
        </div>
        {status?.upload_max_mb != null && (
          <p className="mt-2 text-sm text-slate">Uploads can be up to {status.upload_max_mb} MB.</p>
        )}
        {uploadError && (
          <p className="mt-2 text-sm text-white" role="alert">
            {uploadError}{' '}
            {needSignIn && (
              <a href={sso.loginUrl('/products/solar/playground')} className={`font-semibold text-green underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80`}>
                Sign in
              </a>
            )}
          </p>
        )}
      </section>
    </div>
  )
}
