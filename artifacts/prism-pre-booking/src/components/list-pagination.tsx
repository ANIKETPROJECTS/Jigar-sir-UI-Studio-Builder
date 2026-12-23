import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

type ListPaginationProps = {
  label: string;
  page: number;
  pageSize: number;
  pageSizeOptions: readonly number[];
  totalCount: number;
  totalPages: number;
  onPageChange: (page: number | ((current: number) => number)) => void;
  onPageSizeChange: (pageSize: number) => void;
  testId: string;
  compact?: boolean;
};

export function ListPagination({
  label,
  page,
  pageSize,
  pageSizeOptions,
  totalCount,
  totalPages,
  onPageChange,
  onPageSizeChange,
  testId,
  compact = false,
}: ListPaginationProps) {
  if (totalCount === 0) return null;

  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalCount);

  return (
    <nav
      aria-label={`${label} pagination`}
      className={`mt-4 flex flex-col gap-3 border-t py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between ${compact ? 'px-2' : ''}`}
      data-testid={`${testId}-pagination`}
    >
      <p aria-live="polite" data-testid={`${testId}-range`}>
        Showing <span className="font-semibold text-foreground">{start}–{end}</span> of{' '}
        <span className="font-semibold text-foreground">{totalCount}</span> {label}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">
          <span className="whitespace-nowrap">Rows per page</span>
          <select
            aria-label={`${label} rows per page`}
            className="h-8 rounded-md border bg-background px-2 text-xs text-foreground"
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            data-testid={`${testId}-page-size`}
          >
            {pageSizeOptions.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-8 w-8"
            aria-label={`Previous ${label} page`}
            onClick={() => onPageChange((current) => current - 1)}
            disabled={page <= 1}
            data-testid={`${testId}-previous`}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <span className="min-w-[78px] text-center font-medium text-foreground" data-testid={`${testId}-page-number`}>
            Page {page} of {totalPages}
          </span>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="h-8 w-8"
            aria-label={`Next ${label} page`}
            onClick={() => onPageChange((current) => current + 1)}
            disabled={page >= totalPages}
            data-testid={`${testId}-next`}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
    </nav>
  );
}
