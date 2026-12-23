import { useEffect, useMemo, useState } from 'react';

export const DEFAULT_LIST_PAGE_SIZES = [25, 50, 100] as const;
export const COMPACT_LIST_PAGE_SIZES = [10, 25, 50] as const;

type PaginationState = {
  criteriaKey: string;
  page: number;
  pageSize: number;
};

export function useListPagination<T>(
  rows: readonly T[],
  criteriaKey: string,
  pageSizeOptions: readonly number[] = DEFAULT_LIST_PAGE_SIZES,
) {
  const initialPageSize = pageSizeOptions[0] ?? DEFAULT_LIST_PAGE_SIZES[0];
  const [state, setState] = useState<PaginationState>({
    criteriaKey,
    page: 1,
    pageSize: initialPageSize,
  });
  const totalPages = Math.max(1, Math.ceil(rows.length / state.pageSize));
  const requestedPage = state.criteriaKey === criteriaKey ? state.page : 1;
  const page = Math.min(requestedPage, totalPages);

  useEffect(() => {
    setState((current) => {
      const nextPage = current.criteriaKey === criteriaKey
        ? Math.min(current.page, totalPages)
        : 1;
      if (current.criteriaKey === criteriaKey && current.page === nextPage) return current;
      return { ...current, criteriaKey, page: nextPage };
    });
  }, [criteriaKey, totalPages]);

  const visibleRows = useMemo(
    () => rows.slice((page - 1) * state.pageSize, page * state.pageSize),
    [rows, page, state.pageSize],
  );

  const setPage = (nextPage: number | ((current: number) => number)) => {
    setState((current) => {
      const currentPage = current.criteriaKey === criteriaKey ? current.page : 1;
      const requested = typeof nextPage === 'function' ? nextPage(currentPage) : nextPage;
      return {
        ...current,
        criteriaKey,
        page: Math.min(Math.max(1, requested), totalPages),
      };
    });
  };

  const setPageSize = (pageSize: number) => {
    if (!pageSizeOptions.includes(pageSize)) return;
    setState((current) => ({ ...current, criteriaKey, page: 1, pageSize }));
  };

  return {
    rows: visibleRows,
    page,
    pageSize: state.pageSize,
    pageSizeOptions,
    totalCount: rows.length,
    totalPages,
    setPage,
    setPageSize,
  };
}
