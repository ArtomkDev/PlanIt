package __PACKAGE__.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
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
import android.os.Bundle;
import android.os.SystemClock;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import com.reactnativeandroidwidget.RNWidgetJsCommunication;
import com.reactnativeandroidwidget.RNWidgetUtil;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.text.SimpleDateFormat;

import __PACKAGE__.R;
import __PACKAGE__.BuildConfig;

public final class ScheduleWidgetRenderer {
    private enum Layout { SMALL, COMPACT, FULL }

    private static final String PREFS = "schedule_widget_presentation";
    private static final String LAST_MODEL = "last_model";
    private static final String DAY_MODELS = "day_models";
    private static final String DATE_OFFSET = "date_offset";
    private static final String CACHE_GENERATION = "cache_generation";
    private static String cachedDaysJson;
    private static JSONObject cachedDayModels;

    private ScheduleWidgetRenderer() {}

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static synchronized int getDateOffset(Context context, int legacyOffset) {
        SharedPreferences prefs = preferences(context);
        if (!prefs.contains(DATE_OFFSET)) prefs.edit().putInt(DATE_OFFSET, legacyOffset).apply();
        return prefs.getInt(DATE_OFFSET, 0);
    }

    public static int getCacheGeneration(Context context) {
        return preferences(context).getInt(CACHE_GENERATION, 0);
    }

    public static synchronized int updateDateOffset(Context context, String action) {
        int current = getDateOffset(context, 0);
        int next = "TODAY".equals(action) ? 0
            : "PREV_DAY".equals(action) ? current - 1
            : "NEXT_DAY".equals(action) ? current + 1 : current;
        preferences(context).edit().putInt(DATE_OFFSET, next).apply();
        return next;
    }

    public static synchronized void update(Context context, int widgetId, String serialized) throws JSONException {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager.getAppWidgetInfo(widgetId) == null) return;

