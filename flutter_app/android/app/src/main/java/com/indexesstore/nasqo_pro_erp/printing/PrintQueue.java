package com.indexesstore.nasqo_pro_erp.printing;

import android.content.Context;
import java.io.File;
import java.io.IOException;
import java.util.concurrent.*;
import org.json.JSONObject;

/** One process writer. Cancellations never race a second sender across activity replacement. */
final class PrintQueue {
    private static final ScheduledExecutorService TIMER=Executors.newSingleThreadScheduledExecutor();
    private static final ExecutorService WORKER=Executors.newSingleThreadExecutor();
    private static PrintQueue instance;
    private final PrintStore store;
    private final ReceiptRenderer renderer;
    private String current;
    private PrintControl running;
    private PrinterProfiles owner;

    static synchronized PrintQueue get(Context c) throws Exception {
        if(instance==null) instance=new PrintQueue(c.getApplicationContext());
        return instance;
    }
    private PrintQueue(Context c) throws Exception {
        store=new PrintStore(c);
        renderer=new ReceiptRenderer(c);
    }
    PrintStore store(){ return store; }

    synchronized void connect(PrinterProfiles active) {
        owner=active;
        wake();
    }
    synchronized void disconnect(PrinterProfiles active) {
        if(owner==active){
            owner=null;
            if(running!=null) running.cancel();
        }
    }
    void wake(){ WORKER.execute(this::drain); }
    synchronized void cancel(String id) throws Exception {
        if(id.equals(current)){
            running.cancel();
        }else{
            store.change(id,"queued","cancelled","CANCELLED");
        }
    }

    static String reason(Exception e) {
        String code=e.getMessage();
        return e instanceof IOException && code!=null && code.matches("[A-Z_]{2,48}")?code:"UNAVAILABLE";
    }

    private void drain() {
        while(true){
            final PrinterProfiles active;
            final String id;
            final PrintControl ctrl;
            synchronized(this){
                active=owner;
                if(active==null || (id=store.next())==null) return;
                try { store.change(id,"queued","rendering",""); }
                catch(Exception e){ return; }
                current=id;
                running=ctrl=new PrintControl(()->store.change(id,"rendering","sending",""));
            }
            ScheduledFuture<?> watchdog=TIMER.schedule(ctrl::cancel,120,TimeUnit.SECONDS);
            File raw=store.file(id,".bin");
            try {
                JSONObject job=store.job(id);
                JSONObject p=job.getJSONObject("profile");
                PrintTransport transport=active.validate(p);
                File pdf=PrintFiles.render(store,id,renderer,p,ctrl);
                boolean raster=!"pdf".equals(p.getString("protocol"));
                if(raster) {
                    JSONObject encProfile = new JSONObject(p.toString());
                    String jobKind = job.optString("kind", "");
                    if ("test".equals(jobKind) || "label".equals(jobKind) || "report".equals(jobKind)) {
                        encProfile.put("_suppressDrawer", true);
                    }
                    RasterProtocols.encode(encProfile,pdf,raw,ctrl);
                }
                ctrl.check();
                transport.send(p,raster?raw:pdf,ctrl);
                if(!ctrl.started()) throw new IOException("PROTOCOL");
                ctrl.check();
                store.change(id,"sending","submitted","");
            }catch(Exception e){
                boolean emitted=ctrl.started();
                String state=emitted?"uncertain":ctrl.cancelled()?"cancelled":"failed";
                try { store.change(id,emitted?"sending":"rendering",state,reason(e)); }
                catch(Exception unavailable) { return; } // disk state will be resolved on cold restart
            }finally{
                watchdog.cancel(false);
                raw.delete();
                synchronized(this){ running=null; current=null; }
            }
        }
    }
}
