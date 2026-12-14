package io.github.cloverscripts.muriel;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Transcendig: text shared to the app from another app's share sheet (a TikTok, a YouTube link…). MainActivity
 * keeps it here; the page takes it once it's ready (on start, and on the "digshare" window event after that).
 */
@CapacitorPlugin(name = "ShareIn")
public class ShareInPlugin extends Plugin {
    static volatile String pending = null;

    @PluginMethod
    public void take(PluginCall call) {
        JSObject r = new JSObject();
        r.put("text", pending);
        pending = null;
        call.resolve(r);
    }
}
