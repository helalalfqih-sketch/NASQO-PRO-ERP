/// Only known stock validation messages may reach an approval screen. Unknown
/// failures can contain database records or credentials in either language.
String stockApprovalFeedback(StateError error, {String? rejection}) {
  final message = error.message;
  final reason = switch (message) {
    'Opening date must not precede the most recent document' =>
      'اختر تاريخ جرد يوافق تاريخ آخر مستند أو يليه.',
    'Imported workspace required' => 'افتح مساحة العمل المستوردة قبل اعتماد الجرد.',
    'Imported workspace changed' || 'Workspace mismatch' =>
      'تغيّرت مساحة العمل. أعد تحميل الجرد من النسخة المستوردة الصحيحة.',
    'This product and warehouse have already been counted' ||
    'Warehouse stock identity already exists' =>
      'سبق اعتماد رصيد لهذا الصنف في المخزن المحدد. راجع سجل الجرد.',
    'Imported product or warehouse missing' => 'تحقق من وجود الصنف والمخزن في النسخة المستوردة.',
    'Only unverified base-currency imported stock can be approved' =>
      'يقتصر الاعتماد على المخزون المستورد غير المعتمد بعملة الأساس.',
    'Source stock already contains operational history' =>
      'للصنف حركات سابقة. راجع رصيده قبل اعتماد الجرد.',
    'Stock posting predates the approved opening count' =>
      'لا يمكن ترحيل حركة مخزون قبل تاريخ الجرد المعتمد.',
    'Select the inventory account used for the pending purchases' =>
      'اختر حساب المخزون المستخدم في المشتريات المعلّقة.',
    'Account missing, cash role or currency mismatch' =>
      'تحقق من وجود حسابَي التسوية وتوافق العملة ونوع الحساب.',
    'Unbalanced stock journal' => 'قيد المخزون غير متوازن. راجع الحسابات والقيمة.',
    'Operation identity reused with different content' =>
      'تغيّرت بيانات العملية. راجع السجل المحفوظ قبل تكرار الطلب.',
    'Historical backup review is read only' =>
      'معاينة النسخة للقراءة فقط. عُد إلى مساحة العمل قبل الاعتماد.',
    'تغيرت النسخة المستوردة؛ أعد تحميل مسودة الجرد' ||
    'تغير مصدر النسخة المستوردة؛ لا يمكن حفظ المسودة في قاعدة أخرى.' ||
    'اعتمد تكلفة الكمية المثبتة دون تغييرها؛ يلزم مسار مستقل لتعديل الكمية.' ||
    'رصيد المخزون غير معتمد للمخزن المحدد.' ||
    'تغيرت النسخة؛ أعد مراجعة الكميات.' ||
    'تغيرت الكميات أو حالة الاعتماد؛ أعد المراجعة.' ||
    'تغيرت الكميات؛ أعد المراجعة.' ||
    'الصنف يحتوي رصيدًا تشغيليًا؛ أعد المراجعة.' ||
    'يوجد رصيد معتمد لهذا الصنف والمخزن.' ||
    'لا يمكن الترحيل أو التسجيل بدون تاريخ صالح أثناء تفعيل إقفال الفترة المالية.' => message,
    _ => _closedPeriod.hasMatch(message) ? message : null,
  };
  if (reason == null) return 'تعذّر تأكيد الاعتماد. أعد تحميل الأرصدة للتحقق قبل إعادة المحاولة.';
  return rejection == null ? reason : '$rejection: $reason';
}

final _closedPeriod = RegExp(
  r'^لا يمكن الترحيل أو التسجيل في فترة مالية مغلقة \(الفترة مغلقة حتى \d{4}-\d{2}-\d{2}، وتاريخ المستند \d{4}-\d{2}-\d{2}\)\.$',
);
