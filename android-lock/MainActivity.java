package com.weiguzhi.floatapp;

import android.app.Activity;
import android.os.Bundle;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppLockPlugin.class);
        registerPlugin(AgentPlugin.class);
        super.onCreate(savedInstanceState);
        // 让网页的视口缩放（界面大小设置）在安装包里生效
        getBridge().getWebView().getSettings().setUseWideViewPort(true);
    }

    // 系统栏会在切回应用、收起键盘后出现，重新获得焦点时再藏一次
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && AppLockStore.prefs(this).getBoolean("immersive", false)) applyImmersive(this, true);
    }

    static void applyImmersive(Activity activity, boolean enabled) {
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
