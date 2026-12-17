import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { Bug, DayStat } from '../api';
import { useT } from '../i18n';
import { fmtTime } from './ui';

echarts.use([BarChart, LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const C = { open: '#d92d20', found: '#155eef', fixed: '#079455', reopened: '#f79009', runs: '#98a2b3' };

/** Open bugs per day as bars, found / fixed / reopened as lines; a day with a regression gets an orange marker. */
export function DailyChart({ days }: { days: DayStat[] }) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const chart = echarts.init(el.current, undefined, { renderer: 'canvas' });
    const labels = days.map((d) => new Date(`${d.day}T12:00:00`).toLocaleDateString(t.locale, { day: 'numeric', month: 'short' }));
    chart.setOption({
      grid: { left: 36, right: 36, top: 40, bottom: 28 },
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 8, textStyle: { color: '#475467', fontSize: 12 } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'category', data: labels, axisTick: { show: false }, axisLine: { lineStyle: { color: '#e4e7ec' } }, axisLabel: { color: '#667085', fontSize: 11 } },
      yAxis: [
        { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: '#f2f4f7' } }, axisLabel: { color: '#98a2b3', fontSize: 11 } },
        { type: 'value', minInterval: 1, splitLine: { show: false }, axisLabel: { color: '#d0d5dd', fontSize: 10 } },
      ],
      series: [
        {
          name: t('chartOpen'),
          type: 'bar',
          color: C.open,
          barMaxWidth: 22,
          itemStyle: { borderRadius: [4, 4, 0, 0] },
          // A day when a bug came back is drawn in orange.
          data: days.map((d) => ({ value: d.open, itemStyle: { color: d.reopened ? C.reopened : C.open, opacity: d.reopened ? 1 : 0.8 } })),
        },
        { name: t('chartFound'), type: 'line', data: days.map((d) => d.found), color: C.found, symbolSize: 5, smooth: 0.2 },
        { name: t('chartFixed'), type: 'line', data: days.map((d) => d.fixed), color: C.fixed, symbolSize: 5, smooth: 0.2 },
        {
          name: t('chartReopened'),
          type: 'line',
          data: days.map((d) => d.reopened),
          color: C.reopened,
          symbol: 'diamond',
          symbolSize: (v: number) => (v ? 11 : 0),
          lineStyle: { type: 'dashed' },
        },
        {
          name: t('chartRuns'),
          type: 'bar',
          yAxisIndex: 1,
          barMaxWidth: 6,
          barGap: '-100%',
          z: 0,
          data: days.map((d) => d.runs),
          itemStyle: { color: '#eaecf0' },
          tooltip: { valueFormatter: (v: number) => String(v) },
        },
      ],
    });
    const resize = () => chart.resize();
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      chart.dispose();
    };
  }, [days, t]);
  return <div ref={el} className="chart" />;
}

/** Bugs × checks: present / gone / came back. */
export function BugHeatmap({ bugs, limit = 30 }: { bugs: Bug[]; limit?: number }) {
  const t = useT();
  const at = new Map<string, string>();
  for (const b of bugs) for (const p of b.timeline) at.set(p.runId, p.at);
  const runIds = [...at.keys()].sort((a, b) => at.get(a)!.localeCompare(at.get(b)!)).slice(-limit);
  if (!bugs.length || !runIds.length) return null;
  return (
    <div className="heat">
      <table>
        <thead>
          <tr>
            <th />
            {runIds.map((id) => (
              <th key={id}>{new Date(at.get(id)!).toLocaleDateString(t.locale, { day: 'numeric', month: 'numeric' })}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bugs.map((b) => {
            const byRun = new Map(b.timeline.map((p) => [p.runId, p]));
            return (
              <tr key={b.id}>
                <td className="name">
                  <Link to={`/bugs/${b.id}`} title={b.title}>
                    #{b.id} {b.title}
                  </Link>
                </td>
                {runIds.map((id) => {
                  const p = byRun.get(id);
                  const cls = !p ? 'c-none' : p.regression ? 'c-regression' : p.present ? 'c-present' : 'c-absent';
                  const what = !p ? '—' : p.regression ? t('st_reopened') : p.present ? t('st_open') : t('st_fixed');
                  return <td key={id} className={`cell ${cls}`} title={`${fmtTime(at.get(id), t)} · ${what}`} />;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A bug's own history as small squares. */
export function Timeline({ bug, limit = 60 }: { bug: Bug; limit?: number }) {
  const t = useT();
  return (
    <div className="timeline">
      {bug.timeline.slice(-limit).map((p) => (
        <i
          key={p.runId}
          style={{ background: p.present ? (p.regression ? C.reopened : C.open) : '#a6f4c5' }}
          title={`${fmtTime(p.at, t)} · ${p.present ? (p.regression ? t('st_reopened') : t('st_open')) : t('st_fixed')}`}
        />
      ))}
    </div>
  );
}
