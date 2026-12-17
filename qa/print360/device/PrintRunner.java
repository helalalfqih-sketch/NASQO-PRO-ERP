package com.indexesstore.nasqo_pro_erp.printing;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Looper;
import android.util.Log;

/** Debug-only instrumentation. Android invokes onStart on the instrumentation worker. */
public final class PrintRunner extends Instrumentation {
    private interface Suite { void run(Activity activity) throws Exception; }
    private final StringBuilder report = new StringBuilder();
    private boolean failed;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    private void run(String name, Activity activity, Suite suite) {
        try {
            suite.run(activity);
            report.append(name).append(" PASS\n");
        } catch (Throwable error) {
            failed = true;
            report.append(name).append(" FAIL\n").append(Log.getStackTraceString(error));
        }
    }

    @Override public void onStart() {
        try {
            if (Looper.myLooper() == Looper.getMainLooper()) throw new AssertionError("UI thread");
            Context target = getTargetContext();
            Activity activity = startActivitySync(new Intent()
                    .setClassName(target, target.getPackageName() + ".MainActivity")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            run("LocalDevicesTest", activity, LocalDevicesTest::run);
            run("NetworkPrintersTest", activity, NetworkPrintersTest::run);
            run("ReceiptTest", activity, ReceiptTest::run);
            run("RasterProtocolsTest", activity, RasterProtocolsTest::run);
            run("QueueTest", activity, QueueTest::run);
            runOnMainSync(activity::finish);
        } catch (Throwable error) {
            failed = true;
            report.append("PrintRunner FAIL\n").append(Log.getStackTraceString(error));
        }
        Bundle result = new Bundle();
        result.putString("stream", "\n" + report + (failed ? "PRINT360_INSTRUMENTATION_FAIL" : "PRINT360_INSTRUMENTATION_PASS") + "\n");
        finish(failed ? Activity.RESULT_CANCELED : Activity.RESULT_OK, result);
    }
}
