package com.weiguzhi.floatapp;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.Settings;
import android.view.inputmethod.InputMethodInfo;
import android.view.inputmethod.InputMethodManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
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

    static long effectiveEnd(Context c) {
        long now = System.currentTimeMillis();
        long manual = endsAt(c);
        long[] window = window(c, now);
        long[] focus = pomodoro(c, now);
        return Math.max(manual > now ? manual : 0L,
                Math.max(window != null ? window[1] : 0L, focus != null ? focus[1] : 0L));
    }

    /** 番茄钟当前的专注段 {开始, 结束}；休息中或没开则为 null。 */
    static long[] pomodoro(Context c, long now) {
        SharedPreferences p = prefs(c);
        long begin = p.getLong("p_start", 0L);
        long focus = p.getInt("p_focus", 25) * 60000L;
        long cycle = focus + p.getInt("p_break", 5) * 60000L;
        if (begin <= 0 || now < begin) return null;
        long round = (now - begin) / cycle;
        long from = begin + round * cycle;
        return round < p.getInt("p_rounds", 4) && now < from + focus ? new long[]{from, from + focus} : null;
    }

    /** 整个番茄钟（含休息）的结束时间；0 表示没在进行。 */
    static long pomodoroEnd(Context c) {
        SharedPreferences p = prefs(c);
        long begin = p.getLong("p_start", 0L);
        int rounds = p.getInt("p_rounds", 4);
        long end = begin + (rounds * (long) p.getInt("p_focus", 25) + (rounds - 1) * (long) p.getInt("p_break", 5)) * 60000L;
        return begin > 0 && end > System.currentTimeMillis() ? end : 0L;
    }

    static boolean whitelist(Context c) {
        return "white".equals(prefs(c).getString("mode", "black"));
    }

    static Set<String> list(Context c) {
        return new HashSet<>(prefs(c).getStringSet(whitelist(c) ? "allow" : "packages", new HashSet<String>()));
    }

    static boolean hasTargets(Context c) {
        return whitelist(c) || !list(c).isEmpty();
    }

    /** 锁定期间这个应用要不要拦。白名单模式只拦有桌面图标、又不在名单里的应用。 */
    static boolean blocks(Context c, String pkg) {
        if (protectedPackages(c).contains(pkg)) return false;
        if (!whitelist(c)) return list(c).contains(pkg);
        return !list(c).contains(pkg) && c.getPackageManager().getLaunchIntentForPackage(pkg) != null;
    }

    static boolean inputMethod(Context c, String pkg) {
        // 安卓 14 起不能再直接读输入法设置项，要走系统服务
        InputMethodManager manager = (InputMethodManager) c.getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager == null) return false;
        for (InputMethodInfo info : manager.getEnabledInputMethodList()) {
            if (info.getPackageName().equals(pkg)) return true;
        }
        return false;
    }

    static JSONObject json(Context c, String key) {
        try {
            return new JSONObject(prefs(c).getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static String today() {
        return new SimpleDateFormat("yyyyMMdd", Locale.US).format(new Date());
    }

    /** 今天各限时应用已用的毫秒数；换了一天自动清零。 */
    static JSONObject usedToday(Context c) {
        return today().equals(prefs(c).getString("usedDay", "")) ? json(c, "used") : new JSONObject();
    }

    static synchronized void addUsage(Context c, String pkg, long millis) {
        JSONObject used = usedToday(c);
        try {
            used.put(pkg, used.optLong(pkg) + millis);
        } catch (JSONException e) {
            return;
        }
        prefs(c).edit().putString("usedDay", today()).putString("used", used.toString()).apply();
    }

    /** 当前所在的定时时段 {开始, 结束}；不在时段里或已提前解除则为 null。 */
    static long[] window(Context c, long now) {
        SharedPreferences p = prefs(c);
        if (!p.getBoolean("s_enabled", false)) return null;
        int start = p.getInt("s_start", 0);
        int length = (p.getInt("s_end", 0) - start + 1440) % 1440;
        if (length < 1 || length > 720) return null;
        // 跨零点的时段可能是昨天开始的
        for (int offset = 0; offset >= -1; offset--) {
            Calendar day = Calendar.getInstance();
            day.setTimeInMillis(now);
            day.add(Calendar.DAY_OF_MONTH, offset);
            day.set(Calendar.HOUR_OF_DAY, start / 60);
            day.set(Calendar.MINUTE, start % 60);
            day.set(Calendar.SECOND, 0);
            day.set(Calendar.MILLISECOND, 0);
            long from = day.getTimeInMillis();
            long to = from + length * 60000L;
            boolean chosen = (p.getInt("s_days", 127) & (1 << (day.get(Calendar.DAY_OF_WEEK) - 1))) != 0;
            if (chosen && now >= from && now < to && to > p.getLong("skipUntil", 0L)) return new long[]{from, to};
        }
        return null;
    }

    /** 结算到期的锁定、登记新开始的锁定。 */
    static synchronized void settle(Context c) {
        SharedPreferences p = prefs(c);
        long now = System.currentTimeMillis();
        long current = p.getLong("curEnd", 0L);
        if (current > 0 && now >= current) {
            record(c, current, true);
            current = 0;
        }
        long end = effectiveEnd(c);
        if (end <= now) return;
        if (current == 0) {
            boolean manual = endsAt(c) > now;
            long[] window = manual ? null : window(c, now);
            long[] focus = manual || window != null ? null : pomodoro(c, now);
            long from = window != null ? window[0] : focus != null ? focus[0] : now;
            p.edit().putLong("curStart", from).putLong("curEnd", end)
                    .putString("curSource", window != null ? "schedule" : focus != null ? "pomodoro" : "manual")
                    .putInt("attempts", 0).apply();
        } else if (end > current) {
            p.edit().putLong("curEnd", end).apply();
        }
    }

    static synchronized void stop(Context c) {
        settle(c);
        long now = System.currentTimeMillis();
        if (prefs(c).getLong("curEnd", 0L) > 0) record(c, now, false);
        long[] window = window(c, now);
        SharedPreferences.Editor edit = prefs(c).edit().remove("endsAt").remove("p_start");
        if (window != null) edit.putLong("skipUntil", window[1]);
        edit.apply();
    }

    static JSONArray history(Context c) {
        try {
            return new JSONArray(prefs(c).getString("history", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static void record(Context c, long end, boolean completed) {
        SharedPreferences p = prefs(c);
        JSONArray old = history(c);
        JSONArray next = new JSONArray();
        try {
            for (int i = Math.max(0, old.length() - 199); i < old.length(); i++) next.put(old.get(i));
            next.put(new JSONObject()
                    .put("start", p.getLong("curStart", end)).put("end", end)
                    .put("attempts", p.getInt("attempts", 0)).put("completed", completed)
                    .put("source", p.getString("curSource", "manual")));
        } catch (JSONException e) {
            return;
        }
        p.edit().putString("history", next.toString())
                .remove("curStart").remove("curEnd").remove("curSource").apply();
    }

    static boolean locked(Context c) {
        return effectiveEnd(c) > System.currentTimeMillis();
    }

    /** 永远不锁：本应用、系统界面、设置、桌面、拨号。保证随时能解除、能打电话。 */
    static Set<String> protectedPackages(Context c) {
        Set<String> out = new HashSet<>();
        out.add(c.getPackageName());
        out.add("android");
        out.add("com.android.systemui");
        out.add("com.android.settings");
        out.add("com.android.phone");
        // 所有桌面都不拦，否则白名单模式会不停弹回
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        for (ResolveInfo info : c.getPackageManager().queryIntentActivities(home, 0)) out.add(info.activityInfo.packageName);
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
