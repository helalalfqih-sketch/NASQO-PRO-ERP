package com.indexesstore.nasqo_pro_erp.printing;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import java.io.File;
import java.io.IOException;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;

/** Device-local spool. Never opens the accounting database. Calls serialized by the engine. */
public final class PrintStore implements AutoCloseable {
    private final SQLiteDatabase db;
    private final File root;
    private static final int MAX_ACTIVE = 16;
    private static final int MAX_HISTORY = 100;
    private static final long MAX_STORAGE = 64L * 1024 * 1024;
    private static final String ACTIVE = "('queued','rendering','sending')";
    private static final String FINISHED = "('submitted','uncertain','failed','cancelled')";

    public PrintStore(Context context) throws Exception {
        this(new File(context.getNoBackupFilesDir(), "nasqo-print-v1"));
    }

    PrintStore(File root) throws Exception {
        this.root = root;
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("STORAGE");
        db = SQLiteDatabase.openOrCreateDatabase(new File(root,"queue.db"), null);
        db.execSQL("PRAGMA synchronous=FULL");
        db.setForeignKeyConstraintsEnabled(true);
        db.execSQL("CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, config TEXT NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS routes(branch TEXT,kind TEXT,printer TEXT NOT NULL "
            + "REFERENCES profiles(id) ON DELETE CASCADE,auto INTEGER NOT NULL,PRIMARY KEY(branch,kind))");
        db.execSQL("CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,printer TEXT NOT NULL,config TEXT NOT NULL,"
            + "kind TEXT NOT NULL,digest TEXT NOT NULL,state TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,"
            + "error TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX IF NOT EXISTS jobs_pending ON jobs(state,created)");
        db.execSQL("CREATE TABLE IF NOT EXISTS originals(digest TEXT PRIMARY KEY)");
        db.execSQL("CREATE TABLE IF NOT EXISTS revisions(digest TEXT PRIMARY KEY,hash TEXT NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS replacement(pending INTEGER PRIMARY KEY)");
        if(replacing()) finishReplacement(true);
        // A crash after the durable write marker must never cause another copy.
        db.execSQL("UPDATE jobs SET state='uncertain',error='INTERRUPTED' WHERE state='sending'");
        db.execSQL("UPDATE jobs SET state='queued' WHERE state='rendering'");
        sweep();
    }

    // Never expose one workspace's receipts or automatic defaults in another workspace.
    synchronized boolean replacing() {
        return one("SELECT pending FROM replacement")!=null;
    }

    synchronized void prepareReplacement() throws IOException {
        if(pending() || replacing()) throw new IOException("BUSY");
        db.execSQL("INSERT INTO replacement VALUES(1)");
    }

