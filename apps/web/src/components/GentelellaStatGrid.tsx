import type { ReactNode } from 'react';

export type GentelellaStat = {
  label: string;
  value: number | string;
  detail?: string;
  icon?: ReactNode;
};

export function GentelellaStatGrid({ items, loading = false }: { items: GentelellaStat[]; loading?: boolean }) {
  return (
    <section className="eg-gentelella-stat-grid" aria-label="Workspace summary">
      {items.map(item => (
        <article className="eg-gentelella-stat card" key={item.label}>
          <div className="eg-gentelella-stat-top">
            <span>{item.label}</span>
            {item.icon && <span className="eg-gentelella-stat-icon" aria-hidden="true">{item.icon}</span>}
          </div>
          <strong>{loading ? '—' : typeof item.value === 'number' ? item.value.toLocaleString() : item.value}</strong>
          {item.detail && <small>{item.detail}</small>}
        </article>
      ))}
    </section>
  );
}
