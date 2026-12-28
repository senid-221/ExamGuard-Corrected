import type { ButtonHTMLAttributes } from 'react';
import './ui.css';

type Variant = 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
type Size = 'default' | 'xs' | 'sm' | 'lg' | 'icon' | 'icon-sm' | 'icon-lg';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  isLoading?: boolean;
}
export function Button({
  className = '', variant = 'default', size = 'default', type = 'button',
  isLoading = false, disabled = false, children, ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      data-slot="button"
      aria-busy={isLoading || undefined}
      disabled={disabled || isLoading}
      className={['ui-button', `ui-button-${variant}`, `ui-button-${size}`, className].filter(Boolean).join(' ')}
      {...props}
    >
      {isLoading ? <span className="ui-button-spinner" aria-hidden="true" /> : children}
    </button>
  );
}

export const buttonVariants = (variant: Variant = 'default', size: Size = 'default') =>
  [`ui-button-${variant}`, `ui-button-${size}`].join(' ');
