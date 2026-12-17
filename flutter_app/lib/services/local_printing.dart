import 'dart:convert';

import 'package:flutter/services.dart';
import '../models/erp_models.dart' show CurrencyCode;

import 'free_invoice_lines.dart';
import 'local_database.dart';
import 'local_stock_catalog.dart';
import 'local_workspace_settings.dart';

typedef PrintRequest = Future<Map<String, dynamic>> Function(
    String command, Map<String, dynamic> data);

class PrintFailure implements Exception {
  const PrintFailure(this.message);
  final String message;
}

/// Only the host can select stored values, issue post-commit notifications
/// or invalidate the private spool when the workspace changes.
class LocalPrinting {
  LocalPrinting(this.local, {PrintRequest? request}) : _request = request ?? _native;

  final LocalDatabase local;
  final PrintRequest _request;
  static const _channel = MethodChannel('nasqo/printing');
  int _generation = 0;
  bool _replacing = false;
  int get generation => _generation;

  static Future<Map<String, dynamic>> _native(
      String command, Map<String, dynamic> data) async {
    try {
      final result = await _channel.invokeMethod<String>('request',
          jsonEncode({'command': command, 'data': data}));
      if (result == null) throw StateError('No result');
      return jsonDecode(result) as Map<String, dynamic>;
    } on PlatformException catch (e) {
      throw PrintFailure(switch (e.code) {
        'NO_ROUTE' => 'عيّن طابعة لهذا النوع من المستندات في مركز الطباعة.',
        'MISSING' => 'تعذر العثور على الطابعة أو المستند. حدّث القائمة.',
        'FULL' => 'قائمة الطباعة ممتلئة. راجع المهام وامسح السجل المنتهي.',
        'BUSY' || 'DEVICE_BUSY' => 'هناك مهمة طباعة جارية. انتظر انتهاءها أو ألغها.',
        'CANCELLED' => 'أُلغي الطلب.',
        'TIMEOUT' || 'DEVICE_TIMEOUT' => 'انتهت مهلة الطلب. تحقق من سجل الطباعة.',
        'PROFILE' || 'PAPER' || 'UNSUPPORTED' => 'تحقق من المنفذ والبروتوكول ومقاس الورق.',
        'SIZE' => 'تجاوز المستند حد الطباعة المسموح.',
        'BARCODE' => 'تعذر عرض الرمز. غيّر نوع الرمز أو مقاس الورق.',
        _ when e.code.contains('PERMISSION') => 'لم يُمنح إذن الاتصال بالطابعة.',
        _ when e.code.startsWith('USB') => 'تعذر الوصول إلى طابعة USB. أعد توصيلها واخترها من جديد.',
        'BLE_PROFILE' => 'لم يُطابق الجهاز ملف خدمة الطباعة المحدد.',
        _ when e.code.startsWith('BLE_') || e.code.startsWith('BT') || e.code.startsWith('BLUETOOTH') => 'تحقق من تشغيل بلوتوث وإقران الطابعة.',
        _ => 'تعذر تأكيد الطلب. راجع مركز الطباعة قبل المحاولة.',
      });
    }
  }

  static const _fields = {
    'status': <String>[], 'clear': <String>[], 'wifiSettings': <String>[],
    'remove': ['id'], 'cancel': ['id'], 'retry': ['id'], 'reprint': ['id'],
    'test': ['id'], 'preview': ['id', 'page'], 'save': ['profile'],
    'discover': ['transport'], 'route': ['id', 'kind', 'automatic'],
    'document': ['id'], 'label': ['id'],
  };

  Future<Map<String, dynamic>> handle(
      String command, Map<String, dynamic> data) async {
    final fields = _fields[command];
    if (_replacing || fields == null || fields.length != data.length ||
        fields.any((k) => !data.containsKey(k))) {
      throw const PrintFailure('طلب الطباعة غير صالح.');
    }
    if (fields.contains('id')) {
      final id = data['id'];
      if (id is! String || id.length > 180 || (id.isEmpty && command != 'route')) {
        throw const PrintFailure('معرّف غير صالح.');
      }
    }
    if (command != 'document' && command != 'label') return _request(command, data);
    final start = generation;
    final document = await snapshot(data['id'] as String, label: command == 'label');
    if (generation != start || _replacing) throw const PrintFailure('تغيّرت بيانات العمل.');
    return _request('enqueue', {'automatic': false, 'document': document});
  }

  // Idempotency keys and the outbox receipt are committed by the existing
  // finance operation. Do not replay a previous commit after defaults change.
  Future<void> afterCommit(String workspace, String key, String id,
      DateTime started, int session) async {
    if (_replacing || session != generation) return;
    final db = await local.database;
    final kind = await db.transaction((t) async {
      final rows = await t.rawQuery('''
        SELECT o.created_at, k.result_json, e.kind, e.direction
        FROM sync_outbox o JOIN bridge_idempotency_keys k
        ON k.workspace_id=o.workspace_id AND k.operation_id=o.operation_id
        JOIN ledger_entries e ON e.id=? AND e.deleted=0 AND e.postingStatus='posted'
        WHERE o.workspace_id=? AND o.operation_id=?
      ''', [id, workspace, key]);
      if (rows.length != 1) return null;
      final row = rows.single;
      if (DateTime.parse(row['created_at'] as String).isBefore(started) ||
          jsonDecode(row['result_json'] as String)['id'] != id) return null;
      return _kind(row);
    });
    if (kind == null || _replacing || session != generation) return;
    if ((await _request('wanted', {'kind': kind}))['wanted'] != true) return;
    final doc = await snapshot(id);
    if (doc['kind'] != kind || _replacing || session != generation) return;
    await _request('enqueue', {'automatic': true, 'document': doc});
  }

