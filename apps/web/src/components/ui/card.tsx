import type { HTMLAttributes } from 'react';
import './ui.css';
type Props = HTMLAttributes<HTMLDivElement>;
export function Card({ className = '', ...props }: Props) {
  return <div data-slot="card" className={['ui-card', className].filter(Boolean).join(' ')} {...props} />;
}
export function CardHeader({ className = '', ...props }: Props) {
  return <div data-slot="card-header" className={['ui-card-header', className].filter(Boolean).join(' ')} {...props} />;
}
export function CardTitle({ className = '', ...props }: Props) {
  return <h2 data-slot="card-title" className={['ui-card-title', className].filter(Boolean).join(' ')} {...props} />;
}
export function CardDescription({ className = '', ...props }: Props) {
  return <p data-slot="card-description" className={['ui-card-description', className].filter(Boolean).join(' ')} {...props} />;
}
export function CardContent({ className = '', ...props }: Props) {
  return <div data-slot="card-content" className={['ui-card-content', className].filter(Boolean).join(' ')} {...props} />;
}
export function CardFooter({ className = '', ...props }: Props) {
  return <div data-slot="card-footer" className={['ui-card-footer', className].filter(Boolean).join(' ')} {...props} />;
}
