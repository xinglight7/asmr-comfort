package com.dsh.asmr;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/**
 * 保活前台服务：让全局调音在切到别的 App 听 ASMR 时也一直生效，并提供通知栏「停止」。
 * （targetSdk 33，无需声明 foregroundServiceType）
 */
public class ComfortService extends Service {
    public static final String ACTION_START = "com.dsh.asmr.START";
    public static final String ACTION_STOP = "com.dsh.asmr.STOP";
    static final String CHANNEL = "asmr_comfort";
    static final int NID = 7;

    @Override
    public void onCreate() {
        super.onCreate();
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL, "舒适音效", NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                ch.setSound(null, null);
                ch.setDescription("运行中的全局调音");
                nm.createNotificationChannel(ch);
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(a)) {
            AudioCore.get(this).setActive(false);
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            startForeground(NID, buildNotification());
        } catch (Throwable t) {
            stopSelf();
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);

        Intent stop = new Intent(this, ComfortService.class).setAction(ACTION_STOP);
        PendingIntent sp = PendingIntent.getService(this, 1, stop, flags);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(this, CHANNEL);
        else b = new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("耳语调音 · 舒适音效运行中")
                .setContentText("点按打开 App，或在这里停止")
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_SERVICE)
                .addAction(0, "停止", sp);
        return b.build();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // 从最近任务划掉 App：调音一起停，免得用户忘了还在改全局音效
        try { AudioCore.get(this).setActive(false); } catch (Throwable ignored) {}
        stopForeground(true);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        try { AudioCore.get(this).setActive(false); } catch (Throwable ignored) {}
        stopForeground(true);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
