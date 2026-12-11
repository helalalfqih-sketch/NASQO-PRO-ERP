import type { ErpWorkspaceData } from '../erp.ts';
import { ERP_COLLECTIONS, erpRows, type ErpRecordChange } from '../erpRecordRules.ts';
export function buildErpRecordChanges(before:ErpWorkspaceData,after:ErpWorkspaceData):ErpRecordChange[]{
  const changes:ErpRecordChange[]=[];
  if(before.lastPayrollRunMonth!==after.lastPayrollRunMonth)throw new Error('تغيير اعتماد مسير الرواتب من لقطة البيانات غير مدعوم؛ استخدم عملية الترحيل المخصصة.');
  for(const c of ERP_COLLECTIONS){
    const oldRows=erpRows(before,c), newRows=erpRows(after,c);
    // Missing records may be filtered, paginated or stale. Only the confirmed
    // record-command path may request deletion; snapshot diffs fail closed.
    for(const old of oldRows) if(!newRows.some(r=>r.id===old.id)) throw new Error('حذف السجلات من لقطة البيانات غير مسموح؛ استخدم إجراء الحذف المؤكد.');
    for(const next of newRows){
      const old=oldRows.find(row=>row.id===next.id);
      if(JSON.stringify(old)===JSON.stringify(next))continue;
      const {_revision,...record}=next;
      changes.push({collection:c,operation:old?'update':'create',record,expectedRevision:next._revision??old?._revision??0});
    }
  }
  if(changes.length>10)throw new Error('احفظ عشرة سجلات إدارية أو أقل في كل إجراء');
  return changes;
}