    synchronized void finishReplacement(boolean replaced) throws IOException {
        if(!replacing()) throw new IOException("CHANGED");
        db.beginTransaction();
        try {
            if(replaced) {
                db.execSQL("DELETE FROM jobs");
                db.execSQL("DELETE FROM originals");
                db.execSQL("DELETE FROM revisions");
                db.execSQL("DELETE FROM routes");
            }
            db.execSQL("DELETE FROM replacement");
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        if(replaced) sweepCompletedFiles();
    }

    File file(String id, String suffix) {
        return new File(root,UUID.fromString(id).toString()+suffix);
    }

    private String one(String sql, String... values) {
        try (Cursor c=db.rawQuery(sql,values)) { return c.moveToFirst()?c.getString(0):null; }
    }

    synchronized void ensureCapacity(long length) throws IOException {
        if (Integer.parseInt(one("SELECT count(*) FROM jobs WHERE state IN "+ACTIVE))>=MAX_ACTIVE)
            throw new IOException("FULL");
        ensureDisk(length);
    }

    synchronized void ensureDisk(long length) throws IOException {
        File[] files=root.listFiles();
        if(files==null) throw new IOException("STORAGE");
        for(File f:files) if(f.getName().endsWith(".pdf") || f.getName().endsWith(".json")) length+=f.length();
        if(length>MAX_STORAGE) throw new IOException("FULL");
    }

    private void sweep() throws IOException {
        File[] files=root.listFiles();
        if(files==null) throw new IOException("STORAGE");
        for(File f:files) {
            String name=f.getName();
            if(!name.matches("[0-9a-f-]{36}\\.(json|pdf|part|bin)")) continue;
            if(name.endsWith(".part") || name.endsWith(".bin") ||
               one("SELECT id FROM jobs WHERE id=?",name.substring(0,36))==null) {
                if(!f.delete() && f.exists()) throw new IOException("STORAGE");
            }
        }
    }

    synchronized void clear() throws IOException {
        db.delete("jobs","state IN "+FINISHED,null);
        // Retain the source digest only, to suppress accidental automated replay.
        sweepCompletedFiles();
    }

    private void sweepCompletedFiles() throws IOException {
        File[] files=root.listFiles();
        if(files==null) throw new IOException("STORAGE");
        for(File f:files) {
            String name=f.getName();
            if(name.matches("[0-9a-f-]{36}\\.(json|pdf)") &&
                one("SELECT id FROM jobs WHERE id=?",name.substring(0,36))==null &&
                !f.delete() && f.exists()) throw new IOException("STORAGE");
        }
    }

    synchronized void save(JSONObject p) throws Exception {
        String id=p.getString("id");
        ContentValues row=new ContentValues();
        if(id.isEmpty()) {
            if(Integer.parseInt(one("SELECT count(*) FROM profiles"))>=32) throw new IOException("FULL");
            id=UUID.randomUUID().toString();
            p.put("id",id);
            row.put("id",id);
            row.put("config",p.toString());
            db.insertOrThrow("profiles",null,row);
        } else {
            if(one("SELECT id FROM jobs WHERE printer=? AND state IN "+ACTIVE,id)!=null) throw new IOException("BUSY");
            row.put("config",p.toString());
            db.beginTransaction();
            try {
                if(db.update("profiles",row,"id=?",new String[]{id})!=1) throw new IOException("MISSING");
                db.execSQL("UPDATE routes SET auto=0 WHERE printer=?",new Object[]{id});
                if ("label".equals(p.getString("paper")))
                    db.delete("routes","printer=? AND kind!='label'",new String[]{id});
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
        }
    }

    synchronized void remove(String id) throws Exception {
        if(one("SELECT id FROM jobs WHERE printer=? AND state IN "+ACTIVE,id)!=null) throw new IOException("BUSY");
        if(db.delete("profiles","id=?",new String[]{id})!=1) throw new IOException("MISSING");
    }

    synchronized JSONObject profile(String id) throws Exception {
        String value=one("SELECT config FROM profiles WHERE id=?",id);
        if(value==null) throw new IOException("MISSING");
        return new JSONObject(value);
    }

    synchronized JSONObject route(String scope, String kind, boolean automatic) throws Exception {
        String id=one("SELECT printer FROM routes WHERE branch=? AND kind=?"+(automatic?" AND auto=1":""),scope,kind);
        return id==null?null:profile(id);
    }

    synchronized void bind(String branch,String kind,String id,boolean auto) {
        if(id.isEmpty()) db.delete("routes","branch=? AND kind=?",new String[]{branch,kind});
        else db.execSQL("INSERT OR REPLACE INTO routes(branch,kind,printer,auto) VALUES(?,?,?,?)",
            new Object[]{branch,kind,id,auto?1:0});
    }

    synchronized boolean seen(String digest) {
        return one("SELECT digest FROM originals WHERE digest=?",digest)!=null;
    }

    synchronized boolean retained(String digest) {
        return one("SELECT id FROM jobs WHERE digest=?",digest)!=null;
    }

    synchronized boolean needsHistoryAction(String digest, JSONObject profile, String revision) {
        if(one("SELECT id FROM jobs WHERE digest=? AND state IN "+ACTIVE,digest)!=null) return true;
        // Allow a changed description or new printer only with fresh native consent.
        if(revision!=null && !revision.equals(one("SELECT hash FROM revisions WHERE digest=?",digest))) return false;
        return one("SELECT id FROM jobs WHERE digest=? AND state IN ('submitted','uncertain') "
            + "AND config=? LIMIT 1",digest,profile.toString())!=null;
    }

    synchronized boolean pending(){
        return one("SELECT id FROM jobs WHERE state IN "+ACTIVE+" LIMIT 1")!=null;
    }

    synchronized void enqueue(String id,String kind,JSONObject profile,String digest,boolean original,String revision) throws Exception {
        db.beginTransaction();
        try {
            if(revision!=null) db.execSQL("INSERT OR REPLACE INTO revisions VALUES(?,?)",new Object[]{digest,revision});
            if(original) db.execSQL("INSERT INTO originals(digest) VALUES(?)",new Object[]{digest});
            if(one("SELECT id FROM jobs WHERE digest=? AND state IN "+ACTIVE,digest)!=null)
                throw new IOException("BUSY");
            db.execSQL("INSERT INTO jobs(id,printer,config,kind,digest,state,created) VALUES(?,?,?,?,?,'queued',?)",
                new Object[]{id,profile.getString("id"),profile.toString(),kind,digest,System.currentTimeMillis()});
            db.execSQL("DELETE FROM jobs WHERE id IN (SELECT id FROM jobs WHERE state IN "+FINISHED+
                " ORDER BY rowid DESC LIMIT -1 OFFSET "+(MAX_HISTORY-MAX_ACTIVE)+")");
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        // Cleanup can be retried at next open. A committed job must keep its bytes.
        try { sweepCompletedFiles(); } catch(IOException ignored) { }
    }

    synchronized String next() {
        return one("SELECT id FROM jobs WHERE state='queued' ORDER BY rowid LIMIT 1");
    }

    synchronized JSONObject job(String id) throws Exception {
        try(Cursor c=db.rawQuery("SELECT config,kind,digest,state,attempts FROM jobs WHERE id=?",new String[]{id})){
            if(!c.moveToFirst()) throw new IOException("MISSING");
            return new JSONObject().put("profile",new JSONObject(c.getString(0))).put("kind",c.getString(1))
                .put("digest",c.getString(2)).put("state",c.getString(3)).put("attempts",c.getInt(4));
        }
    }

    private boolean latest(String id){
        return one("SELECT newer.id FROM jobs prior JOIN jobs newer ON prior.digest=newer.digest "
            + "WHERE prior.id=? AND newer.rowid>prior.rowid LIMIT 1",id)==null;
    }

    synchronized void retry(String id) throws Exception {
        if(!latest(id)) throw new IOException("SUPERSEDED");
        JSONObject target=job(id);
        if(one("SELECT id FROM jobs WHERE digest=? AND state IN "+ACTIVE,target.getString("digest"))!=null)
            throw new IOException("BUSY");
        ensureCapacity(0);
        change(id,"failed","queued","");
    }

    synchronized void change(String id,String from,String to,String reason) throws IOException {
        ContentValues row=new ContentValues();
        row.put("state",to);
        row.put("error",reason);
        if(to.equals("rendering")) row.put("attempts",Integer.parseInt(one("SELECT attempts FROM jobs WHERE id=?",id))+1);
        if(db.update("jobs",row,"id=? AND state=?",new String[]{id,from})!=1) throw new IOException("CHANGED");
    }

    synchronized JSONObject status(String scope) throws Exception {
        JSONArray profiles=new JSONArray(),routes=new JSONArray(),jobs=new JSONArray();
        try(Cursor c=db.rawQuery("SELECT config FROM profiles ORDER BY rowid",null)){
            while(c.moveToNext()) profiles.put(new JSONObject(c.getString(0)));
        }
        try(Cursor c=db.rawQuery("SELECT kind,printer,auto FROM routes WHERE branch=?",new String[]{scope})){
            while(c.moveToNext()) routes.put(new JSONObject().put("branchId",scope).put("kind",c.getString(0))
                .put("id",c.getString(1)).put("automatic",c.getInt(2)==1));
        }
        try(Cursor c=db.rawQuery("SELECT id,config,kind,state,error,attempts,created FROM jobs ORDER BY rowid DESC LIMIT 100",null)){
            while(c.moveToNext()){
                String id=c.getString(0);
                jobs.put(new JSONObject().put("id",id).put("name",new JSONObject(c.getString(1)).getString("name"))
                    .put("kind",c.getString(2)).put("state",c.getString(3)).put("error",c.getString(4))
                    .put("attempts",c.getInt(5)).put("created",c.getLong(6))
                    .put("canRetry","failed".equals(c.getString(3)) && c.getInt(5)<3 && latest(id))
                    .put("hasFile",file(id,".pdf").isFile() || file(id,".json").isFile()));
            }
        }
        return new JSONObject().put("profiles",profiles).put("routes",routes).put("jobs",jobs);
    }
    @Override public synchronized void close() { db.close(); }
}
