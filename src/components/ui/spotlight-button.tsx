import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Home, Landmark, TrendingUp, UserCircle, Wrench } from 'lucide-react';

export interface SpotlightNavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
}

export interface SpotlightNavProps {
  items: SpotlightNavItem[];
  activeIndex: number;
  variant?: 'inline' | 'floating';
  className?: string;
  onSelect?: (index: number) => void;
}

const cx = (...values: Array<string | false | null | undefined>) =>
  values.filter(Boolean).join(' ');

interface NavItemProps {
  item: SpotlightNavItem;
  index: number;
  activeIndex: number;
  variant: 'inline' | 'floating';
  onSelect?: (index: number) => void;
}

const NavItem: React.FC<NavItemProps> = ({
  item,
  index,
  activeIndex,
  variant,
  onSelect,
}) => {
  const isActive = activeIndex === index;
  const distance = Math.abs(activeIndex - index);
  const spotlightOpacity = isActive ? 1 : Math.max(0, 1 - distance * 0.6);
  const isFloating = variant === 'floating';

  return (
    <NavLink
      to={item.to}
      aria-label={item.label}
      aria-current={isActive ? 'page' : undefined}
      title={item.label}
      onClick={() => onSelect?.(index)}
      className={cx(
        'group relative flex items-center justify-center rounded-lg transition-all duration-[400ms] motion-reduce:transition-none',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0C0D13]',
        isFloating
          ? 'min-w-0 flex-col gap-0.5 h-12'
          : 'gap-1.5 whitespace-nowrap px-2 py-1.5 lg:px-3',
        isActive && !isFloating && 'border border-emerald-500/25 bg-emerald-500/10',
        !isActive && 'border border-transparent',
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          'pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-b from-emerald-400/50 to-transparent blur-lg transition-opacity duration-[400ms] motion-reduce:transition-none',
          isFloating ? 'h-24 w-12' : 'h-20 w-16',
        )}
        style={{
          opacity: spotlightOpacity,
          transitionDelay: isActive ? '0.1s' : '0s',
        }}
      />
      <span
        className={cx(
          'relative z-10 transition-colors duration-200 motion-reduce:transition-none',
          isActive
            ? 'text-emerald-300'
            : 'text-slate-500 group-hover:text-slate-200 group-focus-visible:text-slate-200',
        )}
      >
        {item.icon}
      </span>
      {!isFloating && (
        <span
          className={cx(
            'relative z-10 text-[11px] font-medium leading-none transition-colors duration-200 motion-reduce:transition-none lg:text-xs',
            isActive
              ? 'text-emerald-300'
              : 'text-slate-400 group-hover:text-slate-200 group-focus-visible:text-slate-200',
          )}
        >
          {item.label}
        </span>
      )}
    </NavLink>
  );
};

export function SpotlightNav({
  items,
  activeIndex,
  variant = 'inline',
  className,
  onSelect,
}: SpotlightNavProps) {
  const count = Math.max(items.length, 1);
  const clampedIndex = Math.min(Math.max(activeIndex, 0), count - 1);
  const isFloating = variant === 'floating';

  return (
    <nav
      aria-label="Primary navigation"
      className={cx(
        'grid items-center',
        isFloating
          ? 'fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-50 grid-cols-5 md:hidden w-[320px] max-w-[calc(100vw-2rem)] rounded-2xl border border-emerald-500/20 bg-[#0C0D13]/95 p-1 shadow-[0_8px_32px_rgba(0,0,0,0.55)] backdrop-blur-md'
          : 'relative hidden grid-cols-5 rounded-xl border border-slate-800/50 bg-slate-900/80 p-1 md:grid',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 h-[2px] rounded-full bg-emerald-400 transition-all duration-[400ms] ease-in-out motion-reduce:transition-none"
        style={{
          left: `calc(${clampedIndex} * (100% / ${count}) + 8px)`,
          width: `calc(100% / ${count} - 16px)`,
          transform: 'translateY(-1px)',
        }}
      />
      {items.map((item, index) => (
        <NavItem
          key={`${item.to}-${item.label}`}
          item={item}
          index={index}
          activeIndex={activeIndex}
          variant={variant}
          onSelect={onSelect}
        />
      ))}
    </nav>
  );
}

const DEFAULT_ITEMS: SpotlightNavItem[] = [
  { to: '/', label: 'Home', icon: <Home className="w-5 h-5" /> },
  { to: '/saya', label: 'Saya', icon: <UserCircle className="w-5 h-5" /> },
  { to: '/negara', label: 'Negara', icon: <Landmark className="w-5 h-5" /> },
  { to: '/bursa', label: 'Bursa', icon: <TrendingUp className="w-5 h-5" /> },
  { to: '/tools', label: 'Tools', icon: <Wrench className="w-5 h-5" /> },
];

/** Isolated demo wrapper. App uses router-driven `SpotlightNav` instead. */
export function Component() {
  const [activeIndex, setActiveIndex] = useState(0);

  return (
    <div className="flex items-center justify-center p-6">
      <SpotlightNav
        items={DEFAULT_ITEMS}
        activeIndex={activeIndex}
        variant="inline"
        onSelect={setActiveIndex}
      />
    </div>
  );
}

export default SpotlightNav;
