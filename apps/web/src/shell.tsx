import type { Brand } from '@rackplanner/schema';
import { useEffect, useRef } from 'react';
import { useSession } from './session.ts';
import { useStore, useTranslate } from './store.ts';
import { Link } from './ui.tsx';

/** What the application for staff and the one for customers have around their pages. */

/** Asks the server who this is, and keeps the title and language of the page right. */
export function useSessionStart() {
  const { info, status, refresh } = useSession();
  const language = useStore((s) => s.language);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (info) document.title = info.appName;
    document.documentElement.lang = language;
  }, [info, language]);
  useColors(info?.brand);
  return { info, status, refresh };
}

/** Style of the installation. The rest of the style sheet uses these names. */
function useColors(brand: Brand | undefined) {
  useEffect(() => {
    const { style } = document.documentElement;
    const set = (name: string, value: string | null | undefined) =>
      value ? style.setProperty(name, value) : style.removeProperty(name);
    set('--petrol', brand?.accentColor);
    set('--bar', brand?.barColor);
  }, [brand]);
}

/** The logo, or the name when there is none. */
export function BrandName() {
  const info = useSession((s) => s.info);
  if (!info?.brand.logo) return info?.appName ?? '';
  const { hash, width, height, onWhite } = info.brand.logo;
  return (
    <img
      className={onWhite ? 'logo logo--on-white' : 'logo'}
      src={`/api/logo?${hash}`}
      width={width}
      height={height}
      alt={info.appName}
    />
  );
}

function LanguageChoice() {
  const t = useTranslate();
  const { language, setLanguage } = useStore();
  return (
    <label>
      <span className="visually-hidden">{t('language')}</span>
      <select value={language} onChange={(e) => setLanguage(e.target.value === 'en' ? 'en' : 'nl')}>
        <option value="nl">Nederlands</option>
        <option value="en">English</option>
      </select>
    </label>
  );
}

export function Notice() {
  const notice = useStore((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      if (useStore.getState().notice?.id === notice.id) useStore.setState({ notice: null });
    }, 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div className="notices" role="status">
      {notice && <p className={`notice notice--${notice.tone}`}>{notice.text}</p>}
    </div>
  );
}

export function Failed({ retry }: { retry: () => void }) {
  const t = useTranslate();
  return (
    <div className="empty-state">
      <p>{t('loadFailed')}</p>
      <button type="button" onClick={retry}>
        {t('retry')}
      </button>
    </div>
  );
}

/** Who is signed in, the language and signing out, out of the way until somebody needs them. */
export function AccountMenu({ leave }: { leave?: () => void }) {
  const t = useTranslate();
  const { info, signOut } = useSession();
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      if (!menu.current?.open) return;
      if (
        event instanceof KeyboardEvent ? event.key === 'Escape' : !menu.current.contains(event.target as Node)
      )
        menu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  return (
    <details className="menu" ref={menu}>
      <summary>{info?.user?.name}</summary>
      <div className="menu-items">
        <LanguageChoice />
        {info?.authMode === 'local' && <Link to="/account">{t('account')}</Link>}
        <a href={info?.sourceUrl} rel="noreferrer" target="_blank">
          {t('source')}
        </a>
        {(info?.authMode !== 'development' || info.entrance === 'customer') && (
          <button type="button" onClick={leave ?? (() => void signOut())}>
            {t('signOut')}
          </button>
        )}
      </div>
    </details>
  );
}
