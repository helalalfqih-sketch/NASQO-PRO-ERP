import { formatQuantity } from "../utils/quantityFormat";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import jsQR from "jsqr";
import {
  CameraIcon,
  CheckCircledIcon,
  Cross2Icon,
  MagnifyingGlassIcon,
  PlusIcon,
  UploadIcon,
} from "@radix-ui/react-icons";
import { KeyboardInput } from "../mobile";
import {
  formatAmount,
  normalizeArabicSearch,
  parseQrStockPayload,
} from "../accounting";
import { createInventoryItem, updateInventoryItem } from "../firebase";
import { useHybridPresentation } from "../hybrid/presentationAdapter";
import { formNumber } from "../utils/financialInput";
import { addMoney, mulMoney, roundMoney } from "../utils/moneyMath";
import { triggerHaptic } from "../utils/haptics";
import { describeQrCameraError, stopQrCameraStream } from "../utils/qrCamera";
import type { InventoryItemRecord, WarehouseRecord } from "../types";

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  uid: string;
  inventory: readonly InventoryItemRecord[];
  warehouses: readonly WarehouseRecord[];
  onNotify: (message: string) => void;
  onOpenInventoryReport: () => void;
  onCreateItem?: (
    item: Omit<InventoryItemRecord, "id" | "ownerId">,
  ) => Promise<unknown>;
  onUpdateItem?: (
    itemId: string,
    item: Omit<InventoryItemRecord, "id" | "ownerId">,
  ) => Promise<void>;
}

type BarcodeDetectorLike = {
  detect: (source: ImageBitmapSource) => Promise<{ rawValue?: string }[]>;
};

