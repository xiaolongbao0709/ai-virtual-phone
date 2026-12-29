package com.weiguzhi.floatapp;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

/** 记录闪退原因；上次启动异常时进入安全模式，并把原因显示出来。 */
final class CrashGuard {
    private static boolean installed;

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("float_crash", Context.MODE_PRIVATE);
    }

    private static int version(Context context) {
        try { return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionCode; }
        catch (PackageManager.NameNotFoundException error) { return 0; }
    }

    static synchronized void install(Context context) {
        if (installed) return;
        installed = true;
        final Context app = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            String trace = Log.getStackTraceString(error);
            prefs(app).edit().putString("trace", trace.length() > 3000 ? trace.substring(0, 3000) : trace).commit();
            if (previous != null) previous.uncaughtException(thread, error);
        });
    }

    /** 安全模式只对出过问题的这个安装包版本有效，装新版后自动解除 */
    static boolean safeMode(Context context) {
        return prefs(context).getInt("safe", -1) == version(context);
    }

    static void starting(Activity activity) {
        install(activity);
        SharedPreferences prefs = prefs(activity);
        String trace = prefs.getString("trace", "");
        // 网页进程崩溃等情况没有 Java 错误，靠“启动后没撑过几秒”判断
        boolean died = prefs.getBoolean("starting", false);
        SharedPreferences.Editor edit = prefs.edit().putBoolean("starting", true).remove("trace");
        if (died || !trace.isEmpty()) edit.putInt("safe", version(activity));
        edit.commit();
        if (!died && trace.isEmpty()) return;
        String report = "安装包版本号 " + version(activity) + "，安卓 " + Build.VERSION.RELEASE + "，" + Build.MANUFACTURER + " " + Build.MODEL
                + "\n\n" + (trace.isEmpty() ? "没有抓到错误内容（启动几秒内退出）" : trace);
        new AlertDialog.Builder(activity)
                .setTitle("上次异常退出，已进入安全模式")
                .setMessage(report)
                .setPositiveButton("复制错误信息", (dialog, which) -> ((ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE))
                        .setPrimaryClip(ClipData.newPlainText("Float", report)))
                .setNegativeButton("关闭", null)
                .show();
    }

    static void settled(Context context) {
        prefs(context).edit().putBoolean("starting", false).apply();
    }
}
