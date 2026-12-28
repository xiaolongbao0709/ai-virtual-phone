package com.weiguzhi.floatdevice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

/** 手机桌面上的桌宠：可拖动，点一下说话，长按回到应用。需要“显示在其他应用上层”权限。 */
public class PetService extends Service {
    static final String STOP = "com.weiguzhi.floatdevice.STOP_PET";
    static volatile boolean running = false;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private WindowManager windows;
    private LinearLayout root;
    private TextView bubble;
    private WindowManager.LayoutParams params;
    private String[] lines = new String[0];
    private int next = 0;

    private final Runnable hideBubble = () -> bubble.setVisibility(View.GONE);
    private final Runnable chatter = new Runnable() {
        @Override
        public void run() {
            speak();
            handler.postDelayed(this, (15 + (long) (Math.random() * 20)) * 60_000L);
        }
    };

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String name = intent.getStringExtra("name");
        notifyRunning(name);
        if (!Settings.canDrawOverlays(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String[] given = intent.getStringArrayExtra("lines");
        lines = given == null ? new String[0] : given;
        next = 0;
        remove();
        show(name, intent.getStringExtra("avatar"));
        running = true;
        handler.removeCallbacks(chatter);
        handler.post(chatter);
        return START_REDELIVER_INTENT;
    }

    private void notifyRunning(String name) {
        NotificationManager manager = getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel("pet", "桌宠", NotificationManager.IMPORTANCE_MIN));
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, PetService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(this, "pet")
            .setSmallIcon(android.R.drawable.star_on)
            .setContentTitle((name == null ? "桌宠" : name) + " 在桌面陪你")
            .setOngoing(true)
            .addAction(new Notification.Action.Builder(null, "收起", stop).build())
            .build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(7301, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(7301, notification);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private static GradientDrawable rounded(int color, float radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(radius);
        return shape;
    }

    private void show(String name, String avatar) {
        windows = getSystemService(WindowManager.class);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        bubble = new TextView(this);
        bubble.setBackground(rounded(Color.parseColor("#F22B2231"), dp(14)));
        bubble.setTextColor(Color.WHITE);
        bubble.setTextSize(13);
        bubble.setMaxWidth(dp(200));
        bubble.setPadding(dp(12), dp(8), dp(12), dp(8));
        bubble.setVisibility(View.GONE);
        root.addView(bubble, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        Bitmap bitmap = null;
        if (avatar != null && !avatar.isEmpty()) {
            byte[] bytes = Base64.decode(avatar, Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        }
        View face;
        if (bitmap != null) {
            ImageView image = new ImageView(this);
            image.setImageBitmap(bitmap);
            image.setScaleType(ImageView.ScaleType.CENTER_CROP);
            face = image;
        } else {
            TextView initial = new TextView(this);
            initial.setText(name == null || name.isEmpty() ? "TA" : name.substring(0, name.offsetByCodePoints(0, 1)));
            initial.setTextSize(26);
            initial.setTextColor(Color.WHITE);
            initial.setGravity(Gravity.CENTER);
            face = initial;
        }
        face.setBackground(rounded(Color.parseColor("#FF7A485E"), dp(36)));
        face.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setOval(0, 0, view.getWidth(), view.getHeight());
            }
        });
        face.setClipToOutline(true);
        root.addView(face, new LinearLayout.LayoutParams(dp(72), dp(72)));

        params = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = dp(12);
        params.y = dp(220);
        face.setOnTouchListener(new Drag());
        windows.addView(root, params);
    }

    private void speak() {
        if (bubble == null || lines.length == 0) return;
        bubble.setText(lines[next++ % lines.length]);
        bubble.setVisibility(View.VISIBLE);
        handler.removeCallbacks(hideBubble);
        handler.postDelayed(hideBubble, 6000);
    }

    private void openApp() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private final class Drag implements View.OnTouchListener {
        private float downX, downY;
        private int startX, startY;
        private boolean moved, held;
        private final Runnable hold = () -> { held = true; openApp(); };

        @Override
        public boolean onTouch(View view, MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = event.getRawX();
                    downY = event.getRawY();
                    startX = params.x;
                    startY = params.y;
                    moved = held = false;
                    handler.postDelayed(hold, 600);
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
                    if (Math.hypot(dx, dy) > ViewConfiguration.get(PetService.this).getScaledTouchSlop()) {
                        moved = true;
                        handler.removeCallbacks(hold);
                    }
                    if (moved && root != null) {
                        params.x = startX + Math.round(dx);
                        params.y = startY + Math.round(dy);
                        windows.updateViewLayout(root, params);
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    handler.removeCallbacks(hold);
                    if (!moved && !held) speak();
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    handler.removeCallbacks(hold);
                    return true;
                default:
                    return false;
            }
        }
    }

    private void remove() {
        if (root != null) windows.removeView(root);
        root = null;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        remove();
        running = false;
        super.onDestroy();
    }
}
