package com.weiguzhi.floatapp;

import android.accessibilityservice.AccessibilityService;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** 代操作：只在用户开始任务后工作，只碰任务指定的那一个应用。和应用锁机是两个独立的服务。 */
public class AgentService extends AccessibilityService {
    static AgentService instance;

    interface Result { void done(JSONObject screen, String error); }

    private static final int MAX_STEPS = 20;
    private static final long MAX_MILLIS = 5 * 60 * 1000;
    private static final Pattern BLOCKED_APP = Pattern.compile(
            "bank|pay|wallet|settings|installer|permission|systemui|securitycenter|safecenter|chinamworld|icbc|cmb|abchina|bocmbci|spdb|银行|支付|钱包", Pattern.CASE_INSENSITIVE);
    private static final Pattern PAY_SCREEN = Pattern.compile("支付密码|确认支付|确认付款|确认转账|立即支付|收银台|输入密码|付款方式");
    private static final Pattern FORBIDDEN_CLICK = Pattern.compile("支付|付款|转账|红包|收款|充值|提现|购买|下单|pay", Pattern.CASE_INSENSITIVE);
    private static final Pattern RISKY_CLICK = Pattern.compile("发送|发表|发布|删除|确认|确定|同意|接受|退出|清空|撤回|拉黑|提交|send|delete|ok", Pattern.CASE_INSENSITIVE);

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<AccessibilityNodeInfo> nodes = new ArrayList<>();
    private final List<String> labels = new ArrayList<>();
    private String target;
    private boolean typed;
    private int steps;
    private long deadline;
    private volatile int session;
    private Button stopButton;
    private View dialog;