export function QrScannerModal({
  open,
  onClose,
  uid,
  inventory,
  warehouses,
  onNotify,
  onOpenInventoryReport,
  onCreateItem,
  onUpdateItem,
}: QrScannerModalProps) {
  const { isHybrid } = useHybridPresentation();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraSessionRef = useRef(0);
  const cameraStartingRef = useRef(false);
  const mountedRef = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [manualCode, setManualCode] = useState("");
  const [scannedRaw, setScannedRaw] = useState("");
  const [restockDelta, setRestockDelta] = useState("1");
  const [saving, setSaving] = useState(false);

  // Fields for adding a new item when QR doesn't match an existing inventory SKU
  const [newName, setNewName] = useState("");
  const [newSku, setNewSku] = useState("");
  const [newUnit, setNewUnit] = useState("حبة");
  const [newQty, setNewQty] = useState("0");
  const [newCost, setNewCost] = useState("");
  const [newThreshold, setNewThreshold] = useState("25");
  const [newWarehouseId, setNewWarehouseId] = useState(
    warehouses.find((w) => w.isDefault)?.id ?? warehouses[0]?.id ?? "",
  );

  const releaseCamera = useCallback(() => {
    // getUserMedia cannot be cancelled. Invalidate its eventual result instead.
    cameraSessionRef.current += 1;
    cameraStartingRef.current = false;
    stopQrCameraStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    releaseCamera();
    setCameraActive(false);
    setCameraStarting(false);
  }, [releaseCamera]);

  const closeScanner = () => {
    stopCamera();
    onClose();
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; releaseCamera(); };
  }, [releaseCamera]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") stopCamera();
    };
    // Native emits this when the activity is actually hidden/paused, not when
    // the Android permission dialog temporarily makes Flutter inactive.
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", stopCamera);
    window.addEventListener("nasqo:camera-stop", stopCamera);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", stopCamera);
      window.removeEventListener("nasqo:camera-stop", stopCamera);
    };
  }, [stopCamera]);

  const applyScannedValue = useCallback(
    (raw: string) => {
      if (!mountedRef.current || !openRef.current) return;
      const trimmed = raw.trim();
      if (!trimmed) return;
      setScannedRaw(trimmed);
      setManualCode(trimmed);
      const parsed = parseQrStockPayload(trimmed);
      setNewName(parsed.name || (!parsed.sku ? parsed.lookupKey : ""));
      setNewSku(parsed.sku || "");
      // A new scan must not inherit the previous item's quantities or cost.
      setRestockDelta("1");
      setNewUnit(parsed.unit || "حبة");
      setNewQty(parsed.quantity === null ? "" : String(parsed.quantity ?? 0));
      setNewCost(String(parsed.avgCost ?? ""));
      setNewThreshold(parsed.minThreshold === null ? "" : String(parsed.minThreshold ?? 25));
      stopCamera();
      if (!parsed.lookupKey || parsed.quantity === null || parsed.avgCost === null || parsed.minThreshold === null) {
        triggerHaptic("warning");
        onNotify("تعذر اعتماد بيانات الرمز. راجع الصنف والكمية والتكلفة وحد التنبيه.");
        return;
      }
      triggerHaptic("success");
      onNotify("تمت قراءة رمز QR بنجاح");
    },
    [onNotify, stopCamera],
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      setCameraError("");
      return;
    }
    if (!newWarehouseId && warehouses.length > 0) {
      setNewWarehouseId(warehouses.find((w) => w.isDefault)?.id ?? warehouses[0].id);
    }
  }, [newWarehouseId, open, stopCamera, warehouses]);

  useEffect(() => {
    if (!open || !cameraActive) return;

    let cancelled = false;
    const session = cameraSessionRef.current;
    let rafId = 0;
    let lastTick = 0;

    const DetectorCtor = (
      window as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike }
    ).BarcodeDetector;
    let detector: BarcodeDetectorLike | null = null;
    try { detector = DetectorCtor ? new DetectorCtor({ formats: ["qr_code"] }) : null; }
    catch { /* A partial BarcodeDetector implementation still supports jsQR below. */ }

    const scanFrame = async (timestamp: number) => {
      if (cancelled || session !== cameraSessionRef.current) return;
      if (timestamp - lastTick >= 180) {
        lastTick = timestamp;
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            if (detector) {
              try {
                const hits = await detector.detect(canvas);
                if (cancelled || session !== cameraSessionRef.current) return;
                const hit = hits.find((h) => h.rawValue);
                if (hit?.rawValue) {
                  applyScannedValue(hit.rawValue);
                  return;
                }
              } catch {
                // Fall back to jsQR below
              }
            }
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const code = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: "dontInvert",
            });
            if (code?.data && !cancelled && session === cameraSessionRef.current) {
              applyScannedValue(code.data);
              return;
            }
          }
        }
      }
      if (!cancelled && session === cameraSessionRef.current) rafId = window.requestAnimationFrame(scanFrame);
    };

    rafId = window.requestAnimationFrame(scanFrame);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [applyScannedValue, cameraActive, open]);

  const startCamera = async () => {
    // Called only by the user's button, never by mounting, restoring or resuming.
    if (!openRef.current || cameraStartingRef.current || document.visibilityState === "hidden") return;
    releaseCamera();
    const session = cameraSessionRef.current;
    setCameraError("");
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("المتصفح لا يدعم الوصول إلى الكاميرا — يمكنك رفع صورة QR أو إدخال الكود يدويًا.");
      return;
    }
    cameraStartingRef.current = true;
    setCameraStarting(true);
    const isCurrent = () => mountedRef.current && openRef.current &&
      cameraSessionRef.current === session && document.visibilityState !== "hidden";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (!isCurrent()) { stopQrCameraStream(stream); return; }
      streamRef.current = stream;
      // The video is mounted whenever the scanner is open, before permission
      // resolves. Toggling cameraActive must not be required to obtain this ref.
      const video = videoRef.current;
      if (!video) { stopCamera(); return; }
      video.srcObject = stream;
      await video.play();
      if (!isCurrent()) { stopQrCameraStream(stream); return; }
      setCameraActive(true);
    } catch (error) {
      if (isCurrent()) {
        setCameraError(describeQrCameraError(error));
        stopCamera();
      }
    } finally {
      if (session === cameraSessionRef.current) {
        cameraStartingRef.current = false;
        setCameraStarting(false);
      }
    }
  };

  const handleImageUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    stopCamera();
    const session = cameraSessionRef.current;
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      if (!mountedRef.current || !openRef.current || session !== cameraSessionRef.current) return;
      const canvas = canvasRef.current ?? document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (code?.data) {
        applyScannedValue(code.data);
      } else {
        onNotify("لم يتم العثور على رمز QR صالح داخل الصورة");
      }
    } catch {
      if (mountedRef.current && openRef.current && session === cameraSessionRef.current) onNotify("تعذر قراءة الصورة المختارة");
    } finally {
      bitmap?.close();
    }
  };

  const parsedPayload = useMemo(() => parseQrStockPayload(scannedRaw), [scannedRaw]);

  const matchedItem = useMemo(() => {
    if (!parsedPayload.lookupKey) return null;
    const keyNorm = normalizeArabicSearch(parsedPayload.lookupKey);
    const skuNorm = normalizeArabicSearch(parsedPayload.sku ?? "");
    const nameNorm = normalizeArabicSearch(parsedPayload.name ?? "");

    return (
      inventory.find((item) => {
        const itemSku = normalizeArabicSearch(item.sku ?? "");
        const itemName = normalizeArabicSearch(item.name);
        if (item.id === parsedPayload.lookupKey) return true;
        if (skuNorm && itemSku && itemSku === skuNorm) return true;
        if (keyNorm && itemSku && itemSku === keyNorm) return true;
        if (nameNorm && itemName.includes(nameNorm)) return true;
        if (keyNorm && itemName.includes(keyNorm)) return true;
        return false;
      }) ?? null
    );
  }, [inventory, parsedPayload]);

  const warehouseName = useMemo(
    () => warehouses.find((w) => w.id === matchedItem?.warehouseId)?.name ?? "مخزن عام",
    [matchedItem, warehouses],
  );

  const handleQuickRestock = async () => {
    if (!matchedItem || saving) return;
    if (isHybrid) {
      onNotify("استخدم حركة توريد لإضافة رصيد للصنف على الجهاز.");
      return;
    }
    if (parsedPayload.quantity === null || parsedPayload.avgCost === null || parsedPayload.minThreshold === null) {
      onNotify("بيانات الرمز غير صالحة. امسح رمز الصنف وحده أو أدخل رقمه.");
      return;
    }
    if (matchedItem.quantityUnverified || matchedItem.costUnverified || matchedItem.legacyStockPending ||
        matchedItem.legacyTransferIncomplete || matchedItem.isActive === false ||
        !warehouses.some((warehouse) => warehouse.id === matchedItem.warehouseId)) {
      onNotify("راجع تفعيل الصنف ومخزنه واعتماد رصيده وتكلفته قبل التوريد.");
      return;
    }
    const addQty = formNumber(restockDelta, 4);
    if (addQty === null || addQty <= 0) {
      onNotify("أدخل كمية توريد موجبة حتى أربع منازل عشرية.");
      return;
    }
    let quantity: number;
    try {
      if (!Number.isFinite(matchedItem.quantity) || matchedItem.quantity < 0 ||
          roundMoney(matchedItem.quantity, 4) !== matchedItem.quantity ||
          !Number.isFinite(matchedItem.avgCost) || matchedItem.avgCost < 0) {
        onNotify("راجع الرصيد الحالي وتكلفة الصنف قبل التوريد.");
        return;
      }
      quantity = addMoney(matchedItem.quantity, addQty, 4);
      mulMoney(quantity, matchedItem.avgCost);
    } catch {
      onNotify("تتجاوز كمية التوريد أو قيمتها نطاق الدقة المدعوم.");
      return;
    }
    setSaving(true);
    try {
      const updated = {
        ...matchedItem,
        quantity,
      };
      if (onUpdateItem) {
        await onUpdateItem(matchedItem.id, updated);
      } else {
        await updateInventoryItem(uid, matchedItem.id, updated);
      }
      triggerHaptic("success");
      onNotify(`تمت إضافة ${addQty} ${matchedItem.unit} إلى "${matchedItem.name}"`);
      onClose();
    } catch {
      triggerHaptic("warning");
      onNotify("تعذر تحديث كمية الصنف — تحقق من الاتصال والصلاحيات");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateScannedItem = async () => {
    if (saving) return;
    if (!newName.trim() || !newWarehouseId || !warehouses.some((warehouse) => warehouse.id === newWarehouseId)) {
      triggerHaptic("warning");
      onNotify("أدخل اسم الصنف واختر المخزن أولًا");
      return;
    }
    const quantity = formNumber(newQty, 4);
    const avgCost = formNumber(newCost, 4);
    const minThreshold = formNumber(newThreshold, 4);
    if (quantity === null || quantity < 0 || avgCost === null || avgCost < 0 || minThreshold === null || minThreshold < 0) {
      onNotify("أدخل قيمًا غير سالبة للكمية والتكلفة وحد التنبيه حتى أربع منازل عشرية.");
      return;
    }
    if (isHybrid && (quantity !== 0 || avgCost !== 0)) {
      onNotify("احفظ بطاقة الصنف برصيد وتكلفة صفر ثم سجّل حركة توريد على الجهاز.");
      return;
    }
    try {
      mulMoney(quantity, avgCost);
    } catch {
      onNotify("تتجاوز قيمة المخزون نطاق الدقة المدعوم.");
      return;
    }
    setSaving(true);
    try {
      const created = {
        name: newName.trim(),
        sku: newSku.trim() || undefined,
        unit: newUnit.trim() || "حبة",
        quantity,
        avgCost,
        minThreshold,
        warehouseId: newWarehouseId,
      };
      if (onCreateItem) {
        await onCreateItem(created);
      } else {
        await createInventoryItem(uid, created);
      }
      triggerHaptic("success");
      onNotify(`تمت إضافة "${newName.trim()}" إلى المخزون`);
      setScannedRaw("");
      setManualCode("");
      onClose();
    } catch {
      triggerHaptic("warning");
      onNotify("تعذر حفظ الصنف في قاعدة البيانات — حاول مجددًا");
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="center-modal-layer" data-testid="qr-scanner-modal">
      <button className="center-modal-backdrop" aria-label="إغلاق ماسح QR" onClick={closeScanner} />
      <section
        className="exec-modal exec-qr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-scanner-title"
      >
        <header className="exec-modal-header">
          <div className="exec-modal-title-wrap">
            <CameraIcon />
            <div>
              <h2 id="qr-scanner-title">ماسح QR للمخزون والأصناف</h2>
              <p>استعلم عن تفاصيل الصنف أو أضف كمية للمخزون بالكاميرا أو بالكود</p>
            </div>
          </div>
          <button type="button" className="exec-icon-close" aria-label="إغلاق" onClick={closeScanner}>
            <Cross2Icon />
          </button>
        </header>

        <div className="exec-qr-body">
          <div className="exec-qr-camera-box">
              <div className="exec-qr-video-wrap" hidden={!cameraActive && !cameraStarting}
                style={!cameraActive && !cameraStarting ? { display: "none" } : undefined}>
                <video ref={videoRef} playsInline muted className="exec-qr-video" data-testid="qr-camera-video" />
                <button type="button" className="exec-action-secondary" onClick={stopCamera} data-testid="qr-stop-camera-btn">
                  {cameraStarting ? "إلغاء تشغيل الكاميرا" : "إيقاف الكاميرا"}
                </button>
              </div>
            {!cameraActive ? (
              <div className="exec-qr-camera-actions">
                <button
                  type="button"
                  className="exec-action-primary"
                  onClick={startCamera}
                  disabled={cameraStarting}
                  data-testid="qr-start-camera-btn"
                >
                  <CameraIcon />
                  <span>{cameraStarting ? "بانتظار إذن الكاميرا..." : "تشغيل الكاميرا للمسح"}</span>
                </button>
                <button
                  type="button"
                  className="exec-action-secondary"
                  onClick={() => { stopCamera(); fileInputRef.current?.click(); }}
                >
                  <UploadIcon />
                  <span>رفع صورة QR</span>
                </button>
              </div>
            ) : null}
            {cameraError ? (
              <p className="form-error" role="status">
                {cameraError}
              </p>
            ) : null}
            <canvas ref={canvasRef} style={{ display: "none" }} />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={handleImageUpload}
            />
          </div>

          <div className="exec-qr-lookup-row">
            <KeyboardInput
              aria-label="إدخال كود QR أو رمز الصنف"
              placeholder="أدخل رمز QR أو كود الصنف (مثال: SKU-1005)"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
            />
            <button
              type="button"
              className="exec-action-primary"
              onClick={() => applyScannedValue(manualCode)}
              data-testid="qr-lookup-btn"
            >
              <MagnifyingGlassIcon />
              <span>بحث</span>
            </button>
          </div>

          {scannedRaw && matchedItem ? (
            <div className="exec-qr-result found" data-testid="qr-matched-item">
              <div className="exec-qr-result-head">
                <strong>
                  <CheckCircledIcon /> تم العثور على الصنف: {matchedItem.name}
                </strong>
                <span className="exec-row-meta">
                  {matchedItem.sku || matchedItem.id} · {warehouseName}
                </span>
              </div>
              <div className="exec-qr-specs">
                <span>
                  الرصيد الحالي: <b>{formatQuantity(matchedItem.quantity)} {matchedItem.unit}</b>
                </span>
                <span>
                  الحد الأدنى: <b>{formatQuantity(matchedItem.minThreshold ?? 25)}</b>
                </span>
                <span>
                  متوسط التكلفة: <b>{formatAmount(matchedItem.avgCost)}</b>
                </span>
              </div>
              <div className="exec-qr-restock-bar">
                <KeyboardInput
                  aria-label="الكمية المضافة للمخزون"
                  inputMode="decimal"
                  placeholder="الكمية"
                  value={restockDelta}
                  onChange={(e) => setRestockDelta(e.target.value)}
                />
                <button
                  type="button"
                  className="exec-action-primary"
                  disabled={saving}
                  onClick={handleQuickRestock}
                >
                  <PlusIcon />
                  <span>{saving ? "جارٍ التحديث..." : "توريد للمخزون"}</span>
                </button>
                <button type="button" className="exec-action-link" onClick={onOpenInventoryReport}>
                  تقرير المخزون
                </button>
              </div>
            </div>
          ) : scannedRaw ? (
            <div className="exec-qr-result new" data-testid="qr-new-item-form">
              <strong>لم يُطابق الكود صنفًا مسجلًا — أضفه للمخزون فورًا:</strong>
              <div className="exec-qr-form-grid">
                <KeyboardInput
                  aria-label="اسم الصنف الجديد"
                  placeholder="اسم الصنف"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <KeyboardInput
                  aria-label="رمز SKU"
                  placeholder="رمز QR / SKU"
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                />
                <KeyboardInput
                  aria-label="الكمية الافتتاحية"
                  inputMode="decimal"
                  placeholder="الكمية"
                  value={newQty}
                  onChange={(e) => setNewQty(e.target.value)}
                />
                <KeyboardInput
                  aria-label="الحد الأدنى للتنبيه"
                  inputMode="decimal"
                  placeholder="الحد الأدنى"
                  value={newThreshold}
                  onChange={(e) => setNewThreshold(e.target.value)}
                />
                <KeyboardInput
                  aria-label="الوحدة"
                  placeholder="الوحدة (حبة)"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                />
                <KeyboardInput
                  aria-label="متوسط التكلفة"
                  inputMode="decimal"
                  placeholder="التكلفة"
                  value={newCost}
                  onChange={(e) => setNewCost(e.target.value)}
                />
              </div>
              <select
                aria-label="المخزن المستهدف"
                className="exec-select"
                value={newWarehouseId}
                onChange={(e) => setNewWarehouseId(e.target.value)}
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="exec-action-primary"
                disabled={saving}
                onClick={handleCreateScannedItem}
              >
                <PlusIcon />
                <span>{saving ? "جارٍ الحفظ..." : "إضافة الصنف إلى المخزون"}</span>
              </button>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
