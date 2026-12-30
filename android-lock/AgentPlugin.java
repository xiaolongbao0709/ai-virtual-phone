package com.weiguzhi.floatapp;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.widget.Toast;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

import rikka.shizuku.Shizuku;

@CapacitorPlugin(name = "Agent")
public class AgentPlugin extends Plugin {
    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("enabled", AgentService.instance != null);
        out.put("shizukuRunning", AgentShizuku.running());
        out.put("shizukuGranted", AgentShizuku.granted());
        call.resolve(out);
    }

    @PluginMethod
    public void requestShizuku(PluginCall call) {
        if (!AgentShizuku.running()) { call.reject("Shizuku 没有运行，请先打开 Shizuku 并启动服务"); return; }
        if (AgentShizuku.granted()) { call.resolve(); return; }
        // 结果不用回传，用户点完弹窗回到页面时网页会重新查询状态
        try {
            if (Shizuku.shouldShowRequestPermissionRationale()) { call.reject("授权被拒绝过，请到 Shizuku 应用里手动允许 Float"); return; }
            Shizuku.addRequestPermissionResultListener(new Shizuku.OnRequestPermissionResultListener() {
                @Override
                public void onRequestPermissionResult(int code, int result) {
                    Shizuku.removeRequestPermissionResultListener(this);
                    if (result == PackageManager.PERMISSION_GRANTED) call.resolve();
                    else call.reject("你没有授权 Shizuku");
                }
            });
            Shizuku.requestPermission(1);
        } catch (Throwable error) {
            call.reject("请求 Shizuku 授权失败");
        }
    }

    @PluginMethod
    public void enableByShizuku(PluginCall call) {
        if (!AgentShizuku.granted()) { call.reject("还没有 Shizuku 授权"); return; }
        new Thread(() -> {
            try {
                AgentShizuku.enableAgent(getContext());
                // 等系统把服务连上
                for (int i = 0; i < 20 && AgentService.instance == null; i++) Thread.sleep(200);
                if (AgentService.instance == null) call.reject("已写入设置，但服务还没连上，请到系统无障碍里检查");
                else call.resolve();
            } catch (Exception error) {
                call.reject("开启失败：" + error.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void setBall(PluginCall call) {
        run(call, service -> {
            service.setBall(call.getBoolean("enabled", false) ? call.getString("tasks", "[]") : null);
            call.resolve();
        });
    }

    @PluginMethod
    public void takePending(PluginCall call) {
        run(call, service -> {
            JSObject out = new JSObject();
            if (service.pending != null) out.put("task", service.pending);
            service.pending = null;
            call.resolve(out);
        });
    }

    @PluginMethod
    public void note(PluginCall call) {
        run(call, service -> { service.note(call.getString("text", "")); call.resolve(); });
    }

    @PluginMethod
    public void openAccessibility(PluginCall call) {
        getContext().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        call.resolve();
    }

    private AgentService.Result reply(PluginCall call) {
        return (screen, error) -> {
            if (error != null) { call.reject(error); return; }
            try { call.resolve(JSObject.fromJSONObject(screen)); }
            catch (JSONException failed) { call.reject("读取屏幕失败"); }
        };
    }

    private void run(PluginCall call, java.util.function.Consumer<AgentService> action) {
        AgentService service = AgentService.instance;
        if (service == null) { call.reject("请先开启「Float 代操作」无障碍权限"); return; }
        service.post(() -> action.accept(service));
    }

    @PluginMethod
    public void start(PluginCall call) {
        run(call, service -> service.begin(call.getString("pkg", ""), reply(call)));
    }

    @PluginMethod
    public void act(PluginCall call) {
        run(call, service -> service.act(call.getString("type", ""), call.getInt("id", -1), call.getString("text", ""),
                call.getInt("x", -1), call.getInt("y", -1), reply(call)));
    }

    /** 任务做完后回到本应用 */
    @PluginMethod
    public void home(PluginCall call) {
        run(call, service -> {
            service.end();
            String message = call.getString("message", "");
            if (!message.isEmpty()) Toast.makeText(service, message, Toast.LENGTH_LONG).show();
            Intent launch = service.getPackageManager().getLaunchIntentForPackage(service.getPackageName());
            if (launch != null) service.startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            call.resolve();
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        run(call, service -> { service.end(); call.resolve(); });
    }
}
