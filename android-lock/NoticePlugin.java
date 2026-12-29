package com.weiguzhi.floatapp;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "Notice")
public class NoticePlugin extends Plugin {
    @PluginMethod
    public void status(PluginCall call) {
        NotificationManager manager = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        boolean granted = Build.VERSION.SDK_INT >= 27 && manager != null
                && manager.isNotificationListenerAccessGranted(new ComponentName(getContext(), NoticeService.class));
        JSObject out = new JSObject();
        out.put("enabled", granted);
        JSArray packages = new JSArray();
        for (String pkg : NoticeService.packages(getContext())) packages.put(pkg);
        out.put("packages", packages);
        call.resolve(out);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        getContext().startActivity(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    @PluginMethod
    public void setPackages(PluginCall call) {
        JSArray input = call.getArray("packages", new JSArray());
        Set<String> packages = new HashSet<>();
        for (int i = 0; i < input.length(); i++) packages.add(input.optString(i, ""));
        NoticeService.setPackages(getContext(), packages);
        call.resolve();
    }

    @PluginMethod
    public void recent(PluginCall call) {
        JSObject out = new JSObject();
        out.put("items", NoticeService.recent(getContext(), NoticeService.packages(getContext())));
        call.resolve(out);
    }
}
