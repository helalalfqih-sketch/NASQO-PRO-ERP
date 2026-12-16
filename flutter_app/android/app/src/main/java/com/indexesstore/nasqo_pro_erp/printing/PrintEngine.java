package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.provider.Settings;
import java.io.File;
import java.io.IOException;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;
import static com.indexesstore.nasqo_pro_erp.printing.PrinterProfiles.*;

/** Single device-side authority. The Flutter host resolves immutable document contents. */
public final class PrintEngine implements AutoCloseable {
    public interface Callback { void finish(String data, String error); }
    private interface Command { String run(PrintQueue queue, PrintControl control) throws Exception; }
    private static final ExecutorService COMMANDS=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,
        new ArrayBlockingQueue<>(20));
    private final Activity activity;
    private final PrinterProfiles profiles;
    private volatile PrintQueue connected;
    private volatile PrintControl active;
    private volatile boolean closed;
    private AlertDialog dialog;

    public PrintEngine(Activity activity,Manufacturer... adapters) {
        this.activity=activity;
        profiles=new PrinterProfiles(activity,adapters);
        submit((q,c)->"", (data,error)->{});
    }

    private void submit(Command task,Callback callback){
        try {
            COMMANDS.execute(()->{
                try {
                    PrintControl c=active=new PrintControl();
                    if(closed) throw new IOException("CANCELLED");
                    if(connected==null){
                        PrintQueue q=PrintQueue.get(activity);
                        synchronized(this) {
                            if(closed) throw new IOException("CANCELLED");
                            connected=q;
                            q.connect(profiles);
                        }
                    }
                    String result=task.run(connected,c);
                    activity.runOnUiThread(()->callback.finish(result,null));
                } catch(Exception e) {
                    String code=PrintQueue.reason(e);
                    activity.runOnUiThread(()->callback.finish(null,code));
                } finally { active=null; }
            });
        } catch(RejectedExecutionException busy) { callback.finish(null,"BUSY"); }
    }

    public boolean permissions(int code,int[] grants){return profiles.local.permissions(code,grants);}

    public void request(String json,Callback result){
        if(json==null || json.length()>1048576){result.finish(null,"SIZE");return;}
        submit((q,c)->dispatch(q,new JSONObject(json),c).toString(),result);
    }

    // The file is checked by MainActivity and is never supplied by WebView code.
    public void report(File source,String name,Callback result) {
        submit((q,c)->{
            PrintStore s=q.store();
            if(s.replacing()) throw new IOException("BUSY");
            JSONObject p=s.route(BRANCH,"report",false);
            if(p==null) {
                profiles.system.open(name,source,c);
                return "preview";
            }
            PrintFiles.validatePdf(source);
            return original(q,p,"report",null,source,false,c)?"queued":"duplicate";
        },result);
    }

    private void confirm(String message,PrintControl c) throws Exception {
        CountDownLatch latch=new CountDownLatch(1);
        AtomicBoolean ok=new AtomicBoolean();
        activity.runOnUiThread(()->{
            try {
                if(closed || activity.isFinishing() || activity.isDestroyed()) { latch.countDown();return; }
                dialog=new AlertDialog.Builder(activity).setTitle("تأكيد الطباعة").setMessage(message)
                    .setPositiveButton("متابعة",(d,which)->ok.set(true)).setNegativeButton("إلغاء",null)
                    .setOnDismissListener(d->latch.countDown()).show();
            } catch(Exception e){ latch.countDown(); }
        });
        if(!latch.await(45,TimeUnit.SECONDS)) {
            activity.runOnUiThread(()->{if(dialog!=null) dialog.dismiss();});
            throw new IOException("TIMEOUT");
        }
        c.check();
        if(!ok.get()) throw new IOException("CANCELLED");
    }

    private String destination(JSONObject p) throws Exception {
        return p.getString("name")+"\n"+p.getString("transport")+" / "+p.getString("protocol")+
            "\n"+p.getString("address")+(p.getInt("port")>0?":"+p.getInt("port"):"")+p.getString("path");
    }

    private static JSONObject sample() throws Exception {
        return new JSONObject().put("kind","test").put("title","اختبار الطباعة").put("code","12345678")
                .put("number","12345678").put("details","نسقو برو");
    }

    static void allowRoute(JSONObject p,String kind,boolean automatic) throws Exception {
        if("label".equals(p.getString("paper")) && !"label".equals(kind)) throw new IOException("PAPER");
        if(automatic) {
            String t=p.getString("transport");
            require(!kind.matches("report|label") && (t.matches("classic|ble|ipps") ||
                (t.equals("usb") && p.getString("address").matches(".*:s[0-9A-F]{32}"))));
        }
    }

    private boolean original(PrintQueue q,JSONObject p,String kind,JSONObject doc,File file,
                             boolean auto,PrintControl c) throws Exception {
        profiles.validate(p);
        allowRoute(p,kind,auto);
        PrintStore s=q.store();
        String key=BRANCH+":"+kind+":"+(doc==null?"":doc.getString("id"));
        if(kind.equals("label")) key+=":"+doc.toString();
        String digest=PrintFiles.fingerprint(key,file);
        boolean seen=s.seen(digest);
        if(seen){
            if(auto || s.needsHistoryAction(digest,p,doc==null?null:PrintFiles.fingerprint(doc.toString(),null))) return false;
            confirm("سبق طلب هذا المستند. هل تريد طلب نسخة أخرى؟\n"+destination(p),c);
        }
        if(p.getString("transport").matches("tcp|direct|ipp"))
            confirm("تحقق من الطابعة والشبكة قبل إرسال المستند دون تشفير.\n"+destination(p),c);
        c.check();
        PrintFiles.stage(s,p,kind,digest,!seen,doc,file);
        q.wake();
        return true;
    }

    private JSONObject preview(PrintStore s,String id,int page,PrintControl c) throws Exception {
        JSONObject response=s.status(BRANCH);
        JSONObject p;
        try { p=s.profile(id); }
        catch(IOException e) {
            JSONObject job=s.job(id);
            File pdf=s.file(id,".pdf");
            if(!pdf.isFile()) {
                if(job.getString("state").matches("rendering|queued")) throw new IOException("BUSY");
                pdf=PrintFiles.render(s,id,new ReceiptRenderer(activity),job.getJSONObject("profile"),c);
            }
            return PrintFiles.preview(pdf,page,response);
        }
        File temp=File.createTempFile("print-sample-", ".pdf", activity.getCacheDir());
        try {
            new ReceiptRenderer(activity).render(p,sample(),temp,c);
            return PrintFiles.preview(temp,page,response);
        } finally { temp.delete(); }
    }

    private JSONObject dispatch(PrintQueue q,JSONObject request,PrintControl c) throws Exception {
        String command=request.getString("command");
        JSONObject d=request.getJSONObject("data");
        PrintStore s=q.store();
        if(command.equals("finishReplacement")) {
            s.finishReplacement(flag(d,"changed"));
            return new JSONObject();
        }
        if(s.replacing()) throw new IOException("BUSY");
        String id=d.optString("id",""), kind=d.optString("kind","");
        JSONObject p;
        switch(command){
            case "prepareReplacement":
                s.prepareReplacement(); return new JSONObject();
            case "status": break;
            case "discover":
                return s.status(BRANCH).put("devices",profiles.discover(text(d,"transport",16),c));
            case "wifiSettings":
                confirm("فتح إعدادات الشبكة لربط الطابعة؟",c);
                CountDownLatch finished=new CountDownLatch(1);
                AtomicBoolean opened=new AtomicBoolean();
                activity.runOnUiThread(()->{
                    try {
                        if(!closed && !c.cancelled()) {
                            activity.startActivity(new Intent(Settings.ACTION_WIFI_SETTINGS));
                            opened.set(true);
                        }
                    }catch(RuntimeException unavailable){ opened.set(false); }
                    finally { finished.countDown(); }
                });
                if(!finished.await(5,TimeUnit.SECONDS) || !opened.get()) {
                    c.cancel();
                    throw new IOException("UNAVAILABLE");
                }
                break;
            case "save":
                p=d.getJSONObject("profile");
                PrintTransport adapter=profiles.validate(p);
                confirm("حفظ وجهة الطباعة على هذا الجهاز؟\n"+destination(p),c);
                if(adapter==profiles.local) profiles.local.obtain(p,c);
                c.check();
                s.save(p);
                break;
            case "remove":
                confirm("إزالة الطابعة وإلغاء تعييناتها الافتراضية؟\n"+destination(s.profile(id)),c);
                s.remove(id);
                break;
            case "route":
                boolean auto=flag(d,"automatic");
                require(kind.matches("sale|purchase|return|voucher|report|label"));
                if(!id.isEmpty()){
                    p=s.profile(id);
                    profiles.validate(p);
                    allowRoute(p,kind,auto);
                    confirm((auto?"طباعة تلقائية بعد الحفظ":"تعيين وجهة افتراضية")+
                        " · "+kind+" · الفرع الرئيسي\n"+destination(p),c);
                } else {
                    require(!auto);
                    JSONObject old=s.route(BRANCH,kind,false);
                    if(old!=null) confirm("إلغاء الطابعة الافتراضية لهذا النوع؟\n"+destination(old),c);
                }
                s.bind(BRANCH,kind,id,auto);
                break;
            case "test":
                p=s.profile(id);
                if(profiles.validate(p)==profiles.local) profiles.local.obtain(p,c);
                PrintFiles.stage(s,p,"test","test:"+id,false,sample(),null);
                q.wake();
                break;
            case "preview": return preview(s,id,number(d,"page",0,47),c);
            case "cancel": q.cancel(id);break;
            case "clear":
                confirm("حذف سجل الطباعة والنسخ المحلية المنتهية؟",c);
                s.clear();break;
            case "retry": case "reprint":
                JSONObject job=s.job(id);
                p=job.getJSONObject("profile");
                JSONObject current=null;
                try { current=s.profile(p.getString("id")); }
                catch(IOException unavailable){ if(!"MISSING".equals(unavailable.getMessage())) throw unavailable; }
                if(current==null || !p.toString().equals(current.toString())) {
                    if(!command.equals("reprint")) throw new IOException("CHANGED");
                    current=s.route(BRANCH,job.getString("kind"),false);
                    if(current==null) throw new IOException("NO_ROUTE");
                    allowRoute(current,job.getString("kind"),false);
                    p=current;
                }
                profiles.validate(p);
                if(command.equals("retry")){
                    require(job.getInt("attempts")<3 && "failed".equals(job.getString("state")));
                    if(p.getString("transport").matches("tcp|direct|ipp"))
                        confirm("تحقق من الشبكة والوجهة قبل إعادة المحاولة.\n"+destination(p),c);
                    s.retry(id);
                } else {
                    require(job.getString("state").matches("submitted|uncertain"));
                    confirm("قد تكون الطابعة استلمت النسخة السابقة. إرسال نسخة إضافية؟ عند استخدام شبكة دون تشفير تحقق من وجهتها.\n"+destination(p),c);
                    PrintFiles.stage(s,p,job.getString("kind"),job.getString("digest"),false,null,PrintFiles.source(s,id));
                }
                q.wake();break;
            case "wanted":
                return new JSONObject().put("wanted",s.route(BRANCH,kind,true)!=null);
            case "enqueue":
                boolean automatic=flag(d,"automatic");
                JSONObject doc=d.getJSONObject("document");
                kind=doc.getString("kind");
                require(kind.matches("sale|purchase|voucher|return|label") && !text(doc,"id",180).isEmpty());
                p=s.route(BRANCH,kind,automatic);
                if(p==null) throw new IOException("NO_ROUTE");
                boolean queued=original(q,p,kind,doc,null,automatic,c);
                return (automatic?new JSONObject():s.status(BRANCH)).put("duplicate",!queued);
            default: throw new IOException("UNSUPPORTED");
        }
        return s.status(BRANCH);
    }

    @Override public synchronized void close(){
        closed=true;
        if(dialog!=null) dialog.dismiss();
        PrintControl c=active;
        if(c!=null) c.cancel();
        if(connected!=null) connected.disconnect(profiles);
        profiles.close();
    }
}
