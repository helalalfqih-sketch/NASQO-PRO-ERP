import { useCallback, useEffect, useRef, useState } from "react";
import { PlusIcon, ReloadIcon } from "@radix-ui/react-icons";
import { printer, type PrinterProfile, type PrintState } from "../hybrid/printer";
import { useBackLayer } from "../hybrid/backCoordinator";
import { KeyboardInput, useKeyboard } from "../mobile";
import { arabicFeedback } from "../utils/arabicFeedback";
import { normalizeDateDigits } from "../utils/dateUtils";
import { triggerHaptic } from "../utils/haptics";
import { ReferenceManagerDialog } from "./ReferenceManagerDialog";
import "./PrinterCenter.css";

const transports: Record<string, string> = {
  system: "خدمة الطباعة في أندرويد", usb: "كابل USB", classic: "بلوتوث تقليدي",
  ble: "بلوتوث BLE · Zebra Link-OS", tcp: "الشبكة المحلية · TCP",
  direct: "Wi-Fi Direct", ipp: "شبكة IPP", ipps: "شبكة IPPS المشفّرة",
};
const protocols: Record<string, string> = {
  escpos: "ESC/POS · GS v 0", escp: "ESC/P · 24-pin", tspl: "TSPL", zpl: "ZPL", cpcl: "CPCL", pdf: "PDF",
};
const rolls = ["58", "80", "112"];
const papers: Record<string, string[]> = {
  escpos: rolls, escp: [...rolls, "A4", "A5"], pdf: ["A4", "A5", ...rolls, "label"],
  tspl: ["label", ...rolls], zpl: ["label", ...rolls], cpcl: ["label", ...rolls],
};
const kinds: Record<string, string> = {
  sale: "فواتير المبيعات", purchase: "فواتير المشتريات", return: "المرتجعات",
  voucher: "السندات", label: "الملصقات", report: "التقارير",
};
const states: Record<string, string> = {
  queued: "في الانتظار", rendering: "جارٍ التجهيز", sending: "جارٍ الإرسال",
  submitted: "أُرسل الطلب", uncertain: "التسليم غير مؤكّد", failed: "تعذّر الإرسال", cancelled: "أُلغيت",
};
const panels = { profiles: "الطابعات", routes: "الافتراضيات", jobs: "السجل" };
const active = (state: string) => ["queued", "rendering", "sending"].includes(state);
const isIpp = (transport: string) => transport === "ipp" || transport === "ipps";
const isLan = (transport: string) => isIpp(transport) || transport === "tcp" || transport === "direct";
const canAutomate = (kind: string) => ["sale", "purchase", "return", "voucher"].includes(kind);
const trustedForAuto = (profile: PrinterProfile) => ["classic", "ble", "ipps"].includes(profile.transport)
  || (profile.transport === "usb" && /:s[0-9A-F]{32}$/.test(profile.address));
const plainText = (transport: string) => ["tcp", "direct", "ipp"].includes(transport);
const paperName = (paper: string) => paper === "label" ? "ملصق مخصّص" : rolls.includes(paper) ? paper + " مم" : paper;

type Route = PrintState["routes"][number];
type Device = NonNullable<PrintState["devices"]>[number];
type Dialog =
  | { type: "edit"; profile: PrinterProfile }
  | { type: "route"; route: Route }
  | { type: "preview"; id: string; name: string; image: string; page: number; pages: number };

function defaultDots(paper: string, dpi: number, widthMm: number, transport?: string) {
  // 80mm USB thermal heads commonly calibrate to 512 printable dots (64mm);
  // 576 dots (72mm) and 384 dots (58mm) remain selectable via calibration presets.
  const rollDots: Record<string, number> = {
    "58": 384,
    "80": transport === "usb" ? 512 : 576,
    "112": 832,
  };
  const mm = paper === "A4" ? 210 : paper === "A5" ? 148 : widthMm;
  const dots = rolls.includes(paper) ? rollDots[paper] * dpi / 203 : mm * dpi / 25.4;
  return Math.floor(dots / 8) * 8;
}

function newProfile(transport = "system"): PrinterProfile {
  const protocol = transport === "system" || isIpp(transport) ? "pdf" : transport === "ble" ? "zpl" : "escpos";
  const paper = transport === "usb" ? "80" : papers[protocol][0];
  return {
    id: "", name: "", branchId: "main", transport, protocol, paper, address: "",
    port: isIpp(transport) ? 631 : isLan(transport) ? 9100 : 0, path: isIpp(transport) ? "/ipp/print" : "",
    widthMm: 60, heightMm: 40, dpi: 203, dots: defaultDots(paper, 203, 60, transport),
    header: "", footer: "", logo: false, code: paper === "label" ? "qr" : "none",
    cutMode: "auto", density: 200, fontScale: 1, feedLines: 3,
    compatibilityMode: false, cashDrawer: false, calibrated: false,
    ...(transport === "ble" && { bleProfile: "zebra-linkos-zpl" }),
  };
}

