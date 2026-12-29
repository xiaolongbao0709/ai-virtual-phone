package com.weiguzhi.floatapp;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.view.WindowManager;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppLockPlugin.class);
        registerPlugin(AgentPlugin.class);
        registerPlugin(NoticePlugin.class);
        super.onCreate(savedInstanceState);
        CrashGuard.starting(this);
        getWindow().getDecorView().postDelayed(() -> CrashGuard.settled(this), 6000);
        // 让网页的视口缩放（界面大小设置）在安装包里生效
        getBridge().getWebView().getSettings().setUseWideViewPort(true);
        // 键盘弹出、旋转屏幕后按新的可用区域重新缩放
        ((View) getBridge().getWebView().getParent()).addOnLayoutChangeListener(
                (view, l, t, r, b, ol, ot, or, ob) -> view.post(this::applyUiScale));
        // “彻底隐藏”时，系统栏被别的窗口带出来后马上收回去
        ViewCompat.setOnApplyWindowInsetsListener(getWindow().getDecorView(), (view, insets) -> {
            if (insets.isVisible(WindowInsetsCompat.Type.statusBars())
                    && !CrashGuard.safeMode(this) && AppLockStore.prefs(this).getBoolean("immersive_full", false)) {
                view.postDelayed(() -> applyImmersive(this, true), 300);
            }
            return ViewCompat.onApplyWindowInsets(view, insets);
        });
    }

    @Override
    public void onStop() {
        // 正常切走不算闪退
        CrashGuard.settled(this);
        super.onStop();
    }

    // 界面大小：网页按放大后的尺寸排版，再整体缩小到屏幕里
    void applyUiScale() {
        float scale = CrashGuard.safeMode(this) ? 1f : AppLockStore.prefs(this).getFloat("uiScale", 1f);
        WebView web = getBridge().getWebView();
        View parent = (View) web.getParent();
        int width = parent.getWidth() - parent.getPaddingLeft() - parent.getPaddingRight();
        int height = parent.getHeight() - parent.getPaddingTop() - parent.getPaddingBottom();
        if (width <= 0 || height <= 0) return;
        int wantWidth = scale == 1f ? ViewGroup.LayoutParams.MATCH_PARENT : Math.round(width / scale);
        int wantHeight = scale == 1f ? ViewGroup.LayoutParams.MATCH_PARENT : Math.round(height / scale);
        web.setPivotX(0);
        web.setPivotY(0);
        web.setScaleX(scale);
        web.setScaleY(scale);
        ViewGroup.LayoutParams params = web.getLayoutParams();
        if (params.width != wantWidth || params.height != wantHeight) {
            params.width = wantWidth;
            params.height = wantHeight;
            web.setLayoutParams(params);
        }
    }

    // 系统栏会在切回应用、收起键盘后出现，重新获得焦点时再藏一次
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && AppLockStore.prefs(this).getBoolean("immersive", false)) applyImmersive(this, true);
    }

    static void applyImmersive(Activity activity, boolean enabled) {
        boolean full = enabled && !CrashGuard.safeMode(activity) && AppLockStore.prefs(activity).getBoolean("immersive_full", false);
        // 让画面铺进摄像头所在的那一条，否则隐藏后顶部还会留一道空白
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams attrs = activity.getWindow().getAttributes();
            attrs.layoutInDisplayCutoutMode = full
                    ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            activity.getWindow().setAttributes(attrs);
        }
        // Android 15 起系统本来就是铺满的，旧系统按选项切换
        if (Build.VERSION.SDK_INT < 35) WindowCompat.setDecorFitsSystemWindows(activity.getWindow(), !full);
        WindowInsetsControllerCompat bars =
                WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView());
        if (enabled) {
            bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            bars.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            bars.show(WindowInsetsCompat.Type.systemBars());
        }
    }
}
