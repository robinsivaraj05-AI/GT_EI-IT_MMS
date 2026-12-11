// Order of the employee profile list (Employees page): lower number = higher in the hierarchy.
export function designationRank(d: string): number {
  const s = (d || '').toLowerCase();
  if (s.includes('manager') && !s.includes('deputy') && !s.includes('asst') && !s.includes('assistant')) return 0;
  if (s.includes('deputy'))          return 1;
  if (s.includes('assistant') || s.includes('asst')) return 1.5;   // Assistant Manager: just under Deputy Manager
  if (s.includes('automation'))      return 2;
  if (s.includes('general') && s.includes('shift')) return 3;
  if (s.includes('shift'))           return 4;
  if (s.includes('junior'))          return 5;
  if (s.includes('team') || s.includes('technician')) return 6;   // Team Member (formerly Technician)
  if (s.includes('it') || s.includes('system')) return 7;
  return 8;
}

// Same sort as the employee profile list: hierarchy, then experience (more first)
export const byHierarchy = (a: { designation?: string; yearsOfExperience?: number }, b: { designation?: string; yearsOfExperience?: number }) =>
  designationRank(a.designation || '') - designationRank(b.designation || '') || (b.yearsOfExperience ?? 0) - (a.yearsOfExperience ?? 0);
