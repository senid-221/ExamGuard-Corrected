import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([BarChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

type ClassDatum = { name: string; students: number };
type Props = { classes: ClassDatum[]; published: number; drafts: number; loading?: boolean };

function cssToken(name: string, fallback: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Gentelella v4 ECharts presentation, populated only with live ExamGuard API data. */
export function GentelellaAnalytics({ classes, published, drafts, loading = false }: Props) {
  const classChart = useRef<HTMLDivElement>(null);
  const examChart = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (loading || !classChart.current || !examChart.current) return;
    const primary = cssToken('--primary', '#102b63');
    const azure = cssToken('--azure', '#079fd2');
    const muted = cssToken('--text-muted', '#8492a8');
    const border = cssToken('--border-color-light', '#edf1f7');
    const text = cssToken('--text', '#192640');

    const byClass = echarts.init(classChart.current);
    const byExam = echarts.init(examChart.current);
    byClass.setOption({
      animationDuration: 450,
      textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: muted, fontSize: 11 },
      grid: { left: 12, right: 16, top: 12, bottom: 28, containLabel: true },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      xAxis: { type: 'category', data: classes.map(item => item.name), axisLabel: { color: muted, interval: 0, rotate: classes.length > 5 ? 24 : 0 }, axisLine: { lineStyle: { color: border } }, axisTick: { show: false } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: border, type: 'dashed' } }, axisLabel: { color: muted } },
      series: [{ name: 'Students', type: 'bar', data: classes.map(item => item.students), barMaxWidth: 34, itemStyle: { color: azure, borderRadius: [4, 4, 0, 0] } }]
    });
    byExam.setOption({
      animationDuration: 450,
      color: [primary, azure],
      textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: text, fontSize: 11 },
      tooltip: { trigger: 'item', formatter: '{b}: {c} ({d}%)' },
      legend: { bottom: 0, textStyle: { color: muted, fontSize: 11 }, itemWidth: 9, itemHeight: 9 },
      series: [{ name: 'Examinations', type: 'pie', radius: ['55%', '78%'], center: ['50%', '43%'], avoidLabelOverlap: true, label: { show: true, formatter: '{c}', color: text, fontSize: 12 }, labelLine: { length: 8, length2: 6 }, data: [{ value: published, name: 'Published' }, { value: drafts, name: 'Drafts' }] }]
    });

    const resize = () => { byClass.resize(); byExam.resize(); };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (classChart.current) observer?.observe(classChart.current);
    if (examChart.current) observer?.observe(examChart.current);
    window.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      byClass.dispose();
      byExam.dispose();
    };
  }, [classes, published, drafts, loading]);

  return (
    <section className="eg-gentelella-analytics" aria-label="Teaching analytics">
      <article className="card eg-gentelella-chart-card">
        <header className="eg-gentelella-chart-heading"><div><h2>Students by class</h2><p>Current class enrolment from your school workspace</p></div></header>
        {loading ? <div className="eg-gentelella-chart-loading">Loading class data…</div> : classes.length ? <div ref={classChart} className="eg-gentelella-chart" role="img" aria-label="Bar chart showing students by class" /> : <div className="eg-gentelella-chart-empty">No class enrolment data available yet.</div>}
      </article>
      <article className="card eg-gentelella-chart-card">
        <header className="eg-gentelella-chart-heading"><div><h2>Examination status</h2><p>Published examinations and drafts</p></div></header>
        {loading ? <div className="eg-gentelella-chart-loading">Loading examination data…</div> : published + drafts > 0 ? <div ref={examChart} className="eg-gentelella-chart" role="img" aria-label="Donut chart showing published examinations and drafts" /> : <div className="eg-gentelella-chart-empty">No examination data available yet.</div>}
      </article>
    </section>
  );
}
