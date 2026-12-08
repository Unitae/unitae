import type { ColumnChartProps, LineChartProps } from '@unitae/ui/charts'
import { lazy, Suspense } from 'react'

// The charts bring recharts, the heaviest library the app uses: they load with the first chart a page draws, not with
// every page. While they load, a placeholder holds the chart's height, so nothing on the page moves when it arrives.
const LazyLineChart = lazy(() => import('@unitae/ui/charts').then(module => ({ default: module.LineChart })))
const LazyColumnChart = lazy(() => import('@unitae/ui/charts').then(module => ({ default: module.ColumnChart })))

// The library's own default heights, for a chart drawn without one.
const LINE_CHART_HEIGHT = 220
const COLUMN_CHART_HEIGHT = 200

function ChartPlaceholder({ height }: { height: number }) {
  return <div aria-hidden="true" style={{ height }} />
}

/** `LineChart` from `@unitae/ui/charts`, loaded on first use. */
export function LineChart(props: LineChartProps) {
  return (
    <Suspense fallback={<ChartPlaceholder height={props.height ?? LINE_CHART_HEIGHT} />}>
      <LazyLineChart {...props} />
    </Suspense>
  )
}

/** `ColumnChart` from `@unitae/ui/charts`, loaded on first use. */
export function ColumnChart(props: ColumnChartProps) {
  return (
    <Suspense fallback={<ChartPlaceholder height={props.height ?? COLUMN_CHART_HEIGHT} />}>
      <LazyColumnChart {...props} />
    </Suspense>
  )
}
