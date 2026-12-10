#!/usr/bin/env bash
# Tweaks to the generated Android project: landscape only, keep the screen on.
set -euo pipefail
MANIFEST="android/app/src/main/AndroidManifest.xml"
if ! grep -q 'screenOrientation' "$MANIFEST"; then
  # first <activity is MainActivity
  sed -i '0,/<activity/s//<activity android:screenOrientation="sensorLandscape"/' "$MANIFEST"
fi
# vibration needs a permission in an Android app (the browser version doesn't)
if ! grep -q 'android.permission.VIBRATE' "$MANIFEST"; then
  sed -i 's|<application|<uses-permission android:name="android.permission.VIBRATE" />\n    <application|' "$MANIFEST"
fi

ACT=$(find android/app/src/main/java -name MainActivity.java | head -1)
if [[ -n "$ACT" ]] && ! grep -q hideSystemBars "$ACT"; then
  PKG_LINE=$(grep '^package' "$ACT")
  cat > "$ACT" <<JAVA
$PKG_LINE

import android.os.Bundle;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // don't let the screen dim in the middle of a reverse
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    // Full screen: hide the status bar and navigation bar. Swipe from the edge shows them briefly.
    private void hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
JAVA
fi
# app icon (all densities + adaptive icon layers) and splash screens
RES="android/app/src/main/res"
cp -r assets/android/res/. "$RES/"
while IFS= read -r f; do
  case "$f" in
    *port*) cp assets/android/splash-port.png "$f" ;;
    *) cp assets/android/splash-land.png "$f" ;;
  esac
done < <(find "$RES" -name splash.png)

echo "Android project patched (landscape, full screen, screen stays on)"
