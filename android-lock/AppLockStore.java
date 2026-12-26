package com.weiguzhi.floatapp;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.Settings;

import java.util.HashSet;
import java.util.Set;

final class AppLockStore {
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("app_lock", Context.MODE_PRIVATE);
    }

    static Set<String> packages(Context c) {
        return new HashSet<>(prefs(c).getStringSet("packages", new HashSet<String>()));
    }

    static long endsAt(Context c) {
        return prefs(c).getLong("endsAt", 0L);
    }

    static boolean locked(Context c) {
        return endsAt(c) > System.currentTimeMillis();
    }

    /** 永远不锁：本应用、系统界面、设置、桌面、拨号。保证随时能解除、能打电话。 */
    static Set<String> protectedPackages(Context c) {
        Set<String> out = new HashSet<>();
        out.add(c.getPackageName());
        out.add("android");
        out.add("com.android.systemui");
        out.add("com.android.settings");
        out.add("com.android.phone");
        add(c, out, new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME));
        add(c, out, new Intent(Intent.ACTION_DIAL, Uri.parse("tel:")));
        add(c, out, new Intent(Settings.ACTION_SETTINGS));
        return out;
    }

    private static void add(Context c, Set<String> out, Intent intent) {
        ResolveInfo info = c.getPackageManager().resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
        if (info != null && info.activityInfo != null) out.add(info.activityInfo.packageName);
    }

    static boolean serviceEnabled(Context c) {
        String enabled = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        ComponentName me = new ComponentName(c, AppLockService.class);
        for (String item : enabled.split(":")) {
            if (me.equals(ComponentName.unflattenFromString(item))) return true;
        }
        return false;
    }
}
