package com.weiguzhi.floatdevice;

import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Process;
import android.provider.AlarmClock;
import android.provider.Settings;

import org.json.JSONException;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.Calendar;
import java.util.HashMap;
import java.util.Map;

@CapacitorPlugin(name = "FloatDevice", permissions = {
    @Permission(alias = "health", strings = {
        FloatDevicePlugin.STEPS, FloatDevicePlugin.SLEEP, FloatDevicePlugin.HEART
    })
})
public class FloatDevicePlugin extends Plugin {
    static final String STEPS = "android.permission.health.READ_STEPS";
    static final String SLEEP = "android.permission.health.READ_SLEEP";
    static final String HEART = "android.permission.health.READ_HEART_RATE";

    @Override
    public void load() {
        // 默认关闭时 WebView 忽略网页的视口宽度，“界面大小”就不起作用
        getBridge().getWebView().getSettings().setUseWideViewPort(true);
    }

    private boolean granted(String permission) {
        return getContext().checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void health(PluginCall call) {
        boolean supported = Build.VERSION.SDK_INT >= 34;
        boolean any = supported && (granted(STEPS) || granted(SLEEP) || granted(HEART));
        if (!any) {
            call.resolve(new JSObject().put("supported", supported).put("granted", false));
            return;
        }
        HealthReader.read(getContext(), granted(STEPS), granted(SLEEP), granted(HEART), call);
    }

    @PluginMethod
    public void requestHealth(PluginCall call) {
        if (Build.VERSION.SDK_INT < 34) {
            call.reject("健康数据需要 Android 14 或更高版本");
            return;
        }
        requestPermissionForAlias("health", call, "healthAnswered");
    }

    @PermissionCallback
    private void healthAnswered(PluginCall call) {
        health(call);
    }

    @SuppressWarnings("deprecation")
    private boolean usageAllowed() {
        AppOpsManager ops = (AppOpsManager) getContext().getSystemService(Context.APP_OPS_SERVICE);
        return ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), getContext().getPackageName()) == AppOpsManager.MODE_ALLOWED;
    }

    /** 今天零点到现在，每个应用在前台的时长（按前后台事件累加） */
    @PluginMethod
    @SuppressWarnings("deprecation")
    public void screenTime(PluginCall call) {
        if (!usageAllowed()) {
            call.resolve(new JSObject().put("granted", false));
            return;
        }
        Calendar midnight = Calendar.getInstance();
        midnight.set(Calendar.HOUR_OF_DAY, 0);
        midnight.set(Calendar.MINUTE, 0);
        midnight.set(Calendar.SECOND, 0);
        midnight.set(Calendar.MILLISECOND, 0);
        long now = System.currentTimeMillis();
        UsageStatsManager manager = (UsageStatsManager) getContext().getSystemService(Context.USAGE_STATS_SERVICE);
        UsageEvents events = manager.queryEvents(midnight.getTimeInMillis(), now);
        Map<String, Long> opened = new HashMap<>();
        Map<String, Long> totals = new HashMap<>();
        UsageEvents.Event event = new UsageEvents.Event();
        while (events.getNextEvent(event)) {
            String pkg = event.getPackageName();
            if (event.getEventType() == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                opened.put(pkg, event.getTimeStamp());
            } else if (event.getEventType() == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                Long start = opened.remove(pkg);
                if (start != null) totals.merge(pkg, event.getTimeStamp() - start, Long::sum);
            }
        }
        for (Map.Entry<String, Long> entry : opened.entrySet()) totals.merge(entry.getKey(), now - entry.getValue(), Long::sum);
        JSArray apps = new JSArray();
        for (Map.Entry<String, Long> entry : totals.entrySet()) {
            if (entry.getValue() >= 60_000) apps.put(new JSObject().put("pkg", entry.getKey()).put("ms", entry.getValue().longValue()));
        }
        call.resolve(new JSObject().put("granted", true).put("apps", apps));
    }

    @PluginMethod
    public void openUsageAccess(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS));
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开系统设置，请手动到“使用情况访问权限”里开启");
        }
    }

    @PluginMethod
    public void petStatus(PluginCall call) {
        call.resolve(new JSObject()
            .put("supported", Build.VERSION.SDK_INT >= 26)
            .put("permitted", Settings.canDrawOverlays(getContext()))
            .put("running", PetService.running));
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开系统设置，请手动开启“显示在其他应用上层”");
        }
    }

    @PluginMethod
    public void startPet(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26 || !Settings.canDrawOverlays(getContext())) {
            call.reject("还没有悬浮窗权限");
            return;
        }
        try {
            JSArray given = call.getArray("lines", new JSArray());
            String[] lines = new String[given.length()];
            for (int i = 0; i < lines.length; i++) lines[i] = given.getString(i);
            getContext().startForegroundService(new Intent(getContext(), PetService.class)
                .putExtra("name", call.getString("name", "TA"))
                .putExtra("avatar", call.getString("avatar", ""))
                .putExtra("lines", lines));
            call.resolve();
        } catch (JSONException e) {
            call.reject("台词格式不对");
        }
    }

    @PluginMethod
    public void stopPet(PluginCall call) {
        getContext().stopService(new Intent(getContext(), PetService.class));
        call.resolve();
    }

    @PluginMethod
    public void setAlarm(PluginCall call) {
        Integer hour = call.getInt("hour");
        Integer minute = call.getInt("minute");
        if (hour == null || minute == null) {
            call.reject("缺少时间");
            return;
        }
        Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM)
            .putExtra(AlarmClock.EXTRA_HOUR, hour.intValue())
            .putExtra(AlarmClock.EXTRA_MINUTES, minute.intValue())
            .putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("message", "Float"));
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("打不开系统闹钟");
        }
    }
}
