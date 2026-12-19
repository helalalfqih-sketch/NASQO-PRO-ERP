import 'dart:convert';
import 'package:sqflite/sqflite.dart';
import 'automatic_posting_setup.dart';
import 'document_numbering.dart';
import 'journal_posting.dart';
import 'local_database.dart';
import 'local_document_commands.dart';
import 'local_invoice_roles.dart';
import 'local_workspace_settings.dart';
import 'native_financial_numbers.dart';
import 'stock_invoice_commands.dart';

/// Policy A realized foreign-exchange accounting engine (JOURNAL-001).
///
/// Tracks foreign-currency credit receivables and payables at their exact
/// historical carrying rate and recognizes realized FX gains/losses in the
/// functional currency (ريال / sar) upon full or partial settlement, using
/// deterministic integer minor units and BigInt half-up rounding.
///
/// Reversals and returns preserve the exact original historical rate with zero
/// artificial FX gain/loss. Reversing a settlement reverses its exact original
/// realized FX leg and restores the obligation's outstanding foreign and
/// functional carrying balances atomically.
class FxSettlementCommands {
  FxSettlementCommands(this.local);
  final LocalDatabase local;

  static const String obligationPrefix = 'fx_obligation:';
  static const String settlementPrefix = 'fx_settlement:';
  static const String functionalCurrency = 'sar';
  static const Map<String, String> foreignCurrencies = {
    'دولار': 'usd',
    'usd': 'usd',
    'USD': 'usd',
    'يورو': 'eur',
    'eur': 'eur',
    'EUR': 'eur',
  };

  static String _requireForeignCurrency(Object? raw) {
    if (raw is! String) throw ArgumentError('عملة أجنبية غير صالحة.');
    final code = foreignCurrencies[raw.trim()];
    if (code == null) {
      throw ArgumentError('يتطلب الترحيل بالعملة الأجنبية عملة أجنبية مدعومة (دولار أو يورو).');
    }
    return code;
  }

  static ({double value, NativeReportDecimal exact}) _requireStrictRate(Object? raw) {
    final parsed = NativeFinancialNumbers.requireNumber(raw);
    if (!parsed.isFinite || parsed <= 0 || parsed > 1000000000) {
      throw ArgumentError('سعر الصرف يجب أن يكون رقمًا موجبًا صالحًا.');
    }
    final exact = NativeReportDecimal.fromNumber(parsed);
    if (!exact.isPositive) {
      throw ArgumentError('سعر الصرف يجب أن يكون أكبر من صفر.');
    }
    return (value: parsed.toDouble(), exact: exact);
  }

  static int _functionalMinor(int foreignMinor, NativeReportDecimal rateExact) {
    if (foreignMinor <= 0) throw ArgumentError('المبلغ يجب أن يكون أكبر من صفر.');
    final computed = (NativeReportDecimal.fromMinorBigInt(BigInt.from(foreignMinor)) *
            rateExact)
        .roundHalfUpMinorBigInt();
    if (computed <= BigInt.zero || computed > BigInt.from(JournalPosting.maxMinor)) {
      throw ArgumentError('القيمة المعادلة بالعملة الأساسية خارج النطاق المسموح.');
    }
    return computed.toInt();
  }

  static int _proportionalCarrying(
    int remainingCarryingMinor,
    int portionForeignMinor,
    int remainingForeignMinor,
  ) {
    if (portionForeignMinor <= 0 ||
        remainingForeignMinor <= 0 ||
        portionForeignMinor > remainingForeignMinor) {
      throw StateError('يتجاوز مبلغ التسوية أو المرتجع الرصيد القائم للمستند.');
    }
    if (portionForeignMinor == remainingForeignMinor) {
      return remainingCarryingMinor;
    }
    final num = BigInt.from(remainingCarryingMinor) *
            BigInt.from(portionForeignMinor) *
            BigInt.two +
        BigInt.from(remainingForeignMinor);
    final den = BigInt.from(remainingForeignMinor) * BigInt.two;
    return (num ~/ den).toInt();
  }

  static void _assertBalancedLegs(List<Map<String, Object>> legs) {
    if (legs.length < 2) {
      throw StateError('القيد المحاسبي يجب أن يحتوي على طرفين على الأقل.');
    }
    var debit = BigInt.zero;
    var credit = BigInt.zero;
    for (final leg in legs) {
      final d = leg['debit_minor'] as int;
      final c = leg['credit_minor'] as int;
      if (d < 0 || c < 0 || (d == 0) == (c == 0)) {
        throw StateError('طرف قيد غير صالح.');
      }
      debit += BigInt.from(d);
      credit += BigInt.from(c);
    }
    if (debit <= BigInt.zero || debit != credit) {
      throw StateError('القيد المحاسبي غير متوازن.');
    }
  }

