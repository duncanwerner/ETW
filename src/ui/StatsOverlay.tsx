import type { RenderStats } from '../render/game-view.ts'

export function StatsOverlay(props: { stats: RenderStats }) {
  return (
    <dl class="stats">
      <dt>FPS</dt>
      <dd>{props.stats.fps.toFixed(0)}</dd>
      <dt>CPU</dt>
      <dd>{props.stats.cpuMs.toFixed(1)} ms</dd>
      <dt>Draw calls</dt>
      <dd>{props.stats.drawCalls}</dd>
      <dt>Triangles</dt>
      <dd>{props.stats.triangles.toLocaleString()}</dd>
      <dt>Chunks</dt>
      <dd>
        {props.stats.visibleChunks} / {props.stats.totalChunks}
      </dd>
      <dt>Entities</dt>
      <dd>{props.stats.entities.toLocaleString()}</dd>
    </dl>
  )
}
