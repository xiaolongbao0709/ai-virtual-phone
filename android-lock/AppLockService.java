package com.weiguzhi.floatapp;

import android.accessibilityservice.AccessibilityService;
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
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;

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
            long left = AppLockStore.endsAt(AppLockService.this) - System.currentTimeMillis();
            if (!preview && left <= 0) {
                hideOverlay();
                return;
            }
            long seconds = preview ? 25 * 60 : (left + 999) / 1000;
            clock.setText(String.format(java.util.Locale.US, "%02d:%02d", seconds / 60, seconds % 60));
            handler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onServiceConnected() {
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence name = event.getPackageName();
        if (name == null || !AppLockStore.locked(this)) return;
        String pkg = name.toString();
        if (!AppLockStore.packages(this).contains(pkg) || AppLockStore.protectedPackages(this).contains(pkg)) return;
        performGlobalAction(GLOBAL_ACTION_HOME);
        if (overlay != null) return;
        SharedPreferences prefs = AppLockStore.prefs(this);
        prefs.edit().putInt("attempts", prefs.getInt("attempts", 0) + 1).apply();
        showOverlay(false);
    }

    void showOverlay(boolean isPreview) {
        hideOverlay();
        preview = isPreview;
        SharedPreferences prefs = AppLockStore.prefs(this);
        String who = prefs.getString("name", "");
        int attempts = prefs.getInt("attempts", 0);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setPadding(dp(32), dp(56), dp(32), dp(40));
        root.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.rgb(30, 23, 40), Color.rgb(62, 40, 66), Color.rgb(122, 72, 94)}));

        root.addView(text("· 专 注 锁 定 中 ·", 13, PINK), row(0));
        root.addView(new View(this), new LinearLayout.LayoutParams(1, 0, 1));

        ImageView avatar = new ImageView(this);
        Bitmap face = decode(prefs.getString("avatar", ""));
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

        TextView bubble = text(line(prefs, attempts), 16, Color.rgb(58, 40, 55));
        bubble.setLineSpacing(dp(4), 1f);
        bubble.setPadding(dp(20), dp(16), dp(20), dp(16));
        bubble.setBackground(rounded(CREAM, 20));
        bubble.setMaxLines(6);
        root.addView(bubble, row(18));

        clock = text("", 58, CREAM);
        clock.setTypeface(Typeface.create("sans-serif-thin", Typeface.NORMAL));
        root.addView(clock, row(30));
        root.addView(text(isPreview ? "预览效果" : "这次已经拦住你 " + attempts + " 次", 13, Color.argb(160, 255, 255, 255)), row(4));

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
        ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(root, params);
        overlay = root;
        root.setAlpha(0f);
        root.animate().alpha(1f).setDuration(250);
        handler.post(tick);
        // 自动收起，避免一直挡住来电等界面
        handler.postDelayed(hide, 20000);
    }

    private String line(SharedPreferences prefs, int attempts) {
        try {
            JSONArray lines = new JSONArray(prefs.getString("lines", "[]"));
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
        view.setTextSize(sp);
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
        hideOverlay();
        instance = null;
        super.onDestroy();
    }
}
