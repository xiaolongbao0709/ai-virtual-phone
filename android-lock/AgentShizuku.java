package com.weiguzhi.floatapp;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.reflect.Method;

import rikka.shizuku.Shizuku;

/** 借 Shizuku 以 shell 身份执行少量固定命令。没装 Shizuku 时其它功能照常。 */
final class AgentShizuku {
    static boolean running() {
        try { return Shizuku.pingBinder() && !Shizuku.isPreV11(); }
        catch (Throwable ignored) { return false; }
    }

    static boolean granted() {
        try { return running() && Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED; }
        catch (Throwable ignored) { return false; }
    }

    /** 不要在主线程调用 */
    static String run(String... command) throws Exception {
        // newProcess 在 13.x 里是私有方法，这里固定用 13.1.5 反射调用
        Method method = Shizuku.class.getDeclaredMethod("newProcess", String[].class, String[].class, String.class);
        method.setAccessible(true);
        Process process = (Process) method.invoke(null, command, null, null);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = process.getInputStream()) {
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
        int code = process.waitFor();
        if (code != 0) throw new IllegalStateException("命令执行失败（" + code + "）");
        return out.toString("UTF-8").trim();
    }

    /** 开启「Float 代操作」无障碍，并把本应用加入省电白名单；保留其它已开启的无障碍服务 */
    static void enableAgent(Context context) throws Exception {
        String me = new ComponentName(context, AgentService.class).flattenToString();
        String old = run("settings", "get", "secure", "enabled_accessibility_services");
        StringBuilder list = new StringBuilder();
        for (String item : old.split(":")) {
            if (item.isEmpty() || item.equals("null") || me.equals(flat(item))) continue;
            list.append(item).append(':');
        }
        // 开关显示开着但服务没连上时，先移除再加回才会重新连接
        if (list.length() > 0) run("settings", "put", "secure", "enabled_accessibility_services", list.substring(0, list.length() - 1));
        else run("settings", "delete", "secure", "enabled_accessibility_services");
        list.append(me);
        run("settings", "put", "secure", "enabled_accessibility_services", list.toString());
        run("settings", "put", "secure", "accessibility_enabled", "1");
        try { run("dumpsys", "deviceidle", "whitelist", "+" + context.getPackageName()); }
        catch (Exception ignored) { }
    }

    private static String flat(String item) {
        ComponentName name = ComponentName.unflattenFromString(item);
        return name == null ? item : name.flattenToString();
    }
}
