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
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.graphics.ColorUtils;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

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
        refresh(context, prefs);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        synchronized (LiveClassReceiver.class) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            if (intent.hasExtra("dismiss")) {
                prefs.edit().putString("dismissed", intent.getStringExtra("dismiss")).apply();
            }
            try {
                refresh(context, prefs);
            } catch (JSONException invalidPlan) {
                prefs.edit().clear().apply();
                context.getSystemService(NotificationManager.class).cancel(ID);
            }
        }
    }

    private static PendingIntent alarm(Context context, int code) {
        return PendingIntent.getBroadcast(context, code, new Intent(context, LiveClassReceiver.class), FLAGS);
    }

    private static void refresh(Context context, SharedPreferences prefs) throws JSONException {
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
        String dismissed = prefs.getString("dismissed", null);
        JSONObject current = null;
        long nextStart = Long.MAX_VALUE;
        for (int i = 0; i < classes.length(); i++) {
            JSONObject item = classes.getJSONObject(i);
            long start = item.getLong("start");
            long end = item.getLong("end");
            if (end <= now || item.getString("url").equals(dismissed)) continue;
            if (start > now) {
                nextStart = start;
                break;
            }
            // The plan orders ties by end and URL. A later start takes over until that class ends.
            if (current == null || start > current.getLong("start")) current = item;
        }
        if (current == null) {
            manager.cancel(ID);
            if (nextStart == Long.MAX_VALUE) prefs.edit().clear().apply();
            else WidgetUpdateScheduler.scheduleBoundary(alarms, boundary, nextStart);
            return;
        }
        long end = current.getLong("end");
        try {
            show(context, manager, plan, current, now, current.getLong("start"), end);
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
                             JSONObject item, long now, long start, long end) throws JSONException {
        String url = item.getString("url");
        Intent open = ScheduleWidgetRenderer.lessonIntent(context).setData(Uri.parse(url));
        Intent dismiss = new Intent(context, LiveClassReceiver.class).setData(Uri.parse(url)).putExtra("dismiss", url);
        long remaining = end - now;
        long base = SystemClock.elapsedRealtime() + remaining;
        int progress = (int) (remaining * 1000 / (end - start));
        // A break leads to the next class. Count down to its start over muted class colors.
        boolean pause = "break".equals(item.optString("kind"));
        String format = pause ? plan.getString("startsIn") + " %s" : null;
        Bitmap background = background(item, pause);
        NotificationCompat.Builder card = new NotificationCompat.Builder(context, plan.getString("channel"))
            .setSmallIcon(PlanItNotifications.smallIcon(context))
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
            .setCustomContentView(layout(context, item, background, base, format, progress, false))
            .setCustomBigContentView(layout(context, item, background, base, format, progress, true));
        manager.notify(ID, card.build());
    }

    private static RemoteViews layout(Context context, JSONObject item, Bitmap background,
                                       long base, String format, int progress, boolean expanded) throws JSONException {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.planit_live_class);
        views.setImageViewBitmap(R.id.live_background, background);
        views.setTextViewText(R.id.live_subject, item.getString("subject"));
        views.setTextViewText(R.id.live_detail, item.getString("detail"));
        views.setViewVisibility(R.id.live_detail, expanded ? View.VISIBLE : View.GONE);
        views.setChronometerCountDown(R.id.live_countdown, true);
        views.setChronometer(R.id.live_countdown, base, format, true);
        views.setProgressBar(R.id.live_progress, 1000, progress, false);
        return views;
    }

    private static int behindWhiteText(String hex) {
        int color = Color.parseColor(hex);
        double luminance = ColorUtils.calculateLuminance(color);
        double limit = 1.05 / 4.5 - 0.05;
        if (luminance <= limit) return color;
        float shade = (float) (1 - Math.pow(limit / luminance, 1 / 2.2));
        return ColorUtils.blendARGB(color, Color.BLACK, shade);
    }

    private static Bitmap background(JSONObject item, boolean muted) throws JSONException {
        Bitmap image = Bitmap.createBitmap(512, 112, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        JSONObject gradient = item.optJSONObject("gradient");
        if (gradient == null) {
            paint.setColor(behindWhiteText(item.getString("color")));
        } else {
            JSONArray stops = gradient.getJSONArray("stops");
            int[] colors = new int[stops.length()];
            float[] positions = new float[stops.length()];
            for (int i = 0; i < colors.length; i++) {
                JSONObject stop = stops.getJSONObject(i);
                colors[i] = behindWhiteText(stop.getString("color"));
                positions[i] = (float) stop.getDouble("position");
            }
            if (gradient.getBoolean("radial")) {
                paint.setShader(new RadialGradient(256, 56, 262, colors, positions, Shader.TileMode.CLAMP));
            } else {
                double angle = Math.toRadians(gradient.getDouble("angle"));
                float x = (float) Math.cos(angle), y = (float) Math.sin(angle);
                float r = 256 * Math.abs(x) + 56 * Math.abs(y);
                paint.setShader(new LinearGradient(256 - r*x, 56 - r*y, 256 + r*x, 56 + r*y,
                    colors, positions, Shader.TileMode.CLAMP));
            }
        }
        if (muted) {
            ColorMatrix matrix = new ColorMatrix();
            matrix.setSaturation(0.35f);
            paint.setColorFilter(new ColorMatrixColorFilter(matrix));
        }
        Canvas canvas = new Canvas(image);
        canvas.drawRoundRect(0, 0, 512, 112, 20, 20, paint);
        return image;
    }
}
