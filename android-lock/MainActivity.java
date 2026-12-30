package com.weiguzhi.floatapp;

import android.app.Activity;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;

import androidx.activity.OnBackPressedCallback;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    float appliedScale = 1f;
    private static boolean wasFull;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppLockPlugin.class);
        registerPlugin(AgentPlugin.class);
        registerPlugin(NoticePlugin.class);
        super.onCreate(savedInstanceState);
        CrashGuard.starting(this);
        // 返回键/侧滑：交给网页返回上一级，网页没处可退才回手机桌面
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript(
                        "!!(window.__floatBack && window.__floatBack())",
                        handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
            }
        });
        appliedScale = CrashGuard.safeMode(this) ? 1f : AppLockStore.prefs(this).getFloat("uiScale", 1f);
        // 屏幕旋转、键盘弹出时可用区域会变，跟着重新算
        View holder = (View) getBridge().getWebView().getParent();
        holder.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> v.post(this::applyWebScale));
        getWindow().getDecorView().postDelayed(() -> CrashGuard.settled(this), 6000);
        // 让网页的视口缩放（界面大小设置）在安装包里生效
        getBridge().getWebView().getSettings().setUseWideViewPort(true);
        // “彻底隐藏”时，系统栏被别的窗口带出来后马上收回去
        // 不能挂在 DecorView 上：会顶掉 Capacitor 给键盘让位置的监听，键盘一弹整页就被顶上去
        ViewCompat.setOnApplyWindowInsetsListener(holder, (view, insets) -> {
            if (insets.isVisible(WindowInsetsCompat.Type.statusBars())
                    && !CrashGuard.safeMode(this) && AppLockStore.prefs(this).getBoolean("immersive_full", false)) {
                view.postDelayed(() -> applyImmersive(this, true), 300);
            }
            // 键盘让位只改内边距时不会触发布局变化监听，这里补算一次缩放尺寸
            view.post(this::applyWebScale);
            return ViewCompat.onApplyWindowInsets(view, insets);
        });
        // 外层已经把 WebView 缩到键盘上方了。新版系统 WebView（139 起）收到键盘高度后
        // 还会自己再缩一次可视区域，界面缩放时表现为输入栏被裁掉、整页能上下拖动。
        // 所以交给 WebView 之前把键盘高度清零（清零而不是吞掉，否则收键盘后状态会残留）
        ViewCompat.setOnApplyWindowInsetsListener(getBridge().getWebView(), (view, insets) ->
                ViewCompat.onApplyWindowInsets(view, new WindowInsetsCompat.Builder(insets)
                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                        .setVisible(WindowInsetsCompat.Type.ime(), false)
                        .build()));
    }

    // 界面大小：WebView 不理会应用自己改的显示密度，所以把它排得大一些再整体缩小
    void applyWebScale() {
        View web = getBridge().getWebView();
        View holder = (View) web.getParent();
        int width = holder.getWidth() - holder.getPaddingLeft() - holder.getPaddingRight();
        int height = holder.getHeight() - holder.getPaddingTop() - holder.getPaddingBottom();
        if (width <= 0 || height <= 0) return;
        ViewGroup.LayoutParams params = web.getLayoutParams();
        int wantWidth = appliedScale == 1f ? ViewGroup.LayoutParams.MATCH_PARENT : Math.round(width / appliedScale);
        int wantHeight = appliedScale == 1f ? ViewGroup.LayoutParams.MATCH_PARENT : Math.round(height / appliedScale);
        web.setPivotX(0);
        web.setPivotY(0);
        web.setScaleX(appliedScale);
        web.setScaleY(appliedScale);
        if (params.width != wantWidth || params.height != wantHeight) {
            params.width = wantWidth;
            params.height = wantHeight;
            web.setLayoutParams(params);
        }
    }

    @Override
    public void onStop() {
        // 正常切走不算闪退
        CrashGuard.settled(this);
        super.onStop();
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
        if (Build.VERSION.SDK_INT < 35 && (full || wasFull)) WindowCompat.setDecorFitsSystemWindows(activity.getWindow(), !full);
        wasFull = full;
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
