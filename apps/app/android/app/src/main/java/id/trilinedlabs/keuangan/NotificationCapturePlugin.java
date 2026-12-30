package id.trilinedlabs.keuangan;

import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.service.notification.NotificationListenerService;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;

/** Jembatan WebView <-> antrean notifikasi. Izin diberikan pengguna sendiri di pengaturan sistem. */
@CapacitorPlugin(name = "NotificationCapture")
public class NotificationCapturePlugin extends Plugin {

    @PluginMethod
    public void isEnabled(PluginCall call) {
        boolean enabled = NotificationManagerCompat
            .getEnabledListenerPackages(getContext())
            .contains(getContext().getPackageName());
        JSObject res = new JSObject();
        res.put("enabled", enabled);
        res.put("connected", NotifListenerService.connected);
        res.put("xiaomi", isXiaomi());
        call.resolve(res);
    }

    /**
     * Minta sistem menyambungkan pembaca notifikasi lagi. requestRebind hanya berlaku untuk layanan
     * yang sebelumnya dilepas, jadi sejak Android 14 dilepas dulu (izinnya tidak ikut hilang).
     */
    @PluginMethod
    public void reconnect(PluginCall call) {
        ComponentName service = new ComponentName(getContext(), NotifListenerService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            NotificationListenerService.requestUnbind(service);
        }
        NotificationListenerService.requestRebind(service);
        call.resolve();
    }

    /** Layar "Mulai otomatis" Xiaomi; di HP lain, atau bila layarnya tidak ada, info aplikasi. */
    @PluginMethod
    public void openBackgroundSettings(PluginCall call) {
        if (isXiaomi()) {
            try {
                Intent auto = new Intent();
                auto.setClassName(
                    "com.miui.securitycenter",
                    "com.miui.permcenter.autostart.AutoStartManagementActivity"
                );
                auto.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(auto);
                call.resolve();
                return;
            } catch (ActivityNotFoundException | SecurityException e) {
                // Versi MIUI/HyperOS tanpa layar itu: lanjut ke info aplikasi.
            }
        }
        Intent info = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null)
        );
        info.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(info);
        call.resolve();
    }

    /** Redmi dan POCO juga melapor sebagai "Xiaomi". */
    private static boolean isXiaomi() {
        return "xiaomi".equalsIgnoreCase(Build.MANUFACTURER);
    }

    /** Membuka layar "Akses notifikasi" sistem; pengguna mengaktifkan/mematikan sendiri. */
    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** Isi antrean, belum dihapus: bila aplikasi mati sebelum mencatat, notifikasinya tidak hilang. */
    @PluginMethod
    public void pending(PluginCall call) {
        try {
            // Jangan JSArray.from(...): untuk JSONArray hasilnya null dan kuncinya hilang diam-diam.
            JSObject res = new JSObject();
            res.put("items", NotifListenerService.pending(getContext()));
            call.resolve(res);
        } catch (JSONException e) {
            NotifListenerService.clear(getContext());
            call.reject("Antrean notifikasi rusak");
        }
    }

    /** Hapus `count` notifikasi terlama yang sudah dicatat. */
    @PluginMethod
    public void done(PluginCall call) {
        try {
            NotifListenerService.done(getContext(), call.getInt("count", 0));
            call.resolve();
        } catch (JSONException e) {
            call.reject("Antrean notifikasi rusak");
        }
    }

    /** Buang seluruh antrean ("Keluar dan hapus data"). Ditolak bila gagal ditulis. */
    @PluginMethod
    public void clear(PluginCall call) {
        if (NotifListenerService.clear(getContext())) call.resolve();
        else call.reject("Antrean notifikasi gagal dikosongkan");
    }
}
