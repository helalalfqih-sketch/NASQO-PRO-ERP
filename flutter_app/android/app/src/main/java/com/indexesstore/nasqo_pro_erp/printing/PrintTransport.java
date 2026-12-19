package com.indexesstore.nasqo_pro_erp.printing;

import java.io.File;
import org.json.JSONObject;

/** Invoked on a dedicated worker. Call control.starting() BEFORE sending any data. */
public interface PrintTransport {
    void send(JSONObject profile, File payload, PrintControl control) throws Exception;
}