  Future<void> replace(Future<void> Function() operation) async {
    if (_replacing) throw const PrintFailure('الاستعادة قيد التنفيذ.');
    _replacing = true;
    _generation++;
    try {
      await _request('prepareReplacement', {});
      var changed = false;
      try {
        await operation();
        changed = true;
      } finally {
        // A pending marker is resolved fail-closed on cold start, even if
        // acknowledgement fails. Never misreport a committed restore as failed.
        try {
          await _request('finishReplacement', {'changed': changed});
        } catch (_) {
          if (!changed) rethrow;
        }
      }
    } finally {
      _replacing = false;
    }
  }

  static String? _kind(Map<String, Object?> row) => switch (row['kind']) {
    'invoice' => row['direction'] == 'debit' ? 'sale' : 'purchase',
    'voucher' => 'voucher',
    'returnEntry' || 'return' => 'return',
    _ => null,
  };

  // Padding may improve readability, but never round imported precision.
  static String figure(Object? value, {int decimals = 2}) {
    if (value is! num || !value.isFinite) throw StateError('Invalid figure');
    final padded = value.toStringAsFixed(decimals);
    return num.parse(padded) == value ? padded : value.toString();
  }

  static String currency(Object? code) {
    for (final c in CurrencyCode.values) {
      if (code == c.name || code == c.label) return c.label;
    }
    if (code is! String || code.trim().isEmpty) throw StateError('Missing currency');
    return code;
  }

  static String _minor(int value) =>
      '${value < 0 ? "-" : ""}${value.abs() ~/ 100}.${(value.abs() % 100).toString().padLeft(2, "0")}';

  Future<Map<String, dynamic>> snapshot(String id, {bool label = false}) async {
    final db = await local.database;
    return db.transaction((t) async {
      await LocalDatabase.requireLiveWorkspace(t);
      final settings = await LocalWorkspaceSettings.read(t);
      final company = settings['companyName'] ?? '';
      if (label) {
        final item = (await t.query('inventory_items', columns: ['name', 'sku'],
            where: 'id=?', whereArgs: [id])).single;
        final units = await LocalStockCatalog.settings(t, id);
        return <String, dynamic>{
          'kind': 'label', 'id': id, 'title': item['name'], 'code': item['sku'],
          if (units['sellingPrice'] is num && units['currencyCode'] is String) ...{
            'total': figure(units['sellingPrice']), 'currency': currency(units['currencyCode']),
          },
        };
      }
      final rows = await t.rawQuery('''
        SELECT e.* FROM ledger_entries e JOIN journal_entries j
        ON j.id=e.id AND j.currency=e.currency
        WHERE e.id=? AND e.deleted=0 AND e.postingStatus='posted'
      ''', [id]);
      if (rows.length != 1 || _kind(rows.single) == null) {
        throw const PrintFailure('اختر فاتورة أو سندًا مرحّلًا في قاعدة العمل الحالية.');
      }
      final e = rows.single;
      final lines = <Map<String, dynamic>>[];
      final details = <String>[if ((e['details'] as String?)?.isNotEmpty == true) e['details'] as String];
      if (e['invoiceContent'] == 'items') {
        final header = (await t.query('stock_posting_documents',
            where: 'id=?', whereArgs: [id])).single;
        final data = jsonDecode(header['document_json'] as String);
        final items = await t.query('stock_posting_lines',
            columns: ['line_json'], where: 'document_id=?', whereArgs: [id],
            orderBy: 'rowid', limit: 1501);
        if (items.isEmpty || items.length > 1500) throw StateError('Missing or oversized lines');
        var net = 0, discount = 0;
        for (final item in items) {
          final d = jsonDecode(item['line_json'] as String);
          net += d['net_minor'] as int;
          discount += (d['discount_minor'] as int?) ?? 0;
          lines.add({'name': d['itemName'] as String, 'unit': d['unit'] as String,
            'quantity': figure(d['sold_quantity'] ?? d['quantity'], decimals: 3),
            'price': _minor(d['price_minor'] as int), 'total': _minor(d['net_minor'] as int)});
        }
        final tax = data['taxMinor'] as int;
        if (net + tax != data['totalMinor'] || (net + tax) / 100 != e['amount']) {
          throw const PrintFailure('تعذر مطابقة بنود الفاتورة بإجمالي المستند.');
        }
        if (discount != 0) details.add('الخصم المحتسب ضمن البنود ${_minor(discount)}');
        if (tax != 0) details.add('الضريبة ${_minor(tax)}');
      } else if (e['invoiceContent'] == 'free') {
        for (final line in await FreeInvoiceLines.read(t, id)) {
          lines.add({'name': line['itemName'], 'unit': line['unit'],
            for (final field in ['quantity', 'price', 'total']) field: figure(line[field], decimals: field == 'quantity' ? 3 : 2)});
        }
      }
      return <String, dynamic>{
        'id': id, 'kind': _kind(e), 'company': company, 'title': e['typeLabel'],
        'party': e['accountName'], 'number': e['entryNumber'].toString(),
        'currency': currency(e['currency']), 'total': figure(e['amount']),
        'date': e['entryDate'], 'details': details.join('\n'), 'lines': lines,
      };
    });
  }
}
