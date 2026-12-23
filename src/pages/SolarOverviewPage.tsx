import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '@/lib/api'
import {
  evalNumbers,
  mediaUrl,
  pickDemo,
  solarDefects,
  solarFrames,
  solarMission,
  solarMissions,
  type SolarMission,
} from '@/lib/solar'

function messageOf(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.status === 0) return err.message
  if (err instanceof ApiError || err instanceof Error) return err.message
  return fallback
}

export function SolarOverviewPage() {
  const [mission, setMission] = useState<SolarMission | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [error, setError] = useState('')
  const [metrics, setMetrics] = useState<Array<{ label: string; value: string }>>([])

  useEffect(() => {
    let live = true
    async function load() {
      try {
        const missions = await solarMissions()
        if (!live) return
        const demo = pickDemo(missions)
        setMission(demo)
        if (!demo) {
          setImageState('empty')
          return
        }
        const detail = demo.status === 'ready' ? demo : await solarMission(demo.id)
        if (!live) return
        setMission(detail)
        setMetrics(evalNumbers(detail.stats))
        if (detail.status !== 'ready') {
          setImageState('empty')
          return
        }
        const frames = await solarFrames(detail.id)
        if (!live) return
        const frame = frames.features[0]
        const frameId = frame?.properties?.id
        if (!frameId) {
          const defects = await solarDefects(detail.id)
          const evidence = defects.features[0]?.properties?.frame_id
          if (evidence) {
            setImageUrl(mediaUrl(evidence, 'fused'))
            setImageState('ready')
          } else {
            setImageState('empty')
          }
          return
        }
        setImageUrl(mediaUrl(String(frameId), 'fused'))
        setImageState('ready')
      } catch (err) {
        if (!live) return
        setError(messageOf(err, 'The solar API is not reachable. Start the backend and try again.'))
        setImageState('error')
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [])

  return (
    <div className="space-y-10 pb-20">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight text-white sm:text-4xl">Solar Inspection</h1>
          <p className="text-base leading-relaxed text-slate sm:text-lg">
            A drone mission is lined up across RGB, thermal, GPS and attitude, then faulty modules are marked on a map.
          </p>
        </div>
        <Link
          to="/products/solar/playground"
          className="inline-flex w-fit items-center rounded-full bg-green px-5 py-2.5 text-sm font-semibold text-ink hover:bg-green-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green active:opacity-80"
        >
          Open the map
        </Link>
      </div>

      <p className="text-sm text-slate">Simulated plant. Thermal crops are real.</p>

      <section className="overflow-hidden rounded-2xl border border-navy-border bg-light-navy">
        <div className="border-b border-navy-border px-5 py-3">
          <h2 className="text-base font-semibold text-white">Demo result</h2>
        </div>
        <div className="grid min-h-[16rem] place-items-center bg-navy">
          {imageState === 'loading' && <p className="px-5 py-10 text-sm text-slate">Loading the demo mission.</p>}
          {imageState === 'error' && (
            <p className="max-w-lg px-5 py-10 text-sm text-slate">{error || 'The demo image could not be loaded.'}</p>
          )}
          {imageState === 'empty' && (
            <p className="max-w-lg px-5 py-10 text-sm text-slate">
              The demo image appears after a mission finishes.
            </p>
          )}
          {imageState === 'ready' && imageUrl && (
            <img
              src={imageUrl}
              alt="Fused RGB and thermal view from the demo mission"
              className="max-h-[28rem] w-full object-contain"
              onError={() => {
                setImageState('error')
                setError('The demo image could not be loaded.')
              }}
            />
          )}
        </div>
      </section>

      <ol className="grid gap-4 lg:grid-cols-3">
        <li className="rounded-2xl border border-navy-border bg-light-navy p-6">
          <h2 className="text-lg font-semibold text-white">Line the sensors up</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate">
            RGB and thermal frames are paired in time. Position, attitude and laser range are read at each exposure.
          </p>
        </li>
        <li className="rounded-2xl border border-navy-border bg-light-navy p-6">
          <h2 className="text-lg font-semibold text-white">Find the modules</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate">
            Each module is taken from the plant layout and the camera pose, so a fault keeps a real module name.
          </p>
        </li>
        <li className="rounded-2xl border border-navy-border bg-light-navy p-6">
          <h2 className="text-lg font-semibold text-white">Classify the fault</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate">
            A model on Karan’s PC reads the thermal crop. If that machine is off, the mission still finishes from temperature.
          </p>
        </li>
      </ol>

      <section className="rounded-2xl border border-navy-border bg-light-navy p-6">
        <h2 className="text-lg font-semibold text-white">Measured numbers</h2>
        {imageState === 'loading' ? (
          <p className="mt-3 text-sm text-slate">Loading the demo mission.</p>
        ) : error && !mission ? (
          <p className="mt-3 text-sm text-slate">{error}</p>
        ) : metrics.length ? (
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            {metrics.map((row) => (
              <div key={row.label}>
                <dt className="text-sm text-slate">{row.label}</dt>
                <dd className="font-mono text-base text-white">{row.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-slate">The numbers appear after a mission finishes.</p>
        )}
      </section>
    </div>
  )
}
