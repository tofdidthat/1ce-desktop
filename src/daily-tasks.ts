export type DailyTask = { id: string; title: string; category: 'production' | 'outreach' | 'content' | 'custom' };
export type TaskDay = { date: string; completed: string[]; custom: DailyTask[] };

export const DAILY_TASKS: DailyTask[] = [
  { id: 'produce-beat', title: 'Produce 1 new beat', category: 'production' },
  { id: 'create-loop', title: 'Create 1 new loop', category: 'production' },
  { id: 'contact-artist', title: 'Contact at least 1 new artist', category: 'outreach' },
  { id: 'artist-replies', title: 'Check artist replies', category: 'outreach' },
  { id: 'scheduled-content', title: 'Review scheduled content', category: 'content' },
  { id: 'pending-followups', title: 'Review pending follow-ups', category: 'outreach' },
];

export const localDate = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
const dayKey = (date: string) => `onece.tasks.day.v1:${date}`;

export function readTaskDay(date = localDate()): TaskDay {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(dayKey(date)) || 'null');
    if (saved && typeof saved === 'object' && 'custom' in saved && 'completed' in saved) {
      const custom: DailyTask[] = Array.isArray(saved.custom) ? saved.custom.flatMap((task: unknown) => {
        if (!task || typeof task !== 'object' || !('id' in task) || !('title' in task)
          || typeof task.id !== 'string' || !task.id.startsWith('custom-')
          || typeof task.title !== 'string' || !task.title.trim()) return [];
        return [{ id: task.id, title: task.title.slice(0, 160), category: 'custom' as const }];
      }).slice(0, 50) : [];
      const ids = new Set([...DAILY_TASKS, ...custom].map(task => task.id));
      const completed = Array.isArray(saved.completed) ? saved.completed.filter((id: unknown): id is string => typeof id === 'string' && ids.has(id)) : [];
      return { date, completed: [...new Set(completed)], custom };
    }
  } catch { /* Empty or unavailable storage starts a fresh local day. */ }
  return { date, completed: [], custom: [] };
}

export function saveTaskDay(day: TaskDay) {
  localStorage.setItem(dayKey(day.date), JSON.stringify({ version: 1, custom: day.custom, completed: day.completed }));
}
