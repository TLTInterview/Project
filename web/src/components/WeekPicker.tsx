import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDaysIso, fmtDate, mondayOf, todayIso } from '../lib/format';

/** Week navigation (Mon–Sun) plus free date range, in one row above the data. */
export function RangePicker({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const shift = (days: number) => onChange(addDaysIso(from, days), addDaysIso(to, days));
  const thisWeek = mondayOf(todayIso());
  return (
    <div className="row row-wrap">
      <button className="icon-btn" onClick={() => shift(-7)} aria-label="Previous week"><ChevronLeft size={16} /></button>
      <input className="input sm" style={{ width: 150 }} type="date" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} aria-label="From" />
      <span className="muted">to</span>
      <input className="input sm" style={{ width: 150 }} type="date" value={to} min={from} onChange={(e) => e.target.value && onChange(from, e.target.value)} aria-label="To" />
      <button className="icon-btn" onClick={() => shift(7)} aria-label="Next week"><ChevronRight size={16} /></button>
      <button className="btn ghost sm" onClick={() => onChange(thisWeek, addDaysIso(thisWeek, 6))}>This week</button>
      <span className="small muted">
        {fmtDate(from, { day: 'numeric', month: 'short' })} – {fmtDate(to, { day: 'numeric', month: 'short', year: 'numeric' })}
      </span>
    </div>
  );
}

export function currentWeek() {
  const monday = mondayOf(todayIso());
  return { from: monday, to: addDaysIso(monday, 6) };
}