        JSONObject model = new JSONObject(serialized);
        if (model.has("cacheGeneration") && model.optInt("cacheGeneration") != getCacheGeneration(context)) return;
        JSONObject days = model.optJSONObject("dayModels");
        if (days != null) {
            cachedDayModels = days;
            cachedDaysJson = days.toString();
            preferences(context).edit()
                .putString(DAY_MODELS, cachedDaysJson)
                .putString("base_date", model.optString("baseDate"))
                .putInt("utc_offset_minutes", model.optInt("utcOffsetMinutes"))
                .putLong("cache_expires_at", model.optLong("cacheExpiresAt"))
                .apply();
            int offset = getDateOffset(context, model.optInt("dateOffset"));
            JSONObject selected = readCachedDay(context, offset);
            if (selected != null) {
                model = selected;
            } else if (offset != model.optInt("dateOffset")) {
                RNWidgetJsCommunication.requestWidgetUpdate(context, "ScheduleWidget");
                return;
            }
        }
        model.remove("dayModels");
        storeAndRender(context, manager, widgetId, model);
    }

    private static void storeAndRender(Context context, AppWidgetManager manager, int widgetId, JSONObject model) {
        String serialized = model.toString();
        preferences(context).edit()
            .putString(String.valueOf(widgetId), serialized)
            .putString(LAST_MODEL, serialized)
            .apply();
        render(context, manager, widgetId, model);
    }

    private static JSONObject readCachedDay(Context context, int offset) {
        SharedPreferences prefs = preferences(context);
        long now = System.currentTimeMillis();
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(now));
        if (now >= prefs.getLong("cache_expires_at", 0)
            || !today.equals(prefs.getString("base_date", ""))
            || TimeZone.getDefault().getOffset(now) / 60_000 != prefs.getInt("utc_offset_minutes", 0)) return null;
        String serialized = prefs.getString(DAY_MODELS, null);
        if (serialized == null) return null;
        if (!serialized.equals(cachedDaysJson) || cachedDayModels == null) {
            try {
                cachedDayModels = new JSONObject(serialized);
                cachedDaysJson = serialized;
            } catch (JSONException error) {
                prefs.edit().remove(DAY_MODELS).apply();
                return null;
            }
        }
        return cachedDayModels.optJSONObject(String.valueOf(offset));
    }

    public static synchronized boolean navigate(Context context, String action) {
        int offset = updateDateOffset(context, action);
        JSONObject model = readCachedDay(context, offset);
        if (model == null) return false;
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : RNWidgetUtil.getWidgetIds(context, "ScheduleWidget")) {
            storeAndRender(context, manager, id, model);
        }
        // Refill before the user reaches the edge; the current tap is already rendered.
        return cachedDayModels.has(String.valueOf(offset - 3))
            && cachedDayModels.has(String.valueOf(offset + 3));
    }

    public static JSONObject readModel(Context context, int widgetId) {
        SharedPreferences prefs = preferences(context);
        String serialized = prefs.getString(String.valueOf(widgetId), null);
        if (serialized == null) serialized = prefs.getString(LAST_MODEL, null);
        if (serialized == null) return null;
        try {
            return new JSONObject(serialized);
        } catch (JSONException error) {
            prefs.edit().remove(String.valueOf(widgetId)).remove(LAST_MODEL).apply();
            return null;
        }
    }

    public static void renderCached(Context context, AppWidgetManager manager, int widgetId) {
        JSONObject model = readModel(context, widgetId);
        if (model != null) render(context, manager, widgetId, model);
    }

    public static void resizeIfNeeded(Context context, AppWidgetManager manager, int widgetId) {
        String previous = preferences(context).getString(widgetId + "_layout", null);
        if (layout(context, widgetId).name().equals(previous)) return;
        renderCached(context, manager, widgetId);
    }

    public static void remove(Context context, int[] widgetIds) {
        SharedPreferences.Editor editor = preferences(context).edit();
        for (int widgetId : widgetIds) {
            editor.remove(String.valueOf(widgetId)).remove(widgetId + "_compact").remove(widgetId + "_layout");
        }
        editor.apply();
    }

    public static synchronized void clearCache(Context context) {
        int generation = getCacheGeneration(context) + 1;
        preferences(context).edit().clear().putInt(CACHE_GENERATION, generation).apply();
        cachedDaysJson = null;
        cachedDayModels = null;
    }

    private static void render(Context context, AppWidgetManager manager, int widgetId, JSONObject model) {
        RemoteViews views;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // The launcher chooses and lays out these views without waking JS during a resize.
            Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
            if (model.has("smallPreview")) {
                sizes.put(new SizeF(150, 110), buildViews(context, widgetId, model, Layout.SMALL));
                sizes.put(new SizeF(220, 110), buildViews(context, widgetId, model, Layout.COMPACT));
                sizes.put(new SizeF(150, 200), buildViews(context, widgetId, model, Layout.COMPACT));
            } else {
                sizes.put(new SizeF(150, 110), buildViews(context, widgetId, model, Layout.COMPACT));
            }
            sizes.put(new SizeF(220, 200), buildViews(context, widgetId, model, Layout.FULL));
            views = new RemoteViews(sizes);
        } else {
            Layout layout = layout(context, widgetId);
            views = buildViews(context, widgetId, model, layout);
            preferences(context).edit().putString(widgetId + "_layout", layout.name()).apply();
        }
        manager.updateAppWidget(widgetId, views);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            manager.notifyAppWidgetViewDataChanged(widgetId, R.id.planit_widget_list);
        }
    }

    private static Layout layout(Context context, int widgetId) {
        boolean narrow = RNWidgetUtil.getWidgetWidth(context, widgetId) < 220;
        boolean shortHeight = RNWidgetUtil.getWidgetHeight(context, widgetId) < 200;
        if (narrow && shortHeight) return Layout.SMALL;
        return narrow || shortHeight ? Layout.COMPACT : Layout.FULL;
    }

    static JSONArray rows(JSONObject model, boolean small) {
        JSONArray items = model.optJSONArray("items");
        JSONObject preview = small ? model.optJSONObject("smallPreview") : null;
        if (items == null || preview == null || preview.optLong("startsAt") <= System.currentTimeMillis()) return items;
        JSONArray result = new JSONArray().put(preview);
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null && item.optInt("lessonIndex", -1) != preview.optInt("lessonIndex")) result.put(item);
        }
        return result;
    }

    private static RemoteViews buildViews(Context context, int widgetId, JSONObject model, Layout layout) {
        boolean compact = layout != Layout.FULL;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.planit_schedule_widget);
        String style = model.optString("widgetStyle");
        views.setInt(R.id.planit_widget_root, "setBackgroundResource", "ocean".equals(style)
            ? R.drawable.planit_widget_ocean : "plum".equals(style)
            ? R.drawable.planit_widget_plum : R.drawable.planit_widget_background);
        JSONObject labels = model.optJSONObject("labels");
        boolean hasSchedule = model.optBoolean("hasSchedule");
        JSONArray items = rows(model, layout == Layout.SMALL);
        int count = items == null ? 0 : items.length();
        int padding = dp(context, compact ? 4 : 12);
        views.setViewPadding(R.id.planit_widget_root, padding, padding, padding, padding);
        views.setViewPadding(R.id.planit_widget_header, 0, 0, 0, dp(context, 6));
        views.setViewPadding(R.id.planit_widget_navigation, 0, dp(context, compact ? 0 : 6), 0, 0);
        views.setViewVisibility(R.id.planit_widget_loading, View.GONE);
        views.setViewVisibility(R.id.planit_widget_header, hasSchedule && !compact ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.planit_widget_compact_selector, compact ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.planit_widget_navigation, hasSchedule ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.planit_widget_list, hasSchedule && count > 0 ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.planit_widget_empty, !hasSchedule || count == 0 ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.planit_widget_choose, hasSchedule ? View.GONE : View.VISIBLE);
        views.setTextViewText(R.id.planit_widget_empty_text, label(labels, hasSchedule ? "noClasses" : "chooseSchedule"));
        views.setTextViewText(R.id.planit_widget_choose, label(labels, "openSettings"));
        views.setOnClickPendingIntent(R.id.planit_widget_choose, click(context, widgetId, "OPEN_SCHEDULE_SELECTOR"));
        views.setTextViewText(R.id.planit_widget_title, model.optString("headerText"));
        views.setTextViewText(R.id.planit_widget_date, model.optString("dateInfo"));
        views.setContentDescription(R.id.planit_widget_title,
            model.optString("headerText") + ", " + model.optString("dateInfo"));
        String assistant = labels == null ? "" : labels.optString("assistant", "");
        boolean showAssistant = hasSchedule && !compact && !assistant.isEmpty();
        views.setViewVisibility(R.id.planit_widget_assistant, showAssistant ? View.VISIBLE : View.GONE);
        if (showAssistant) {
            Uri uri = new Uri.Builder().scheme("planit").authority("settings").path("/assistant")
                .appendQueryParameter("scheduleId", model.optString("scheduleId")).build();
            views.setContentDescription(R.id.planit_widget_assistant, assistant);
            views.setOnClickPendingIntent(R.id.planit_widget_assistant, PendingIntent.getActivity(
                context, widgetId, lessonIntent(context).setData(uri), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        }
        int selector = compact ? R.id.planit_widget_compact_selector : R.id.planit_widget_selector;
        views.setContentDescription(selector, label(labels, "openSettings"));
        views.setOnClickPendingIntent(selector, click(context, widgetId, "OPEN_SCHEDULE_SELECTOR"));
        boolean today = model.optBoolean("isTodayActive");
        String dayButton = label(labels, "today");
        if (compact) dayButton = model.optString("headerText") + (today ? "" : "\n↩ " + dayButton);
        views.setTextViewText(R.id.planit_widget_today, dayButton);
        views.setContentDescription(R.id.planit_widget_today, compact
            ? model.optString("headerText") + ", " + model.optString("dateInfo") + (today ? "" : ", " + label(labels, "today"))
            : dayButton);
        setTextColor(context, views, R.id.planit_widget_today,
            today && !compact ? R.color.planit_widget_text_secondary : R.color.planit_widget_text);
        views.setOnClickPendingIntent(R.id.planit_widget_previous, click(context, widgetId, "PREV_DAY"));
        views.setOnClickPendingIntent(R.id.planit_widget_next, click(context, widgetId, "NEXT_DAY"));
        views.setOnClickPendingIntent(R.id.planit_widget_today, today ? null : click(context, widgetId, "TODAY"));
        views.setContentDescription(R.id.planit_widget_previous, label(labels, "previous"));
        views.setContentDescription(R.id.planit_widget_next, label(labels, "next"));
        views.setTextViewTextSize(R.id.planit_widget_previous, TypedValue.COMPLEX_UNIT_SP, compact ? 18 : 24);
        views.setTextViewTextSize(R.id.planit_widget_next, TypedValue.COMPLEX_UNIT_SP, compact ? 18 : 24);

        views.setPendingIntentTemplate(R.id.planit_widget_list, collectionClick(context, widgetId));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            RemoteViews.RemoteCollectionItems.Builder collection = new RemoteViews.RemoteCollectionItems.Builder()
                .setHasStableIds(true).setViewTypeCount(1);
            for (int index = 0; index < count; index++) {
                JSONObject item = items.optJSONObject(index);
                if (item != null) collection.addItem(index, buildRow(context, model, item, compact));
            }
            views.setRemoteAdapter(R.id.planit_widget_list, collection.build());
        } else {
            Intent adapter = new Intent(context, ScheduleWidgetListService.class)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
                .putExtra("compact", compact)
                .putExtra("small", layout == Layout.SMALL);
            adapter.setData(Uri.parse("planit-widget://list/" + widgetId + "/" + layout.name()));
            views.setRemoteAdapter(R.id.planit_widget_list, adapter);
        }
        return views;
    }

    static RemoteViews buildRow(Context context, JSONObject model, JSONObject item, boolean compact) {
        RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.planit_schedule_widget_row);
        String type = item.optString("type");
        boolean task = "task".equals(type);
        boolean lesson = "lesson".equals(type);
        boolean current = item.optBoolean("isCurrent");
        String style = model.optString("widgetStyle");
        int background = "ocean".equals(style)
            ? (current ? R.drawable.planit_widget_ocean_row_current : R.drawable.planit_widget_ocean_row)
            : "plum".equals(style)
            ? (current ? R.drawable.planit_widget_plum_row_current : R.drawable.planit_widget_plum_row)
            : current ? R.drawable.planit_widget_row_current
            : lesson || task ? R.drawable.planit_widget_row : R.drawable.planit_widget_row_break;
        row.setInt(R.id.planit_widget_row, "setBackgroundResource", background);
        if ("break".equals(type)) {
            row.setImageViewResource(R.id.planit_widget_strip, R.drawable.planit_widget_break_dots);
        } else {
            row.setImageViewBitmap(R.id.planit_widget_strip, stripe(context, item));
        }
        long remaining = item.optLong("startsAt") - System.currentTimeMillis();
        boolean countdown = remaining > 0;
        boolean twoLines = countdown && context.getResources().getConfiguration().fontScale <= 1.2f;
        int horizontal = dp(context, compact ? 6 : 10);
        int vertical = countdown ? 0 : dp(context, compact ? 2 : 8);
        row.setInt(R.id.planit_widget_row, "setMinimumHeight", countdown ? dp(context, 58) : 0);
        row.setViewPadding(R.id.planit_widget_row_content, horizontal, vertical, horizontal, vertical);
        row.setTextViewText(R.id.planit_widget_row_title, item.optString("title"));
        row.setInt(R.id.planit_widget_row_title, "setMaxLines", twoLines ? 2 : 1);
        row.setTextViewTextSize(R.id.planit_widget_row_title, TypedValue.COMPLEX_UNIT_SP, countdown ? 13 : compact ? 12 : 15);
        row.setViewVisibility(R.id.planit_widget_countdown, countdown ? View.VISIBLE : View.GONE);
        if (countdown) {
            row.setChronometerCountDown(R.id.planit_widget_countdown, true);
            row.setChronometer(R.id.planit_widget_countdown, SystemClock.elapsedRealtime() + remaining,
                item.optString("startsIn") + " %s", true);
        }
        setTextColor(context, row, R.id.planit_widget_row_title,
            lesson || task || current ? R.color.planit_widget_text : R.color.planit_widget_text_secondary);
        row.setTextViewText(R.id.planit_widget_row_subtitle, item.optString("subtitle"));
        row.setTextViewTextSize(R.id.planit_widget_row_subtitle, TypedValue.COMPLEX_UNIT_SP, compact ? 10 : 12);
        row.setViewVisibility(R.id.planit_widget_now, current && !compact ? View.VISIBLE : View.GONE);
        row.setTextViewText(R.id.planit_widget_now, label(model.optJSONObject("labels"), "now"));
        row.setContentDescription(R.id.planit_widget_row, item.optString("title") + ", "
            + item.optString("subtitle") + (current ? ", " + label(model.optJSONObject("labels"), "now") : ""));
        int lessonIndex = item.optInt("lessonIndex", -1);
        if (lesson && lessonIndex >= 0) {
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("scheduleId", model.optString("scheduleId"));
            data.put("targetDateStr", model.optString("targetDateStr", model.optString("targetDateIso")));
            data.put("lessonIndex", lessonIndex);
            Uri uri = new Uri.Builder().scheme("planit").authority("widget").path("/lesson")
                .appendQueryParameter("lessonViewIntent", new JSONObject(data).toString()).build();
            row.setOnClickFillInIntent(R.id.planit_widget_row,
                new Intent().setData(uri));
        } else if (task) {
            row.setOnClickFillInIntent(R.id.planit_widget_row, new Intent().setData(Uri.parse("planit://tasks")));
        } else {
            // Recycled list rows must not retain a lesson's click intent.
            row.setOnClickFillInIntent(R.id.planit_widget_row, null);
        }
        return row;
    }

    private static PendingIntent click(Context context, int widgetId, String action) {
        Intent intent = clickIntent(context, widgetId)
            .setData(Uri.parse("planit-widget://click/" + widgetId + "/" + action))
            .putExtra("clickAction", action)
            .putExtra("clickActionData", new Bundle());
        return PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Intent lessonIntent(Context context) {
        return new Intent(Intent.ACTION_VIEW)
            .setComponent(new ComponentName(context.getPackageName(), context.getPackageName()
                + (BuildConfig.DEBUG ? ".widget.WidgetLaunchActivity" : ".MainActivity")))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }

    private static PendingIntent collectionClick(Context context, int widgetId) {
        Intent intent = lessonIntent(context);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getActivity(context, widgetId, intent, flags);
    }

    private static Intent clickIntent(Context context, int widgetId) {
        return new Intent(context.getPackageName() + ".WIDGET_CLICK")
            .setComponent(new ComponentName(context, ScheduleWidget.class))
            .putExtra("widgetId", widgetId);
    }

    private static String label(JSONObject labels, String key) {
        return labels == null ? "" : labels.optString(key);
    }

    private static void setTextColor(Context context, RemoteViews views, int viewId, int color) {
        // Android 12+ resolves the resource in the launcher, so it follows a light or dark theme change.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) views.setColor(viewId, "setTextColor", color);
        else views.setTextColor(viewId, context.getColor(color));
    }

    private static Bitmap stripe(Context context, JSONObject item) {
        // The launcher scales the image; a capped size keeps a long day within the RemoteViews limit.
        float density = Math.min(3, context.getResources().getDisplayMetrics().density);
        int width = Math.round(4 * density);
        int height = Math.round(28 * density);
        JSONArray stops = item.optJSONArray("gradient");
        int[] colors;
        float[] positions = null;
        if (stops != null && stops.length() > 1) {
            colors = new int[stops.length()];
            positions = new float[stops.length()];
            for (int index = 0; index < colors.length; index++) {
                JSONObject stop = stops.optJSONObject(index);
                colors[index] = parseColor(stop == null ? "" : stop.optString("color"));
                positions[index] = stop == null ? 0 : (float) stop.optDouble("position", 0);
            }
        } else {
            int color = parseColor(item.optString("color"));
            colors = new int[] { shade(color, 0.86f, 0.14f), shade(color, 0.72f, 0) };
        }
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new LinearGradient(0, 0, 0, height, colors, positions, Shader.TileMode.CLAMP));
        Bitmap bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        new Canvas(bitmap).drawRoundRect(0, 0, width, height, width / 2f, width / 2f, paint);
        return bitmap;
    }

    // Matches the solid stripe of the iOS widget, which is shaded in linear RGB.
    private static int shade(int color, float scale, float lift) {
        return Color.rgb(shadeChannel(Color.red(color), scale, lift),
            shadeChannel(Color.green(color), scale, lift), shadeChannel(Color.blue(color), scale, lift));
    }

    private static int shadeChannel(int channel, float scale, float lift) {
        double value = channel / 255d;
        double linear = (value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)) * scale + lift;
        return (int) Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055));
    }

    private static int parseColor(String color) {
        try {
            return Color.parseColor(color);
        } catch (IllegalArgumentException error) {
            return Color.parseColor("#0A84FF");
        }
    }

    private static int dp(Context context, int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }
}
