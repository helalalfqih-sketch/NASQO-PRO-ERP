package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import java.io.File;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONObject;

/** Debug-only destination. Never opens a hardware handle or accounting database. */
public final class QueueTest {
    private static void check(boolean ok, String reason) {
        if(!ok) throw new AssertionError(reason);
    }
    private static final class Sink implements PrinterProfiles.Manufacturer {
        final AtomicInteger writes = new AtomicInteger();
        volatile String mode = "ok";
        public String key(){return "qa-sink";}
        public void validate(JSONObject p) throws Exception {
            check(p.getString("protocol").equals("pdf"),"protocol");
        }
        public void close(){}
        public JSONArray discover(PrintControl c){return new JSONArray();}
        public void send(JSONObject profile,File payload,PrintControl c) throws Exception {
            PrintFiles.validatePdf(payload);
            if(mode.equals("failure")) throw new IOException("DISCONNECTED");
            if(mode.equals("wait")) {
                while(!c.cancelled()) Thread.sleep(20);
                c.check();
            }
            c.starting();
            writes.incrementAndGet();
            if(mode.equals("partial")) throw new IOException("PARTIAL");
        }
    }

    static JSONObject request(PrintEngine engine,String command,JSONObject data) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> value=new AtomicReference<>(),error=new AtomicReference<>();
        engine.request(new JSONObject().put("command",command).put("data",data).toString(),(v,e)->{
            value.set(v);error.set(e);done.countDown();
        });
        check(done.await(15,TimeUnit.SECONDS),"callback");
        check(error.get()==null,command+" error "+error.get());
        return new JSONObject(value.get());
    }

    static void await(PrintStore store,String id,String state) throws Exception {
        for(int i=0;i<300;i++){
            if(store.job(id).getString("state").equals(state))return;
            Thread.sleep(40);
        }
        throw new AssertionError("expected "+state+" got "+store.job(id).getString("state"));
    }

    static JSONObject document(String id) throws Exception {
        return new JSONObject().put("automatic",false).put("document",new JSONObject()
            .put("id",id).put("kind","sale").put("number","123").put("title","فاتورة")
            .put("currency","ريال").put("total","1024.25"));
    }

    private static String enqueue(PrintEngine engine,String id) throws Exception {
        JSONObject result=request(engine,"enqueue",document(id));
        check(!result.getBoolean("duplicate"),"unexpected duplicate");
        return result.getJSONArray("jobs").getJSONObject(0).getString("id");
    }

    public static void run(Activity a) throws Exception {
        Sink sink=new Sink();
        PrintEngine engine=new PrintEngine(a,sink);
        try {
            request(engine,"status",new JSONObject());
            PrintStore s=PrintQueue.get(a).store();
            check(s.status("main").getJSONArray("profiles").length()==0,"requires isolated emulator");
            JSONObject p=new JSONObject().put("id","").put("name","QA")
                .put("header","").put("footer","").put("logo",false).put("branchId","main")
                .put("address","").put("port",0).put("path","").put("protocol","pdf")
                .put("paper","80").put("widthMm",80).put("heightMm",0).put("dots",576)
                .put("code","none").put("dpi",203).put("transport","sdk").put("sdkId",sink.key());
            s.save(p);
            s.bind("main","sale",p.getString("id"),false);
            check(s.route("main","sale",true)==null,"automatic default");
            check(s.route("other","sale",false)==null,"branch");
            for(String t:new String[]{"tcp","direct","ipp","system","usb"}){
                try {
                    PrintEngine.allowRoute(new JSONObject(p.toString()).put("transport",t),"sale",true);
                    throw new AssertionError("unsafe automatic route "+t);
                }catch(IOException expected){ check("PROFILE".equals(expected.getMessage()),"safety"); }
            }
            String id=enqueue(engine,"sale1");
            await(s,id,"submitted");
            check(request(engine,"enqueue",document("sale1")).getBoolean("duplicate"),"replayed");
            check(sink.writes.get()==1,"copy count");
            JSONObject preview=request(engine,"preview",new JSONObject().put("id",id).put("page",0));
            check(preview.getString("preview").startsWith("iVBOR") && preview.getInt("pages")==1,"preview");
            sink.mode="failure";
            String failure=enqueue(engine,"sale2");
            await(s,failure,"failed");
            sink.mode="ok";
            request(engine,"retry",new JSONObject().put("id",failure));
            await(s,failure,"submitted");
            check(s.job(failure).getInt("attempts")==2 && sink.writes.get()==2,"retry");
            sink.mode="partial";
            String partial=enqueue(engine,"sale3");
            await(s,partial,"uncertain");
            check(request(engine,"enqueue",document("sale3")).getBoolean("duplicate"),"uncertain replay");
            sink.mode="wait";
            String wait=enqueue(engine,"sale4");
            await(s,wait,"rendering");
            request(engine,"cancel",new JSONObject().put("id",wait));
            await(s,wait,"cancelled");
            check(sink.writes.get()==3,"write after cancellation");
            s.prepareReplacement();
            s.finishReplacement(false);
            check(s.retained(s.job(id).getString("digest")),"aborted restore");
            s.prepareReplacement();
            s.finishReplacement(true);
            check(s.next()==null && !s.file(id,".pdf").exists() && s.route("main","sale",false)==null,"isolation");
            s.remove(p.getString("id"));
            // Reopen a real SQLite spool with all interrupted transitions represented.
            File root=new File(a.getCacheDir(),"restart-"+UUID.randomUUID());
            String first=UUID.randomUUID().toString(),second=UUID.randomUUID().toString();
            try(PrintStore db=new PrintStore(root)){
                db.enqueue(first,"sale",p,"started",true,null);
                db.change(first,"queued","rendering","");
                db.change(first,"rendering","sending","");
                db.enqueue(second,"sale",p,"safe",true,null);
                db.change(second,"queued","rendering","");
            }
            try(PrintStore db=new PrintStore(root)){
                check("uncertain".equals(db.job(first).getString("state")) && second.equals(db.next()),"recovery");
                check(db.seen("started") && db.seen("safe"),"tombstone");
                db.change(second,"queued","cancelled","CANCELLED");
                String failed=UUID.randomUUID().toString(),copy=UUID.randomUUID().toString();
                db.enqueue(failed,"sale",p,"dup",true,null);
                db.change(failed,"queued","failed","DENIED");
                db.enqueue(copy,"sale",p,"dup",false,null);
                db.change(copy,"queued","uncertain","PARTIAL");
                try { db.retry(failed);throw new AssertionError("superseded retry"); }
                catch(IOException expected){check("SUPERSEDED".equals(expected.getMessage()),"retry reason");}
                check(db.needsHistoryAction("dup",p,null),"explicit reprint guard");
                check(!db.needsHistoryAction("dup",new JSONObject(p.toString()).put("name","other"),null),"changed route");
                check(!db.needsHistoryAction("dup",p,"revised"),"fresh revision after confirmation");
                db.prepareReplacement();
            }
            try(PrintStore db=new PrintStore(root)){
                check(!db.replacing() && !db.seen("started"),"interrupted replacement");
            }
            // Isolated emulator only. Device has no attached printer. Persist a target
            // so the next process exercises the real bridge, render and disconnect path.
            JSONObject unplugged=new JSONObject(p.toString()).put("id","").put("transport","usb")
                .put("name","QA disconnected").put("address","1FC9:2016:d00000000").put("protocol","escpos");
            unplugged.remove("sdkId");
            s.save(unplugged);
            s.bind("main","sale",unplugged.getString("id"),false);
        } finally { a.runOnUiThread(engine::close); }
    }
}
