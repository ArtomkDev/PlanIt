package __PACKAGE__.widget;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONException;
import org.json.JSONObject;

import __PACKAGE__.PlanItNotifications;

public final class FocusReceiver extends BroadcastReceiver {
    private static final int ID = 0x5046;
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    static synchronized void sync(Context context, String plan) throws JSONException {
        SharedPreferences prefs = context.getSharedPreferences("planit_focus", Context.MODE_PRIVATE);
        prefs.edit().putString("plan", plan).apply();
        refresh(context, prefs);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        synchronized (FocusReceiver.class) {
            SharedPreferences prefs = context.getSharedPreferences("planit_focus", Context.MODE_PRIVATE);
            try {
                refresh(context, prefs);
            } catch (JSONException invalidPlan) {
                prefs.edit().clear().apply();
                context.getSystemService(NotificationManager.class).cancel(ID);
            }
        }
    }

    private static void refresh(Context context, SharedPreferences prefs) throws JSONException {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent tick = PendingIntent.getBroadcast(context, ID, new Intent(context, FocusReceiver.class), FLAGS);
        alarms.cancel(tick);
        String raw = prefs.getString("plan", null);
        JSONObject plan = raw != null ? new JSONObject(raw) : null;
        long now = System.currentTimeMillis();
        if (plan == null || now >= plan.getLong("end") || !NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            prefs.edit().clear().apply();
            manager.cancel(ID);
            return;
        }
        boolean resting = now >= plan.getLong("workEnd");
        long end = plan.getLong(resting ? "end" : "workEnd");
        Intent open = ScheduleWidgetRenderer.lessonIntent(context).setData(Uri.parse("planit://tasks?focus=1"));
        NotificationCompat.Builder card = new NotificationCompat.Builder(context, plan.getString("channel"))
            .setSmallIcon(PlanItNotifications.smallIcon(context))
            .setContentTitle(plan.getString(resting ? "rest" : "work"))
            .setContentIntent(PendingIntent.getActivity(context, ID, open, FLAGS))
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setSilent(true).setOnlyAlertOnce(true).setOngoing(true)
            .setWhen(end).setUsesChronometer(true).setChronometerCountDown(true)
            .setTimeoutAfter(end - now);
        try {
            manager.notify(ID, card.build());
            WidgetUpdateScheduler.scheduleBoundary(alarms, tick, end);
        } catch (SecurityException revoked) {
            manager.cancel(ID);
        }
    }
}
