import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { t } from '../i18n';
import { Icon } from './icons';

/** Below this width there is room for one of the two (styles.css, .list-detail). */
const ONE_AT_A_TIME = '(max-width: 900px)';

const narrow = () => window.matchMedia(ONE_AT_A_TIME).matches;
const onWidth = (changed: () => void) => {
  const query = window.matchMedia(ONE_AT_A_TIME);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/**
 * A list with the opened entry beside it. On a phone the entry used to open below the list, often
 * out of sight; there it now takes the place of the list, with a way back.
 */
export function ListDetail({
  list,
  detail,
  openId,
  onBack,
}: {
  list: ReactNode;
  detail: ReactNode;
  /** The entry the user opened; null while the list is all there is to see. */
  openId: string | null;
  onBack: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(openId);
  const oneAtATime = useSyncExternalStore(onWidth, narrow);

  useEffect(() => {
    if (shown.current === openId) return;
    shown.current = openId;
    if (!narrow()) return;
    // What had the focus is hidden now: go on where the reading goes on.
    const part = box.current?.children[openId ? 1 : 0] as HTMLElement | undefined;
    part?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: 'start' });
  }, [openId]);

  return (
    <div ref={box} className="list-detail" data-open={openId ? '' : undefined}>
      <div tabIndex={-1}>{list}</div>
      <div tabIndex={-1}>
        <button type="button" className="btn btn-ghost btn-sm list-back" onClick={onBack}>
          <Icon name="back" size={16} /> {t('Back to the list')}
        </button>
        {/* Not behind the list: a conversation nobody sees would count as read. */}
        {(openId || !oneAtATime) && detail}
      </div>
    </div>
  );
}
