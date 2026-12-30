package com.weiguzhi.floatapp;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.widget.Toast;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(name = "AppLock")
public class AppLockPlugin extends Plugin {
    @PluginMethod
    public void status(PluginCall call) {
        AppLockStore.settle(getContext());
        SharedPreferences prefs = AppLockStore.prefs(getContext());
        JSObject schedule = new JSObject();
        schedule.put("enabled", prefs.getBoolean("s_enabled", false));
        schedule.put("start", prefs.getInt("s_start", 23 * 60));
        schedule.put("end", prefs.getInt("s_end", 7 * 60));
        schedule.put("days", prefs.getInt("s_days", 127));
        schedule.put("sessionId", prefs.getString("s_session", ""));
        JSObject style = new JSObject();
        style.put("theme", prefs.getString("theme", "purple"));
        style.put("textScale", (double) prefs.getFloat("textScale", 1f));
        JSArray packages = new JSArray();
        for (String pkg : AppLockStore.list(getContext())) packages.put(pkg);
        JSObject pomodoro = new JSObject();
        pomodoro.put("start", prefs.getLong("p_start", 0L));
        pomodoro.put("focus", prefs.getInt("p_focus", 25));
        pomodoro.put("rest", prefs.getInt("p_break", 5));
        pomodoro.put("rounds", prefs.getInt("p_rounds", 4));
        pomodoro.put("end", AppLockStore.pomodoroEnd(getContext()));
        JSObject out = new JSObject();
        out.put("enabled", AppLockStore.serviceEnabled(getContext()));
        out.put("packages", packages);
        out.put("endsAt", AppLockStore.effectiveEnd(getContext()));
        out.put("source", prefs.getString("curSource", ""));
        out.put("schedule", schedule);
        out.put("style", style);
        out.put("history", AppLockStore.history(getContext()));
        out.put("attempts", AppLockStore.prefs(getContext()).getInt("attempts", 0));
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        out.put("version", 5);
        out.put("running", AppLockService.instance != null);
        out.put("batteryOk", power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        out.put("seenPkg", prefs.getString("seenPkg", ""));
        out.put("seenAt", prefs.getLong("seenAt", 0L));
        out.put("phone", Build.MANUFACTURER + " " + Build.MODEL + " / Android " + Build.VERSION.RELEASE);
        out.put("mode", prefs.getString("mode", "black"));
        out.put("pomodoro", pomodoro);
        out.put("limits", AppLockStore.json(getContext(), "limits"));
        out.put("used", AppLockStore.usedToday(getContext()));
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
        AppLockStore.prefs(getContext()).edit()
                .putStringSet(AppLockStore.whitelist(getContext()) ? "allow" : "packages", packages).apply();
        status(call);
    }

    @PluginMethod
    public void start(PluginCall call) {
        int minutes = call.getInt("minutes", 0);
        if (!AppLockStore.serviceEnabled(getContext())) {
            call.reject("请先开启无障碍权限");
            return;
        }
        if (!AppLockStore.hasTargets(getContext())) {
            call.reject("请先添加要锁的应用");
            return;
        }
        if (minutes < 1 || minutes > 720) {
            call.reject("时长要在 1 到 720 分钟之间");
            return;
        }
        AppLockStore.settle(getContext());
        long end = System.currentTimeMillis() + minutes * 60000L;
        saveLook(call).putLong("endsAt", end).apply();
        AppLockStore.settle(getContext());
        AppLockStore.prefs(getContext()).edit().putString("curSource", "manual").apply();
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
        AppLockStore.stop(getContext());
        status(call);
    }

    @PluginMethod
    public void setMode(PluginCall call) {
        if (AppLockStore.locked(getContext())) {
            call.reject("锁定中不能切换模式");
            return;
        }
        AppLockStore.prefs(getContext()).edit()
                .putString("mode", "white".equals(call.getString("mode", "black")) ? "white" : "black").apply();
        status(call);
    }

    @PluginMethod
    public void startPomodoro(PluginCall call) {
        int focus = call.getInt("focus", 25);
        int rest = call.getInt("rest", 5);
        int rounds = call.getInt("rounds", 4);
        if (!AppLockStore.serviceEnabled(getContext()) || !AppLockStore.hasTargets(getContext())) {
            call.reject("请先开启无障碍权限并添加要锁的应用");
            return;
        }
        if (AppLockStore.locked(getContext())) {
            call.reject("正在锁定中");
            return;
        }
        if (focus < 1 || focus > 120 || rest < 1 || rest > 60 || rounds < 1 || rounds > 8) {
            call.reject("番茄钟设置超出范围");
            return;
        }
        AppLockStore.settle(getContext());
        saveLook(call).putLong("p_start", System.currentTimeMillis()).putInt("p_focus", focus)
                .putInt("p_break", rest).putInt("p_rounds", rounds).apply();
        AppLockStore.settle(getContext());
        status(call);
    }

    @PluginMethod
    public void setLimit(PluginCall call) {
        if (AppLockStore.locked(getContext())) {
            call.reject("锁定中不能修改限时");
            return;
        }
        String pkg = call.getString("pkg", "");
        int minutes = call.getInt("minutes", 0);
        if (pkg.isEmpty() || AppLockStore.protectedPackages(getContext()).contains(pkg)) {
            call.reject("这个应用不能限时");
            return;
        }
        JSONObject limits = AppLockStore.json(getContext(), "limits");
        try {
            if (minutes > 0) limits.put(pkg, Math.min(minutes, 1440));
            else limits.remove(pkg);
        } catch (JSONException e) {
            call.reject("保存失败");
            return;
        }
        AppLockStore.prefs(getContext()).edit().putString("limits", limits.toString()).apply();
        status(call);
    }

    @PluginMethod
    public void setSchedule(PluginCall call) {
        if (AppLockStore.locked(getContext())) {
            call.reject("锁定中不能修改定时");
            return;
        }
        boolean enabled = call.getBoolean("enabled", false);
        int start = call.getInt("start", 0);
        int end = call.getInt("end", 0);
        int length = (end - start + 1440) % 1440;
        if (enabled && (length < 1 || length > 720)) {
            call.reject("定时时段要在 1 分钟到 12 小时之间");
            return;
        }
        if (enabled && (!AppLockStore.serviceEnabled(getContext()) || !AppLockStore.hasTargets(getContext()))) {
            call.reject("请先开启无障碍权限并添加要锁的应用");
            return;
        }
        AppLockStore.prefs(getContext()).edit()
                .putBoolean("s_enabled", enabled).putInt("s_start", start).putInt("s_end", end)
                .putInt("s_days", call.getInt("days", 127))
                .putString("s_session", call.getString("sessionId", ""))
                .putString("s_name", call.getString("name", ""))
                .putString("s_avatar", call.getString("avatar", ""))
                .putString("s_lines", call.getArray("lines", new JSArray()).toString())
                .remove("skipUntil").apply();
        status(call);
    }

    @PluginMethod
    public void setStyle(PluginCall call) {
        String photo = call.getString("photo", "");
        if (!photo.isEmpty()) {
            try (FileOutputStream out = new FileOutputStream(new File(getContext().getFilesDir(), "lock_bg.jpg"))) {
                out.write(Base64.decode(photo, Base64.DEFAULT));
            } catch (IOException | IllegalArgumentException e) {
                call.reject("背景图保存失败");
                return;
            }
        }
        float scale = call.getFloat("textScale", 1f);
        AppLockStore.prefs(getContext()).edit()
                .putString("theme", call.getString("theme", "purple"))
                .putFloat("textScale", Math.max(0.8f, Math.min(1.3f, scale))).apply();
        status(call);
    }

    @PluginMethod
    public void openAccessibility(PluginCall call) {
        open(call, new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
    }

    // 网页分块传来的文件：先攒在缓存里，传完再放进“下载/Float”
    @PluginMethod
    public void saveFile(PluginCall call) {
        String id = call.getString("id", "0").replaceAll("[^0-9a-z]", "");
        String name = call.getString("name", "download").replaceAll("[/\\\\:*?\"<>|]", "_");
        File temp = new File(getContext().getCacheDir(), "save-" + id);
        boolean last = call.getBoolean("last", false);
        try {
            try (FileOutputStream out = new FileOutputStream(temp, !call.getBoolean("first", false))) {
                out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            if (!last) { call.resolve(); return; }
            if (call.getBoolean("pick", false)) {
                // 系统“另存为”：文件夹和文件名都由用户决定，不需要存储权限
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("application/octet-stream")
                        .putExtra(Intent.EXTRA_TITLE, name);
                startActivityForResult(call, intent, "saveFilePicked");
                return;
            }
            String where;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                values.put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream");
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Float");
                ContentResolver resolver = getContext().getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IOException("无法在下载文件夹里建文件");
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    copy(temp, out);
                } catch (IOException e) {
                    resolver.delete(uri, null, null);
                    throw e;
                }
                where = "下载/Float/" + name;
            } else {
                File target = new File(getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name);
                try (OutputStream out = new FileOutputStream(target)) { copy(temp, out); }
                where = target.getAbsolutePath();
            }
            temp.delete();
            getActivity().runOnUiThread(() -> Toast.makeText(getContext(), "已保存：" + where, Toast.LENGTH_LONG).show());
            com.getcapacitor.JSObject result = new com.getcapacitor.JSObject();
            result.put("path", where);
            call.resolve(result);
        } catch (IOException | RuntimeException e) {
            temp.delete();
            call.reject("保存失败：" + e.getMessage());
        }
    }

    @ActivityCallback
    private void saveFilePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String id = call.getString("id", "0").replaceAll("[^0-9a-z]", "");
        String name = call.getString("name", "download");
        File temp = new File(getContext().getCacheDir(), "save-" + id);
        Intent data = result.getData();
        Uri uri = data == null ? null : data.getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            temp.delete();
            com.getcapacitor.JSObject out = new com.getcapacitor.JSObject();
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        // 大备份写起来要一会儿，不能占着界面线程
        new Thread(() -> {
            try {
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    copy(temp, out);
                }
                com.getcapacitor.JSObject out = new com.getcapacitor.JSObject();
                out.put("path", name);
                out.put("picked", true);
                call.resolve(out);
            } catch (IOException | RuntimeException e) {
                // 别留下一个残缺的备份
                try { DocumentsContract.deleteDocument(resolver, uri); } catch (Exception ignored) { }
                call.reject("保存失败：" + e.getMessage());
            } finally {
                temp.delete();
            }
        }).start();
    }

    private static void copy(File from, OutputStream out) throws IOException {
        if (out == null) throw new IOException("无法写入");
        try (InputStream in = new FileInputStream(from)) {
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0;) out.write(buffer, 0, n);
        }
    }

    @PluginMethod
    public void setUiScale(PluginCall call) {
        float scale = Math.max(0.7f, Math.min(1.3f, call.getFloat("scale", 1f)));
        AppLockStore.prefs(getContext()).edit().putFloat("uiScale", scale).apply();
        getActivity().runOnUiThread(() -> {
            MainActivity activity = (MainActivity) getActivity();
            if (CrashGuard.safeMode(activity)) return;
            activity.appliedScale = scale;
            activity.applyWebScale();
        });
        call.resolve();
    }

    @PluginMethod
    public void setImmersive(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        AppLockStore.prefs(getContext()).edit().putBoolean("immersive", enabled)
                .putBoolean("immersive_full", call.getBoolean("full", false)).apply();
        getActivity().runOnUiThread(() -> MainActivity.applyImmersive(getActivity(), enabled));
        call.resolve();
    }

    @PluginMethod
    public void openBattery(PluginCall call) {
        open(call, new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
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