function checkProfile(p: PrinterProfile) {
  if (!p.name.trim()) return "أدخل اسمًا للطابعة.";
  if (p.transport !== "system" && !p.address.trim()) return "اختر جهازًا أو أدخل عنوان الطابعة.";
  if (isLan(p.transport)) {
    const octets = p.address.split(".");
    if (octets.length !== 4 || octets.some(part => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255))
      return "أدخل عنوان IPv4 على الشبكة المحلية.";
  }
  if (isIpp(p.transport) && !p.path.startsWith("/")) return "ابدأ مسار الطابعة بعلامة / مثل ‎/ipp/print.";
  if (p.paper === "label" && (p.widthMm < 20 || p.widthMm > 112 || p.heightMm < 15 || p.heightMm > 250))
    return "عرض الملصق من 20 إلى 112 مم، وارتفاعه من 15 إلى 250 مم.";
  const mm = p.paper === "label" ? p.widthMm : p.paper === "A4" ? 210 : p.paper === "A5" ? 148 : Number(p.paper);
  const max = Math.min(p.protocol === "cpcl" ? 832 : 2496, Math.floor(mm * p.dpi / 25.4 / 8) * 8);
  if (p.dots < 128 || p.dots > max || p.dots % 8) return `اختر عرضًا بين 128 و${max} نقطة من مضاعفات 8.`;
  return "";
}

