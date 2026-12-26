package com.weiguzhi.floatapp;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {
    @PluginMethod
    public void status(PluginCall call) {
        JSArray packages = new JSArray();
        for (String pkg : AppLockStore.packages(getContext())) packages.put(pkg);
        JSObject out = new JSObject();
        out.put("enabled", AppLockStore.serviceEnabled(getContext()));
        out.put("packages", packages);
        out.put("endsAt", AppLockStore.endsAt(getContext()));
        out.put("attempts", AppLockStore.prefs(getContext()).getInt("attempts", 0));
        out.put("version", 2);
        call.resolve(out);
    }

    @PluginMethod
    public void listApps(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        Set<String> skip = AppLockStore.protectedPackages(getContext());
        JSArray apps = new JSArray();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        for (ResolveInfo info : pm.queryIntentActivities(launcher, 0)) {
            String pkg = info.activityInfo.packageName;
            if (!skip.add(pkg)) continue;
            JSObject app = new JSObject();
            app.put("pkg", pkg);
            app.put("label", info.loadLabel(pm).toString());
            apps.put(app);
        }
        JSObject out = new JSObject();
        out.put("apps", apps);
        call.resolve(out);
    }

    @PluginMethod
    public void setPackages(PluginCall call) {
        if (AppLockStore.locked(getContext())) {
            call.reject("锁定中不能修改名单");
            return;
        }
        JSArray input = call.getArray("packages", new JSArray());
        Set<String> skip = AppLockStore.protectedPackages(getContext());
        Set<String> packages = new HashSet<>();
        for (int i = 0; i < input.length(); i++) {
            String pkg = input.optString(i, "").trim();
            if (!pkg.isEmpty() && !skip.contains(pkg)) packages.add(pkg);
        }
        AppLockStore.prefs(getContext()).edit().putStringSet("packages", packages).apply();
        status(call);
    }

    @PluginMethod
    public void start(PluginCall call) {
        int minutes = call.getInt("minutes", 0);
        if (!AppLockStore.serviceEnabled(getContext())) {
            call.reject("请先开启无障碍权限");
            return;
        }
        if (AppLockStore.packages(getContext()).isEmpty()) {
            call.reject("请先添加要锁的应用");
            return;
        }
        if (minutes < 1 || minutes > 720) {
            call.reject("时长要在 1 到 720 分钟之间");
            return;
        }
        saveLook(call).putInt("attempts", 0)
                .putLong("endsAt", System.currentTimeMillis() + minutes * 60000L).apply();
        status(call);
    }

    private SharedPreferences.Editor saveLook(PluginCall call) {
        return AppLockStore.prefs(getContext()).edit()
                .putString("name", call.getString("name", ""))
                .putString("avatar", call.getString("avatar", ""))
                .putString("lines", call.getArray("lines", new JSArray()).toString());
    }

    @PluginMethod
    public void preview(PluginCall call) {
        if (AppLockStore.locked(getContext())) {
            call.reject("锁定中不能预览");
            return;
        }
        AppLockService service = AppLockService.instance;
        if (service == null) {
            call.reject("请先开启无障碍权限");
            return;
        }
        saveLook(call).putInt("attempts", 0).apply();
        getActivity().runOnUiThread(() -> service.showOverlay(true));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        AppLockStore.prefs(getContext()).edit().remove("endsAt").apply();
        status(call);
    }

    @PluginMethod
    public void openAccessibility(PluginCall call) {
        open(call, new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
    }

    @PluginMethod
    public void openAppDetails(PluginCall call) {
        open(call, new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getContext().getPackageName(), null)));
    }

    private void open(PluginCall call, Intent intent) {
        getActivity().startActivity(intent);
        call.resolve();
    }
}
