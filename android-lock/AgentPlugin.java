package com.weiguzhi.floatapp;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

@CapacitorPlugin(name = "Agent")
public class AgentPlugin extends Plugin {
    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("enabled", AgentService.instance != null);
        call.resolve(out);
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
        run(call, service -> service.act(call.getString("type", ""), call.getInt("id", -1), call.getString("text", ""), reply(call)));
    }

    /** 任务做完后回到本应用 */
    @PluginMethod
    public void home(PluginCall call) {
        run(call, service -> {
            service.end();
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
