type BrandLogoProps = {
  size?: 'sm' | 'lg';
  tagline?: boolean;
  className?: string;
};

export function BrandLogo({ size = 'sm', className = '' }: BrandLogoProps) {
  return (
    <img
      src="/logo%20.png"
      alt="ExamGuard"
      className={`brand-logo-image brand-logo-image-${size} ${className}`.trim()}
    />
  );
}
