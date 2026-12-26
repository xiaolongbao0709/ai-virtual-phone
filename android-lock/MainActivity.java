package com.weiguzhi.floatapp;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AppLockPlugin.class);
        super.onCreate(savedInstanceState);
        // 让网页的视口缩放（界面大小设置）在安装包里生效
        getBridge().getWebView().getSettings().setUseWideViewPort(true);
    }
}
