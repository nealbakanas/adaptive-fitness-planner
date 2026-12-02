package com.nealbakanas.afp;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

// Native file export via Android's Storage Access Framework (ACTION_CREATE_DOCUMENT): opens the system
// picker (Downloads, Files, Google Drive, etc.) and writes the full UTF-8 JSON without clipboard or WebView limits.
@CapacitorPlugin(name = "Backup")
public class BackupPlugin extends Plugin {
    private String pendingText;

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name", "fitness-backup.json");
        String text = call.getString("text");
        if (text == null) {
            call.reject("Missing backup content");
            return;
        }
        pendingText = text;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, intent, "onSaveResult");
    }

    @ActivityCallback
    private void onSaveResult(PluginCall call, ActivityResult result) {
        String text = pendingText;
        pendingText = null;
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject r = new JSObject();
            r.put("saved", false);
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        Uri uri = result.getData().getData();
        if (text == null) {
            call.reject("Backup content was lost before saving");
            return;
        }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) {
                call.reject("Could not open destination file");
                return;
            }
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.flush();
            JSObject r = new JSObject();
            r.put("saved", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Could not write backup file");
        }
    }
}
