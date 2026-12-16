package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.content.Context;
import android.graphics.pdf.PdfRenderer;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;

/** The OS owns the chooser and delivery. An accepted submission does not prove paper output. */
public final class SystemPrinter implements PrintTransport {
    private static final ExecutorService COPIES = Executors.newSingleThreadExecutor();
    private final Activity activity;
    public SystemPrinter(Activity activity) { this.activity = activity; }

    @Override public void send(JSONObject profile, File pdf, PrintControl control) throws Exception {
        open("نسقو برو", pdf, control);
    }

    public void open(String title, File file, PrintControl control) throws Exception {
        control.check();
        CountDownLatch ready=new CountDownLatch(1);
        AtomicReference<PrintManager> service=new AtomicReference<>();
        activity.runOnUiThread(()->{
            try {
                if(!activity.isFinishing() && !activity.isDestroyed() && activity.hasWindowFocus())
                    service.set((PrintManager) activity.getSystemService(Context.PRINT_SERVICE));
            } catch(RuntimeException unavailable){ service.set(null); }
            finally { ready.countDown(); }
        });
        if(!ready.await(5,TimeUnit.SECONDS) || service.get()==null) throw new IOException("FOREGROUND");
        // Keep an open descriptor, not a pathname that can be purged after the chooser opens.
        FileInputStream input=new FileInputStream(file);
        final int count;
        try (PdfRenderer pdf=new PdfRenderer(ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY))){
            count=pdf.getPageCount();
        } catch(Exception e){ input.close(); throw e; }
        CountDownLatch opened=new CountDownLatch(1);
        AtomicReference<Exception> failure=new AtomicReference<>();
        try { control.starting(); }
        catch(Exception e) { input.close(); throw e; }
        activity.runOnUiThread(()->{
            try {
                if(activity.isFinishing() || activity.isDestroyed() || !activity.hasWindowFocus())
                    throw new IOException("FOREGROUND");
                PrintManager manager=service.get();
                if(manager==null) throw new IOException("UNSUPPORTED");
                control.check();
                PrintJob job=manager.print(title,new PrintDocumentAdapter(){
                    @Override public void onLayout(PrintAttributes old,PrintAttributes next,CancellationSignal signal,
                                                  LayoutResultCallback callback,Bundle extras) {
                        if(signal.isCanceled()){callback.onLayoutCancelled();return;}
                        callback.onLayoutFinished(new PrintDocumentInfo.Builder(title)
                            .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                            .setPageCount(count).build(),false);
                    }
                    @Override public void onWrite(PageRange[] pages,ParcelFileDescriptor out,
                                                  CancellationSignal signal,WriteResultCallback callback){
                        COPIES.execute(()->{
                            try (OutputStream stream=new ParcelFileDescriptor.AutoCloseOutputStream(out)) {
                                input.getChannel().position(0);
                                byte[] buffer=new byte[32768];
                                for(int n; (n=input.read(buffer))!=-1;){
                                    if(signal.isCanceled()){callback.onWriteCancelled();return;}
                                    stream.write(buffer,0,n);
                                }
                                stream.flush();
                            } catch(Exception e){callback.onWriteFailed("تعذر تسليم ملف الطباعة");return;}
                            // The spooler selects requested pages from this complete, pre-rendered PDF.
                            callback.onWriteFinished(new PageRange[]{PageRange.ALL_PAGES});
                        });
                    }
                    @Override public void onFinish(){try { input.close(); }catch(IOException ignored){}}
                },null);
                if(job==null) throw new IOException("SYSTEM");
            } catch(Exception e){
                try { input.close(); }catch(IOException ignored){}
                failure.set(e);
            } finally {opened.countDown();}
        });
        if(!opened.await(20,TimeUnit.SECONDS)) {control.cancel();throw new IOException("TIMEOUT");}
        if(failure.get()!=null) throw failure.get();
    }
}
