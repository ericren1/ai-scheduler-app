import { useId } from 'react';
import type { RepeatSelection } from '../../types/recurrenceCreation.ts';
import type { Weekday } from '../../types/calendar.ts';
import { weekdayForDate } from '../../utils/recurrenceCreation.ts';

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function RecurrenceFields({ value, onChange, startDate, timed = false }: {
  value: RepeatSelection; onChange: (value: RepeatSelection) => void; startDate: string; timed?: boolean;
}) {
  const id = useId();
  return <div className="recurrence-fields">
    <label htmlFor={`${id}-pattern`}>Repeat<select id={`${id}-pattern`} value={value.pattern} onChange={event => {
      let weekday: Weekday = 1; try { weekday = weekdayForDate(startDate); } catch { /* date field validates separately */ }
      onChange({ ...value, pattern: event.target.value as RepeatSelection['pattern'], weekdays: value.weekdays.length ? value.weekdays : [weekday] });
    }}><option value="none">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option><option value="weekdays">Selected weekdays</option></select></label>
    {value.pattern === 'weekdays' && <fieldset className="repeat-weekdays"><legend>Repeat on</legend>{days.map((day, index) => <label key={day} className="checkbox-field"><input type="checkbox" checked={value.weekdays.includes((index + 1) as Weekday)} onChange={event => onChange({ ...value, weekdays: event.target.checked ? [...value.weekdays, (index + 1) as Weekday].sort() : value.weekdays.filter(item => item !== index + 1) })} />{day.slice(0, 3)}<span className="sr-only">{day.slice(3)}</span></label>)}</fieldset>}
    {value.pattern !== 'none' && <>
      <label>Repeat until (optional)<input type="date" min={startDate || undefined} value={value.until} onChange={event => onChange({ ...value, until: event.target.value })} /></label>
      {timed && <label>When a clock hour repeats<select value={value.repeated} onChange={event => onChange({ ...value, repeated: event.target.value as RepeatSelection['repeated'] })}><option value="earlier">Use the earlier occurrence</option><option value="later">Use the later occurrence</option></select></label>}
      <p className="preference-note">Individual occurrences can be changed in Planner. Series editing is not available.{timed && ' Missing local times are omitted with a calendar notice; local start and end times stay consistent across daylight-saving changes.'}</p>
    </>}
  </div>;
}
