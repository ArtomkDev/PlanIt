package __PACKAGE__.widget;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.graphics.ColorUtils;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.NumberFormat;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

import __PACKAGE__.PlanItNotifications;
import __PACKAGE__.R;

public final class LiveClassReceiver extends BroadcastReceiver {
    private static final String PREFS = "planit_live_class";
    private static final int ID = 0x504C;
    private static final int FLAGS = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;

    static synchronized void sync(Context context, String plan) throws JSONException {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (plan == null) prefs.edit().clear().apply();
        else prefs.edit().putString("plan", plan).apply();
        refresh(context, prefs, null);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        synchronized (LiveClassReceiver.class) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            try {
                refresh(context, prefs, intent);
            } catch (JSONException invalidPlan) {
                prefs.edit().clear().apply();
                context.getSystemService(NotificationManager.class).cancel(ID);
            }
        }
    }

    private static PendingIntent alarm(Context context, int code) {
        return PendingIntent.getBroadcast(context, code, new Intent(context, LiveClassReceiver.class), FLAGS);
    }

    private static void refresh(Context context, SharedPreferences prefs, Intent intent) throws JSONException {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        PendingIntent boundary = alarm(context, 0);
        PendingIntent tick = alarm(context, 1);
        alarms.cancel(tick);
        alarms.cancel(boundary);
        String raw = prefs.getString("plan", null);
        if (raw == null || !NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            manager.cancel(ID);
            return;
        }

        JSONObject plan = new JSONObject(raw);
        JSONArray classes = plan.getJSONArray("classes");
        long now = System.currentTimeMillis();
        // A delayed swipe from a previous account can have the same schedule URL.
        String dismissSession = prefs.getString("dismissSession", null);
        String swipe = intent != null && dismissSession != null && dismissSession.equals(intent.getAction())
            ? intent.getStringExtra("dismiss") : null;
        String legacy = prefs.getString("dismissed", null);
        Set<String> dismissed = prefs.getStringSet("dismissedUrls", Collections.emptySet());
        Set<String> activeDismissals = new HashSet<>();
        JSONObject current = null;
        long nextStart = Long.MAX_VALUE;
        long lastDismissedEnd = 0;
        for (int i = 0; i < classes.length(); i++) {
            JSONObject item = classes.getJSONObject(i);
            long start = item.getLong("start");
            long end = item.getLong("end");
            if (end <= now) continue;
            if (start > now) {
                nextStart = start;
                break;
            }
            String url = item.getString("url");
            if (url.equals(swipe) || url.equals(legacy) || dismissed.contains(url)) {
                activeDismissals.add(url);
                lastDismissedEnd = Math.max(lastDismissedEnd, end);
                continue;
            }
            // The plan orders ties by end and URL. A later start takes over until that class ends.
            if (current == null || start > current.getLong("start")) current = item;
        }
        if (legacy != null || !dismissed.equals(activeDismissals)) {
            prefs.edit().remove("dismissed").putStringSet("dismissedUrls", activeDismissals).apply();
        }
        if (current == null) {
            manager.cancel(ID);
            // Keep the final dismissal through a re-sync without waking for every hidden class.
            if (nextStart == Long.MAX_VALUE && lastDismissedEnd > 0) nextStart = lastDismissedEnd;
            if (nextStart == Long.MAX_VALUE) prefs.edit().clear().apply();
            else WidgetUpdateScheduler.scheduleBoundary(alarms, boundary, nextStart);
            return;
        }
        if (dismissSession == null) {
            dismissSession = UUID.randomUUID().toString();
            prefs.edit().putString("dismissSession", dismissSession).apply();
        }
        long end = current.getLong("end");
        try {
            show(context, manager, plan, current, now, current.getLong("start"), end, dismissSession);
        } catch (SecurityException revoked) {
            manager.cancel(ID);
            return;
        }
        long change = Math.min(end, nextStart);
        WidgetUpdateScheduler.scheduleBoundary(alarms, boundary, change);
        // System UI runs the countdown. Only redraw progress while the device is awake.
        if (change - now > 60_000L) {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
                    alarms.setExact(AlarmManager.RTC, now + 60_000L, tick);
                } else {
                    alarms.set(AlarmManager.RTC, now + 60_000L, tick);
                }
            } catch (SecurityException revoked) {
                alarms.set(AlarmManager.RTC, now + 60_000L, tick);
            }
        }
    }

    private static void show(Context context, NotificationManager manager, JSONObject plan,
                             JSONObject item, long now, long start, long end, String dismissSession) throws JSONException {
        String url = item.getString("url");
        Intent open = ScheduleWidgetRenderer.lessonIntent(context).setData(Uri.parse(url));
        Intent dismiss = new Intent(context, LiveClassReceiver.class).setAction(dismissSession)
            .setData(Uri.parse(url)).putExtra("dismiss", url);
        long remaining = end - now;
        long base = SystemClock.elapsedRealtime() + remaining;
        boolean pause = "break".equals(item.optString("kind"));
        String label = plan.getString(pause ? "startsIn" : "timeLeft");
        float fraction = (float) remaining / (end - start);
        Bitmap progress = progressBar(context, item, fraction, pause);
        String percent = NumberFormat.getPercentInstance().format(fraction);
        NotificationCompat.Builder card = new NotificationCompat.Builder(context, plan.getString("channel"))
            .setSmallIcon(PlanItNotifications.smallIcon(context))
            .setColor(Color.parseColor(item.getString("color")))
            .setContentTitle(item.getString("subject"))
            .setContentText(item.getString("detail"))
            .setContentIntent(PendingIntent.getActivity(context, ID, open, FLAGS))
            .setDeleteIntent(PendingIntent.getBroadcast(context, 2, dismiss, FLAGS))
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setOngoing(true)
            .setShowWhen(false)
            .setTimeoutAfter(remaining)
            .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
            .setCustomContentView(layout(context, item, progress, percent, base, pause ? label : null, false))
            .setCustomBigContentView(layout(context, item, progress, percent, base, label, true));
        manager.notify(ID, card.build());
    }

    private static RemoteViews layout(Context context, JSONObject item, Bitmap progress, String percent,
                                      long base, String label, boolean expanded) throws JSONException {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.planit_live_class);
        views.setTextViewText(R.id.live_subject, item.getString("subject"));
        views.setInt(R.id.live_subject, "setMaxLines", expanded ? 2 : 1);
        views.setTextViewText(R.id.live_detail, item.getString("detail"));
        views.setViewVisibility(R.id.live_detail, expanded ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.live_timer_label, label);
        views.setViewVisibility(R.id.live_timer_label, expanded ? View.VISIBLE : View.GONE);
        views.setTextViewTextSize(R.id.live_countdown, TypedValue.COMPLEX_UNIT_SP, expanded ? 22 : 16);
        views.setChronometerCountDown(R.id.live_countdown, true);
        views.setChronometer(R.id.live_countdown, base, !expanded && label != null ? label + " %s" : null, true);
        views.setImageViewBitmap(R.id.live_progress, progress);
        views.setContentDescription(R.id.live_progress, percent);
        return views;
    }

    private static int progressColor(Context context, String hex, boolean muted) {
        int color = Color.parseColor(hex);
        if (muted) color = ColorUtils.blendARGB(color, Color.GRAY, 0.65f);
        int surface = context.getColor(R.color.planit_widget_surface);
        int foreground = context.getColor(R.color.planit_widget_text);
        // Leave enough contrast for the tinted track and the system's notification surface.
        for (int step = 0; step < 10; step++) {
            int shade = ColorUtils.blendARGB(color, foreground, step / 10f);
            if (ColorUtils.calculateContrast(shade, surface) >= 5) return shade;
        }
        return foreground;
    }

    private static Bitmap progressBar(Context context, JSONObject item, float fraction, boolean muted) throws JSONException {
        // Both notification sizes share one thin strip, including on Android 10 and 11.
        int width = 960, height = 15;
        float radius = height / 2f;
        Bitmap image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        JSONObject gradient = item.optJSONObject("gradient");
        if (gradient == null) {
            paint.setColor(progressColor(context, item.getString("color"), muted));
        } else {
            JSONArray stops = gradient.getJSONArray("stops");
            int[] colors = new int[stops.length()];
            float[] positions = new float[stops.length()];
            for (int i = 0; i < colors.length; i++) {
                JSONObject stop = stops.getJSONObject(i);
                colors[i] = progressColor(context, stop.getString("color"), muted);
                positions[i] = (float) stop.getDouble("position");
            }
            paint.setShader(new LinearGradient(0, 0, width, 0, colors, positions, Shader.TileMode.CLAMP));
        }
        Canvas canvas = new Canvas(image);
        paint.setAlpha(40);
        canvas.drawRoundRect(0, 0, width, height, radius, radius, paint);
        paint.setAlpha(255);
        canvas.drawRoundRect(0, 0, width * fraction, height, radius, radius, paint);
        return image;
    }
}
