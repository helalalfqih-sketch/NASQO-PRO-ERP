import com.indexesstore.nasqo_pro_erp.NasqoFileSecurityPolicy;
import java.io.ByteArrayOutputStream;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public class NasqoFileSecurityPolicyTest {
  private static void check(boolean condition, String label) {
    if (!condition) {
      throw new AssertionError("FAILED: " + label);
    }
  }

  private static byte[] buildZip(String entryName, byte[] payload) throws Exception {
    ByteArrayOutputStream baos = new ByteArrayOutputStream();
    try (ZipOutputStream zos = new ZipOutputStream(baos)) {
      ZipEntry entry = new ZipEntry(entryName);
      zos.putNextEntry(entry);
      zos.write(payload);
      zos.closeEntry();
    }
    return baos.toByteArray();
  }

  public static void main(String[] args) throws Exception {
    // 1. Filename sanitization & bidi / traversal / reserved DB names
    String traversed = NasqoFileSecurityPolicy.sanitizeFileName("../../secret/\u202Enasqo_pro_erp.db", ".bin");
    check("external-nasqo_pro_erp.db".equals(traversed), "Reserved DB name must be neutralized: " + traversed);

    String bidi = NasqoFileSecurityPolicy.sanitizeFileName("كشف\u202Egpj.pdf", ".pdf");
    check(!bidi.contains("\u202E") && bidi.endsWith(".pdf"), "Bidi override must be stripped");

    // 2. Collision handling
    Set<String> existing = new HashSet<>();
    existing.add("invoice.pdf");
    existing.add("invoice (1).pdf");
    String unique = NasqoFileSecurityPolicy.resolveCollision("invoice.pdf", existing);
    check("invoice (2).pdf".equals(unique), "Collision should yield invoice (2).pdf, got: " + unique);

    // 3. MIME / Extension alignment
    check(NasqoFileSecurityPolicy.isSupportedMimeAndFile("تقرير_المبيعات.pdf", "application/pdf"), "PDF valid");
    check(!NasqoFileSecurityPolicy.isSupportedMimeAndFile("fake.pdf", "image/png"), "Mismatched MIME rejected");
    check(!NasqoFileSecurityPolicy.isSupportedMimeAndFile("malware.apk", "application/vnd.android.package-archive"), "APK rejected");

    // 4. Magic byte signatures & executable rejection
    check(NasqoFileSecurityPolicy.validateContentSafety("%PDF-1.7\n...".getBytes(StandardCharsets.US_ASCII), "doc.pdf") == null, "Valid PDF accepted");
    check(NasqoFileSecurityPolicy.validateContentSafety("NOT A PDF".getBytes(StandardCharsets.US_ASCII), "doc.pdf") != null, "Spoofed PDF rejected");
    check(NasqoFileSecurityPolicy.validateContentSafety(new byte[]{0x4D, 0x5A, 0x00, 0x01}, "note.txt") != null, "MZ executable masquerading as TXT rejected");

    // 5. XML XXE protection
    String xxe = "<?xml version=\"1.0\"?><!DOCTYPE foo [<!ENTITY bar SYSTEM \"file:///etc/passwd\">]><root>&bar;</root>";
    check(NasqoFileSecurityPolicy.validateContentSafety(xxe.getBytes(StandardCharsets.UTF_8), "data.xml") != null, "XML XXE DOCTYPE/ENTITY rejected");
    String safeXml = "<?xml version=\"1.0\"?><invoice><number>101</number></invoice>";
    check(NasqoFileSecurityPolicy.validateContentSafety(safeXml.getBytes(StandardCharsets.UTF_8), "data.xml") == null, "Safe XML accepted");

    // 6. ZIP-slip & dangerous archive entries
    byte[] zipSlipBytes = buildZip("../../etc/passwd", "x".getBytes(StandardCharsets.UTF_8));
    check(NasqoFileSecurityPolicy.validateContentSafety(zipSlipBytes, "evil.zip") != null, "ZIP-slip path rejected");

    byte[] apkInsideZip = buildZip("payload/evil.apk", "x".getBytes(StandardCharsets.UTF_8));
    check(NasqoFileSecurityPolicy.validateContentSafety(apkInsideZip, "bundle.zip") != null, "Executable inside ZIP rejected");

    byte[] cleanZip = buildZip("docs/readme.txt", "hello nasqo".getBytes(StandardCharsets.UTF_8));
    check(NasqoFileSecurityPolicy.validateContentSafety(cleanZip, "bundle.zip") == null, "Clean ZIP accepted");

    // 7. Private DB isolation & Self-UID reflection
    check(NasqoFileSecurityPolicy.isBlockedAppPrivatePath("/data/user/0/com.indexesstore.nasqo_pro_erp/databases/nasqo_pro_erp.db", "/data/user/0/com.indexesstore.nasqo_pro_erp"), "App DB path blocked");
    check(!NasqoFileSecurityPolicy.isBlockedAppPrivatePath("/data/user/0/com.indexesstore.nasqo_pro_erp/files/nasqo-file-vault/exports/a.pdf", "/data/user/0/com.indexesstore.nasqo_pro_erp"), "Vault export path allowed");
    check(NasqoFileSecurityPolicy.isRejectedSelfOwnedUri(10245, 10245, false), "Self-UID non-export URI rejected");
    check(!NasqoFileSecurityPolicy.isRejectedSelfOwnedUri(1000, 10245, false), "External UID content URI allowed");

    // 8. HTTPS & SSRF private IP protection
    check(NasqoFileSecurityPolicy.allowsHttpsDownloadUrl("https://files.nasqo.example/report.pdf"), "HTTPS URL allowed");
    check(!NasqoFileSecurityPolicy.allowsHttpsDownloadUrl("http://files.nasqo.example/report.pdf"), "Plain HTTP rejected");
    check(!NasqoFileSecurityPolicy.allowsHttpsDownloadUrl("https://localhost/report.pdf"), "Localhost rejected");
    check(!NasqoFileSecurityPolicy.allowsHttpsDownloadUrl("https://user:pass@example.com/a.pdf"), "Credentials in URL rejected");
    check(!NasqoFileSecurityPolicy.isPublicRoutableAddress(InetAddress.getByName("127.0.0.1")), "Loopback blocked");
    check(!NasqoFileSecurityPolicy.isPublicRoutableAddress(InetAddress.getByName("169.254.169.254")), "Metadata IP blocked");
    check(!NasqoFileSecurityPolicy.isPublicRoutableAddress(InetAddress.getByName("10.0.0.5")), "RFC1918 10/8 blocked");
    check(!NasqoFileSecurityPolicy.isPublicRoutableAddress(InetAddress.getByName("192.168.1.10")), "RFC1918 192.168/16 blocked");
    check(NasqoFileSecurityPolicy.isPublicRoutableAddress(InetAddress.getByName("8.8.8.8")), "Public routable IP allowed");

    System.out.println("NasqoFileSecurityPolicyTest passed all assertions.");
  }
}
