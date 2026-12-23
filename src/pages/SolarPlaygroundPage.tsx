import { lazy, Suspense } from 'react'
import { Shell } from '@/components/Shell'
import { ServiceClosed } from '@/components/ServiceClosed'
import { serviceOpen, useServices } from '@/lib/services'

const SolarWorkspacePage = lazy(() =>
  import('@/pages/SolarWorkspacePage').then((module) => ({ default: module.SolarWorkspacePage })),
)

export function SolarPlaygroundPage() {
  const { projects } = useServices()
  if (!serviceOpen(projects, 'solar')) {
    return (
      <Shell>
        <ServiceClosed name="Solar Inspection" />
      </Shell>
    )
  }
  return (
    <Shell>
      <Suspense fallback={<p className="text-sm text-slate">Loading the map workspace.</p>}>
        <SolarWorkspacePage />
      </Suspense>
    </Shell>
  )
}
