import * as XLSX from "xlsx";

export const headers = "الصنف|الباركود|الوحدة الأولى|سعر الشراء|سعر البيع|الوحدة الثانية اختياري|معامل التحويل|سعر البيع|الوحدة الثالثة اختياري|معامل التحويل|سعر البيع|رقم الوحدة الافتراضية|تاريخ الانتهاء".split("|");
export const rows = Array.from({length:10}, (_, i) => [
  `صنف ${i}`, String(i+1).padStart(6,"0"), "حبة", 800.25+i, 1500+i,
  "درزن", 6+i, 9000+i, "كرتون", 2, 18000+i, i%3+1, 45292+i,
]);
export function workbook(labels = headers, data = rows, date1904 = false) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([labels,...data]);
  sheet.B2 = { t:"n", v:1, z:"000000" };
  sheet.M2.z = "dd/mm/yyyy";
  book.Workbook = { WBProps:{ date1904 } };
  XLSX.utils.book_append_sheet(book,sheet,"الأصناف");
  return new Uint8Array(XLSX.write(book,{type:"buffer",bookType:"xlsx"}));
}
