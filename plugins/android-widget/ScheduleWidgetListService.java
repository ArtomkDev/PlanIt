package __PACKAGE__.widget;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import org.json.JSONArray;
import org.json.JSONObject;

public class ScheduleWidgetListService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext(), intent);
    }

    private static final class Snapshot {
        final JSONObject model;
        final JSONArray items;

        Snapshot(JSONObject model, boolean small) {
            this.model = model;
            JSONArray rows = model == null ? null : ScheduleWidgetRenderer.rows(model, small);
            items = rows == null ? new JSONArray() : rows;
        }
    }

    private static class Factory implements RemoteViewsFactory {
        private final Context context;
        private final int widgetId;
        private final boolean compact;
        private final boolean small;
        private volatile Snapshot snapshot = new Snapshot(null, false);

        Factory(Context context, Intent intent) {
            this.context = context;
            widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
            compact = intent.getBooleanExtra("compact", false);
            small = intent.getBooleanExtra("small", false);
        }

        @Override
        public void onCreate() { onDataSetChanged(); }

        @Override
        public void onDataSetChanged() {
            snapshot = new Snapshot(ScheduleWidgetRenderer.readModel(context, widgetId), small);
        }

        @Override
        public RemoteViews getViewAt(int position) {
            Snapshot current = snapshot;
            JSONObject item = current.items.optJSONObject(position);
            return item == null ? null : ScheduleWidgetRenderer.buildRow(context, current.model, item, compact);
        }

        @Override
        public int getCount() { return snapshot.items.length(); }

        @Override
        public long getItemId(int position) { return position; }

        @Override
        public int getViewTypeCount() { return 1; }

        @Override
        public boolean hasStableIds() { return true; }

        @Override
        public RemoteViews getLoadingView() { return null; }

        @Override
        public void onDestroy() {}
    }
}
