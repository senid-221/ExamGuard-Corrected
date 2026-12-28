import { useState } from 'react';
import { Menu, X, ArrowRight } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

const footerLinks = [
  { label: 'About Us', href: '#about' },
  { label: 'Features', href: '#features' },
  { label: 'Contact', href: 'mailto:support@examguard.rw' },
  { label: 'Privacy Policy', href: '/privacy-policy' },
  { label: 'Terms & Conditions', href: '/terms' },
];

export function SharedSiteHeader() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <header className="eg-reference-header">
      <div className="eg-reference-header-inner">
        <button className="eg-reference-menu-toggle" type="button" aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'} aria-expanded={mobileMenuOpen} aria-controls="eg-reference-mobile-menu" onClick={() => setMobileMenuOpen(open => !open)}>
          {mobileMenuOpen ? <X size={27} /> : <Menu size={30} />}
        </button>
        <a className="eg-reference-brand" href="/" aria-label="ExamGuard home"><BrandLogo size="lg" /></a>
        <a className="eg-reference-header-register" href="/institution/register">Register School</a>
        <label className="eg-reference-language">
          <span className="eg-reference-sr-only">Select language</span>
          <select aria-label="Select language" defaultValue="en">
            <option value="en">🇬🇧 EN</option>
            <option value="rw">🇷🇼 RW</option>
          </select>
        </label>
        <nav id="eg-reference-mobile-menu" className={mobileMenuOpen ? 'eg-reference-mobile-menu is-open' : 'eg-reference-mobile-menu'} aria-label="Main navigation">
          {footerLinks.map(link => <a key={link.label} href={link.href} onClick={closeMenu}>{link.label}</a>)}
          <a href="/portals" onClick={closeMenu}>Login portals <ArrowRight size={16} /></a>
        </nav>
      </div>
    </header>
  );
}