    private final BroadcastReceiver screenOff = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) { end(); }
    };

    @Override
    protected void onServiceConnected() {
        CrashGuard.install(this);
        instance = this;
        registerReceiver(screenOff, new IntentFilter(Intent.ACTION_SCREEN_OFF));
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }
    @Override public void onInterrupt() { end(); }

    @Override
    public void onDestroy() {
        end();
        if (instance == this) {
            instance = null;
            unregisterReceiver(screenOff);
        }
        super.onDestroy();
    }

    void post(Runnable run) { handler.post(run); }

    /** 开始任务并打开目标应用 */
    void begin(String pkg, Result result) {
        end();
        PackageManager pm = getPackageManager();
        Intent launch = pm.getLaunchIntentForPackage(pkg);
        if (launch == null) { result.done(null, "打不开这个应用"); return; }
        String label = "";
        try { label = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString(); } catch (PackageManager.NameNotFoundException ignored) { }
        if (pkg.equals(getPackageName()) || BLOCKED_APP.matcher(pkg + " " + label).find()) {
            result.done(null, "支付、银行、系统类应用不允许代操作");
            return;
        }
        target = pkg;
        typed = false;
        steps = 0;
        deadline = SystemClock.elapsedRealtime() + MAX_MILLIS;
        showStop();
        startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        later(2500, result);
    }

    void end() {
        session++;
        target = null;
        nodes.clear();
        labels.clear();
        remove(stopButton);
        remove(dialog);
        stopButton = null;
        dialog = null;
    }

    private void later(long delay, Result result) {
        // 微信这类应用冷启动可能要好几秒
        later(delay, 8, result);
    }

    private void later(long delay, int retries, Result result) {
        final int current = session;
        handler.postDelayed(() -> {
            if (current != session) { result.done(null, "已停止"); return; }
            // 页面切换中、应用启动慢、刚点完确认框时，可能暂时读不到
            AccessibilityNodeInfo root = targetRoot();
            if (retries > 0 && (root == null || root.getChildCount() == 0)) { later(1000, retries - 1, result); return; }
            snapshot(result);
        }, delay);
    }

    private AccessibilityNodeInfo targetRoot() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (isTarget(root)) return root;
        // 活动窗口有时是输入法或别的浮窗，再从窗口列表里找一次
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
            AccessibilityNodeInfo other = window.getRoot();
            if (isTarget(other) && window.isActive()) return other;
        }
        return null;
    }

    private boolean isTarget(AccessibilityNodeInfo root) {
        return root != null && root.getPackageName() != null && root.getPackageName().toString().equals(target);
    }

    /** 在悬浮停止键上显示进度，人停在目标应用里也看得到 */
    void note(String message) {
        if (stopButton != null) stopButton.setText("■ 停止 · " + message);
    }

    private static String text(AccessibilityNodeInfo node) {
        if (node.isPassword()) return "";
        CharSequence value = node.getText();
        if (value == null || value.length() == 0) value = node.getContentDescription();
        return value == null ? "" : value.toString().replace('\n', ' ').trim();
    }

    /** 可点控件常常没有自己的文字，取子控件的文字当名字 */
    private static String label(AccessibilityNodeInfo node, int depth) {
        String own = text(node);
        if (!own.isEmpty() || depth > 3) return own;
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < node.getChildCount() && out.length() < 80; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) out.append(label(child, depth + 1)).append(' ');
        }
        return out.toString().trim();
    }

    private void walk(AccessibilityNodeInfo node, JSONArray out, StringBuilder all, boolean[] password) throws JSONException {
        if (node == null || !node.isVisibleToUser()) return;
        if (node.isPassword()) password[0] = true;
        String own = text(node);
        all.append(own).append('\n');
        boolean useful = node.isClickable() || node.isEditable() || node.isScrollable() || !own.isEmpty();
        if (useful && nodes.size() < 150) {
            String name = node.isClickable() ? label(node, 0) : own;
            if (name.length() > 120) name = name.substring(0, 120);
            JSONObject item = new JSONObject().put("id", nodes.size()).put("text", name);
            if (node.isClickable()) item.put("click", true);
            if (node.isEditable()) item.put("input", true);
            if (node.isScrollable()) item.put("scroll", true);
            out.put(item);
            nodes.add(node);
            labels.add(name);
        }
        for (int i = 0; i < node.getChildCount(); i++) walk(node.getChild(i), out, all, password);
    }

    void snapshot(Result result) {
        if (target == null) { result.done(null, "已停止"); return; }
        AccessibilityNodeInfo root = targetRoot();
        if (root == null) { end(); result.done(null, "当前不在目标应用里，已停止"); return; }
        try {
            nodes.clear();
            labels.clear();
            JSONArray items = new JSONArray();
            StringBuilder all = new StringBuilder();
            boolean[] password = new boolean[1];
            walk(root, items, all, password);
            if (items.length() == 0) { end(); result.done(null, "打开了应用，但读不到里面的内容（新版微信可能对无障碍隐藏界面）"); return; }
            if (password[0] || PAY_SCREEN.matcher(all).find()) { end(); result.done(null, "遇到密码或支付页面，已停止"); return; }
            result.done(new JSONObject().put("nodes", items), null);
        } catch (JSONException error) {
            end();
            result.done(null, "读取屏幕失败");
        }
    }

    void act(String type, int id, String value, Result result) {
        if (target == null) { result.done(null, "已停止"); return; }
        if (++steps > MAX_STEPS || SystemClock.elapsedRealtime() > deadline) { end(); result.done(null, "步数或时间用完，已停止"); return; }
        if (targetRoot() == null) { end(); result.done(null, "当前不在目标应用里，已停止"); return; }
        if (type.equals("wait")) { later(2500, result); return; }
        if (type.equals("back")) { performGlobalAction(GLOBAL_ACTION_BACK); later(1200, result); return; }
        if (id < 0 || id >= nodes.size()) { result.done(null, "没有这个控件"); return; }
        AccessibilityNodeInfo node = nodes.get(id);
        if (!node.refresh()) { later(500, result); return; }
        if (type.equals("scroll_down") || type.equals("scroll_up")) {
            node.performAction(type.equals("scroll_down") ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
            later(1200, result);
        } else if (type.equals("type") && node.isEditable() && !node.isPassword()) {
            Bundle args = new Bundle();
            args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value);
            typed = true;
            if (node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) later(900, result);
            else paste(node, value, result);
        } else if (type.equals("click")) {
            click(node, labels.get(id), result);
        } else {
            result.done(null, "不支持的操作");
        }
    }

    private void click(AccessibilityNodeInfo start, String name, Result result) {
        // 屏幕变了就不点，让模型重新看
        final String seen = label(start, 0);
        if (!seen.startsWith(name) && !name.startsWith(seen)) { later(500, result); return; }
        AccessibilityNodeInfo found = start;
        while (found != null && !found.isClickable()) found = found.getParent();
        if (found == null) { result.done(null, "这个位置点不了"); return; }
        final AccessibilityNodeInfo node = found;
        final String actual = label(node, 0);
        if (FORBIDDEN_CLICK.matcher(name + " " + actual).find()) { end(); result.done(null, "涉及支付或转账，已停止"); return; }
        // 输入过文字之后的每一次点击、没有名字的按钮、危险字样，都要本人确认
        boolean ask = typed || actual.isEmpty() || RISKY_CLICK.matcher(actual).find();
        if (!ask) {
            press(node, result);
            return;
        }
        final String draft = drafts(targetRoot());
        confirm("要点击「" + (actual.isEmpty() ? "无名按钮" : actual) + "」" + (draft.isEmpty() ? "" : "\n\n输入框内容：\n" + draft), allowed -> {
            if (!allowed) { end(); result.done(null, "你没有同意，已停止"); return; }
            // 等确认框消失，再核对页面和草稿没有被换掉
            handler.postDelayed(() -> {
                AccessibilityNodeInfo root = targetRoot();
                if (root == null || !node.refresh() || !label(node, 0).equals(actual) || !drafts(root).equals(draft)) {
                    end();
                    result.done(null, "确认期间页面变了，为安全起见已停止");
                    return;
                }
                press(node, result);
            }, 300);
        });
    }

    /** 先用无障碍点击；控件拒绝时，有 Shizuku 就按坐标点 */
    private void press(AccessibilityNodeInfo node, Result result) {
        if (node.performAction(AccessibilityNodeInfo.ACTION_CLICK)) { later(1200, result); return; }
        Rect area = new Rect();
        node.getBoundsInScreen(area);
        if (!AgentShizuku.granted() || area.isEmpty() || underStop(area.centerX(), area.centerY())) { later(1200, result); return; }
        shell(result, "input", "tap", String.valueOf(area.centerX()), String.valueOf(area.centerY()));
    }

    /** 控件不接受直接填字时，聚焦后用剪贴板粘贴（需要 Shizuku） */
    private void paste(AccessibilityNodeInfo node, String value, Result result) {
        if (!AgentShizuku.granted() || !node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)) { later(900, result); return; }
        ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("float", value));
        shell(result, "input", "keyevent", "279");
    }

    private void shell(Result result, String... command) {
        final int current = session;
        new Thread(() -> {
            // 执行前再看一眼：用户可能刚按了停止
            if (current == session) {
                try { AgentShizuku.run(command); } catch (Exception ignored) { }
            }
            handler.post(() -> {
                if (current != session) result.done(null, "已停止");
                else later(1200, result);
            });
        }).start();
    }

    private boolean underStop(int x, int y) {
        if (stopButton == null) return false;
        int[] at = new int[2];
        stopButton.getLocationOnScreen(at);
        return new Rect(at[0], at[1], at[0] + stopButton.getWidth(), at[1] + stopButton.getHeight()).contains(x, y);
    }

    private static String drafts(AccessibilityNodeInfo node) {
        if (node == null) return "";
        StringBuilder out = new StringBuilder();
        if (node.isEditable() && !node.isPassword() && node.getText() != null) out.append(node.getText()).append('\n');
        for (int i = 0; i < node.getChildCount(); i++) out.append(drafts(node.getChild(i)));
        return out.toString();
    }

    interface Answer { void answer(boolean allowed); }

    private void confirm(String message, Answer answer) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(Color.WHITE);
        box.setPadding(48, 40, 48, 24);
        TextView view = new TextView(this);
        view.setText(message);
        view.setTextColor(Color.BLACK);
        view.setTextSize(16);
        view.setMaxLines(12);
        box.addView(view);
        Button yes = new Button(this);
        yes.setText("同意");
        Button no = new Button(this);
        no.setText("不行，停止");
        box.addView(yes);
        box.addView(no);
        final boolean[] answered = new boolean[1];
        final int current = session;
        Answer once = allowed -> {
            if (answered[0]) return;
            answered[0] = true;
            remove(dialog);
            dialog = null;
            answer.answer(allowed && current == session);
        };
        yes.setOnClickListener(v -> once.answer(true));
        no.setOnClickListener(v -> once.answer(false));
        dialog = box;
        add(box, Gravity.CENTER, WindowManager.LayoutParams.MATCH_PARENT);
        // 一分钟没人理就当不同意
        handler.postDelayed(() -> once.answer(false), 60000);
        // 点了悬浮停止键时确认框会被移走，这里把等待中的调用结束掉
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (answered[0]) return;
                if (current != session) once.answer(false);
                else handler.postDelayed(this, 300);
            }
        }, 300);
    }

    private void showStop() {
        Button button = new Button(this);
        button.setText("■ 停止代操作");
        button.setOnClickListener(v -> end());
        stopButton = button;
        add(button, Gravity.TOP | Gravity.END, WindowManager.LayoutParams.WRAP_CONTENT);
    }

    private void add(View view, int gravity, int width) {
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(width, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        params.gravity = gravity;
        ((WindowManager) getSystemService(WINDOW_SERVICE)).addView(view, params);
    }

    private void remove(View view) {
        if (view != null && view.isAttachedToWindow()) ((WindowManager) getSystemService(WINDOW_SERVICE)).removeView(view);
    }
}