function Choice({ label, value, options, change }: {
  label: string; value: string | number; options: Record<string, string>; change: (value: string) => void;
}) {
  return <label className="sys-field-box">
    <span>{label}</span>
    <select aria-label={label} value={value} onChange={event => change(event.target.value)}>
      {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
}

const CALIBRATION_GUIDES: ReadonlyArray<{
  id: string;
  label: string;
  hint: string;
  recommend: (p: PrinterProfile) => Partial<PrinterProfile>;
}> = [
  {
    id: "clipped",
    label: "اقتصاص الحواف",
    hint: "تخفيض العرض إلى 512 نقطة (80 مم USB) أو 384 نقطة (58 مم) لمنع قص النص.",
    recommend: (p) => ({ dots: p.paper === "58" ? 384 : 512, calibrated: false }),
  },
  {
    id: "faint",
    label: "طباعة باهتة",
    hint: "رفع الكثافة الحرارية إلى 220 لزيادة وضوح النص والشعار.",
    recommend: () => ({ density: 220, calibrated: false }),
  },
  {
    id: "garbled",
    label: "رموز غير مفهومة",
    hint: "تفعيل وضع التوافق والتأكد من لغة ESC/POS النقطية للغة العربية.",
    recommend: () => ({ protocol: "escpos", compatibilityMode: true, calibrated: false }),
  },
  {
    id: "interrupted",
    label: "انقطاع الطباعة",
    hint: "تفعيل وضع التوافق لإرسال شرائح أصغر (24 صفًا) ومنع امتلاء ذاكرة الطابعة.",
    recommend: () => ({ compatibilityMode: true, calibrated: false }),
  },
  {
    id: "cut",
    label: "قص غير صحيح",
    hint: "ضبط أسطر التغذية إلى 4 والتحويل إلى القص اليدوي عند عدم دعم المقص الآلي.",
    recommend: (p) => ({ cutMode: p.cutMode === "auto" ? "manual" : "auto", feedLines: 4, calibrated: false }),
  },
  {
    id: "rtl",
    label: "محاذاة النص العربي",
    hint: "ضبط حجم الخط القياسي (100%) وعرض 512 نقطة لمطابقة اتجاه RTL.",
    recommend: (p) => ({ fontScale: 1, dots: p.paper === "58" ? 384 : 512, calibrated: false }),
  },
  {
    id: "barcode",
    label: "عدم قراءة QR / الباركود",
    hint: "توحيد الكثافة إلى 200 وتفعيل رمز QR بعرض معاير يمنع التشويش.",
    recommend: (p) => ({ density: 200, code: p.code === "none" ? "qr" : p.code, calibrated: false }),
  },
  {
    id: "disconnect",
    label: "انفصال أو صلاحيات الطابعة",
    hint: "أعد توصيل كابل USB أو البلوتوث، اضغط «البحث عن أجهزة»، وامنح الإذن ثم احفظ.",
    recommend: () => ({ compatibilityMode: true }),
  },
];

function SmartCalibrationPanel({
  profile,
  onApply,
}: {
  profile: PrinterProfile;
  onApply: (fields: Partial<PrinterProfile>) => void;
}) {
  const [backup, setBackup] = useState<Partial<PrinterProfile> | null>(null);
  const [note, setNote] = useState("");

  const applyGuide = (guide: (typeof CALIBRATION_GUIDES)[number]) => {
    triggerHaptic("selection");
    if (!backup) {
      setBackup({
        dots: profile.dots,
        density: profile.density ?? 200,
        cutMode: profile.cutMode ?? "auto",
        fontScale: profile.fontScale ?? 1,
        feedLines: profile.feedLines ?? 3,
        compatibilityMode: Boolean(profile.compatibilityMode),
        code: profile.code,
        calibrated: Boolean(profile.calibrated),
      });
    }
    onApply(guide.recommend(profile));
    setNote(`طُبّق اقتراح «${guide.label}». احفظ ثم اطبع صفحة اختبار للتحقق الفعلي على الورق قبل التأكيد.`);
  };

  const rollback = () => {
    if (!backup) return;
    triggerHaptic("warning");
    onApply(backup);
    setBackup(null);
    setNote("تم التراجع إلى الإعدادات السابقة بأمان.");
  };

  const confirmPhysical = () => {
    triggerHaptic("confirmation");
    onApply({ calibrated: true });
    setBackup(null);
    setNote("تم اعتماد المعايرة الفيزيائية. احفظ ملف الطابعة لتثبيت الإعدادات.");
  };

  return (
    <details data-testid="smart-calibration-wizard">
      <summary>
        معالج المعايرة الذكي وحل المشكلات {profile.calibrated ? "• معاير ✓" : ""}
      </summary>
      <div className="printer-list" style={{ marginTop: 6 }}>
        <p style={{ margin: 0, fontSize: 12 }}>
          اختر المشكلة الظاهرة على الورقة المطبوعة لتطبيق التعديل المدعوم فقط، مع إمكانية التراجع في أي وقت:
        </p>
        <div className="printer-actions" style={{ flexWrap: "wrap", gap: 6 }}>
          {CALIBRATION_GUIDES.map((g) => (
            <button
              key={g.id}
              type="button"
              className="reference-button secondary"
              data-testid={`calib-guide-${g.id}`}
              title={g.hint}
              onClick={() => applyGuide(g)}
            >
              {g.label}
            </button>
          ))}
        </div>
        {note && <p role="status" style={{ margin: 0, fontSize: 12 }}>{note}</p>}
        <div className="printer-actions" style={{ gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="reference-button"
            data-testid="calib-confirm-physical"
            onClick={confirmPhysical}
          >
            تأكيد جودة الورقة المطبوعة
          </button>
          {backup && (
            <button
              type="button"
              className="reference-button secondary"
              data-testid="calib-rollback"
              onClick={rollback}
            >
              التراجع للإعداد السابق
            </button>
          )}
        </div>
      </div>
    </details>
  );
}

function ProfileFields({ profile: p, change, discover, devices, wifiSettings }: {
  profile: PrinterProfile; change: (profile: PrinterProfile) => void; discover: () => void;
  devices?: Device[]; wifiSettings: () => void;
}) {
  const patch = (fields: Partial<PrinterProfile>) => change({ ...p, ...fields });
  const setMedia = (protocol: string, paper: string, dpi: number, widthMm: number) => {
    const dots = defaultDots(paper, dpi, widthMm, p.transport);
    patch({ protocol, paper, dpi, widthMm, dots: protocol === "cpcl" ? Math.min(dots, 832) : dots,
      code: paper === "label" && p.paper !== "label" && p.code === "none" ? "qr" : p.code });
  };
  const numberField = (label: string, key: "widthMm" | "heightMm" | "dots") =>
    <label className="sys-field-box"><span>{label}</span>
      <KeyboardInput inputMode="numeric" dir="ltr" value={p[key] || ""} maxLength={4}
        onChange={event => {
          const value = normalizeDateDigits(event.target.value);
          if (!/^\d*$/.test(value)) return;
          if (key === "widthMm") setMedia(p.protocol, p.paper, p.dpi, Number(value));
          else patch({ [key]: Number(value) });
        }} />
    </label>;
  const lan = isLan(p.transport);
  const raw = p.protocol !== "pdf";
  const ble = p.transport === "ble";
  const ports = p.transport === "ipps" ? [631, 443] : isIpp(p.transport) ? [631] : [9100, 9101, 9102];
  const dpis = p.protocol === "cpcl" ? [203] : [203, 300];
  return <>
    {p.id && <p className="printer-warning">حفظ التعديلات يوقف الطباعة التلقائية لهذه الطابعة. يمكنك تفعيلها مجددًا من الافتراضيات.</p>}
    <Choice label="طريقة الاتصال" value={p.transport} options={transports}
      change={transport => change({ ...newProfile(transport), id: p.id, name: p.name, logo: p.logo,
        header: p.header, footer: p.footer })} />
    {p.transport === "system" ? <p>اختر الطابعة من نافذة أندرويد عند كل طلب.</p> : <>
      {plainText(p.transport) && <p className="printer-warning">تُرسل البيانات دون تشفير. استخدم شبكة موثوقة فقط أو اختر IPPS.</p>}
      {p.transport === "direct" && <>
        <p>اتصل أولًا بمجموعة Wi-Fi Direct التي تستضيفها الطابعة. تحقّق من عنوانها قبل الحفظ.</p>
        <button type="button" className="reference-button secondary" onClick={wifiSettings}>فتح إعدادات Wi-Fi</button>
      </>}
      {p.transport === "classic" && <p>أقرِن الطابعة أولًا من إعدادات البلوتوث.</p>}
      {ble && <p>للأجهزة المقترنة التي تدعم Zebra Link-OS وZPL فقط. يتحقق أندرويد من التوافق عند الحفظ.</p>}
      <button className="reference-button secondary" type="button" onClick={discover}>البحث عن أجهزة</button>
      {devices && (devices.length ? <div className="printer-list">
        <p role="status">اختر جهازًا للتحقق من بياناته قبل الحفظ.</p>
        {devices.map(device => <button type="button" className="reference-button secondary"
          key={device.address + ":" + device.port + device.path}
          onClick={() => patch({ name: p.name || device.name.slice(0, 64), address: device.address,
            port: device.port ?? p.port, path: device.path ?? p.path, bleProfile: device.bleProfile ?? p.bleProfile })}>
          <bdi>{device.name}</bdi> · <bdi dir="ltr">{device.address}</bdi>
          {device.hint && <small>{device.hint}</small>}
        </button>)}
      </div> : <p role="status">لم تظهر أجهزة. راجع الاتصال أو أدخل العنوان يدويًا.</p>)}
      <label className="sys-field-box">
        <span>{lan ? "عنوان IPv4 المحلي" : p.transport === "usb" ? "معرّف USB" : "عنوان البلوتوث"}</span>
        <KeyboardInput dir="ltr" autoCapitalize="off" spellCheck={false} maxLength={64} value={p.address}
          placeholder={lan ? "192.168.1.20" : undefined}
          onChange={e => patch({ address: normalizeDateDigits(e.target.value).trim() })} />
      </label>
      {lan && <Choice label="المنفذ" value={p.port} options={Object.fromEntries(ports.map(port => [port, String(port)]))}
        change={value => patch({ port: Number(value) })} />}
      {isIpp(p.transport) && <label className="sys-field-box"><span>مسار IPP</span>
        <KeyboardInput dir="ltr" maxLength={160} value={p.path} onChange={e => patch({ path: e.target.value })} />
      </label>}
    </>}
    <label className="sys-field-box"><span>اسم الطابعة</span>
      <KeyboardInput value={p.name} maxLength={64} placeholder="طابعة الكاشير" onChange={e => patch({ name: e.target.value })} />
    </label>
    {raw && !ble && <Choice label="لغة الطابعة" value={p.protocol}
      options={Object.fromEntries(Object.entries(protocols).filter(([key]) => key !== "pdf"))}
      change={value => setMedia(value, papers[value][0], value === "cpcl" ? 203 : p.dpi, p.widthMm)} />}
    <Choice label="حجم الورق" value={p.paper}
      options={Object.fromEntries(papers[p.protocol].map(value => [value, paperName(value)]))}
      change={value => setMedia(p.protocol, value, p.dpi, p.widthMm)} />
    {p.paper === "label" && p.id && <p className="printer-warning">سيُلغي حفظ ورق الملصقات تخصيص الطابعة للمستندات الأخرى.</p>}
    {p.paper === "label" && <div className="sys-bilingual-grid">
      {numberField("العرض بالملم", "widthMm")}{numberField("الارتفاع بالملم", "heightMm")}
    </div>}
    {p.protocol === "escp" && <p>يطبع ESC/P برأس 24 إبرة بدقة 180 نقطة في البوصة. تحدّد القيم أدناه عرض الطباعة على الورق.</p>}
    {raw && <div className="sys-bilingual-grid">
      <Choice label="الدقة DPI" value={p.dpi} options={Object.fromEntries(dpis.map(dpi => [dpi, String(dpi)]))}
        change={value => setMedia(p.protocol, p.paper, Number(value), p.widthMm)} />
      {numberField("العرض بالنقاط", "dots")}
    </div>}
    {raw && rolls.includes(p.paper) && p.dpi === 203 && (
      <div className="printer-actions" data-testid="printer-dots-calibration" style={{ gap: 6, flexWrap: "wrap" }}>
        {([
          { dots: 384, label: "384 نقطة (58 مم)", minMm: 58 },
          { dots: 512, label: "512 نقطة (80 مم USB)", minMm: 80 },
          { dots: 576, label: "576 نقطة (80 مم عريض)", minMm: 80 },
        ] as const)
          .filter(preset => Number(p.paper) >= preset.minMm)
          .map(preset => (
            <button
              key={preset.dots}
              type="button"
              className={`reference-button ${p.dots === preset.dots ? "" : "secondary"}`}
              data-testid={`printer-dots-${preset.dots}`}
              onClick={() => { triggerHaptic("selection"); patch({ dots: preset.dots, calibrated: false }); }}
            >
              {preset.label}
            </button>
          ))}
      </div>
    )}
    {raw && p.protocol === "escpos" && (
      <div className="printer-list" data-testid="printer-v202-thermal-settings" style={{ marginTop: 8 }}>
        <div className="sys-bilingual-grid">
          <Choice
            label="قص الورق"
            value={p.cutMode ?? "auto"}
            options={{ auto: "قص تلقائي (GS V)", manual: "قص يدوي" }}
            change={cutMode => { triggerHaptic("selection"); patch({ cutMode: cutMode as "auto" | "manual" }); }}
          />
          <Choice
            label="حجم الخط"
            value={String(p.fontScale ?? 1)}
            options={{ "0.85": "صغير (85%)", "1": "قياسي (100%)", "1.15": "كبير (115%)", "1.3": "كبير جدًا (130%)" }}
            change={v => { triggerHaptic("selection"); patch({ fontScale: Number(v) }); }}
          />
        </div>
        <div className="sys-bilingual-grid">
          <label className="sys-field-box">
            <span>كثافة الطباعة الحرارية ({p.density ?? 200})</span>
            <input
              type="range"
              min={140}
              max={235}
              step={5}
              data-testid="printer-density-slider"
              value={p.density ?? 200}
              onChange={e => patch({ density: Number(e.target.value) })}
            />
          </label>
          <label className="sys-field-box">
            <span>أسطر التغذية بعد الطباعة ({p.feedLines ?? 3})</span>
            <input
              type="range"
              min={0}
              max={8}
              step={1}
              data-testid="printer-feed-slider"
              value={p.feedLines ?? 3}
              onChange={e => patch({ feedLines: Number(e.target.value) })}
            />
          </label>
        </div>
        <label className="sys-row">
          <span>وضع التوافق للطابعات القديمة (تقسيم البيانات لشرائح صغيرة)</span>
          <input
            type="checkbox"
            data-testid="printer-compat-toggle"
            checked={Boolean(p.compatibilityMode)}
            onChange={e => { triggerHaptic("selection"); patch({ compatibilityMode: e.target.checked }); }}
          />
        </label>
        <label className="sys-row">
          <span>فتح درج النقدية بعد الفواتير الفعلية (لا يُفتح أثناء المعايرة أو الاختبار)</span>
          <input
            type="checkbox"
            data-testid="printer-drawer-toggle"
            checked={Boolean(p.cashDrawer)}
            onChange={e => { triggerHaptic("warning"); patch({ cashDrawer: e.target.checked }); }}
          />
        </label>
        <SmartCalibrationPanel profile={p} onApply={patch} />
      </div>
    )}
    <details>
      <summary>الشعار والترويسة والرمز</summary>
      <div className="printer-list">
        <label className="sys-row"><span>إظهار الشعار المتاح</span>
          <input type="checkbox" checked={p.logo} onChange={e => patch({logo: e.target.checked})} />
        </label>
        <label className="sys-field-box"><span>الترويسة</span>
          <KeyboardInput maxLength={128} value={p.header} onChange={e => patch({ header: e.target.value })} />
        </label>
        <label className="sys-field-box"><span>التذييل</span>
          <KeyboardInput maxLength={128} value={p.footer} onChange={e => patch({ footer: e.target.value })} />
        </label>
        <Choice label="الرمز" value={p.code} options={{none: "بدون رمز", qr: "QR", code128: "Code 128"}}
          change={code => patch({code})} />
      </div>
    </details>
  </>;
}

function diagnostic(error: string) {
  if (error.includes("PERMISSION")) return "راجع أذونات الجهاز في أندرويد.";
  if (error.startsWith("USB")) return "تحقق من الكابل ومن توصيل الطابعة ووجود إذن USB.";
  if (error.startsWith("BLE") || error.startsWith("BLUETOOTH")) return "راجع البلوتوث والاقتران وتوافق الطابعة.";
  if (error.startsWith("DIRECT")) return "أعد الاتصال بمجموعة Wi-Fi Direct الخاصة بالطابعة.";
  if (error.startsWith("IPP")) return "راجع مسار الطابعة وشهادتها ودعمها لملفات PDF.";
  if (error.startsWith("NETWORK")) return "تحقق من الشبكة المحلية وعنوان الطابعة ومنفذها.";
  if (error.startsWith("RASTER") || ["SIZE", "PAPER", "BARCODE"].includes(error)) return "راجع حجم الورق وأبعاد الرمز ومحتوى المستند.";
  return "افحص الطابعة وراجع حالة المهمة قبل طلب نسخة أخرى.";
}

async function request(command: string, data?: Record<string, unknown>) {
  const next = await printer(command, data);
  if (!Array.isArray(next?.profiles) || !Array.isArray(next.jobs) || !Array.isArray(next.routes))
    throw new Error("تعذّر قراءة حالة الطابعات. حدّث القائمة.");
  return next;
}

const pageSize = 6;

export default function PrinterCenter() {
  const keyboard = useKeyboard();
  const [state, setState] = useState<PrintState>();
  const [panel, setPanel] = useState<keyof typeof panels>("profiles");
  const [dialog, setDialog] = useState<Dialog>();
  const [devices, setDevices] = useState<Device[]>();
  const [historyPage, setHistoryPage] = useState(0);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const gate = useRef(false);

  // Android confirms destructive actions and extra copies at the device trust boundary.
  const run = useCallback(async (command: string, data?: Record<string, unknown>, done?: (next: PrintState) => void) => {
    if (gate.current) return;
    gate.current = true;
    setPending(command);
    setError("");
    if (command !== "status") setNotice("");
    try {
      const next = await request(command, data);
      setState({ profiles: next.profiles, routes: next.routes, jobs: next.jobs });
      done?.(next);
    } catch (err) {
      setError(arabicFeedback(err, "تعذّر تأكيد الطلب. حدّث السجل قبل المحاولة مجددًا."));
    } finally {
      gate.current = false;
      setPending("");
    }
  }, []);

  useEffect(() => { void run("status"); }, [run]);
  // Poll only while an active queue is on screen. A failed refresh requires manual retry.
  const center = useRef<HTMLElement>(null);
  useEffect(() => {
    if (error && !dialog) center.current?.scrollIntoView({block: "start"});
  }, [dialog, error]);
  useEffect(() => {
    if (panel !== "jobs" || dialog || pending || error || !state?.jobs.some(job => active(job.state))) return;
    // Reading progress must not block Cancel. Ignore an outstanding read after any interaction.
    let live = true;
    let reading = false;
    const timer = window.setInterval(async () => {
      if (reading || gate.current || document.hidden || center.current?.closest("[hidden],[inert],[aria-hidden=true]")) return;
      reading = true;
      try {
        const next = await request("status");
        if (live && !gate.current) setState(next);
      } catch (err) {
        if (live && !gate.current) setError(arabicFeedback(err, "تعذّر تحديث السجل."));
      } finally { reading = false; }
    }, 2500);
    return () => { live = false; window.clearInterval(timer); };
  }, [state, panel, dialog, pending, error]);

  function open(next?: Dialog) {
    if (gate.current) return;
    keyboard.hide();
    setDevices(undefined);
    setDialog(next);
    setNotice("");
    setError("");
  }
  useBackLayer(Boolean(dialog), () => { open(); return true; }, 150);

  const profiles = state?.profiles.filter(p => p.branchId === "main") ?? [];
  const jobs = state?.jobs ?? [];
  const lastPage = Math.max(0, Math.ceil(jobs.length / pageSize) - 1);
  const page = Math.min(historyPage, lastPage);
  function changePage(index: number) {
    setHistoryPage(index);
    center.current?.scrollIntoView({block: "start"});
  }
  function saved(message: string) {
    setDialog(undefined);
    setDevices(undefined);
    setNotice(message);
  }
  function showQueue() {
    setPanel("jobs");
    changePage(0);
    saved("راجع حالة المهمة في السجل.");
  }
  function preview(id: string, name: string, index = 0) {
    keyboard.hide();
    void run("preview", { id, page: index }, result => {
      if (!result.preview || !result.pages || index >= result.pages) throw new Error("تعذّر عرض صفحة المعاينة.");
      setDialog({ type: "preview", id, name, page: index, pages: result.pages, image: result.preview });
    });
  }
  const route = dialog?.type === "route" ? dialog.route : undefined;
  const eligible = profiles.filter(p => route?.kind === "label" || p.paper !== "label");
  const selected = eligible.find(p => p.id === route?.id);
  const allowAuto = Boolean(route && selected && trustedForAuto(selected) && canAutomate(route.kind));
  const profile = dialog?.type === "edit" ? dialog.profile : undefined;
  function submit() {
    keyboard.hide();
    if (profile) {
      const invalid = checkProfile(profile);
      if (invalid) { setError(invalid); return; }
      void run("save", { profile: { ...profile, name: profile.name.trim() } }, () => saved("حُفظت إعدادات الطابعة."));
    } else if (route) {
      void run("route", { kind: route.kind, id: route.id, automatic: allowAuto && route.automatic },
        () => saved("حُفظ اختيار الطابعة لهذا النوع من المستندات."));
    }
  }
  const status = error ? <p className="reference-error" role="alert">{error}</p> :
    pending ? <p role="status">{pending === "discover" ? "جارٍ البحث عن الأجهزة…" : "جارٍ تنفيذ الطلب…"}</p> :
    notice ? <p role="status">{notice}</p> : null;

  return <>
    <section ref={center} className="sys-card printer-center" dir="rtl" aria-label="مركز الطابعات"
      inert={!!dialog} aria-hidden={!!dialog} data-testid="printer-center">
      <div className="sys-card-heading printer-heading">
        <div>مركز الطابعات <small>الفرع الرئيسي</small></div>
        <button type="button" className="ref-btn" disabled={!!pending} onClick={() => void run("status")}>
          <ReloadIcon aria-hidden="true" /> تحديث
        </button>
      </div>
      {!dialog && status}
      {state && <fieldset className="printer-list" disabled={!!pending}>
        <div className="printer-tabs" role="group" aria-label="أقسام مركز الطابعات">
          {(Object.keys(panels) as (keyof typeof panels)[]).map(key =>
            <button key={key} type="button" className="ref-btn" aria-pressed={panel === key} onClick={() => {
              setPanel(key); setNotice(""); setHistoryPage(0);
              if (key === "jobs") void run("status");
            }}>{panels[key]}</button>)}
        </div>
        {panel === "profiles" && <>
          <button type="button" className="ref-btn blue" onClick={() => open({type: "edit", profile: newProfile()})}>
            <PlusIcon aria-hidden="true" /> إضافة طابعة
          </button>
          {!profiles.length && <p>أضف طابعة لهذا الجهاز، ثم حدّد الطابعة الافتراضية لكل نوع من المستندات.</p>}
          {profiles.map(p => <article key={p.id} aria-label={p.name} className="printer-item">
            <strong><bdi>{p.name}</bdi></strong>
            <small>{transports[p.transport]} · <bdi>{protocols[p.protocol]}</bdi> · {p.paper === "label"
              ? <bdi>{p.widthMm} × {p.heightMm} مم</bdi> : paperName(p.paper)}</small>
            {p.address && <small><bdi dir="ltr">{p.address}{p.port ? ":" + p.port + p.path : ""}</bdi></small>}
            <div className="printer-actions printer-profile-actions">
              <button type="button" className="ref-btn" onClick={() => preview(p.id, p.name)}>معاينة</button>
              <button type="button" className="ref-btn" onClick={() => void run("test", {id: p.id}, showQueue)}>طباعة اختبار</button>
              <button type="button" className="ref-btn" onClick={() => open({type: "edit", profile: p})}>تعديل</button>
              <button type="button" className="ref-btn danger" onClick={() =>
                void run("remove", {id: p.id}, () => saved("حُذفت الطابعة."))}>حذف</button>
            </div>
          </article>)}
        </>}
        {panel === "routes" && <>
          {!profiles.length && <p>أضف طابعة أولًا من قسم الطابعات.</p>}
          {Object.entries(kinds).map(([kind, name]) => {
            const current = state.routes.find(r => r.kind === kind && r.branchId === "main")
              ?? { kind, branchId: "main", id: "", automatic: false };
            const assigned = profiles.find(p => p.id === current.id);
            return <button type="button" className="printer-route" key={kind} aria-label={name}
              disabled={!profiles.length && !current.id} onClick={() => open({type: "route", route: current})}>
              <strong>{name}</strong>
              <span><bdi>{assigned?.name || (current.id ? "غير متاحة" : "غير محددة")}</bdi>{current.automatic && " · تلقائي"}</span>
            </button>;
          })}
        </>}
        {panel === "jobs" && <>
          <p>{jobs.length ? "الإرسال لا يؤكّد خروج الورق. تحقّق من الطابعة قبل طلب نسخة أخرى." : "لا توجد مهام طباعة."}</p>
          {jobs.slice(page * pageSize, (page + 1) * pageSize).map(job =>
            <article className="printer-item" key={job.id} aria-label={job.name}>
              <div className="printer-heading">
                <strong>{kinds[job.kind] || (job.kind === "test" ? "اختبار" : "مستند")} · <bdi>{job.name}</bdi></strong>
                <span className={["uncertain", "failed"].includes(job.state) ? "printer-warning" : ""}>
                  {states[job.state] || "غير معروفة"}
                </span>
              </div>
              <small><bdi>{new Date(job.created).toLocaleString("ar")}</bdi> · المحاولات {job.attempts} · <bdi>{job.id.slice(0, 8)}</bdi></small>
              {job.error && job.state !== "cancelled" && <p className="printer-warning">{diagnostic(job.error)} {/^[A-Z_]{2,48}$/.test(job.error) && <bdi>{job.error}</bdi>}</p>}
              {job.state === "failed" && job.attempts >= 3 && <p>بلغت المهمة الحد الأقصى للمحاولات.</p>}
              {!job.hasFile && <p>ملف المهمة غير متاح.</p>}
              <div className="printer-actions">
                {job.hasFile && !["queued", "rendering"].includes(job.state) && <button type="button" className="ref-btn" onClick={() => preview(job.id, job.name)}>معاينة</button>}
                {active(job.state) && <button type="button" className="ref-btn danger"
                  onClick={() => void run("cancel", {id: job.id})}>إلغاء المهمة</button>}
                {job.hasFile && job.state === "failed" && job.canRetry !== false && job.attempts < 3 && <button type="button" className="ref-btn"
                  onClick={() => void run("retry", {id: job.id}, showQueue)}>إعادة المحاولة</button>}
                {job.hasFile && ["submitted", "uncertain"].includes(job.state) &&
                  <button type="button" className="ref-btn" onClick={() =>
                    void run("reprint", {id: job.id}, showQueue)}>إعادة الطباعة</button>}
              </div>
            </article>)}
          {lastPage > 0 && <div className="printer-heading">
            <button type="button" className="ref-btn" disabled={!page} onClick={() => changePage(page - 1)}>السابق</button>
            <span>{page + 1} من {lastPage + 1}</span>
            <button type="button" className="ref-btn" disabled={page >= lastPage} onClick={() => changePage(page + 1)}>التالي</button>
          </div>}
          {jobs.some(job => !active(job.state)) && <button type="button" className="ref-btn danger"
            onClick={() => void run("clear", undefined, () => saved("مُسحت المهام المنتهية وملفاتها."))}>مسح المهام المنتهية</button>}
        </>}
      </fieldset>}
    </section>
    {dialog && <ReferenceManagerDialog testId="printer-dialog" busy={!!pending} onClose={() => open()}
      title={dialog.type === "preview" ? "معاينة الطباعة"
        : route ? kinds[route.kind] : profile?.id ? "تعديل الطابعة" : "إضافة طابعة"}
      footer={<>
        {status && <div className="printer-feedback">{status}</div>}
        <button type="button" className="reference-button secondary" disabled={!!pending}
          onClick={() => open()}>{dialog.type === "preview" ? "إغلاق" : "إلغاء"}</button>
        {dialog.type === "preview" ? dialog.pages > 1 && <>
          <button type="button" className="reference-button secondary" disabled={!!pending || dialog.page === 0}
            onClick={() => preview(dialog.id, dialog.name, dialog.page - 1)}>السابق</button>
          <button type="button" className="reference-button primary" disabled={!!pending || dialog.page + 1 === dialog.pages}
            onClick={() => preview(dialog.id, dialog.name, dialog.page + 1)}>التالي</button>
        </> : <button type="button" disabled={!!pending} onClick={submit} className="reference-button primary">
          {profile ? "حفظ الطابعة" : "حفظ الاختيار"}
        </button>}
      </>}>
      <fieldset disabled={!!pending} className="printer-list printer-fields">
        {profile && <ProfileFields profile={profile} devices={devices} change={next => {
          if (profile.address !== next.address || profile.transport !== next.transport) setDevices(undefined);
          setError("");
          setDialog({type: "edit", profile: next});
        }} discover={() => {
          keyboard.hide(); setDevices(undefined);
          void run("discover", {transport: profile.transport}, result => setDevices(result.devices ?? []));
        }} wifiSettings={() => { keyboard.hide(); void run("wifiSettings"); }} />}
        {route && <>
          <Choice label="الطابعة الافتراضية" value={route.id}
            options={{ "": "بدون طابعة افتراضية", ...Object.fromEntries(eligible.map(p => [p.id, p.name])) }}
            change={id => setDialog({type: "route", route: {...route, id, automatic: false}})} />
          {!eligible.length && <p>أضف طابعة بورق مناسب لهذا النوع من المستندات.</p>}
          {selected && plainText(selected.transport) && <p className="printer-warning">اتصال غير مشفّر. الطباعة يدوية فقط.</p>}
          {selected?.transport === "usb" && !trustedForAuto(selected) && <p>يلزم رقم تسلسلي مؤكّد للطباعة التلقائية عبر USB.</p>}
          {allowAuto && <label className="sys-row"><span>طباعة تلقائية بعد نجاح الترحيل</span>
            <input type="checkbox" checked={route.automatic} onChange={e =>
              setDialog({type: "route", route: {...route, automatic: e.target.checked}})} />
          </label>}
          {selected?.transport === "system" && <p>تحتاج خدمة أندرويد إلى اختيار الطابعة يدويًا.</p>}
        </>}
        {dialog.type === "preview" && <>
          <p role="status"><bdi>{dialog.name}</bdi> · صفحة {dialog.page + 1} من {dialog.pages}</p>
          <img key={dialog.page} draggable={false} className="printer-preview" src={"data:image/png;base64," + dialog.image}
            alt={`معاينة الصفحة ${dialog.page + 1}`} onError={() => setError("تعذّر عرض الصورة.")} />
        </>}
      </fieldset>
    </ReferenceManagerDialog>}
  </>;
}
