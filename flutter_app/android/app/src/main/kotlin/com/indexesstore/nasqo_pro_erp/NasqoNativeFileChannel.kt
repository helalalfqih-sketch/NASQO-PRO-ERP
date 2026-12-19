package com.indexesstore.nasqo_pro_erp

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.StatFs
import android.os.storage.StorageManager
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.system.Os
import androidx.core.content.FileProvider
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URL
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class NasqoNativeFileChannel(
    private val activity: Activity,
    messenger: BinaryMessenger,
) : MethodChannel.MethodCallHandler, EventChannel.StreamHandler {

    companion object {
        const val METHOD_CHANNEL = "nasqo/file_engine"
        const val EVENT_CHANNEL = "nasqo/file_engine_events"
        private const val REQ_OPEN_DOCUMENTS = 7411
        private const val REQ_SAVE_AS_DOCUMENT = 7412
        private const val REQ_PICK_TREE = 7413
        private const val MIN_FREE_RESERVE_BYTES = 32L * 1024L * 1024L
        private const val HANDLED_EXTRA = "com.indexesstore.nasqo.HANDLED_INTENT_ID"
    }

    private val methodChannel = MethodChannel(messenger, METHOD_CHANNEL)
    private val eventChannel = EventChannel(messenger, EVENT_CHANNEL)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newCachedThreadPool()
    private val queueLock = Any()
    private val activeCancellations = ConcurrentHashMap<String, AtomicBoolean>()

    @Volatile
    private var eventSink: EventChannel.EventSink? = null

    private var pendingActivityResult: MethodChannel.Result? = null
    private var pendingRequestCode: Int = 0
    private var pendingSaveSourceFile: File? = null
    private var pendingSaveTransferId: String? = null
    private var pendingSaveSha256: String? = null

    private val vaultRoot: File
        get() = File(activity.filesDir, "nasqo-file-vault").apply { mkdirs() }

    private val stagingRoot: File
        get() = File(activity.cacheDir, "nasqo-file-staging").apply { mkdirs() }

    private val sharedRoot: File
        get() = File(activity.cacheDir, "nasqo-shared-documents").apply { mkdirs() }

    private val pendingQueueFile: File
        get() = File(vaultRoot, "pending-intents.json")

    init {
        methodChannel.setMethodCallHandler(this)
        eventChannel.setStreamHandler(this)
        cleanExpiredCache()
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        eventSink = events
    }

    override fun onCancel(arguments: Any?) {
        eventSink = null
    }

    private fun emitEvent(type: String, payload: Map<String, Any?>) {
        mainHandler.post {
            eventSink?.success(mapOf("type" to type, "payload" to payload))
        }
    }

    private fun cleanExpiredCache() {
        ioExecutor.execute {
            val cutoff = System.currentTimeMillis() - 86_400_000L
            for (dir in listOf(stagingRoot, sharedRoot)) {
                dir.listFiles()?.filter { it.lastModified() < cutoff }?.forEach {
                    runCatching { it.deleteRecursively() }
                }
            }
        }
    }

    fun dispose() {
        methodChannel.setMethodCallHandler(null)
        eventChannel.setStreamHandler(null)
        activeCancellations.values.forEach { it.set(true) }
        activeCancellations.clear()
        ioExecutor.shutdown()
    }

    fun handleIncomingIntent(intent: Intent?, launchKind: String) {
        if (intent == null) return
        val action = intent.action ?: return
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE && action != Intent.ACTION_VIEW) {
            return
        }
        if (intent.hasExtra(HANDLED_EXTRA)) return
        intent.putExtra(HANDLED_EXTRA, UUID.randomUUID().toString())

        val uris = mutableListOf<Uri>()
        when (action) {
            Intent.ACTION_VIEW -> intent.data?.let { uris.add(it) }
            Intent.ACTION_SEND -> {
                @Suppress("DEPRECATION")
                val single = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
                }
                if (single != null) uris.add(single)
                else intent.clipData?.let { clip ->
                    for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
                }
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                @Suppress("DEPRECATION")
                val list = if (Build.VERSION.SDK_INT >= 33) {
                    intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
                } else {
                    intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
                }
                if (list != null) uris.addAll(list)
                else intent.clipData?.let { clip ->
                    for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
                }
            }
        }
        if (uris.isEmpty()) return
        val bounded = uris.take(20)
        val claimedType = intent.type

        ioExecutor.execute {
            val ingested = mutableListOf<Map<String, Any?>>()
            for (uri in bounded) {
                val item = ingestContentUri(uri, "incoming", claimedType, launchKind)
                ingested.add(item)
            }
            synchronized(queueLock) {
                val existing = readPendingQueueLocked()
                for (entry in ingested) {
                    existing.put(JSONObject(entry))
                }
                writePendingQueueLocked(existing)
            }
            emitEvent("inboundFilesReceived", mapOf("launchKind" to launchKind, "count" to ingested.size))
        }
    }

    private fun readPendingQueueLocked(): JSONArray {
        if (!pendingQueueFile.exists()) return JSONArray()
        return runCatching { JSONArray(pendingQueueFile.readText(Charsets.UTF_8)) }.getOrElse { JSONArray() }
    }

    private fun writePendingQueueLocked(arr: JSONArray) {
        val tmp = File(vaultRoot, "pending-intents.json.tmp")
        tmp.writeText(arr.toString(), Charsets.UTF_8)
        tmp.renameTo(pendingQueueFile)
    }

    private fun resolveDisplayName(uri: Uri, fallbackExt: String): String {
        val queried = runCatching {
            activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
        val raw = queried ?: uri.lastPathSegment ?: "incoming$fallbackExt"
        return NasqoFileSecurityPolicy.sanitizeFileName(raw, fallbackExt)
    }

    private fun hasAvailableStorage(requiredBytes: Long): Boolean {
        val stat = StatFs(vaultRoot.absolutePath)
        val avail = stat.availableBytes
        val needed = (if (requiredBytes > 0) requiredBytes else 0L) + MIN_FREE_RESERVE_BYTES
        return avail >= needed
    }

    private fun ingestContentUri(uri: Uri, bucket: String, claimedMime: String?, origin: String): Map<String, Any?> {
        val id = UUID.randomUUID().toString()
        if (!"content".equals(uri.scheme, ignoreCase = true)) {
            return mapOf(
                "id" to id,
                "ok" to false,
                "origin" to origin,
                "fileName" to NasqoFileSecurityPolicy.sanitizeFileName(uri.lastPathSegment ?: "unknown", ".bin"),
                "error" to "يُسمح فقط باستقبال الروابط الآمنة (content://).",
            )
        }
        val resolver = activity.contentResolver
        val resolvedMime = resolver.getType(uri) ?: claimedMime ?: "application/octet-stream"
        val fallbackExt = when {
            resolvedMime.contains("pdf") -> ".pdf"
            resolvedMime.contains("spreadsheetml") -> ".xlsx"
            resolvedMime.contains("ms-excel") -> ".xls"
            resolvedMime.contains("csv") -> ".csv"
            resolvedMime.contains("png") -> ".png"
            resolvedMime.contains("jpeg") -> ".jpg"
            resolvedMime.contains("webp") -> ".webp"
            resolvedMime.contains("json") -> ".json"
            resolvedMime.contains("xml") -> ".xml"
            resolvedMime.contains("zip") -> ".zip"
            resolvedMime.contains("text") -> ".txt"
            else -> ".bin"
        }
        val safeName = resolveDisplayName(uri, fallbackExt)
        if (!NasqoFileSecurityPolicy.isSupportedMimeAndFile(safeName, resolvedMime)) {
            return mapOf(
                "id" to id,
                "ok" to false,
                "origin" to origin,
                "fileName" to safeName,
                "mimeType" to resolvedMime,
                "error" to "صيغة الملف غير مدعومة أو لا تطابق نوعه ($safeName).",
            )
        }
        val ext = NasqoFileSecurityPolicy.detectExtension(safeName)
        val maxAllowed = NasqoFileSecurityPolicy.maxBytesForExtension(ext)
        if (!hasAvailableStorage(1024L * 1024L)) {
            return mapOf(
                "id" to id,
                "ok" to false,
                "origin" to origin,
                "fileName" to safeName,
                "mimeType" to resolvedMime,
                "error" to "المساحة التخزينية المتاحة غير كافية لاستقبال الملف.",
            )
        }

        val folder = File(File(vaultRoot, bucket), id).apply { mkdirs() }
        val target = File(folder, safeName)
        var pfd: ParcelFileDescriptor? = null
        try {
            pfd = resolver.openFileDescriptor(uri, "r")
                ?: throw IllegalStateException("تعذر فتح الملف الوارد.")
            val stat = Os.fstat(pfd.fileDescriptor)
            if (NasqoFileSecurityPolicy.isRejectedSelfOwnedUri(stat.st_uid, Process.myUid(), false)) {
                throw SecurityException("تم رفض الوصول الذاتي إلى ملفات التطبيق الخاصة.")
            }
            if (stat.st_size > maxAllowed) {
                throw IllegalArgumentException("حجم الملف يتجاوز الحد المسموح لهذه الصيغة.")
            }
            if (stat.st_size > 0 && !hasAvailableStorage(stat.st_size)) {
                throw IllegalStateException("المساحة التخزينية المتاحة غير كافية.")
            }
            val sha = MessageDigest.getInstance("SHA-256")
            var total = 0L
            val headOut = ByteArrayOutputStream()
            FileInputStream(pfd.fileDescriptor).use { input ->
                FileOutputStream(target).use { out ->
                    val buf = ByteArray(65536)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > maxAllowed) {
                            throw IllegalArgumentException("تجاوز حجم الملف الحد المسموح.")
                        }
                        if (headOut.size() < 262144) {
                            val take = minOf(n, 262144 - headOut.size())
                            headOut.write(buf, 0, take)
                        }
                        sha.update(buf, 0, n)
                        out.write(buf, 0, n)
                    }
                    out.fd.sync()
                }
            }
            if (total <= 0L) throw IllegalArgumentException("الملف فارغ.")
            val inspectionBytes = if (total <= 262144L || ext == ".zip" || ext == ".xlsx" || ext == ".xml") {
                target.readBytes()
            } else {
                headOut.toByteArray()
            }
            val validationError = NasqoFileSecurityPolicy.validateContentSafety(inspectionBytes, safeName)
            if (validationError != null) {
                throw IllegalArgumentException(validationError)
            }
            val digestHex = sha.digest().joinToString("") { "%02x".format(it) }
            val canonicalMime = NasqoFileSecurityPolicy.canonicalMimeForFile(safeName, resolvedMime)
            return mapOf(
                "id" to id,
                "ok" to true,
                "origin" to origin,
                "fileName" to safeName,
                "mimeType" to canonicalMime,
                "sizeBytes" to total,
                "sha256" to digestHex,
                "vaultPath" to target.absolutePath,
            )
        } catch (e: SecurityException) {
            folder.deleteRecursively()
            return mapOf(
                "id" to id,
                "ok" to false,
                "origin" to origin,
                "fileName" to safeName,
                "mimeType" to resolvedMime,
                "error" to (e.message ?: "انتهت أو رُفضت صلاحية الوصول إلى الملف."),
            )
        } catch (e: Exception) {
            folder.deleteRecursively()
            return mapOf(
                "id" to id,
                "ok" to false,
                "origin" to origin,
                "fileName" to safeName,
                "mimeType" to resolvedMime,
                "error" to (e.message ?: "تعذر قراءة الملف أو التحقق من سلامته."),
            )
        } finally {
            runCatching { pfd?.close() }
        }
    }

    private fun checkedVaultOrExportFile(rawPath: String): File {
        val file = File(rawPath).canonicalFile
        val appData = activity.filesDir.parentFile?.canonicalPath ?: ""
        if (NasqoFileSecurityPolicy.isBlockedAppPrivatePath(file.path, appData)) {
            throw SecurityException("محظور مشاركة أو قراءة قواعد البيانات الخاصة.")
        }
        val vaultPrefix = vaultRoot.canonicalPath + File.separator
        val exportPrefix = File(activity.cacheDir, "nasqo-document-export").canonicalPath + File.separator
        require((file.path.startsWith(vaultPrefix) || file.path.startsWith(exportPrefix)) && file.isFile) {
            "مسار الملف خارج خزنة نسقو المصرح بها."
        }
        return file
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getPaths" -> {
                result.success(mapOf(
                    "vaultPath" to vaultRoot.canonicalPath,
                    "stagingPath" to stagingRoot.canonicalPath,
                ))
            }
            "getStorageStats" -> {
                val stat = StatFs(vaultRoot.absolutePath)
                val vaultUsed = dirSize(vaultRoot)
                val cacheUsed = dirSize(stagingRoot) + dirSize(sharedRoot)
                result.success(mapOf(
                    "freeBytes" to stat.availableBytes,
                    "totalBytes" to stat.totalBytes,
                    "vaultUsedBytes" to vaultUsed,
                    "cacheUsedBytes" to cacheUsed,
                ))
            }
            "drainPendingInboundIntents" -> {
                val list = mutableListOf<Map<String, Any?>>()
                synchronized(queueLock) {
                    val arr = readPendingQueueLocked()
                    for (i in 0 until arr.length()) {
                        val obj = arr.getJSONObject(i)
                        val map = mutableMapOf<String, Any?>()
                        obj.keys().forEach { k -> map[k] = obj.get(k) }
                        list.add(map)
                    }
                    writePendingQueueLocked(JSONArray())
                }
                result.success(list)
            }
            "shareFiles" -> handleShareFiles(call, result)
            "openWith" -> handleOpenWith(call, result)
            "printPdfFile" -> handlePrintPdf(call, result)
            "saveToDownloads" -> handleSaveToDownloads(call, result)
            "saveAsDocument" -> handleSaveAsDocument(call, result)
            "openDocuments" -> handleOpenDocuments(call, result)
            "pickDirectoryTree" -> handlePickDirectoryTree(result)
            "releaseDirectoryTree" -> handleReleaseDirectoryTree(call, result)
            "listStorageDestinations" -> handleListStorageDestinations(result)
            "saveToDirectoryTree" -> handleSaveToDirectoryTree(call, result)
            "startAuthorizedDownload" -> handleAuthorizedDownload(call, result)
            "cancelTransfer" -> {
                val transferId = call.argument<String>("transferId") ?: ""
                activeCancellations[transferId]?.set(true)
                result.success(true)
            }
            else -> result.notImplemented()
        }
    }

    private fun handleShareFiles(call: MethodCall, result: MethodChannel.Result) {
        try {
            val items = call.argument<List<Map<String, Any?>>>("files") ?: throw IllegalArgumentException()
            require(items.isNotEmpty() && items.size <= 20)
            val title = (call.argument<String>("title") ?: "مشاركة مستندات نسقو").take(200)
            val text = (call.argument<String>("text") ?: "").take(4000)

            val shareDir = File(sharedRoot, "share-${UUID.randomUUID()}").apply { mkdirs() }
            val uris = ArrayList<Uri>()
            val mimes = mutableSetOf<String>()
            var totalBytes = 0L

            for (item in items) {
                val source = checkedVaultOrExportFile(item["path"] as String)
                val mime = item["mimeType"] as String
                val name = NasqoFileSecurityPolicy.sanitizeFileName(item["fileName"] as String, ".bin")
                require(NasqoFileSecurityPolicy.isSupportedMimeAndFile(name, mime))
                totalBytes += source.length()
                require(totalBytes <= NasqoFileSecurityPolicy.MAX_BACKUP_BYTES)
                val target = File(shareDir, name)
                source.inputStream().use { inp -> target.outputStream().use { out -> inp.copyTo(out) } }
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.documents", target)
                uris.add(uri)
                mimes.add(NasqoFileSecurityPolicy.canonicalMimeForFile(name, mime))
            }

            val sendIntent = if (uris.size == 1) {
                Intent(Intent.ACTION_SEND).apply {
                    type = mimes.first()
                    putExtra(Intent.EXTRA_STREAM, uris.first())
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    if (text.isNotEmpty()) putExtra(Intent.EXTRA_TEXT, text)
                    clipData = ClipData.newRawUri(title, uris.first())
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            } else {
                val combinedMime = if (mimes.size == 1) mimes.first()
                else if (mimes.all { it.startsWith("image/") }) "image/*"
                else "*/*"
                val clip = ClipData.newRawUri(title, uris.first())
                for (i in 1 until uris.size) {
                    clip.addItem(ClipData.Item(uris[i]))
                }
                Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                    type = combinedMime
                    putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                    putExtra(Intent.EXTRA_SUBJECT, title)
                    if (text.isNotEmpty()) putExtra(Intent.EXTRA_TEXT, text)
                    clipData = clip
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            activity.startActivity(Intent.createChooser(sendIntent, title))
            result.success(mapOf("opened" to true, "count" to uris.size))
        } catch (e: Exception) {
            result.error("SHARE_FAILED", e.message ?: "تعذر فتح نافذة المشاركة.", null)
        }
    }

    private fun handleOpenWith(call: MethodCall, result: MethodChannel.Result) {
        try {
            val source = checkedVaultOrExportFile(call.argument<String>("path") ?: throw IllegalArgumentException())
            val name = NasqoFileSecurityPolicy.sanitizeFileName(call.argument<String>("fileName") ?: source.name, ".bin")
            val mime = NasqoFileSecurityPolicy.canonicalMimeForFile(name, call.argument<String>("mimeType"))
            require(mime.isNotEmpty() && !name.endsWith(".back") && !name.endsWith(".sqlite") && !name.endsWith(".db")) {
                "لا يمكن فتح ملفات قواعد البيانات في تطبيق خارجي."
            }
            val dir = File(sharedRoot, "view-${UUID.randomUUID()}").apply { mkdirs() }
            val target = File(dir, name)
            source.inputStream().use { inp -> target.outputStream().use { out -> inp.copyTo(out) } }
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.documents", target)
            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime)
                clipData = ClipData.newRawUri(name, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            try {
                activity.startActivity(Intent.createChooser(viewIntent, "فتح باستخدام"))
                result.success(mapOf("opened" to true))
            } catch (_: ActivityNotFoundException) {
                result.success(mapOf("opened" to false, "reason" to "NO_APP"))
            }
        } catch (e: Exception) {
            result.error("OPEN_WITH_FAILED", e.message ?: "تعذر فتح المستند.", null)
        }
    }

    private fun handlePrintPdf(call: MethodCall, result: MethodChannel.Result) {
        try {
            val source = checkedVaultOrExportFile(call.argument<String>("path") ?: throw IllegalArgumentException())
            val title = (call.argument<String>("title") ?: source.name).take(160)
            val landscape = call.argument<Boolean>("landscape") == true
            val head = ByteArray(5)
            source.inputStream().use { it.read(head) }
            require(String(head, Charsets.US_ASCII) == "%PDF-") { "ملف PDF غير صالح للطباعة." }
            val staged = File.createTempFile("nasqo-uprint-", ".pdf", stagingRoot)
            source.inputStream().use { inp -> staged.outputStream().use { out -> inp.copyTo(out) } }
            val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
            val attrs = PrintAttributes.Builder()
                .setMediaSize(if (landscape) PrintAttributes.MediaSize.ISO_A4.asLandscape() else PrintAttributes.MediaSize.ISO_A4)
                .build()
            manager.print(title, object : PrintDocumentAdapter() {
                override fun onLayout(old: PrintAttributes?, next: PrintAttributes?, signal: CancellationSignal, callback: LayoutResultCallback, extras: Bundle?) {
                    if (signal.isCanceled) {
                        callback.onLayoutCancelled()
                        return
                    }
                    callback.onLayoutFinished(
                        PrintDocumentInfo.Builder(title)
                            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                            .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                            .build(),
                        true,
                    )
                }

                override fun onWrite(pages: Array<PageRange>, destination: ParcelFileDescriptor, signal: CancellationSignal, callback: WriteResultCallback) {
                    if (signal.isCanceled) {
                        callback.onWriteCancelled()
                        return
                    }
                    try {
                        staged.inputStream().use { inp ->
                            FileOutputStream(destination.fileDescriptor).use { out -> inp.copyTo(out) }
                        }
                        callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
                    } catch (_: Exception) {
                        callback.onWriteFailed("تعذر طباعة المستند.")
                    }
                }

                override fun onFinish() {
                    staged.delete()
                }
            }, attrs)
            result.success(true)
        } catch (e: Exception) {
            result.error("PRINT_FAILED", e.message ?: "تعذر بدء الطباعة.", null)
        }
    }

    private fun handleSaveToDownloads(call: MethodCall, result: MethodChannel.Result) {
        val transferId = call.argument<String>("transferId") ?: UUID.randomUUID().toString()
        val source: File
        val safeName: String
        val mime: String
        try {
            source = checkedVaultOrExportFile(call.argument<String>("path") ?: throw IllegalArgumentException())
            safeName = NasqoFileSecurityPolicy.sanitizeFileName(call.argument<String>("fileName") ?: source.name, ".bin")
            mime = NasqoFileSecurityPolicy.canonicalMimeForFile(safeName, call.argument<String>("mimeType"))
            if (!hasAvailableStorage(source.length())) {
                result.error("NO_SPACE", "المساحة التخزينية غير كافية للحفظ في التنزيلات.", null)
                return
            }
        } catch (e: Exception) {
            result.error("DOWNLOAD_SAVE_ERROR", e.message ?: "تعذر الحفظ.", null)
            return
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            // API < 29 falls back cleanly to SAF Save As
            handleSaveAsDocument(call, result)
            return
        }

        val cancelFlag = AtomicBoolean(false)
        activeCancellations[transferId] = cancelFlag

        ioExecutor.execute {
            val resolver = activity.contentResolver
            var insertedUri: Uri? = null
            try {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/NASQO-PRO")
                    put(MediaStore.Downloads.IS_PENDING, 1)
                }
                insertedUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("تعذر إنشاء ملف في مجلد التنزيلات.")
                val total = source.length()
                val expectedSha = sha256File(source)
                var copied = 0L
                resolver.openOutputStream(insertedUri, "w")?.use { out ->
                    source.inputStream().use { inp ->
                        val buf = ByteArray(65536)
                        while (true) {
                            if (cancelFlag.get()) throw InterruptedException("CANCELLED")
                            val n = inp.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                            copied += n
                            emitEvent("transferProgress", mapOf(
                                "transferId" to transferId,
                                "bytes" to copied,
                                "totalBytes" to total,
                            ))
                        }
                        out.flush()
                    }
                } ?: throw IllegalStateException("تعذر فتح مجلد التنزيلات للكتابة.")

                val doneValues = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                resolver.update(insertedUri, doneValues, null, null)

                val savedSha = resolver.openInputStream(insertedUri)?.use { sha256Stream(it) }
                if (savedSha == null || !savedSha.contentEquals(expectedSha)) {
                    throw IllegalStateException("فشل التحقق من تطابق بصمة الملف المحفوظ.")
                }
                val finalDisplayName = resolveDisplayName(insertedUri, NasqoFileSecurityPolicy.detectExtension(safeName))
                mainHandler.post {
                    result.success(mapOf(
                        "saved" to true,
                        "cancelled" to false,
                        "fileName" to finalDisplayName,
                        "uri" to insertedUri.toString(),
                        "destination" to "mediastore_downloads",
                    ))
                }
            } catch (_: InterruptedException) {
                insertedUri?.let { runCatching { resolver.delete(it, null, null) } }
                mainHandler.post { result.success(mapOf("saved" to false, "cancelled" to true)) }
            } catch (e: Exception) {
                insertedUri?.let { runCatching { resolver.delete(it, null, null) } }
                mainHandler.post {
                    result.error("DOWNLOAD_SAVE_ERROR", e.message ?: "تعذر حفظ الملف في التنزيلات.", null)
                }
            } finally {
                activeCancellations.remove(transferId)
            }
        }
    }

    private fun handleSaveAsDocument(call: MethodCall, result: MethodChannel.Result) {
        if (pendingActivityResult != null) {
            result.error("BUSY", "توجد نافذة ملفات مفتوحة بالفعل.", null)
            return
        }
        try {
            val source = checkedVaultOrExportFile(call.argument<String>("path") ?: throw IllegalArgumentException())
            val safeName = NasqoFileSecurityPolicy.sanitizeFileName(call.argument<String>("fileName") ?: source.name, ".bin")
            val mime = NasqoFileSecurityPolicy.canonicalMimeForFile(safeName, call.argument<String>("mimeType"))
            pendingSaveSourceFile = source
            pendingSaveTransferId = call.argument<String>("transferId") ?: UUID.randomUUID().toString()
            pendingSaveSha256 = sha256File(source).joinToString("") { "%02x".format(it) }
            pendingRequestCode = REQ_SAVE_AS_DOCUMENT
            pendingActivityResult = result
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = mime
                putExtra(Intent.EXTRA_TITLE, safeName)
            }
            activity.startActivityForResult(intent, REQ_SAVE_AS_DOCUMENT)
        } catch (e: Exception) {
            clearPendingActivity()
            result.error("SAVE_AS_ERROR", e.message ?: "تعذر فتح نافذة الحفظ.", null)
        }
    }

    private fun handleOpenDocuments(call: MethodCall, result: MethodChannel.Result) {
        if (pendingActivityResult != null) {
            result.error("BUSY", "توجد نافذة ملفات مفتوحة بالفعل.", null)
            return
        }
        try {
            val allowMultiple = call.argument<Boolean>("multiple") == true
            val mimeTypes = call.argument<List<String>>("mimeTypes")?.filter { it.isNotEmpty() } ?: listOf("*/*")
            pendingRequestCode = REQ_OPEN_DOCUMENTS
            pendingActivityResult = result
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = if (mimeTypes.size == 1) mimeTypes.first() else "*/*"
                if (mimeTypes.size > 1) {
                    putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
                }
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
            }
            activity.startActivityForResult(intent, REQ_OPEN_DOCUMENTS)
        } catch (e: Exception) {
            clearPendingActivity()
            result.error("OPEN_DOC_ERROR", e.message ?: "تعذر فتح منتقي المستندات.", null)
        }
    }

    private fun handlePickDirectoryTree(result: MethodChannel.Result) {
        if (pendingActivityResult != null) {
            result.error("BUSY", "توجد نافذة ملفات مفتوحة بالفعل.", null)
            return
        }
        try {
            pendingRequestCode = REQ_PICK_TREE
            pendingActivityResult = result
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
            }
            activity.startActivityForResult(intent, REQ_PICK_TREE)
        } catch (e: Exception) {
            clearPendingActivity()
            result.error("TREE_PICK_ERROR", e.message ?: "تعذر فتح منتقي المجلدات.", null)
        }
    }

    private fun handleReleaseDirectoryTree(call: MethodCall, result: MethodChannel.Result) {
        val rawUri = call.argument<String>("uri") ?: ""
        if (rawUri.isNotEmpty()) {
            runCatching {
                activity.contentResolver.releasePersistableUriPermission(
                    Uri.parse(rawUri),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            }
        }
        result.success(true)
    }

    private fun handleListStorageDestinations(result: MethodChannel.Result) {
        val destinations = mutableListOf<Map<String, Any?>>()
        val internalStat = StatFs(vaultRoot.absolutePath)
        destinations.add(mapOf(
            "id" to "mediastore-downloads",
            "kind" to "mediastore_downloads",
            "labelAr" to "تنزيلات الجهاز (Downloads/NASQO-PRO)",
            "labelEn" to "Device Downloads (NASQO-PRO)",
            "writable" to true,
            "available" to true,
            "freeBytes" to internalStat.availableBytes,
            "totalBytes" to internalStat.totalBytes,
        ))
        destinations.add(mapOf(
            "id" to "saf-picker",
            "kind" to "saf_save_as",
            "labelAr" to "اختيار وجهة عبر مدير الملفات (SAF / Drive / USB)",
            "labelEn" to "System File Picker (SAF / Drive / USB)",
            "writable" to true,
            "available" to true,
        ))

        val storageManager = activity.getSystemService(Context.STORAGE_SERVICE) as StorageManager
        for (vol in storageManager.storageVolumes) {
            if (vol.isPrimary) continue
            val desc = vol.getDescription(activity) ?: "وحدة تخزين خارجية"
            destinations.add(mapOf(
                "id" to "volume-${vol.uuid ?: desc.hashCode()}",
                "kind" to "external_volume",
                "labelAr" to "$desc (${if (vol.isRemovable) "خارجي / USB / SD" else "تخزين"})",
                "labelEn" to desc,
                "state" to vol.state,
                "removable" to vol.isRemovable,
                "available" to (vol.state == Environment.MEDIA_MOUNTED),
                "writable" to false, // Requires SAF tree authorization
            ))
        }

        val persisted = activity.contentResolver.persistedUriPermissions
        for (perm in persisted) {
            val uri = perm.uri
            val accessible = runCatching {
                val docId = DocumentsContract.getTreeDocumentId(uri)
                val docUri = DocumentsContract.buildDocumentUriUsingTree(uri, docId)
                activity.contentResolver.query(docUri, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { it.moveToFirst() } == true
            }.getOrDefault(false)
            destinations.add(mapOf(
                "id" to uri.toString(),
                "kind" to "saf_tree",
                "uri" to uri.toString(),
                "labelAr" to (uri.lastPathSegment ?: "مجلد محفوظ"),
                "labelEn" to (uri.lastPathSegment ?: "Saved Folder"),
                "writable" to (perm.isWritePermission && accessible),
                "available" to accessible,
                "revoked" to !accessible,
            ))
        }
        result.success(destinations)
    }

    private fun handleSaveToDirectoryTree(call: MethodCall, result: MethodChannel.Result) {
        val transferId = call.argument<String>("transferId") ?: UUID.randomUUID().toString()
        val treeRaw = call.argument<String>("treeUri") ?: ""
        if (treeRaw.isEmpty()) {
            result.error("INVALID_URI", "وجهة المجلد غير صالحة.", null)
            return
        }
        ioExecutor.execute {
            try {
                val source = checkedVaultOrExportFile(call.argument<String>("path") ?: throw IllegalArgumentException())
                val safeName = NasqoFileSecurityPolicy.sanitizeFileName(call.argument<String>("fileName") ?: source.name, ".bin")
                val mime = NasqoFileSecurityPolicy.canonicalMimeForFile(safeName, call.argument<String>("mimeType"))
                val treeUri = Uri.parse(treeRaw)
                val docId = DocumentsContract.getTreeDocumentId(treeUri)
                val parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                val created = DocumentsContract.createDocument(activity.contentResolver, parentUri, mime, safeName)
                    ?: throw IllegalStateException("تعذر إنشاء الملف في المجلد المحدد.")
                val expectedSha = sha256File(source)
                activity.contentResolver.openOutputStream(created, "w")?.use { out ->
                    source.inputStream().use { inp -> inp.copyTo(out) }
                } ?: throw IllegalStateException("تعذر الكتابة إلى المجلد المحدد.")
                val savedSha = activity.contentResolver.openInputStream(created)?.use { sha256Stream(it) }
                if (savedSha == null || !savedSha.contentEquals(expectedSha)) {
                    throw IllegalStateException("فشل التحقق من تكامل الملف المحفوظ.")
                }
                emitEvent("transferProgress", mapOf("transferId" to transferId, "bytes" to source.length(), "totalBytes" to source.length()))
                mainHandler.post {
                    result.success(mapOf("saved" to true, "uri" to created.toString(), "fileName" to safeName))
                }
            } catch (e: SecurityException) {
                mainHandler.post {
                    result.error("PERMISSION_REVOKED", "تم سحب صلاحية الوصول للمجلد؛ أعد تحديده عبر مدير الملفات.", null)
                }
            } catch (e: Exception) {
                mainHandler.post {
                    result.error("TREE_SAVE_ERROR", e.message ?: "تعذر الحفظ في المجلد المحدد.", null)
                }
            }
        }
    }

    private fun handleAuthorizedDownload(call: MethodCall, result: MethodChannel.Result) {
        val transferId = call.argument<String>("transferId") ?: UUID.randomUUID().toString()
        val rawUrl = call.argument<String>("url") ?: ""
        val requestedName = call.argument<String>("fileName") ?: ""
        val expectedShaHex = call.argument<String>("expectedSha256")?.lowercase()?.trim()

        if (!NasqoFileSecurityPolicy.allowsHttpsDownloadUrl(rawUrl)) {
            result.error("INVALID_URL", "يُسمح فقط بروابط HTTPS العامة والموثوقة دون بيانات اعتماد.", null)
            return
        }

        val cancelFlag = AtomicBoolean(false)
        activeCancellations[transferId] = cancelFlag

        ioExecutor.execute {
            val partFile = File(stagingRoot, "dl-$transferId.part")
            try {
                var currentUrl = rawUrl
                var conn: HttpURLConnection? = null
                var attempts = 0
                while (true) {
                    if (cancelFlag.get()) throw InterruptedException("CANCELLED")
                    var hops = 0
                    while (true) {
                        val parsed = URL(currentUrl)
                        val addresses = InetAddress.getAllByName(parsed.host)
                        if (addresses.isEmpty() || addresses.any { !NasqoFileSecurityPolicy.isPublicRoutableAddress(it) }) {
                            throw SecurityException("تم حظر العنوان الشبكي لأنه داخلي أو غير مصرح به.")
                        }
                        val opened = (parsed.openConnection() as HttpURLConnection).apply {
                            instanceFollowRedirects = false
                            connectTimeout = 15_000
                            readTimeout = 30_000
                            requestMethod = "GET"
                        }
                        val code = opened.responseCode
                        if (code in 300..399) {
                            val loc = opened.getHeaderField("Location")
                            opened.disconnect()
                            if (loc == null || hops >= 3) {
                                throw SecurityException("تجاوز التحميل الحد الأقصى للتحويلات.")
                            }
                            val nextUrl = URL(parsed, loc).toString()
                            if (!NasqoFileSecurityPolicy.allowsHttpsDownloadUrl(nextUrl)) {
                                throw SecurityException("تم رفض التحويل إلى رابط غير HTTPS أو غير مصرح به.")
                            }
                            currentUrl = nextUrl
                            hops++
                            continue
                        }
                        if (code in 500..599 && attempts < 2) {
                            opened.disconnect()
                            attempts++
                            Thread.sleep(500L * attempts)
                            break
                        }
                        if (code !in 200..299) {
                            opened.disconnect()
                            throw IllegalStateException("رفض الخادم التنزيل (HTTP $code).")
                        }
                        conn = opened
                        break
                    }
                    if (conn != null) break
                }

                val activeConn = conn!!
                try {
                    val contentLen = activeConn.contentLengthLong
                    val rawDisp = activeConn.getHeaderField("Content-Disposition") ?: ""
                    val dispName = Regex("filename=\"?([^\";]+)\"?").find(rawDisp)?.groupValues?.getOrNull(1)
                    val urlTail = URL(currentUrl).path.substringAfterLast('/')
                    val safeName = NasqoFileSecurityPolicy.sanitizeFileName(
                        requestedName.ifEmpty { dispName ?: urlTail.ifEmpty { "download.bin" } },
                        ".bin",
                    )
                    val mime = activeConn.contentType ?: "application/octet-stream"
                    if (!NasqoFileSecurityPolicy.isSupportedMimeAndFile(safeName, mime)) {
                        throw IllegalArgumentException("صيغة الملف البعيد غير مدعومة ($safeName).")
                    }
                    val maxAllowed = NasqoFileSecurityPolicy.maxBytesForExtension(NasqoFileSecurityPolicy.detectExtension(safeName))
                    if (contentLen > maxAllowed) {
                        throw IllegalArgumentException("حجم الملف البعيد يتجاوز الحد المسموح.")
                    }
                    if (!hasAvailableStorage(if (contentLen > 0) contentLen else 1024L * 1024L)) {
                        throw IllegalStateException("المساحة التخزينية غير كافية.")
                    }
                    val sha = MessageDigest.getInstance("SHA-256")
                    var total = 0L
                    activeConn.inputStream.use { inp ->
                        FileOutputStream(partFile).use { out ->
                            val buf = ByteArray(65536)
                            while (true) {
                                if (cancelFlag.get()) throw InterruptedException("CANCELLED")
                                val n = inp.read(buf)
                                if (n < 0) break
                                total += n
                                if (total > maxAllowed) throw IllegalArgumentException("تجاوز حجم التنزيل الحد الأقصى.")
                                sha.update(buf, 0, n)
                                out.write(buf, 0, n)
                                emitEvent("transferProgress", mapOf(
                                    "transferId" to transferId,
                                    "bytes" to total,
                                    "totalBytes" to contentLen,
                                ))
                            }
                            out.fd.sync()
                        }
                    }
                    val actualSha = sha.digest().joinToString("") { "%02x".format(it) }
                    if (!expectedShaHex.isNullOrEmpty() && actualSha != expectedShaHex) {
                        throw IllegalStateException("بصمة SHA-256 للملف المنزل لا تطابق البصمة المتوقعة.")
                    }
                    val inspectBytes = partFile.readBytes()
                    val safetyError = NasqoFileSecurityPolicy.validateContentSafety(inspectBytes, safeName)
                    if (safetyError != null) throw IllegalArgumentException(safetyError)

                    val id = UUID.randomUUID().toString()
                    val destDir = File(File(vaultRoot, "downloads"), id).apply { mkdirs() }
                    val finalFile = File(destDir, safeName)
                    if (!partFile.renameTo(finalFile)) {
                        partFile.copyTo(finalFile, overwrite = true)
                        partFile.delete()
                    }
                    val canonicalMime = NasqoFileSecurityPolicy.canonicalMimeForFile(safeName, mime)
                    mainHandler.post {
                        result.success(mapOf(
                            "id" to id,
                            "ok" to true,
                            "cancelled" to false,
                            "fileName" to safeName,
                            "mimeType" to canonicalMime,
                            "sizeBytes" to total,
                            "sha256" to actualSha,
                            "vaultPath" to finalFile.absolutePath,
                        ))
                    }
                } finally {
                    activeConn.disconnect()
                }
            } catch (_: InterruptedException) {
                partFile.delete()
                mainHandler.post { result.success(mapOf("ok" to false, "cancelled" to true)) }
            } catch (e: Exception) {
                partFile.delete()
                mainHandler.post {
                    result.error("REMOTE_DOWNLOAD_FAILED", e.message ?: "فشل التنزيل المصرح به.", null)
                }
            } finally {
                activeCancellations.remove(transferId)
            }
        }
    }

    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQ_OPEN_DOCUMENTS && requestCode != REQ_SAVE_AS_DOCUMENT && requestCode != REQ_PICK_TREE) {
            return false
        }
        val callback = pendingActivityResult ?: return true
        val sourceFile = pendingSaveSourceFile
        val transferId = pendingSaveTransferId
        val expectedShaHex = pendingSaveSha256
        clearPendingActivity()

        if (resultCode != Activity.RESULT_OK || data == null) {
            if (requestCode == REQ_SAVE_AS_DOCUMENT) {
                callback.success(mapOf("saved" to false, "cancelled" to true))
            } else {
                callback.success(null)
            }
            return true
        }

        if (requestCode == REQ_PICK_TREE) {
            val treeUri = data.data
            if (treeUri == null) {
                callback.success(null)
                return true
            }
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            runCatching { activity.contentResolver.takePersistableUriPermission(treeUri, flags) }
            callback.success(mapOf(
                "uri" to treeUri.toString(),
                "label" to (treeUri.lastPathSegment ?: "مجلد خارجي"),
            ))
            return true
        }

        if (requestCode == REQ_SAVE_AS_DOCUMENT) {
            val uri = data.data
            val file = sourceFile
            if (uri == null || file == null) {
                callback.success(mapOf("saved" to false, "cancelled" to true))
                return true
            }
            ioExecutor.execute {
                try {
                    val total = file.length()
                    var copied = 0L
                    activity.contentResolver.openOutputStream(uri, "w")?.use { out ->
                        file.inputStream().use { inp ->
                            val buf = ByteArray(65536)
                            while (true) {
                                val n = inp.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n)
                                copied += n
                                if (transferId != null) {
                                    emitEvent("transferProgress", mapOf("transferId" to transferId, "bytes" to copied, "totalBytes" to total))
                                }
                            }
                            out.flush()
                        }
                    } ?: throw IllegalStateException("تعذر فتح الوجهة للكتابة.")
                    val savedSha = activity.contentResolver.openInputStream(uri)?.use {
                        sha256Stream(it).joinToString("") { b -> "%02x".format(b) }
                    }
                    if (expectedShaHex != null && savedSha != null && savedSha != expectedShaHex) {
                        throw IllegalStateException("فشل التحقق من سلامة الملف المحفوظ.")
                    }
                    val savedName = resolveDisplayName(uri, NasqoFileSecurityPolicy.detectExtension(file.name))
                    mainHandler.post {
                        callback.success(mapOf(
                            "saved" to true,
                            "cancelled" to false,
                            "uri" to uri.toString(),
                            "fileName" to savedName,
                        ))
                    }
                } catch (_: SecurityException) {
                    mainHandler.post {
                        callback.error("PERMISSION_REVOKED", "انتهت صلاحية الوصول إلى الوجهة المحددة.", null)
                    }
                } catch (e: Exception) {
                    mainHandler.post {
                        callback.error("SAVE_AS_FAILED", e.message ?: "تعذر حفظ الملف.", null)
                    }
                }
            }
            return true
        }

        // REQ_OPEN_DOCUMENTS
        val uris = mutableListOf<Uri>()
        data.data?.let { uris.add(it) }
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
        }
        if (uris.isEmpty()) {
            callback.success(emptyList<Map<String, Any?>>())
            return true
        }
        ioExecutor.execute {
            val list = uris.take(20).map { ingestContentUri(it, "picked", null, "saf_picker") }
            mainHandler.post { callback.success(list) }
        }
        return true
    }

    private fun clearPendingActivity() {
        pendingActivityResult = null
        pendingRequestCode = 0
        pendingSaveSourceFile = null
        pendingSaveTransferId = null
        pendingSaveSha256 = null
    }

    private fun sha256File(file: File): ByteArray = file.inputStream().use { sha256Stream(it) }

    private fun sha256Stream(inp: InputStream): ByteArray {
        val sha = MessageDigest.getInstance("SHA-256")
        val buf = ByteArray(65536)
        while (true) {
            val n = inp.read(buf)
            if (n < 0) break
            sha.update(buf, 0, n)
        }
        return sha.digest()
    }

    private fun dirSize(dir: File): Long {
        if (!dir.exists()) return 0L
        var total = 0L
        dir.walkTopDown().forEach { if (it.isFile) total += it.length() }
        return total
    }
}
