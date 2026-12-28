import { BrandLogo } from './BrandLogo';

interface AppLoadingScreenProps {
  label?: string;
  exiting?: boolean;
}

export function AppLoadingScreen({
  label = 'Loading…',
  exiting = false,
}: AppLoadingScreenProps) {
  return (
    <div
      className={exiting ? 'eg-loading-overlay is-exiting' : 'eg-loading-overlay'}
      role="status"
      aria-live="polite"
      aria-busy={!exiting}
    >
      <div className="eg-loading-card">
        <div className="eg-loading-logo">
          <BrandLogo size="lg" />
        </div>
        <div className="eg-loading-spinner" aria-hidden="true">
          <span className="eg-loading-ring" />
          <span className="eg-loading-ring eg-loading-ring-inner" />
        </div>
        <div className="eg-loading-bar" aria-hidden="true">
          <span className="eg-loading-bar-fill" />
        </div>
        <p className="eg-loading-label">{label}</p>
      </div>
    </div>
  );
}

interface SectionLoaderProps {
  label?: string;
}

export function SectionLoader({ label = 'Loading…' }: SectionLoaderProps) {
  return (
    <div className="eg-section-loader" role="status" aria-live="polite">
      <div className="eg-section-loader-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
