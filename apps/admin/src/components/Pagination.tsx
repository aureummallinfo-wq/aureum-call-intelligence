type Props = {
  total: number;
  limit: number;
  offset: number;
  onPageChange: (offset: number) => void;
};

export function Pagination({ total, limit, offset, onPageChange }: Props) {
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const canPrev = offset > 0;
  const canNext = offset + limit < total;

  const btn = (label: string, disabled: boolean, newOffset: number) => (
    <button
      disabled={disabled}
      onClick={() => onPageChange(newOffset)}
      style={{
        background: disabled ? 'transparent' : 'var(--bg-card)',
        color: disabled ? 'var(--text-muted)' : 'var(--text)',
        border: '1px solid var(--border)', padding: '6px 12px', fontSize: 13,
        cursor: disabled ? 'not-allowed' : 'pointer', borderRadius: 4,
      }}
    >{label}</button>
  );

  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, padding: '0 4px' }}>
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        {total === 0 ? 'No results' : `${offset + 1}–${Math.min(offset + limit, total)} of ${total}`}
      </div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        {btn('« First', !canPrev, 0)}
        {btn('‹ Prev', !canPrev, Math.max(0, offset - limit))}
        <span style={{ fontSize: 13, color: 'var(--text-muted)', padding: '0 8px' }}>
          Page {currentPage} / {totalPages}
        </span>
        {btn('Next ›', !canNext, offset + limit)}
        {btn('Last »', !canNext, (totalPages - 1) * limit)}
      </div>
    </div>
  );
}
