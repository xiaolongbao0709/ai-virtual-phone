package com.weiguzhi.floatapp;

import android.accessibilityservice.AccessibilityService;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 只读取前台应用的包名，不读取屏幕内容。 */
public class AppLockService extends AccessibilityService {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable hide = this::hideOverlay;
    private View overlay;

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence name = event.getPackageName();
        if (name == null || !AppLockStore.locked(this)) return;
        String pkg = name.toString();
        if (!AppLockStore.packages(this).contains(pkg) || AppLockStore.protectedPackages(this).contains(pkg)) return;
        performGlobalAction(GLOBAL_ACTION_HOME);
        showOverlay();
    }

    private void showOverlay() {
        hideOverlay();
        long left = Math.max(1, (AppLockStore.endsAt(this) - System.currentTimeMillis() + 59999) / 60000);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.rgb(43, 34, 49));
        box.setPadding(60, 60, 60, 60);

        TextView text = new TextView(this);
        text.setText("这个应用锁住了\n还剩约 " + left + " 分钟");
        text.setTextColor(Color.rgb(248, 239, 243));
        text.setTextSize(22);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, 0, 0, 60);
        box.addView(text);

        Button button = new Button(this);
        button.setText("知道了");
        button.setOnClickListener(v -> hideOverlay());
        box.addView(button, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.OPAQUE);
        ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(box, params);
        overlay = box;
        handler.postDelayed(hide, 5000);
    }

    private void hideOverlay() {
        handler.removeCallbacks(hide);
        if (overlay == null) return;
        ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(overlay);
        overlay = null;
    }

    @Override
    public void onInterrupt() {}

    @Override
    public void onDestroy() {
        hideOverlay();
        super.onDestroy();
    }
}
