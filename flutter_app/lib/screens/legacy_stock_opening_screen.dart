import '../services/native_financial_numbers.dart';
import 'legacy_stock_feedback.dart';
import '../services/business_date.dart';
import 'legacy_quantity_approval_screen.dart';
import 'package:flutter/material.dart';
import '../services/legacy_stock_opening.dart';
import '../services/local_database.dart';
import '../services/stock_quantity.dart';
import 'legacy_stock_batch_screen.dart';

class LegacyStockOpeningScreen extends StatefulWidget {
  const LegacyStockOpeningScreen({super.key,this.initialWarehouseId,this.initialProductId,this.service});
  final LegacyStockOpening? service;
  final String? initialWarehouseId,initialProductId;
  @override
  State<LegacyStockOpeningScreen> createState()=>_LegacyStockOpeningScreenState();
}

class _LegacyStockOpeningScreenState extends State<LegacyStockOpeningScreen>{
  late final service=widget.service??LegacyStockOpening(LocalDatabase.instance);
  final search=TextEditingController(),quantity=TextEditingController(),value=TextEditingController(),evidence=TextEditingController();
  List<Map<String,dynamic>> products=[],warehouses=[],accounts=[],openings=[],quantityApprovals=[];
  String? product,warehouse,asset,offset;
  String timeZone=defaultBusinessTimeZone;
  String date=businessDate();
  bool busy=true,confirmed=false,changed=false,automaticReady=false;
  String? error;
  int unresolvedTransfers=0;
  String? sourceSha;
  bool _initialSelectionApplied=false;

