import type { LabelHTMLAttributes } from 'react';
import './ui.css';
export function Label({ className = '', ...props }: LabelHTMLAttributes<HTMLLabelElement>) { return <label className={['ui-label', className].filter(Boolean).join(' ')} {...props} />; }