package com.indexesstore.nasqo_pro_erp.printing;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.UUID;
import org.json.JSONObject;

/** All files originate from the private spool or MainActivity.checkedDocument. */
final class PrintFiles {
    static final int MAX_PDF=16*1024*1024;
    private static final int MAX_SOURCE=1024*1024;

    static String fingerprint(String key, File report) throws Exception {
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        digest.update(key.getBytes(StandardCharsets.UTF_8));
        if(report!=null){
            if(report.length()>MAX_PDF) throw new IOException("SIZE");
            try(FileInputStream in=new FileInputStream(report)){
                byte[] buf=new byte[32768];
                for(int n; (n=in.read(buf))!=-1;) digest.update(buf,0,n);
            }
        }
        return Base64.encodeToString(digest.digest(),Base64.NO_WRAP);
    }

    static void stage(PrintStore store,JSONObject profile,String kind,String digest,boolean original,
                      JSONObject document,File source) throws Exception {
        String id=UUID.randomUUID().toString();
        boolean pdf=source!=null && source.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".pdf");
        File part=store.file(id,".part"), file=store.file(id,pdf?".pdf":".json");
        int limit=pdf?MAX_PDF:MAX_SOURCE;
        byte[] json=source==null?document.toString().getBytes(StandardCharsets.UTF_8):null;
        long expected=source==null?json.length:source.length();
        if(expected<=0 || expected>limit) throw new IOException("SIZE");
        store.ensureCapacity(expected);
        boolean committed=false;
        try{
            try(InputStream in=source==null?new ByteArrayInputStream(json):new FileInputStream(source);
                FileOutputStream out=new FileOutputStream(part)){
                byte[] buf=new byte[32768];
                int bytes=0;
                for(int n;(n=in.read(buf))!=-1;){
                    if((bytes+=n)>limit) throw new IOException("SIZE");
                    out.write(buf,0,n);
                }
                if(bytes!=expected) throw new IOException("STORAGE");
                out.getFD().sync();
            }
            if(!part.renameTo(file)) throw new IOException("STORAGE");
            store.enqueue(id,kind,profile,digest,original,document==null || kind.equals("test")
                    ? null : fingerprint(document.toString(),null));
            committed=true;
        }finally{
            part.delete();
            if(!committed) file.delete();
        }
    }

    static File source(PrintStore s,String id) throws IOException {
        File pdf=s.file(id,".pdf");
        if(pdf.isFile()) return pdf;
        File json=s.file(id,".json");
        if(!json.isFile()) throw new IOException("MISSING");
        return json;
    }

    static File render(PrintStore store,String id,ReceiptRenderer renderer,JSONObject profile,
                       PrintControl ctrl) throws Exception {
        File source=source(store,id);
        if(source.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")) return source;
        if(source.length()>MAX_SOURCE) throw new IOException("SIZE");
        byte[] bytes=new byte[(int)source.length()];
        try(DataInputStream input=new DataInputStream(new FileInputStream(source))){ input.readFully(bytes); }
        File part=store.file(id,".part"),pdf=store.file(id,".pdf");
        try{
            renderer.render(profile,new JSONObject(new String(bytes,StandardCharsets.UTF_8)),part,ctrl);
            ctrl.check();
            if(part.length()<1 || part.length()>MAX_PDF) throw new IOException("SIZE");
            try(RandomAccessFile f=new RandomAccessFile(part,"rw")){ f.getFD().sync(); }
            synchronized(store){
                store.ensureDisk(part.length());
                if(!part.renameTo(pdf)) throw new IOException("STORAGE");
                source.delete();
            }
            return pdf;
        } finally { part.delete(); }
    }

    static void validatePdf(File file) throws Exception {
        try(PdfRenderer reader=new PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY))){
            if(reader.getPageCount()<1 || reader.getPageCount()>48) throw new IOException("SIZE");
            for(int i=0;i<reader.getPageCount();i++) {
                try(PdfRenderer.Page page=reader.openPage(i)){
                    if(page.getWidth()<1 || page.getHeight()<1 || page.getWidth()>4096 || page.getHeight()>4096)
                        throw new IOException("PAGE");
                }
            }
        }
    }

    static JSONObject preview(File file,int index,JSONObject response) throws Exception {
        try(PdfRenderer reader=new PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY))){
            if(index<0 || index>=reader.getPageCount()) throw new IOException("PAGE");
            try(PdfRenderer.Page page=reader.openPage(index)){
                double scale=Math.min(800.0/page.getWidth(),1600.0/page.getHeight());
                Bitmap image=Bitmap.createBitmap(Math.max(1,(int)(page.getWidth()*scale)),
                        Math.max(1,(int)(page.getHeight()*scale)),Bitmap.Config.ARGB_8888);
                try{
                    image.eraseColor(Color.WHITE);
                    page.render(image,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    ByteArrayOutputStream png=new ByteArrayOutputStream();
                    if(!image.compress(Bitmap.CompressFormat.PNG,100,png) || png.size()>1536*1024)
                        throw new IOException("SIZE");
                    return response.put("pages",reader.getPageCount()).put("preview",
                            Base64.encodeToString(png.toByteArray(),Base64.NO_WRAP));
                } finally { image.recycle(); }
            }
        }
    }
}
