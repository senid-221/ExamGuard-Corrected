import type { HTMLAttributes } from 'react';
import './ui.css';
export function Badge({ className = '', variant = 'default', ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: 'default' | 'secondary' | 'outline' | 'destructive' }) { return <span className={['ui-badge', `ui-badge-${variant}`, className].filter(Boolean).join(' ')} {...props} />; }