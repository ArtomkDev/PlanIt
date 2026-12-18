package __PACKAGE__

import android.app.Notification
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import expo.modules.notifications.notifications.model.Notification as ExpoNotification
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate

class PlanItNotifications : NotificationsService() {
    companion object {
        private fun launcher(context: Context): ActivityInfo? {
            val intent = Intent(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .setPackage(context.packageName)
            return context.packageManager.resolveActivity(intent, PackageManager.GET_META_DATA)?.activityInfo
        }

        private fun mask(launcher: ActivityInfo?) =
            launcher?.metaData?.getInt("planit.notificationIcon", R.drawable.notification_icon)
                ?: R.drawable.notification_icon

        @JvmStatic
        fun smallIcon(context: Context) = mask(launcher(context))
    }

    override fun getPresentationDelegate(context: Context) = object : ExpoPresentationDelegate(context) {
        override suspend fun createNotification(
            notification: ExpoNotification,
            notificationBehavior: NotificationBehaviorRecord?
        ): Notification {
            val original = super.createNotification(notification, notificationBehavior)
            val activity = launcher(context)
            val builder = Notification.Builder.recoverBuilder(context, original).setSmallIcon(mask(activity))
            val icon = activity?.iconResource ?: 0
            if (original.getLargeIcon() == null && icon != 0) {
                builder.setLargeIcon(Icon.createWithResource(context, icon))
            }
            return builder.build()
        }
    }
}
