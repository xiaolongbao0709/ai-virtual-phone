package com.weiguzhi.floatapp;

import android.app.Notification;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** 只记录用户勾选的应用的通知，只存在手机本地，最多 30 条、24 小时。 */
public class NoticeService extends NotificationListenerService {
    private static final Pattern BLOCKED_APP = Pattern.compile(
            "bank|pay|wallet|chinamworld|icbc|cmb|abchina|bocmbci|spdb|银行|支付|钱包", Pattern.CASE_INSENSITIVE);
    private static final Pattern SENSITIVE = Pattern.compile(
            "验证码|校验码|动态码|动态密码|取件码|密码|余额|尾号|verification|passcode|password|OTP|code is|your code", Pattern.CASE_INSENSITIVE);
    private static final long KEEP = 24L * 60 * 60 * 1000;
    private static final Object LOCK = new Object();

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("float_notices", Context.MODE_PRIVATE);
    }

    static Set<String> packages(Context context) {
        return new HashSet<>(prefs(context).getStringSet("packages", new HashSet<>()));
    }

    /** 改名单时，把不在名单里的旧记录一起删掉 */
    static void setPackages(Context context, Set<String> packages) {
        synchronized (LOCK) {
            prefs(context).edit().putStringSet("packages", packages).putString("items", recent(context, packages).toString()).apply();
        }
    }

    static JSONArray recent(Context context, Set<String> allowed) {
        JSONArray out = new JSONArray();
        try {
            JSONArray all = new JSONArray(prefs(context).getString("items", "[]"));
            long after = System.currentTimeMillis() - KEEP;
            for (int i = 0; i < all.length(); i++) {
                JSONObject item = all.getJSONObject(i);
                if (item.getLong("time") > after && allowed.contains(item.getString("pkg"))) out.put(item);
            }
        } catch (JSONException ignored) { }
        return out;
    }

    @Override
    public void onListenerConnected() { CrashGuard.install(this); }

    @Override
    public void onNotificationPosted(StatusBarNotification notice) {
        String pkg = notice.getPackageName();
        Notification data = notice.getNotification();
        if (!packages(this).contains(pkg) || (data.flags & (Notification.FLAG_ONGOING_EVENT | Notification.FLAG_GROUP_SUMMARY)) != 0) return;
        String app = pkg;
        try {
            PackageManager pm = getPackageManager();
            app = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
        } catch (PackageManager.NameNotFoundException ignored) { }
        CharSequence title = data.extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence text = data.extras.getCharSequence(Notification.EXTRA_TEXT);
        if (title == null && text == null) return;
        String head = title == null ? "" : title.toString();
        String body = text == null ? "" : text.toString();
        if (BLOCKED_APP.matcher(pkg + " " + app).find() || SENSITIVE.matcher(head + " " + body).find()) return;
        if (head.length() > 60) head = head.substring(0, 60);
        if (body.length() > 200) body = body.substring(0, 200);
        synchronized (LOCK) {
            try {
                JSONArray old = recent(this, packages(this));
                JSONArray next = new JSONArray();
                for (int i = Math.max(0, old.length() - 29); i < old.length(); i++) {
                    JSONObject item = old.getJSONObject(i);
                    // 同一条通知刷新时只留最新的
                    if (!(item.getString("pkg").equals(pkg) && item.getString("title").equals(head) && item.getString("text").equals(body))) next.put(item);
                }
                next.put(new JSONObject().put("pkg", pkg).put("app", app).put("title", head).put("text", body).put("time", notice.getPostTime()));
                prefs(this).edit().putString("items", next.toString()).apply();
            } catch (JSONException ignored) { }
        }
    }
}
