import { useEffect, useState } from 'react';
import { Menu, X, Phone, ArrowRight, Home, Star, Mail, ShieldCheck, FileText } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface SlideItem {
  src: string;
  alt: string;
  objectPosition?: string;
}

const HERO_SLIDES: SlideItem[] = [
  {
    src: '/eg-assets/file_0000000022e09211b07a266a4905c921.png?v=20261227',
    alt: 'Smiling female student taking an online examination on a laptop',
    objectPosition: 'center 22%',
  },
  {
    src: '/eg-assets/hero-teacher-guiding.jpg?v=20261228',
    alt: 'Teacher guiding a student through the ExamGuard system on a laptop',
    objectPosition: 'center 18%',
  },
  {
    src: '/eg-assets/hero-girls-exam.jpg?v=20261228',
    alt: 'Two female students completing an online exam side by side on laptops',
    objectPosition: 'center 20%',
  },
  {
    src: '/eg-assets/hero-class-together.jpg?v=20261228',
    alt: 'Students smiling while working together on laptops in ExamGuard',
    objectPosition: 'center 22%',
  },
];

const INSET_SLIDES: SlideItem[] = [
  {
    src: '/eg-assets/file_000000000fb4921198d820754f9409d2.png?v=20261227',
    alt: 'A male student and classmates working on laptops during class',
    objectPosition: 'center 25%',
  },
  {
    src: '/eg-assets/inset-teacher-demo.jpg?v=20261228',
    alt: 'Teacher demonstrating how the ExamGuard platform works to students',
    objectPosition: 'center 20%',
  },
  {
    src: '/eg-assets/inset-students-exam.jpg?v=20261228',
    alt: 'Students focused on their laptops while sitting an online exam',
    objectPosition: 'center 24%',
  },
  {
    src: '/eg-assets/inset-boys-review.jpg?v=20261228',
    alt: 'Teacher supervising students taking a digital assessment on laptops',
    objectPosition: 'center 20%',
  },
];

interface SlidingPhotoCardProps {
  className: string;
  slides: SlideItem[];
  label: string;
  intervalMs?: number;
  eagerFirst?: boolean;
}

function SlidingPhotoCard({
  className,
  slides,
  label,
  intervalMs = 3000,
  eagerFirst = false,
}: SlidingPhotoCardProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || slides.length <= 1) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      setActiveIndex(current => (current + 1) % slides.length);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [paused, slides.length, intervalMs]);

  return (
    <div
      className={className}
      aria-roledescription="carousel"
      aria-label={label}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div className="eg-slide-viewport">
        <div
          className="eg-slide-track"
          style={{ transform: `translate3d(-${activeIndex * 100}%, 0, 0)` }}
        >
          {slides.map((slide, index) => (
            <img
              key={slide.src}
              className="eg-slide-item"
              src={slide.src}
              alt={slide.alt}
              style={slide.objectPosition ? { objectPosition: slide.objectPosition } : undefined}
              loading="eager"
              decoding="async"
              aria-hidden={index !== activeIndex}
              {...(eagerFirst && index === 0
                ? ({ fetchpriority: 'high' } as Record<string, string>)
                : {})}
            />
          ))}
        </div>
      </div>
      <div className="eg-slide-dots" role="tablist" aria-label={`${label} slides`}>
        {slides.map((slide, index) => (
          <button
            key={slide.src}
            type="button"
            role="tab"
            className={index === activeIndex ? 'eg-slide-dot is-active' : 'eg-slide-dot'}
            aria-label={`Show slide ${index + 1} of ${slides.length}`}
            aria-selected={index === activeIndex}
            onClick={() => setActiveIndex(index)}
          />
        ))}
      </div>
    </div>
  );
}

const footerLinks = [
  { label: 'About Us', href: '#about', icon: Home },
  { label: 'Features', href: '#features', icon: Star },
  { label: 'Contact', href: 'mailto:support@examguard.rw', icon: Mail },
  { label: 'Privacy Policy', href: '/privacy-policy', icon: ShieldCheck },
  { label: 'Terms & Conditions', href: '/terms', icon: FileText },
];

const accessAreas = [
  { title: 'Institution', description: 'Manage your school, staff, and examination activity.', href: '/institution-login' },
  { title: 'Teacher', description: 'Create exams, review identity checks, and manage marks.', href: '/teacher-login' },
  { title: 'IT Teacher', description: 'Manage student accounts, staff, and school technology.', href: '/it-teacher-login' },
  { title: 'Student', description: 'Access assigned examinations and view your activity.', href: '/student/login' },
];

