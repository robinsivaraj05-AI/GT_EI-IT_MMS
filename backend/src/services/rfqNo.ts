import PurchaseRFQ from '../models/PurchaseRFQ';

// Next RFQ number, same rule as the RFQ page: highest number + 1 → RFQ-2026-007
export async function nextRfqNo(): Promise<string> {
  const r: any = PurchaseRFQ.find({}, { rfqNo: 1 });
  const all: any[] = typeof r?.lean === 'function' ? await r.lean() : await r;
  const nums = all.map(x => parseInt(String(x.rfqNo || '').split('-')[2])).filter(n => !isNaN(n));
  return `RFQ-${new Date().getFullYear()}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')}`;
}
