import { useI18n } from '../i18n.tsx';

export function ViewLoading() {
  const { t } = useI18n();
  return (
    <div role="status" className="grid min-h-24 flex-1 place-items-center text-sm text-zinc-400">
      {t('Yükleniyor…', 'Loading…')}
    </div>
  );
}