  @override
  void initState(){super.initState();_load();}
  @override
  void dispose(){search.dispose();quantity.dispose();value.dispose();evidence.dispose();super.dispose();}
  List<Map<String,dynamic>> rows(Object? data)=>(data as List).map((e)=>Map<String,dynamic>.from(e as Map)).toList();
  Future<void> _load() async {
    try{
      final data=await service.load();
      if(!mounted)return;
      setState((){
        products=rows(data['products']);warehouses=rows(data['warehouses']);accounts=rows(data['accounts']);openings=rows(data['openings']);quantityApprovals=rows(data['quantityApprovals']);
        unresolvedTransfers=(data['unresolvedTransfers'] as List).length;
        sourceSha=data['sourceSha'] as String;automaticReady=data['automaticReady']==true;
        timeZone=data['timeZone'] as String;
        if(!_initialSelectionApplied){
          date=businessDate(timeZone:timeZone);
          if(product==null&&products.any((p)=>p['id']==widget.initialProductId))product=widget.initialProductId;
          if(warehouse==null&&warehouses.any((w)=>w['id']==widget.initialWarehouseId))warehouse=widget.initialWarehouseId;
          _initialSelectionApplied=true;
        }
        if(!warehouses.any((w)=>w['id']==warehouse))warehouse=null;
        if(!accounts.any((a)=>a['id']==asset))asset=null;
        if(!accounts.any((a)=>a['id']==offset))offset=null;
        busy=false;error=null;
      });
      if(approvedQuantity!=null)quantity.text=approvedQuantity!['quantity'].toString();
    }catch(_){if(mounted)setState((){busy=false;error='تعذر تحميل بيانات الجرد.';});}
  }
  Map<String,dynamic>? get selected {
    for(final p in products){if(p['id']==product)return p;}
    return null;
  }
  Map<String,dynamic>? get approved {
    for(final o in openings){if(o['source_item_id']==product&&o['warehouse_id']==warehouse)return o;}
    return null;
  }
  Map<String,dynamic>? get approvedQuantity {
    for(final o in quantityApprovals){if(o['source_item_id']==product&&o['warehouse_id']==warehouse)return o;}
    return null;
  }
  // Preview and submission validate the original tokens using the same
  // precision limits as a pasted batch before converting them to numbers.
  ({num quantity, num total})? _openingAmounts() {
    try {
      final q = NativeFinancialNumbers.parse(quantity.text);
      final v = NativeFinancialNumbers.parse(value.text);
      StockQuantity.requestedTicks(q);
      NativeFinancialNumbers.minorUnits(v, allowZero: true);
      if ((q == 0) != (v == 0)) return null;
      return (quantity: q, total: v);
    } on FormatException {
      return null;
    } on ArgumentError {
      return null;
    }
  }
  bool validQuantity(num q){try{StockQuantity.ticks(q);return true;}catch(_){return false;}}
  void clearCount(){quantity.text=approvedQuantity?['quantity']?.toString()??'';value.clear();evidence.clear();confirmed=false;error=null;}
  Future<void> _chooseDate() async {
    final picked=await showDatePicker(context:context,initialDate:DateTime.parse(date),firstDate:DateTime(2000),lastDate:DateTime.parse(businessDate(timeZone:timeZone)));
    if(picked!=null&&mounted)setState((){date=picked.toIso8601String().substring(0,10);confirmed=false;});
  }
  Future<void> _approve() async {
    if(busy||!confirmed||product==null||warehouse==null||asset==null||offset==null||approved!=null)return;
    final amounts = _openingAmounts();
    if (amounts == null || asset == offset || evidence.text.trim().isEmpty) {
      setState(() => error = 'أدخل كمية غير سالبة حتى ثلاث منازل عشرية بالوحدة الأساسية، وقيمة إجمالية حتى منزلتين عشريتين، ومرجع الجرد وحسابين مختلفين.');
      return;
    }
    final q = amounts.quantity, v = amounts.total;
    final name=selected?['name']??'';
    final yes=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
      title:Text(approvedQuantity==null?'اعتماد نهائي للجرد':'اعتماد التكلفة للكمية المثبتة'),
      content:Text('الصنف: $name\nالكمية: $q\nإجمالي التكلفة: $v ريال\n'
        'ستُعتمد قيمة هذا المخزن مرة واحدة؛ الكمية المعتمدة سابقًا لن تُضاف مرة أخرى. لا تستخدم الاعتماد إذا كانت القيمة مثبتة مسبقًا في الدفاتر؛ يجب تسويتها محاسبيًا أولًا.'),
      actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('إلغاء')),
        FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('اعتماد'))]));
    if(yes!=true||!mounted)return;
    setState((){busy=true;error=null;});
    try{
      await service.approve('local-erp-workspace',{'sourceItemId':product,'warehouseId':warehouse,'inventoryAccountId':asset,'offsetAccountId':offset,
        'quantity':q,'totalValue':v,'entryDate':date,'evidence':evidence.text.trim(),'confirmed':true},expectedSourceSha:sourceSha);
      if(!mounted)return;
      changed=true;clearCount();await _load();
      if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('تم اعتماد الجرد لهذا الصنف والمخزن.')));
    }on ArgumentError{
      if(mounted)setState((){busy=false;error='القيمة أو الكمية أو الحسابات غير صالحة.';});
    }on StateError catch(e){
      if(mounted)setState((){busy=false;error=stockApprovalFeedback(e, rejection: 'لم يُعتمد الجرد');});
    }catch(_){
      if(mounted)setState((){busy=false;error='تعذر تأكيد الاعتماد. حدّث القائمة قبل المحاولة مجددًا.';});
    }
  }
  Widget choice(String label,List<Map<String,dynamic>> options,String? selected,ValueChanged<String?> onChanged){
    return DropdownButtonFormField<String>(isExpanded:true,value:selected,decoration:InputDecoration(labelText:label,border:const OutlineInputBorder()),
      items:[for(final r in options)DropdownMenuItem(value:r['id'] as String,child:Text(r['name'].toString(),overflow:TextOverflow.ellipsis))],
      onChanged:busy?null:onChanged);
  }
  @override
  Widget build(BuildContext context){
    final term=search.text.trim().toLowerCase();
    final filtered=products.where((p)=>'${p['name']} ${p['sku']} ${p['id']}'.toLowerCase().contains(term)).take(60).toList();
    final p=selected,o=approved;
    final invoices=p?['legacyInvoiceQtyByWarehouse'];
    final transfers=p?['legacyTransferNetByWarehouse'];
    final hasHistory=(invoices is Map&&invoices.containsKey(warehouse))||(transfers is Map&&transfers.containsKey(warehouse));
    final historical=(invoices is Map?(invoices[warehouse] as num? ??0):0)+(transfers is Map?(transfers[warehouse] as num? ??0):0);
    final amounts = _openingAmounts();
    final avg = amounts != null && amounts.quantity > 0
        ? (amounts.total / amounts.quantity).toStringAsFixed(4)
        : null;
    return Directionality(textDirection:TextDirection.rtl,child:PopScope(canPop:!busy,child:Scaffold(
      appBar:AppBar(title:Text(automaticReady?'أرصدة المخزون المستورد':'اعتماد جرد المخازن'),actions:[IconButton(tooltip:'تم',onPressed:busy?null:()=>Navigator.pop(context,changed),icon:const Icon(Icons.check))]),
      body:ListView(padding:const EdgeInsets.all(16),children:[
        if(automaticReady)Text('الأرصدة المجهزة: ${openings.length} • الأصناف: ${products.length}'),
        if(!automaticReady)Text('اعتمادات الكمية: ${quantityApprovals.length} • اعتمادات التكلفة: ${openings.length} • الأصناف الأصلية: ${products.length}'),
        if(!automaticReady)FilledButton.icon(onPressed:busy||products.isEmpty||sourceSha==null?null:()async{
          final result=await Navigator.of(context).push(MaterialPageRoute<bool>(builder:(_)=>LegacyStockBatchScreen(
            service:widget.service,products:products,warehouses:warehouses,accounts:accounts,openings:openings,quantityApprovals:quantityApprovals,sourceSha:sourceSha!,initialWarehouseId:warehouse,timeZone:timeZone)));
          if(result==true&&mounted){changed=true;setState(()=>busy=true);await _load();}
        },icon:const Icon(Icons.playlist_add_check),label:const Text('اعتماد جرد جماعي')),
        if(!automaticReady)OutlinedButton.icon(onPressed:busy?null:()async{
          await Navigator.of(context).push(MaterialPageRoute<bool>(builder:(_)=>LegacyQuantityApprovalScreen(warehouses:warehouses,initialWarehouseId:warehouse)));
          if(mounted){changed=true;setState(()=>busy=true);await _load();clearCount();}
        },icon:const Icon(Icons.checklist),label:const Text('اعتماد الكميات الحالية فقط')),
        Text(automaticReady?'المخزون جاهز للعمل. تعرض هذه الصفحة رصيد البداية ومصدره للمراجعة الاختيارية.':'أدخل الكمية الفعلية والتكلفة الإجمالية بعد الجرد. كل صنف ومخزن يُعتمد مستقلًا.'),
        if(unresolvedTransfers>0)ExpansionTile(title:const Text('تفاصيل السجلات القديمة'),children:[Text('سجلات بمراجع مخازن غير موجودة في النسخة: $unresolvedTransfers. بقيت محفوظة في الأرشيف.')]),
        if(busy)const LinearProgressIndicator(),
        const SizedBox(height:12),
        TextField(controller:search,enabled:!busy,onChanged:(_)=>setState((){}),decoration:const InputDecoration(labelText:'بحث باسم الصنف أو الباركود أو الرقم',prefixIcon:Icon(Icons.search),border:OutlineInputBorder())),
        if(p==null||term.isNotEmpty)SizedBox(height:190,child:ListView.builder(itemCount:filtered.length,itemBuilder:(ctx,index){
          final item=filtered[index];
          return ListTile(dense:true,selected:item['id']==product,title:Text(item['name'].toString()),subtitle:Text(item['id'].toString()),
            onTap:busy?null:()=>setState((){product=item['id'] as String;search.clear();clearCount();}));
        })),
        if(p!=null)...[
          ListTile(contentPadding:EdgeInsets.zero,title:Text(p['name'].toString()),subtitle:Text('الوحدة الأساسية: ${p['unit']} • ${p['id']}'),
            trailing:TextButton(onPressed:busy?null:()=>setState((){product=null;clearCount();}),child:const Text('تغيير'))),
          choice('المخزن',warehouses,warehouse,(id)=>setState((){warehouse=id;clearCount();})),
          const SizedBox(height:12),
          if(o!=null)Card(child:Padding(padding:const EdgeInsets.all(12),child:Text('معتمد بتاريخ ${o['entry_date']}\nكمية الافتتاح: ${o['quantity']}\nقيمة الافتتاح: ${(o['value_minor'] as num)/100} ريال\nلا يمكن تكرار الافتتاح. هذه ليست الكمية الحالية.'))),
          if(!automaticReady&&o==null&&warehouse!=null)...[
            if(approvedQuantity!=null)const Text('أدخل تكلفة الكمية القديمة المعتمدة فقط. المشتريات الجديدة مسجلة بسعر فواتيرها وتُضاف قيمتها تلقائيًا؛ لن تتكرر الكمية أو قيمة الشراء.'),
            if(p['legacyInvoiceQtyByWarehouse'] is Map&&(p['legacyInvoiceQtyByWarehouse'] as Map).containsKey(warehouse))
              Text('صافي الفواتير التاريخية لهذا المخزن: ${(p['legacyInvoiceQtyByWarehouse'] as Map)[warehouse]} (ليس جردًا معتمدًا؛ لا يشمل التحويلات).'),
            if(transfers is Map&&transfers.containsKey(warehouse))
              Text('صافي التحويلات المعروفة: ${transfers[warehouse]}'),
            if(hasHistory)Text('صافي التاريخ بعد التحويلات المعروفة: $historical'),
            if(p['legacyTransferIncomplete']==true)const Text('هذا الصنف مرتبط بتحويل غير مكتمل؛ راجع سجله قبل اعتماد الكمية.'),
            if(approvedQuantity==null&&hasHistory&&validQuantity(historical)&&p['legacyTransferIncomplete']!=true)
              TextButton(onPressed:busy?null:()=>setState((){
                quantity.text=StockQuantity.normalized(historical).toString();confirmed=false;
              }),child:const Text('استخدام الكمية المحسوبة كاقتراح للجرد')),
            if(p['avgCost'] is num)Text('سعر التكلفة المسجل تاريخيًا: ${p['avgCost']} ريال (مرجع فقط).'),
            TextField(controller:quantity,enabled:!busy&&approvedQuantity==null,keyboardType:const TextInputType.numberWithOptions(decimal:true),onChanged:(_)=>setState(()=>confirmed=false),decoration:const InputDecoration(labelText:'الكمية الفعلية بالوحدة الأساسية',border:OutlineInputBorder())),
            const SizedBox(height:12),
            TextField(controller:value,enabled:!busy,keyboardType:const TextInputType.numberWithOptions(decimal:true),onChanged:(_)=>setState(()=>confirmed=false),decoration:const InputDecoration(labelText:'إجمالي تكلفة الكمية بالريال',border:OutlineInputBorder())),
            if(avg!=null)Text('متوسط التكلفة: $avg ريال'),
            const SizedBox(height:12),
            choice('حساب أصل المخزون',accounts,asset,(id)=>setState((){asset=id;confirmed=false;})),
            const SizedBox(height:12),
            choice('الحساب المقابل للتسوية الافتتاحية',accounts,offset,(id)=>setState((){offset=id;confirmed=false;})),
            if(accounts.length<2)const Text('أنشئ الحسابات المناسبة أولًا في دليل الحسابات.'),
            TextButton.icon(onPressed:busy?null:_chooseDate,icon:const Icon(Icons.calendar_today),label:Text('تاريخ الاعتماد: $date')),
            TextField(controller:evidence,enabled:!busy,maxLength:300,onChanged:(_)=>setState(()=>confirmed=false),decoration:const InputDecoration(labelText:'مرجع محضر الجرد والتقييم',border:OutlineInputBorder())),
            CheckboxListTile(value:confirmed,onChanged:busy?null:(v)=>setState(()=>confirmed=v??false),title:const Text('تحققت من الجرد والتكلفة والحسابات، ولن أكرر قيمة مثبتة سابقًا.')),
            FilledButton.icon(onPressed:busy||!confirmed||asset==null||offset==null?null:_approve,icon:const Icon(Icons.fact_check),label:Text(approvedQuantity==null?'اعتماد المخزون':'اعتماد التكلفة')),
          ],
        ],
        if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
        if(products.isEmpty&&!busy)OutlinedButton(onPressed:(){setState(()=>busy=true);_load();},child:const Text('إعادة التحميل')),
      ]),
    )));
  }
}
