# Gentelella v4 dashboard integration

ExamGuard uses the uploaded Gentelella v4 source as the shared dashboard design system for every authenticated role:

- Platform Admin
- Institution Admin
- IT Teacher
- Teacher
- Student

## Source reuse

The web app imports the upstream package directly:

- `gentelella@4.2.2` — upstream SCSS design system and components.
- `sass` — Vite SCSS compiler.
- `gentelella/scss/v4/main.scss` — original Gentelella v4 tokens, layout, components, forms, widgets, pages, tables and responsive rules.

Existing ExamGuard React components, authentication, role checks, API requests, route handling and examination workflows remain in place. The Gentelella shell is not allowed to replace React's route/auth ownership. Existing role-specific cards and panels receive the upstream card treatment and a small token bridge so the dashboard palette comes from Gentelella.

## Charts

The supplied source includes 20 ECharts variants in `src/v4/charts.js`. ExamGuard dashboards currently show live counts and lists rather than historical time-series data. Do not display the template's sample/demo chart values as real school or examination metrics. When an ExamGuard API provides a real series suitable for a chart, use the upstream ECharts integration and Gentelella CSS tokens (`--primary`, `--azure`, `--blue`, `--green`, `--yellow`, `--red`, `--purple`) so light/dark theme colors remain consistent.

## License

The original Gentelella MIT license is preserved at `apps/web/public/licenses/GENTELELLA-MIT.txt`. Upstream source: https://github.com/ColorlibHQ/gentelella