  static Future<void> _insertJournal(
    Transaction txn,
    String journalId,
    List<Map<String, Object>> legs,
  ) async {
    _assertBalancedLegs(legs);
    await txn.insert('journal_entries', {
      'id': journalId,
      'currency': functionalCurrency,
      'created_at': DateTime.now().toUtc().toIso8601String(),
    });
    for (var i = 0; i < legs.length; i++) {
      await txn.insert('journal_lines', {
        'id': '$journalId:$i',
        'journal_id': journalId,
        'account_id': legs[i]['account_id'],
        'debit_minor': legs[i]['debit_minor'],
        'credit_minor': legs[i]['credit_minor'],
      });
    }
  }

  static Future<Map<String, dynamic>?> _loadStateRecord(
    DatabaseExecutor db,
    String key,
  ) async {
    final rows = await db.query(
      'erp_state',
      where: 'stateKey = ?',
      whereArgs: [key],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    final decoded = jsonDecode(rows.single['payloadJson'] as String);
    return decoded is Map<String, dynamic>
        ? decoded
        : Map<String, dynamic>.from(decoded as Map);
  }

  static Future<void> _saveStateRecord(
    Transaction txn,
    String key,
    Map<String, dynamic> value,
  ) async {
    await txn.insert(
      'erp_state',
      {
        'stateKey': key,
        'payloadJson': jsonEncode(value),
        'updatedAt': DateTime.now().toUtc().toIso8601String(),
      },
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  /// Posts a foreign-currency credit receivable (sales invoice, direction='debit')
  /// or credit payable (purchase invoice, direction='credit') at its explicit
  /// historical exchange rate.
  Future<Map<String, dynamic>> postForeignObligation(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) async {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    final id = StockInvoiceCommands.identity(input['id'] ?? operationId);
    final accountId = StockInvoiceCommands.identity(input['accountId']);
    final direction = input['direction'];
    if (direction != 'debit' && direction != 'credit') {
      throw ArgumentError('اتجاه المستند يجب أن يكون مدين (عميل) أو دائن (مورد).');
    }
    final kind = input['kind'] ?? 'invoice';
    if (kind != 'invoice') {
      throw ArgumentError('نوع مستند الالتزام بالعملة الأجنبية غير مدعوم.');
    }
    final foreignCode = _requireForeignCurrency(input['currency']);
    final foreignMinor = LocalDocumentCommands.minor(input['amount']);
    final rate = _requireStrictRate(input['exchangeRate']);
    final date = StockInvoiceCommands.date(input);
    final entryNumber = DocumentNumbering.requested(input);
    final carryingMinor = _functionalMinor(foreignMinor, rate.exact);
    final explicitCounterpart = input['counterpartAccountId'] == null
        ? null
        : StockInvoiceCommands.identity(input['counterpartAccountId']);
    final details = LocalDocumentCommands.field(input, 'details', 600);
    final documentNumber = LocalDocumentCommands.field(input, 'documentNumber', 64);
    final typeLabel = LocalDocumentCommands.field(
      input,
      'typeLabel',
      60,
      fallback: direction == 'debit' ? 'فاتورة بيع آجل عملة أجنبية' : 'فاتورة شراء آجل عملة أجنبية',
    );

    final request = <String, dynamic>{
      'id': id,
      'accountId': accountId,
      if (explicitCounterpart != null) 'counterpartAccountId': explicitCounterpart,
      'direction': direction,
      'currency': foreignCode,
      'foreignMinor': foreignMinor,
      'exchangeRate': rate.value,
      'carryingFunctionalMinor': carryingMinor,
      'entryDate': date,
      'entryNumber': entryNumber,
      'documentNumber': documentNumber,
      'details': details,
      'typeLabel': typeLabel,
    };

    return local.commitOperation(
      workspaceId: workspaceId,
      operationId: operationId,
      operationType: 'fx.obligation.post',
      payload: request,
      syncPayload: (result) => {...request, 'entryNumber': result['entryNumber']},
      apply: (txn) async {
        await StockInvoiceCommands.workspace(txn, workspaceId);
        await LocalWorkspaceSettings.assertDateNotClosed(txn, date);
        final sarRoles = await AutomaticPostingSetup.ensure(txn, functionalCurrency);
        final fxRoles = await AutomaticPostingSetup.ensureFxAccounts(txn);

        final partyRows = await txn.query('accounts', where: 'id = ?', whereArgs: [accountId], limit: 1);
        if (partyRows.length != 1) {
          throw StateError('حساب العميل أو المورد غير موجود.');
        }
        final party = partyRows.single;
        if (party['isCashAccount'] == 1) {
          throw ArgumentError('لا يمكن تسجيل فاتورة آجلة بالعملة الأجنبية على حساب نقدي.');
        }
        final partyCurrency = party['currency'] as String?;
        if (partyCurrency != foreignCode && partyCurrency != functionalCurrency) {
          throw StateError('عملة الحساب لا تطابق عملة المستند الأجنبي أو العملة الأساسية.');
        }

        final counterpartId = explicitCounterpart ??
            (direction == 'debit' ? sarRoles['revenue']! : sarRoles['expense']!);
        if (counterpartId == accountId) {
          throw ArgumentError('لا يمكن أن يكون الحساب المقابل هو نفس حساب الطرف.');
        }
        final counterRows = await txn.query(
          'accounts',
          where: 'id = ? AND currency = ? AND isCashAccount = 0',
          whereArgs: [counterpartId, functionalCurrency],
          limit: 1,
        );
        if (counterRows.length != 1) {
          throw StateError('الحساب المقابل بالعملة الأساسية غير موجود أو غير صالح.');
        }

        final assigned = await DocumentNumbering.allocate(txn, entryNumber);
        await txn.insert('ledger_entries', {
          'id': id,
          'accountId': accountId,
          'accountName': party['name'],
          'counterpartAccountId': counterpartId,
          'counterpartAccountName': counterRows.single['name'],
          'kind': 'invoice',
          'typeLabel': typeLabel,
          'payment': 'credit',
          'direction': direction,
          'amount': foreignMinor / 100,
          'currency': foreignCode,
          'exchangeRate': rate.value,
          'details': details,
          'documentNumber': documentNumber,
          'warehouseId': '',
          'warehouseName': '',
          'expenseCategory': '',
          'entryNumber': assigned,
          'deleted': 0,
          'entryDate': date,
          'invoiceContent': 'free',
          'postingStatus': 'posted',
        });

        final isReceivable = direction == 'debit';
        final legs = <Map<String, Object>>[
          {
            'account_id': accountId,
            'debit_minor': isReceivable ? carryingMinor : 0,
            'credit_minor': isReceivable ? 0 : carryingMinor,
          },
          {
            'account_id': counterpartId,
            'debit_minor': isReceivable ? 0 : carryingMinor,
            'credit_minor': isReceivable ? carryingMinor : 0,
          },
        ];
        await _insertJournal(txn, id, legs);

        final obligation = <String, dynamic>{
          'id': id,
          'accountId': accountId,
          'counterpartAccountId': counterpartId,
          'direction': direction,
          'foreignCurrency': foreignCode,
          'exchangeRate': rate.value,
          'entryDate': date,
          'entryNumber': assigned,
          'originalForeignMinor': foreignMinor,
          'originalCarryingMinor': carryingMinor,
          'remainingForeignMinor': foreignMinor,
          'remainingCarryingMinor': carryingMinor,
          'settledForeignMinor': 0,
          'returnedForeignMinor': 0,
          'settlementIds': <String>[],
          'returnIds': <String>[],
        };
        await _saveStateRecord(txn, '$obligationPrefix$id', obligation);

        return {
          'id': id,
          'entryNumber': assigned,
          'obligation': obligation,
          'journalLegs': legs,
          'fxGainAccountId': fxRoles['fxGain'],
          'fxLossAccountId': fxRoles['fxLoss'],
        };
      },
    );
  }

  /// Settles a foreign-currency obligation (full or partial) at an explicit
  /// settlement exchange rate, recognizing realized FX gain or loss in the
  /// functional currency (ريال / sar).
  Future<Map<String, dynamic>> settleForeignObligation(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) async {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    final id = StockInvoiceCommands.identity(input['id'] ?? operationId);
    final obligationId = StockInvoiceCommands.identity(input['obligationId']);
    final foreignCode = _requireForeignCurrency(input['currency']);
    final settleForeignMinor = LocalDocumentCommands.minor(input['amount']);
    final rate = _requireStrictRate(input['exchangeRate']);
    final date = StockInvoiceCommands.date(input);
    final entryNumber = DocumentNumbering.requested(input);
    final explicitCashId = input['cashAccountId'] == null
        ? null
        : StockInvoiceCommands.identity(input['cashAccountId']);
    final cashboxId = input['cashboxId'];
    final expectedAccountId = input['accountId'] == null
        ? null
        : StockInvoiceCommands.identity(input['accountId']);
    final details = LocalDocumentCommands.field(input, 'details', 600);
    final documentNumber = LocalDocumentCommands.field(input, 'documentNumber', 64);
    final typeLabel = LocalDocumentCommands.field(
      input,
      'typeLabel',
      60,
      fallback: 'تسوية عملة أجنبية',
    );
    final settledFunctionalMinor = _functionalMinor(settleForeignMinor, rate.exact);

    final request = <String, dynamic>{
      'id': id,
      'obligationId': obligationId,
      if (expectedAccountId != null) 'accountId': expectedAccountId,
      if (explicitCashId != null) 'cashAccountId': explicitCashId,
      if (cashboxId != null) 'cashboxId': cashboxId,
      'currency': foreignCode,
      'foreignMinor': settleForeignMinor,
      'exchangeRate': rate.value,
      'settledFunctionalMinor': settledFunctionalMinor,
      'entryDate': date,
      'entryNumber': entryNumber,
      'documentNumber': documentNumber,
      'details': details,
      'typeLabel': typeLabel,
    };

    return local.commitOperation(
      workspaceId: workspaceId,
      operationId: operationId,
      operationType: 'fx.settlement.post',
      payload: request,
      syncPayload: (result) => {...request, 'entryNumber': result['entryNumber']},
      apply: (txn) async {
        await StockInvoiceCommands.workspace(txn, workspaceId);
        await LocalWorkspaceSettings.assertDateNotClosed(txn, date);
        await AutomaticPostingSetup.ensure(txn, functionalCurrency);
        final fxRoles = await AutomaticPostingSetup.ensureFxAccounts(txn);
        final fxGainId = fxRoles['fxGain']!;
        final fxLossId = fxRoles['fxLoss']!;

        final obligation = await _loadStateRecord(txn, '$obligationPrefix$obligationId');
        if (obligation == null) {
          throw StateError('المستند الأصلي بالعملة الأجنبية غير موجود.');
        }
        if (obligation['foreignCurrency'] != foreignCode) {
          throw StateError('عملة التسوية لا تطابق عملة المستند الأصلي؛ يمنع التحويل التلقائي بين عملتين أجنبيتين.');
        }
        final accountId = obligation['accountId'] as String;
        if (expectedAccountId != null && expectedAccountId != accountId) {
          throw StateError('حساب الطرف لا يطابق المستند الأصلي.');
        }
        final remainingForeign = obligation['remainingForeignMinor'] as int;
        final remainingCarrying = obligation['remainingCarryingMinor'] as int;
        if (remainingForeign <= 0 || settleForeignMinor > remainingForeign) {
          throw StateError('مبلغ التسوية يتجاوز الرصيد القائم للمستند.');
        }

        final cashAccountId = explicitCashId ??
            await LocalInvoiceRoles.cashAccount(txn, functionalCurrency, cashboxId);
        if (cashAccountId == accountId || cashAccountId == fxGainId || cashAccountId == fxLossId) {
          throw ArgumentError('حساب النقدية غير صالح للتسوية.');
        }
        final cashRows = await txn.query(
          'accounts',
          where: 'id = ? AND currency = ? AND isCashAccount = 1',
          whereArgs: [cashAccountId, functionalCurrency],
          limit: 1,
        );
        if (cashRows.length != 1) {
          throw StateError('حساب الصندوق أو النقدية بالعملة الأساسية غير موجود أو غير نقدي.');
        }
        final partyRows = await txn.query('accounts', where: 'id = ?', whereArgs: [accountId], limit: 1);
        if (partyRows.length != 1) {
          throw StateError('حساب الطرف غير موجود.');
        }

        final carryingRelieved = _proportionalCarrying(
          remainingCarrying,
          settleForeignMinor,
          remainingForeign,
        );
        final isReceivable = obligation['direction'] == 'debit';
        final diff = settledFunctionalMinor - carryingRelieved;

        var fxGainMinor = 0;
        var fxLossMinor = 0;
        String? fxAccountId;
        final legs = <Map<String, Object>>[];

        if (isReceivable) {
          // Customer settlement: Debit Cash (settled), Credit Customer AR (carrying).
          // If settled > carrying -> Credit FX Gain; if settled < carrying -> Debit FX Loss.
          legs.add({
            'account_id': cashAccountId,
            'debit_minor': settledFunctionalMinor,
            'credit_minor': 0,
          });
          legs.add({
            'account_id': accountId,
            'debit_minor': 0,
            'credit_minor': carryingRelieved,
          });
          if (diff > 0) {
            fxGainMinor = diff;
            fxAccountId = fxGainId;
            legs.add({
              'account_id': fxGainId,
              'debit_minor': 0,
              'credit_minor': fxGainMinor,
            });
          } else if (diff < 0) {
            fxLossMinor = -diff;
            fxAccountId = fxLossId;
            legs.add({
              'account_id': fxLossId,
              'debit_minor': fxLossMinor,
              'credit_minor': 0,
            });
          }
        } else {
          // Supplier settlement: Debit Supplier AP (carrying), Credit Cash (settled).
          // If settled > carrying -> Debit FX Loss; if settled < carrying -> Credit FX Gain.
          legs.add({
            'account_id': accountId,
            'debit_minor': carryingRelieved,
            'credit_minor': 0,
          });
          if (diff > 0) {
            fxLossMinor = diff;
            fxAccountId = fxLossId;
            legs.add({
              'account_id': fxLossId,
              'debit_minor': fxLossMinor,
              'credit_minor': 0,
            });
          }
          legs.add({
            'account_id': cashAccountId,
            'debit_minor': 0,
            'credit_minor': settledFunctionalMinor,
          });
          if (diff < 0) {
            fxGainMinor = -diff;
            fxAccountId = fxGainId;
            legs.add({
              'account_id': fxGainId,
              'debit_minor': 0,
              'credit_minor': fxGainMinor,
            });
          }
        }

        final assigned = await DocumentNumbering.allocate(txn, entryNumber);
        await txn.insert('ledger_entries', {
          'id': id,
          'accountId': accountId,
          'accountName': partyRows.single['name'],
          'counterpartAccountId': cashAccountId,
          'counterpartAccountName': cashRows.single['name'],
          'kind': 'voucher',
          'typeLabel': typeLabel,
          'payment': 'cash',
          'direction': isReceivable ? 'credit' : 'debit',
          'amount': settleForeignMinor / 100,
          'currency': foreignCode,
          'exchangeRate': rate.value,
          'details': details,
          'documentNumber': documentNumber,
          'warehouseId': '',
          'warehouseName': '',
          'expenseCategory': '',
          'entryNumber': assigned,
          'deleted': 0,
          'entryDate': date,
          'invoiceContent': 'none',
          'postingStatus': 'posted',
        });

        await _insertJournal(txn, id, legs);
        await LocalInvoiceRoles.recordCashbox(txn, id, cashboxId);

        final nextRemainingForeign = remainingForeign - settleForeignMinor;
        final nextRemainingCarrying = remainingCarrying - carryingRelieved;
        if (nextRemainingForeign < 0 || nextRemainingCarrying < 0) {
          throw StateError('رصيد الالتزام الناتج لا يمكن أن يكون سالبًا.');
        }

        obligation['remainingForeignMinor'] = nextRemainingForeign;
        obligation['remainingCarryingMinor'] = nextRemainingCarrying;
        obligation['settledForeignMinor'] =
            (obligation['settledForeignMinor'] as int) + settleForeignMinor;
        obligation['settlementIds'] = [
          ...(obligation['settlementIds'] as List).cast<String>(),
          id,
        ];
        await _saveStateRecord(txn, '$obligationPrefix$obligationId', obligation);

        final settlement = <String, dynamic>{
          'id': id,
          'obligationId': obligationId,
          'accountId': accountId,
          'cashAccountId': cashAccountId,
          'foreignCurrency': foreignCode,
          'foreignMinor': settleForeignMinor,
          'settlementRate': rate.value,
          'historicalRate': obligation['exchangeRate'],
          'settledFunctionalMinor': settledFunctionalMinor,
          'carryingRelievedMinor': carryingRelieved,
          'fxGainMinor': fxGainMinor,
          'fxLossMinor': fxLossMinor,
          'fxAccountId': fxAccountId,
          'entryDate': date,
          'entryNumber': assigned,
          'legs': legs,
          'reversedBy': null,
          'reversedAt': null,
        };
        await _saveStateRecord(txn, '$settlementPrefix$id', settlement);

        return {
          'id': id,
          'entryNumber': assigned,
          'settlement': settlement,
          'obligation': obligation,
          'journalLegs': legs,
        };
      },
    );
  }

  /// Records a sales/purchase return or full document reversal against an
  /// unsettled foreign obligation using the exact original historical carrying
  /// exchange rate, never creating artificial realized FX gain/loss.
  Future<Map<String, dynamic>> returnForeignObligation(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) async {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    final id = StockInvoiceCommands.identity(input['id'] ?? operationId);
    final obligationId = StockInvoiceCommands.identity(input['obligationId']);
    final requestedForeignMinor =
        input['amount'] == null ? null : LocalDocumentCommands.minor(input['amount']);
    final explicitRate =
        input['exchangeRate'] == null ? null : _requireStrictRate(input['exchangeRate']);
    final date = StockInvoiceCommands.date(input);
    final entryNumber = DocumentNumbering.requested(input);
    final details = LocalDocumentCommands.field(input, 'details', 600);
    final documentNumber = LocalDocumentCommands.field(input, 'documentNumber', 64);
    final typeLabel = LocalDocumentCommands.field(
      input,
      'typeLabel',
      60,
      fallback: 'مردود / عكس مستند عملة أجنبية',
    );

    final request = <String, dynamic>{
      'id': id,
      'obligationId': obligationId,
      if (requestedForeignMinor != null) 'foreignMinor': requestedForeignMinor,
      if (explicitRate != null) 'exchangeRate': explicitRate.value,
      'entryDate': date,
      'entryNumber': entryNumber,
      'documentNumber': documentNumber,
      'details': details,
      'typeLabel': typeLabel,
    };

    return local.commitOperation(
      workspaceId: workspaceId,
      operationId: operationId,
      operationType: 'fx.obligation.return',
      payload: request,
      syncPayload: (result) => {...request, 'entryNumber': result['entryNumber']},
      apply: (txn) async {
        await StockInvoiceCommands.workspace(txn, workspaceId);
        await LocalWorkspaceSettings.assertDateNotClosed(txn, date);

        final obligation = await _loadStateRecord(txn, '$obligationPrefix$obligationId');
        if (obligation == null) {
          throw StateError('المستند الأصلي بالعملة الأجنبية غير موجود.');
        }
        final historicalRate = (obligation['exchangeRate'] as num).toDouble();
        if (explicitRate != null &&
            NativeReportDecimal.fromNumber(historicalRate).toExactString() !=
                explicitRate.exact.toExactString()) {
          throw ArgumentError('يجب أن يستخدم المرتجع أو العكس سعر الصرف التاريخي الأصلي للمستند.');
        }
        final remainingForeign = obligation['remainingForeignMinor'] as int;
        final remainingCarrying = obligation['remainingCarryingMinor'] as int;
        final returnForeignMinor = requestedForeignMinor ?? remainingForeign;
        if (returnForeignMinor <= 0 || returnForeignMinor > remainingForeign) {
          throw StateError('لا يمكن عكس أو إرجاع مبلغ يتجاوز الرصيد غير المسوّى؛ اعكس التسويات المرتبطة أولًا.');
        }

        final carryingReversed = _proportionalCarrying(
          remainingCarrying,
          returnForeignMinor,
          remainingForeign,
        );
        final accountId = obligation['accountId'] as String;
        final counterpartId = obligation['counterpartAccountId'] as String;
        final foreignCode = obligation['foreignCurrency'] as String;
        final isReceivable = obligation['direction'] == 'debit';

        final partyRows = await txn.query('accounts', where: 'id = ?', whereArgs: [accountId], limit: 1);
        final counterRows = await txn.query('accounts', where: 'id = ?', whereArgs: [counterpartId], limit: 1);
        if (partyRows.length != 1 || counterRows.length != 1) {
          throw StateError('حسابات المستند الأصلي غير مكتملة.');
        }

        final assigned = await DocumentNumbering.allocate(txn, entryNumber);
        await txn.insert('ledger_entries', {
          'id': id,
          'accountId': accountId,
          'accountName': partyRows.single['name'],
          'counterpartAccountId': counterpartId,
          'counterpartAccountName': counterRows.single['name'],
          'kind': 'return',
          'typeLabel': typeLabel,
          'payment': 'credit',
          'direction': isReceivable ? 'credit' : 'debit',
          'amount': returnForeignMinor / 100,
          'currency': foreignCode,
          'exchangeRate': historicalRate,
          'details': details,
          'documentNumber': documentNumber,
          'warehouseId': '',
          'warehouseName': '',
          'expenseCategory': '',
          'entryNumber': assigned,
          'deleted': 0,
          'entryDate': date,
          'invoiceContent': 'free',
          'postingStatus': 'posted',
        });

        // Opposite of original obligation at exact historical carrying value; ZERO FX gain/loss.
        final legs = <Map<String, Object>>[
          {
            'account_id': counterpartId,
            'debit_minor': isReceivable ? carryingReversed : 0,
            'credit_minor': isReceivable ? 0 : carryingReversed,
          },
          {
            'account_id': accountId,
            'debit_minor': isReceivable ? 0 : carryingReversed,
            'credit_minor': isReceivable ? carryingReversed : 0,
          },
        ];
        await _insertJournal(txn, id, legs);

        obligation['remainingForeignMinor'] = remainingForeign - returnForeignMinor;
        obligation['remainingCarryingMinor'] = remainingCarrying - carryingReversed;
        obligation['returnedForeignMinor'] =
            (obligation['returnedForeignMinor'] as int) + returnForeignMinor;
        obligation['returnIds'] = [
          ...(obligation['returnIds'] as List).cast<String>(),
          id,
        ];
        await _saveStateRecord(txn, '$obligationPrefix$obligationId', obligation);

        return {
          'id': id,
          'entryNumber': assigned,
          'obligationId': obligationId,
          'historicalRate': historicalRate,
          'returnedForeignMinor': returnForeignMinor,
          'carryingReversedMinor': carryingReversed,
          'fxGainMinor': 0,
          'fxLossMinor': 0,
          'obligation': obligation,
          'journalLegs': legs,
        };
      },
    );
  }

  /// Reverses a previously posted FX settlement, reversing its exact cash,
  /// party, and realized FX gain/loss legs and restoring the obligation's
  /// outstanding foreign and carrying functional balances atomically.
  Future<Map<String, dynamic>> reverseFxSettlement(
    String workspaceId,
    String operationId,
    Map<String, dynamic> input,
  ) async {
    StockInvoiceCommands.identity(workspaceId);
    StockInvoiceCommands.identity(operationId);
    final id = StockInvoiceCommands.identity(input['id'] ?? operationId);
    final settlementId = StockInvoiceCommands.identity(input['settlementId']);
    final date = StockInvoiceCommands.date(input);
    final entryNumber = DocumentNumbering.requested(input);
    final details = LocalDocumentCommands.field(input, 'details', 600);
    final documentNumber = LocalDocumentCommands.field(input, 'documentNumber', 64);
    final typeLabel = LocalDocumentCommands.field(
      input,
      'typeLabel',
      60,
      fallback: 'عكس تسوية عملة أجنبية',
    );

    final request = <String, dynamic>{
      'id': id,
      'settlementId': settlementId,
      'entryDate': date,
      'entryNumber': entryNumber,
      'documentNumber': documentNumber,
      'details': details,
      'typeLabel': typeLabel,
    };

    return local.commitOperation(
      workspaceId: workspaceId,
      operationId: operationId,
      operationType: 'fx.settlement.reverse',
      payload: request,
      syncPayload: (result) => {...request, 'entryNumber': result['entryNumber']},
      apply: (txn) async {
        await StockInvoiceCommands.workspace(txn, workspaceId);
        await LocalWorkspaceSettings.assertDateNotClosed(txn, date);

        final settlement = await _loadStateRecord(txn, '$settlementPrefix$settlementId');
        if (settlement == null) {
          throw StateError('سجل التسوية بالعملة الأجنبية غير موجود.');
        }
        if (settlement['reversedBy'] != null) {
          throw StateError('تم عكس هذه التسوية مسبقًا؛ يمنع تكرار العكس.');
        }
        final obligationId = settlement['obligationId'] as String;
        final obligation = await _loadStateRecord(txn, '$obligationPrefix$obligationId');
        if (obligation == null) {
          throw StateError('المستند الأصلي المرتبط بالتسوية غير موجود.');
        }

        final origLegs = (settlement['legs'] as List)
            .map((raw) => Map<String, dynamic>.from(raw as Map))
            .toList();
        final reversedLegs = origLegs
            .map<Map<String, Object>>((l) => {
                  'account_id': l['account_id'] as String,
                  'debit_minor': (l['credit_minor'] as num).toInt(),
                  'credit_minor': (l['debit_minor'] as num).toInt(),
                })
            .toList();

        final accountId = settlement['accountId'] as String;
        final cashAccountId = settlement['cashAccountId'] as String;
        final foreignCode = settlement['foreignCurrency'] as String;
        final foreignMinor = (settlement['foreignMinor'] as num).toInt();
        final carryingRelieved = (settlement['carryingRelievedMinor'] as num).toInt();
        final settlementRate = (settlement['settlementRate'] as num).toDouble();
        final isReceivable = obligation['direction'] == 'debit';

        final partyRows = await txn.query('accounts', where: 'id = ?', whereArgs: [accountId], limit: 1);
        final cashRows = await txn.query('accounts', where: 'id = ?', whereArgs: [cashAccountId], limit: 1);
        if (partyRows.length != 1 || cashRows.length != 1) {
          throw StateError('حسابات التسوية الأصلية غير مكتملة.');
        }

        final assigned = await DocumentNumbering.allocate(txn, entryNumber);
        await txn.insert('ledger_entries', {
          'id': id,
          'accountId': accountId,
          'accountName': partyRows.single['name'],
          'counterpartAccountId': cashAccountId,
          'counterpartAccountName': cashRows.single['name'],
          'kind': 'return',
          'typeLabel': typeLabel,
          'payment': 'cash',
          'direction': isReceivable ? 'debit' : 'credit',
          'amount': foreignMinor / 100,
          'currency': foreignCode,
          'exchangeRate': settlementRate,
          'details': details,
          'documentNumber': documentNumber,
          'warehouseId': '',
          'warehouseName': '',
          'expenseCategory': '',
          'entryNumber': assigned,
          'deleted': 0,
          'entryDate': date,
          'invoiceContent': 'none',
          'postingStatus': 'posted',
        });

        await _insertJournal(txn, id, reversedLegs);

        settlement['reversedBy'] = id;
        settlement['reversedAt'] = date;
        await _saveStateRecord(txn, '$settlementPrefix$settlementId', settlement);

        obligation['remainingForeignMinor'] =
            (obligation['remainingForeignMinor'] as int) + foreignMinor;
        obligation['remainingCarryingMinor'] =
            (obligation['remainingCarryingMinor'] as int) + carryingRelieved;
        obligation['settledForeignMinor'] =
            (obligation['settledForeignMinor'] as int) - foreignMinor;
        await _saveStateRecord(txn, '$obligationPrefix$obligationId', obligation);

        return {
          'id': id,
          'entryNumber': assigned,
          'settlementId': settlementId,
          'obligationId': obligationId,
          'settlement': settlement,
          'obligation': obligation,
          'journalLegs': reversedLegs,
        };
      },
    );
  }

  /// Read-only query returning persisted FX obligation/settlement state and
  /// balanced journal legs without mutating the database.
  static Future<Map<String, dynamic>> readState(
    DatabaseExecutor db, {
    String? obligationId,
    String? settlementId,
  }) async {
    final obligation = obligationId == null
        ? null
        : await _loadStateRecord(db, '$obligationPrefix$obligationId');
    final settlement = settlementId == null
        ? null
        : await _loadStateRecord(db, '$settlementPrefix$settlementId');
    final journalId = settlementId ?? obligationId;
    final journalLines = journalId == null
        ? const <Map<String, Object?>>[]
        : await db.query(
            'journal_lines',
            where: 'journal_id = ?',
            whereArgs: [journalId],
            orderBy: 'rowid ASC',
          );
    final fxGainRow = await db.query(
      'accounts',
      columns: ['id', 'name', 'currency'],
      where: 'id = ?',
      whereArgs: ['nasqo-system-sar-fxGain'],
      limit: 1,
    );
    final fxLossRow = await db.query(
      'accounts',
      columns: ['id', 'name', 'currency'],
      where: 'id = ?',
      whereArgs: ['nasqo-system-sar-fxLoss'],
      limit: 1,
    );
    return {
      if (obligation != null) 'obligation': obligation,
      if (settlement != null) 'settlement': settlement,
      'journalLines': journalLines,
      'fxAccounts': {
        'fxGain': fxGainRow.isEmpty ? null : fxGainRow.single,
        'fxLoss': fxLossRow.isEmpty ? null : fxLossRow.single,
      },
    };
  }
}
