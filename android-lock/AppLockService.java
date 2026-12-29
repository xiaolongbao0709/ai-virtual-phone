package com.weiguzhi.floatapp;

import android.accessibilityservice.AccessibilityService;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;

/** 只读取前台应用的包名，不读取屏幕内容。 */
public class AppLockService extends AccessibilityService {
    static AppLockService instance;

    private static final int PINK = Color.rgb(240, 166, 184);
    private static final int CREAM = Color.rgb(250, 242, 245);
    private static final String[] DEFAULT_LINES = {"先把手上的事做完。", "说好了的，现在不可以看。", "再忍一下，快到时间了。"};

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable hide = this::hideOverlay;
    private View overlay;
    private TextView clock;
    private boolean preview;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (overlay == null) return;
            long left = AppLockStore.effectiveEnd(AppLockService.this) - System.currentTimeMillis();
            if (limitReached && !preview) {
                clock.setText("明天见");
                return;
            }
            if (!preview && left <= 0) {
                hideOverlay();
                return;
            }
            long seconds = preview ? 25 * 60 : (left + 999) / 1000;
            clock.setText(String.format(java.util.Locale.US, "%02d:%02d", seconds / 60, seconds % 60));
            handler.postDelayed(this, 1000);
        }
    };

    // 正在计时的限时应用
    private String tracking;
    private long since;
    private boolean limitReached;

    private final Runnable meter = this::measure;
    // 当前前台应用；定时或番茄钟在应用开着时到点，靠它拦下
    private String front;
    private final Runnable watch = new Runnable() {
        @Override
        public void run() {
            AppLockStore.settle(AppLockService.this);
            if (front != null && AppLockStore.locked(AppLockService.this) && AppLockStore.blocks(AppLockService.this, front)) {
                stopTracking();
                front = null;
                block(false);
            }
            handler.postDelayed(this, 5000);
        }
    };
    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (Intent.ACTION_SCREEN_OFF.equals(intent.getAction())) {
                handler.removeCallbacks(watch);
                stopTracking();
            } else {
                // 解锁后接着之前的应用计时
                handler.removeCallbacks(watch);
                handler.post(watch);
                track(front);
            }
        }
    };

    @Override
    protected void onServiceConnected() {
        CrashGuard.install(this);
        instance = this;
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        registerReceiver(screenOff, filter);
        handler.post(watch);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence name = event.getPackageName();
        if (name == null) return;
        String pkg = name.toString();
        AppLockStore.settle(this);
        // 通知栏、输入法、自己的浮层不算切换应用
        if (pkg.equals("com.android.systemui") || AppLockStore.inputMethod(this, pkg)) return;
        if (pkg.equals(getPackageName()) && overlay != null) return;
        if (AppLockStore.locked(this) && AppLockStore.blocks(this, pkg)) {
            stopTracking();
            front = null;
            block(false);
            return;
        }
        if (pkg.equals(tracking)) return;
        boolean launchable = getPackageManager().getLaunchIntentForPackage(pkg) != null;
        if (!launchable && !AppLockStore.protectedPackages(this).contains(pkg)) return;
        front = pkg;
        // 给自检页用：最近识别到的其他应用
        if (!AppLockStore.protectedPackages(this).contains(pkg)) {
            AppLockStore.prefs(this).edit().putString("seenPkg", pkg).putLong("seenAt", System.currentTimeMillis()).apply();
        }
        stopTracking();
        track(pkg);
    }

    private void track(String pkg) {
        if (pkg != null && AppLockStore.json(this, "limits").has(pkg) && !AppLockStore.protectedPackages(this).contains(pkg)) {
            tracking = pkg;
            since = SystemClock.elapsedRealtime();
            measure();
        }
    }

    private void saveUsage() {
        long now = SystemClock.elapsedRealtime();
        if (tracking != null) AppLockStore.addUsage(this, tracking, now - since);
        since = now;
    }

    private void stopTracking() {
        handler.removeCallbacks(meter);
        saveUsage();
        tracking = null;
    }

    /** 每隔最多 30 秒记一次用时，到额度就拦下 */
    private void measure() {
        handler.removeCallbacks(meter);
        if (tracking == null) return;
        saveUsage();
        JSONObject limits = AppLockStore.json(this, "limits");
        if (!limits.has(tracking)) return;
        long left = limits.optInt(tracking) * 60000L - AppLockStore.usedToday(this).optLong(tracking);
        if (left <= 0) {
            tracking = null;
            block(true);
        } else {
            handler.postDelayed(meter, Math.min(left, 30000));
        }
    }

    private void block(boolean byLimit) {
        performGlobalAction(GLOBAL_ACTION_HOME);
        if (overlay != null) return;
        if (!byLimit) {
            SharedPreferences prefs = AppLockStore.prefs(this);
            prefs.edit().putInt("attempts", prefs.getInt("attempts", 0) + 1).apply();
        }
        limitReached = byLimit;
        showOverlay(false);
    }

    void showOverlay(boolean isPreview) {
        hideOverlay();
        preview = isPreview;
        if (isPreview) limitReached = false;
        SharedPreferences prefs = AppLockStore.prefs(this);
        // 定时锁和手动锁各用各的角色台词
        String key = !isPreview && "schedule".equals(prefs.getString("curSource", "")) ? "s_" : "";
        String who = prefs.getString(key + "name", "");
        int attempts = prefs.getInt("attempts", 0);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(32), dp(56), dp(32), dp(40));

        root.addView(text("· 专 注 锁 定 中 ·", 13, PINK), row(0));
        root.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1));

        ImageView avatar = new ImageView(this);
        Bitmap face = decode(prefs.getString(key + "avatar", ""));
        if (face != null) avatar.setImageBitmap(circle(face));
        GradientDrawable ring = new GradientDrawable();
        ring.setShape(GradientDrawable.OVAL);
        ring.setColor(Color.argb(45, 255, 255, 255));
        ring.setStroke(dp(2), PINK);
        avatar.setBackground(ring);
        avatar.setPadding(dp(6), dp(6), dp(6), dp(6));
        if (face != null) root.addView(avatar, new LinearLayout.LayoutParams(dp(120), dp(120)));

        if (!who.isEmpty()) {
            TextView title = text(who, 20, CREAM);
            title.setTypeface(Typeface.DEFAULT_BOLD);
            root.addView(title, row(14));
        }

        TextView bubble = text(limitReached ? "今天给这个应用的时间用完了。" : line(prefs.getString(key + "lines", "[]"), attempts), 16, Color.rgb(58, 40, 55));
        bubble.setLineSpacing(dp(4), 1f);
        bubble.setPadding(dp(20), dp(16), dp(20), dp(16));
        bubble.setBackground(rounded(CREAM, 20));
        bubble.setMaxLines(6);
        root.addView(bubble, row(18));

        clock = text("", 58, CREAM);
        clock.setTypeface(Typeface.create("sans-serif-thin", Typeface.NORMAL));
        root.addView(clock, row(30));
        root.addView(text(isPreview ? "预览效果" : limitReached ? "每日限时" : "这次已经拦住你 " + attempts + " 次", 13, Color.argb(160, 255, 255, 255)), row(4));

        root.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1));
        TextView button = text(isPreview ? "关闭预览" : "乖乖回到桌面", 16, Color.rgb(48, 30, 46));
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setPadding(dp(44), dp(14), dp(44), dp(14));
        button.setBackground(rounded(PINK, 99));
        button.setOnClickListener(v -> hideOverlay());
        root.addView(button, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        View screen = withBackground(root, prefs.getString("theme", "purple"));
        ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(screen, params);
        overlay = screen;
        screen.setAlpha(0f);
        screen.animate().alpha(1f).setDuration(250);
        handler.post(tick);
        // 自动收起，避免一直挡住来电等界面
        handler.postDelayed(hide, 20000);
    }

    private View withBackground(View content, String theme) {
        FrameLayout frame = new FrameLayout(this);
        int[] colors;
        switch (theme) {
            case "ocean": colors = new int[]{0xFF0B1B2E, 0xFF13395A, 0xFF2D6A82}; break;
            case "forest": colors = new int[]{0xFF0F1F18, 0xFF1F3D2E, 0xFF4F6F52}; break;
            case "black": colors = new int[]{0xFF000000, 0xFF000000, 0xFF111111}; break;
            default: colors = new int[]{0xFF1E1728, 0xFF3E2842, 0xFF7A485E};
        }
        frame.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, colors));
        if ("photo".equals(theme)) {
            Bitmap photo = BitmapFactory.decodeFile(new File(getFilesDir(), "lock_bg.jpg").getPath());
            if (photo != null) {
                ImageView image = new ImageView(this);
                image.setScaleType(ImageView.ScaleType.CENTER_CROP);
                image.setImageBitmap(photo);
                frame.addView(image, new FrameLayout.LayoutParams(-1, -1));
                View shade = new View(this);
                shade.setBackgroundColor(0x99000000);
                frame.addView(shade, new FrameLayout.LayoutParams(-1, -1));
            }
        }
        // 文字调大后放不下时可以滑动
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(content, new FrameLayout.LayoutParams(-1, -2));
        frame.addView(scroll, new FrameLayout.LayoutParams(-1, -1));
        return frame;
    }

    private String line(String json, int attempts) {
        try {
            JSONArray lines = new JSONArray(json);
            if (lines.length() > 0) return lines.getString(Math.max(0, attempts - 1) % lines.length());
        } catch (JSONException ignored) {
            // 台词损坏时用默认的
        }
        return DEFAULT_LINES[Math.max(0, attempts - 1) % DEFAULT_LINES.length];
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private TextView text(String value, int sp, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(sp * AppLockStore.prefs(this).getFloat("textScale", 1f));
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        return view;
    }

    private LinearLayout.LayoutParams row(int top) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        params.topMargin = dp(top);
        return params;
    }

    private GradientDrawable rounded(int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(radius));
        return shape;
    }

    private static Bitmap decode(String base64) {
        if (base64.isEmpty()) return null;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static Bitmap circle(Bitmap source) {
        int size = Math.min(source.getWidth(), source.getHeight());
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        new Canvas(out).drawCircle(size / 2f, size / 2f, size / 2f, paint);
        return out;
    }

    private void hideOverlay() {
        handler.removeCallbacks(hide);
        handler.removeCallbacks(tick);
        if (overlay == null) return;
        ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(overlay);
        overlay = null;
    }

    @Override
    public void onInterrupt() {}

    @Override
    public void onDestroy() {
        handler.removeCallbacks(watch);
        stopTracking();
        hideOverlay();
        if (instance == this) unregisterReceiver(screenOff);
        instance = null;
        super.onDestroy();
    }
}
