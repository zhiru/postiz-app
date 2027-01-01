'use client';

import { LoaderCircle, RotateCw } from 'lucide-react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Pagination } from '../ui/pagination';
import { Pick } from '../mali/studio/pick';
import { useCalendar } from './calendar.context';
import { pageSizes } from './posts-window';
import s from './publications.module.css';

const sizes = pageSizes.map(n => ({ id: String(n), name: String(n) }));

export function PostListFeedback() {
  const t = useT();
  const { listLoading, retryList } = useCalendar();
  return listLoading ? (
    <div className={s.feedback} role="status" aria-busy="true">
      <LoaderCircle aria-hidden size={30} className="motion-safe:animate-spin text-pqBrand" />
      {t('mpl_loading', 'Loading posts…')}
    </div>
  ) : (
    <div className={s.feedback} role="alert">
      {t('mpl_failed', 'Could not load these posts.')}
      <button type="button" onClick={retryList} className="flex items-center gap-2 rounded-pqSm bg-pqSettings px-4 py-3 text-pqText">
        <RotateCw size={16} aria-hidden />
        {t('mpl_retry', 'Try again')}
      </button>
    </div>
  );
}

export function PostsPaging({ top = false }: { top?: boolean }) {
  const t = useT();
  const { listPage, listTotal, listTotalPages, listPageSize, setListPage, setListPageSize } = useCalendar();
  if (!top && listTotalPages <= 1) return null;
  return (
    <div className={s.paging} data-position={top ? 'top' : 'bottom'}>
      <Pagination
        current={listPage}
        totalPages={listTotalPages}
        setPage={setListPage}
        total={top ? listTotal : undefined}
        pageSize={listPageSize}
        position={top ? 'top' : 'bottom'}
      />
      {top && (
        <div className={s.pageSize}>
          <span>{t('mpl_page', 'Per page')}</span>
          <Pick compact label={t('items_per_page', 'Items per page')}
            value={String(listPageSize)} options={sizes}
            onChange={(size) => setListPageSize(Number(size))} />
        </div>
      )}
    </div>
  );
}
