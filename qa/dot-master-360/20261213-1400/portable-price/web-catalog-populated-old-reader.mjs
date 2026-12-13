import {readFileSync} from 'node:fs';
const dir=process.argv[2], path=process.argv[3];
const sql=await import(path+'/server/sqliteDb.ts');
const {importLegacySqliteIntoUnifiedDb}=await import(path+'/server/legacySqliteImporter.ts');
for(const mode of ['json','sqlite']){
 const ws='qa-'+mode, f=dir+'/target-'+mode+'.sqlite';
 const db=sql.getSqliteDb(f); sql.ensureEmptyWorkspace(db,ws);
 const wh=sql.upsertWarehouseRow(db,ws,{name:'Destination'});
 sql.createInventoryItemRow(db,ws,{name:'Destination item',warehouseId:wh.id,currencyCode:'ريال',quantity:0,avgCost:0,sellingPrice:1,unit:'each'});
 const get=d=>sql.listWorkspaceInventoryRows(d,ws).map(i=>({name:i.name,purchase:i.defaultPurchasePrice??null,sale:i.sellingPrice,qty:i.quantity})).sort((a,b)=>a.name.localeCompare(b.name));
 const snapshot=d=>JSON.stringify(sql.exportWorkspaceJsonBackup(d,ws).sqliteSnapshot.tables);
 const before=get(db),beforeAll=snapshot(db);
 let outcome='restored',error=null;
 try{
   if(mode==='json') sql.restoreUnifiedJsonBundle(db,ws,JSON.parse(readFileSync(dir+'/backup.json','utf8')));
   else importLegacySqliteIntoUnifiedDb(db,readFileSync(dir+'/backup.sqlite'),{workspaceId:ws,replaceExisting:true});
 }catch(e){outcome='rejected';error=e.message;}
 sql.closeSqliteDb();
 const db2=sql.getSqliteDb(f);
 console.log(JSON.stringify({mode,outcome,error,unchanged:beforeAll===snapshot(db2),foreignKeyErrors:db2.prepare('pragma foreign_key_check').all().length,before,after:get(db2)}));
 sql.closeSqliteDb();
}
