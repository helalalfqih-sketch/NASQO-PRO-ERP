package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Code-installed adapters only. Web content cannot name classes, intents or methods. */
public final class PrinterProfiles {
    public interface Manufacturer extends PrintTransport {
        String key();
        void validate(JSONObject profile) throws Exception;
        JSONArray discover(PrintControl control) throws Exception;
        void close();
    }
    static final String BRANCH="main";
    private final Map<String,Manufacturer> manufacturers=new HashMap<>();
    final LocalDevices local;
    final NetworkPrinters network;
    final SystemPrinter system;

    public PrinterProfiles(Activity a,Manufacturer... adapters){
        local=new LocalDevices(a);
        network=new NetworkPrinters(a);
        system=new SystemPrinter(a);
        for(Manufacturer m: adapters){
            if(!m.key().matches("[a-z0-9-]{1,48}") || manufacturers.put(m.key(),m)!=null)
                throw new IllegalArgumentException("SDK");
        }
    }

    static void require(boolean ok) throws IOException { if(!ok) throw new IOException("PROFILE"); }
    static String text(JSONObject p,String key,int limit) throws Exception {
        Object s=p.get(key);
        require(s instanceof String && ((String)s).length()<=limit &&
                !((String)s).matches("(?s).*[\\p{Cc}\\u202a-\\u202e\\u2066-\\u2069].*"));
        return (String)s;
    }
    static int number(JSONObject p,String key,int min,int max) throws Exception {
        Object n=p.get(key);
        require(n instanceof Integer && (int)n>=min && (int)n<=max);
        return (int)n;
    }
    static boolean flag(JSONObject p,String key) throws Exception {
        Object b=p.get(key);
        require(b instanceof Boolean);
        return (boolean)b;
    }
    static void keys(JSONObject p,String... fields) throws IOException {
        Set<String> allowed=new HashSet<>(Arrays.asList(fields));
        for(Iterator<String> i=p.keys();i.hasNext();) require(allowed.contains(i.next()));
    }
    PrintTransport validate(JSONObject p) throws Exception {
        keys(p,"name","id","transport","protocol","address","path","port","branchId","paper",
            "dpi","widthMm","heightMm","dots","logo","header","footer","code","sdkId","bleProfile",
            "cutMode","density","fontScale","feedLines","compatibilityMode","cashDrawer","calibrated");
        require(BRANCH.equals(text(p,"branchId",10)));
        require(!text(p,"name",64).trim().isEmpty());
        text(p,"id",64);
        String t=text(p,"transport",16);
        String protocol=text(p,"protocol",12);
        String paper=text(p,"paper",8);
        require(paper.matches("58|80|112|A4|A5|label"));
        int dpi=number(p,"dpi",203,300);
        require(dpi==203 || dpi==300);
        int width=number(p,"widthMm",0,210);
        int height=number(p,"heightMm",0,297);
        if("label".equals(paper)) require(width>=20 && width<=112 && height>=15 && height<=250);
        else width=paper.equals("A4")?210:paper.equals("A5")?148:Integer.parseInt(paper);
        int dots=number(p,"dots",128,2496);
        require(dots%8==0 && dots*254<=width*dpi*10);
        text(p,"header",128);
        text(p,"footer",128);
        flag(p,"logo");
        require(text(p,"code",16).matches("none|qr|code128"));
        if(p.has("cutMode")) require(text(p,"cutMode",12).matches("auto|manual"));
        if(p.has("density")) number(p,"density",120,240);
        if(p.has("fontScale")) {
            Object fs = p.get("fontScale");
            require(fs instanceof Number && ((Number)fs).doubleValue() >= 0.8 && ((Number)fs).doubleValue() <= 1.4);
        }
        if(p.has("feedLines")) number(p,"feedLines",0,10);
        if(p.has("compatibilityMode")) flag(p,"compatibilityMode");
        if(p.has("cashDrawer")) flag(p,"cashDrawer");
        if(p.has("calibrated")) flag(p,"calibrated");
        String address=text(p,"address",180);
        String path=text(p,"path",180);
        int port=number(p,"port",0,65535);
        if(p.has("bleProfile")) require(text(p,"bleProfile",48).isEmpty() || t.equals("ble"));
        if(p.has("sdkId")) require(text(p,"sdkId",48).isEmpty() || t.equals("sdk"));
        if(!t.equals("sdk")){
            require(t.matches("ipp|ipps") || path.isEmpty());
            require(t.matches("ipp|ipps|direct|tcp") || port==0);
        }
        if(t.matches("ipp|ipps|system")) require(protocol.equals("pdf"));
        else if(!protocol.equals("pdf") && !t.equals("sdk")) RasterProtocols.validate(p);
        else if(!t.equals("sdk")) throw new IOException("UNSUPPORTED");
        switch(t){
            case "system":
                require(address.isEmpty());
                return system;
            case "usb": case "classic": case "ble":
                local.validate(p); return local;
            case "tcp": case "direct": case "ipp": case "ipps":
                network.validate(p); return network;
            case "sdk":
                Manufacturer m=manufacturers.get(p.getString("sdkId"));
                if(m==null) throw new IOException("UNSUPPORTED");
                m.validate(p); return m;
            default: throw new IOException("UNSUPPORTED");
        }
    }

    JSONArray discover(String type,PrintControl c) throws Exception {
        if(type.matches("usb|classic|ble")) return local.discover(type,c);
        if(type.matches("tcp|direct|ipp|ipps")) return network.discover(type,c);
        if(type.equals("sdk")){
            JSONArray list=new JSONArray();
            for(Manufacturer m: manufacturers.values()){
                JSONArray found=m.discover(c);
                for(int i=0;i<found.length() && list.length()<32;i++)
                    list.put(found.getJSONObject(i).put("sdkId",m.key()));
            }
            return list;
        }
        throw new IOException("UNSUPPORTED");
    }
    void close(){
        local.close();
        for(Manufacturer m: manufacturers.values()) m.close();
    }
}