export function PublicHomePage() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <main className="eg-reference-home">
      <header className="eg-reference-header">
        <div className="eg-reference-header-inner">
          <button
            className="eg-reference-menu-toggle"
            type="button"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="eg-reference-mobile-menu"
            onClick={() => setMobileMenuOpen(open => !open)}
          >
            {mobileMenuOpen ? <X size={27} /> : <Menu size={30} />}
          </button>
          <a className="eg-reference-brand" href="/" aria-label="ExamGuard home">
            <BrandLogo size="lg" />
          </a>
          <a className="eg-reference-header-register" href="/institution/register">Register School</a>
          <label className="eg-reference-language">
            <span className="eg-reference-sr-only">Select language</span>
            <select aria-label="Select language" defaultValue="en">
              <option value="en">🇬🇧 EN</option>
              <option value="rw">🇷🇼 RW</option>
            </select>
          </label>
          <nav id="eg-reference-mobile-menu" className={mobileMenuOpen ? 'eg-reference-mobile-menu is-open' : 'eg-reference-mobile-menu'} aria-label="Main navigation">
            {footerLinks.map(link => (
              <a key={link.label} href={link.href} onClick={closeMenu}>{link.label}</a>
            ))}
            <a href="/portals" onClick={closeMenu}>Login portals <ArrowRight size={16} /></a>
          </nav>
        </div>
      </header>

      <section className="eg-reference-hero" aria-labelledby="eg-reference-title">
        <div className="eg-reference-copy">
          <h1 id="eg-reference-title">EXAM GUARD</h1>
          <p>An online, secure and reliable examination system for schools and institutions.</p>
          <div className="eg-reference-actions">
            <a className="eg-reference-button eg-reference-button-start" href="/student/login">START EXAM</a>
            <a className="eg-reference-button eg-reference-button-login" href="/portals">LOGIN</a>
          </div>
        </div>
        <SlidingPhotoCard
          className="eg-reference-students"
          slides={HERO_SLIDES}
          label="Students and teachers using ExamGuard"
          intervalMs={3000}
          eagerFirst
        />
        <a className="eg-reference-register-school" href="/institution/register">Register School</a>
        <SlidingPhotoCard
          className="eg-reference-inset"
          slides={INSET_SLIDES}
          label="Classroom demonstrations and online exams"
          intervalMs={3000}
        />
      </section>

      <footer className="eg-reference-footer">
        <div className="eg-reference-footer-inner">
          <a className="eg-reference-footer-brand" href="/" aria-label="ExamGuard home">
            <BrandLogo size="sm" />
            <span><strong>ExamGuard</strong><small>Exam with Confidence</small></span>
          </a>
          <nav className="eg-reference-footer-links" aria-label="Footer navigation">
            {footerLinks.map(link => {
              const Icon = link.icon;
              return <a key={link.label} href={link.href}><Icon size={19} strokeWidth={2.5} /><span>{link.label}</span></a>;
            })}
          </nav>
          <div className="eg-reference-copyright">
            © {new Date().getFullYear()} <strong>ExamGuard.</strong> All rights reserved.
          </div>
          <a className="eg-reference-contact-mobile" href="mailto:support@examguard.rw"><Phone size={20} fill="currentColor" /> Contact</a>
        </div>
      </footer>
    </main>
  );
}

export function PortalLoginPage() {
  return (
    <main className="eg-purdue-home">
      <div className="site-navigation"><div className="container nav-inner"><a className="site-logo" href="/"><BrandLogo size="lg"/></a><a className="header-btn" href="/">Home</a></div></div>
      <section className="portal-home">
        <div className="container">
          <div className="section-title"><h4>EXAMGUARD ACCESS</h4><h1>Choose your ExamGuard portal.</h1><p>Sign in through the workspace that matches your role.</p></div>
          <div className="row">{accessAreas.map(({title,description,href}) => <div className="col-lg-3 col-sm-6 col-12" key={title}><a className="portal-card" href={href}><span><strong>{title}</strong><small>{description}</small></span><ArrowRight size={20}/></a></div>)}</div>
        </div>
      </section>
      <footer className="home-footer"><div className="container"><BrandLogo size="sm"/><div className="footer-bottom">© {new Date().getFullYear()} ExamGuard. All rights reserved.</div></div></footer>
    </main>
  );
}
