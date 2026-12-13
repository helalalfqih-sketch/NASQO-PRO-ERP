import 'native_financial_numbers.dart';

/// Stock quantities in integer thousandths. SQLite and bridge continue to
/// expose actual units; arithmetic never subtracts binary floating values.
class StockQuantity {
  static const scale=1000;
  static const maxUnits=10000000;
  static const maxTicks=maxUnits*scale;

  static int ticks(Object? value){
    if(value is! num||!value.isFinite||value<0||value>maxUnits)
      throw ArgumentError('Invalid stock quantity');
    final scaled=value*scale;
    final rounded=scaled.round();
    if((scaled-rounded).abs()>0.00001)throw ArgumentError('Stock quantity requires at most three decimal places');
    return rounded;
  }
  /// Derived legacy balances can contain floating-point summation noise.
  /// New requests must already specify exact thousandths.
  static int requestedTicks(Object? value) {
    final result = ticks(value);
    if (units(result) != value) throw ArgumentError('Stock quantity requires at most three decimal places');
    return result;
  }

  static int baseTicks(int sold, int factor) {
    if (factor < 1 || sold < 0 || sold > maxTicks ~/ factor) {
      throw ArgumentError('Stock conversion outside supported range');
    }
    return sold * factor;
  }

  /// Shared posted and suggested inventory cost, including signed openings.
  static int valueMinor(num quantity, num unitCost) {
    if (!unitCost.isFinite || unitCost < 0) throw StateError('Invalid inventory valuation');
    final total = NativeReportDecimal.fromNumber(quantity) *
        NativeReportDecimal.fromNumber(unitCost);
    return checkedValue(total.roundHalfUpMinorBigInt());
  }

  static int checkedValue(BigInt minor) {
    if (minor.abs() > BigInt.from(1000000000000)) {
      throw StateError('Inventory valuation outside supported range');
    }
    return minor.toInt();
  }

  static int boundedTicks(int value){
    if(value<0||value>maxTicks)throw ArgumentError('Stock quantity outside supported range');
    return value;
  }
  /// Historical balances may be negative; document quantities may not.
  static int balanceTicks(Object? value){
    if(value is! num||!value.isFinite)throw ArgumentError('Invalid stock balance');
    return value<0?-ticks(-value):ticks(value);
  }
  static int boundedBalanceTicks(int value){
    if(value.abs()>maxTicks)throw ArgumentError('Stock balance outside supported range');
    return value;
  }
  /// Preserve integer JSON for existing whole-unit idempotency payloads.
  static num units(int value)=>value%scale==0?value~/scale:value/scale;
  static num normalized(Object? value)=>units(ticks(value));

  static int lineGrossMinor(int quantityTicks,int priceMinor){
    if(quantityTicks<0||priceMinor<0)throw ArgumentError('Invalid line quantity or price');
    final amount=(BigInt.from(quantityTicks)*BigInt.from(priceMinor)+BigInt.from(scale~/2))~/BigInt.from(scale);
    if(amount>BigInt.from(1000000000000))throw ArgumentError('Amount outside supported range');
    return amount.toInt();
  }
}
